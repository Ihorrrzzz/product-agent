"""Main agent orchestrator.

The pipeline is:
  1. parse + validate the request (programmatic, no LLM)
  2. research — model with tool use loop (search + mock fetch)
  3. draft   — model returns one JSON object
  4. quality check — programmatic; refine once if it fails
  5. assemble final AgentResult

Built against the OpenAI Chat Completions API.
"""
from __future__ import annotations

import json
import os
import random
import re
import time
from dataclasses import dataclass
from typing import Any, Optional

import openai
from pydantic import ValidationError

from .logger import RunLogger
from .models import (
    AgentInput,
    AgentResult,
    QualityCheckResult,
    Recommendation,
    ToolCallLog,
)
from .prompts import DRAFT_SYSTEM, REFINE_SYSTEM, RESEARCH_SYSTEM
from .tools import PRODUCT_SEARCH, QUALITY_CHECK, WEB_FETCH, run_tool, quality_check


DEFAULT_MODEL = os.getenv("AGENT_MODEL", "gpt-4o-mini")
DEFAULT_MAX_RESEARCH_STEPS = int(os.getenv("AGENT_MAX_RESEARCH_STEPS", "6"))


# ---------- input parsing ----------

_URL_RE = re.compile(r"^https?://\S+$", re.IGNORECASE)
_OBVIOUS_GIBBERISH = re.compile(r"^[a-z]{1,3}$|^([a-z])\1{4,}$|^[!@#$%^&*()_+=\-\[\]{}|\\:;\"'<>,.?/]+$", re.IGNORECASE)


def parse_input(raw: str) -> AgentInput:
    text = (raw or "").strip()
    if not text:
        return AgentInput(raw=raw, kind="keyword", value="", rejected_reason="empty input")
    if len(text) < 3:
        return AgentInput(raw=raw, kind="keyword", value=text, rejected_reason="input too short")
    if _OBVIOUS_GIBBERISH.match(text):
        return AgentInput(raw=raw, kind="keyword", value=text, rejected_reason="input does not look like a product query")

    if _URL_RE.match(text):
        return AgentInput(raw=raw, kind="url", value=text)

    # Heuristic: a single word looks like a category, multi-word reads as a keyword query.
    # Both go through the same research path; the distinction is mostly for logging.
    kind = "category" if " " not in text else "keyword"
    return AgentInput(raw=raw, kind=kind, value=text.lower())


# ---------- retry wrapper ----------

@dataclass
class RetryConfig:
    max_attempts: int = 4
    base_delay: float = 1.0
    max_delay: float = 16.0


_RETRYABLE = (
    openai.APIConnectionError,
    openai.APITimeoutError,
    openai.RateLimitError,
    openai.InternalServerError,
)


def _call_with_retry(fn, log: RunLogger, label: str, cfg: RetryConfig = RetryConfig()):
    last_err: Optional[Exception] = None
    for attempt in range(1, cfg.max_attempts + 1):
        try:
            return fn()
        except _RETRYABLE as exc:
            last_err = exc
            delay = min(cfg.base_delay * (2 ** (attempt - 1)), cfg.max_delay)
            delay = delay * (0.5 + random.random() / 2)  # jitter
            log.warn(f"{label}.retry", attempt=attempt, error=str(exc), sleep_s=round(delay, 2))
            if attempt == cfg.max_attempts:
                break
            time.sleep(delay)
        except openai.APIStatusError as exc:
            # 4xx that aren't rate limits won't get better — fail fast.
            log.error(f"{label}.fatal", status=getattr(exc, "status_code", None), error=str(exc))
            raise
    assert last_err is not None
    raise last_err


# ---------- tool spec adapter ----------

def _tool_to_openai(spec) -> dict:
    return {
        "type": "function",
        "function": {
            "name": spec.name,
            "description": spec.description,
            "parameters": spec.input_schema,
        },
    }


# ---------- orchestrator ----------

class Orchestrator:
    def __init__(
        self,
        client: Optional[openai.OpenAI] = None,
        model: str = DEFAULT_MODEL,
        max_research_steps: int = DEFAULT_MAX_RESEARCH_STEPS,
    ) -> None:
        self.client = client or openai.OpenAI()
        self.model = model
        self.max_research_steps = max_research_steps

    def run(self, user_input: str) -> AgentResult:
        log = RunLogger()
        t_start = time.perf_counter()

        parsed = parse_input(user_input)
        log.event("input.parsed", kind=parsed.kind, value=parsed.value, rejected=parsed.is_rejected)

        if parsed.is_rejected:
            return AgentResult(
                input=parsed,
                refused=True,
                refusal_reason=parsed.rejected_reason,
                duration_ms=int((time.perf_counter() - t_start) * 1000),
            )

        tool_logs: list[ToolCallLog] = []

        with log.timed("research") as t:
            research_summary, known_prices = self._research(parsed, log, tool_logs)
            t["tool_calls"] = len(tool_logs)

        with log.timed("draft"):
            draft = self._draft(parsed, research_summary, log)

        check = quality_check(draft, known_prices=known_prices)
        log.event("quality.checked", passed=check.passed, issues=[i.code for i in check.issues])

        if not check.passed:
            with log.timed("refine"):
                draft = self._refine(draft, check, log)
                check = quality_check(draft, known_prices=known_prices)
                log.event("quality.rechecked", passed=check.passed, issues=[i.code for i in check.issues])

        recommendation = self._coerce_recommendation(draft, log)

        result = AgentResult(
            input=parsed,
            recommendation=recommendation,
            quality=check,
            tool_calls=tool_logs,
            duration_ms=int((time.perf_counter() - t_start) * 1000),
        )
        log.event("run.done", duration_ms=result.duration_ms, has_recommendation=recommendation is not None)
        return result

    # ---------- stages ----------

    def _research(
        self,
        parsed: AgentInput,
        log: RunLogger,
        tool_logs: list[ToolCallLog],
    ) -> tuple[str, list[float]]:
        tools = [_tool_to_openai(PRODUCT_SEARCH), _tool_to_openai(WEB_FETCH)]
        messages: list[dict[str, Any]] = [
            {"role": "system", "content": RESEARCH_SYSTEM},
            {"role": "user", "content": self._research_user_message(parsed)},
        ]
        known_prices: list[float] = []
        last_text = ""

        for step in range(1, self.max_research_steps + 1):
            response = _call_with_retry(
                lambda: self.client.chat.completions.create(
                    model=self.model,
                    messages=messages,
                    tools=tools,
                    max_tokens=1024,
                ),
                log,
                label="research.api",
            )
            msg = response.choices[0].message
            last_text = msg.content or ""
            tool_calls = list(msg.tool_calls or [])

            # Append the assistant turn verbatim so the next call can resolve tool refs.
            messages.append(
                {
                    "role": "assistant",
                    "content": msg.content,
                    "tool_calls": [
                        {
                            "id": tc.id,
                            "type": "function",
                            "function": {"name": tc.function.name, "arguments": tc.function.arguments},
                        }
                        for tc in tool_calls
                    ] or None,
                }
            )

            if not tool_calls:
                log.event("research.complete", steps=step, summary_chars=len(last_text))
                return last_text, known_prices

            for tc in tool_calls:
                t0 = time.perf_counter()
                try:
                    args = json.loads(tc.function.arguments or "{}")
                    output = run_tool(tc.function.name, args)
                    is_error = False
                except Exception as exc:
                    output = {"error": str(exc)}
                    is_error = True
                duration_ms = int((time.perf_counter() - t0) * 1000)

                tool_logs.append(
                    ToolCallLog(
                        tool=tc.function.name,
                        input=args if not is_error else {"raw": tc.function.arguments},
                        output_summary=_summarize_tool_output(tc.function.name, output),
                        duration_ms=duration_ms,
                    )
                )
                log.event(
                    "tool.call",
                    step=step,
                    tool=tc.function.name,
                    input=args if not is_error else None,
                    duration_ms=duration_ms,
                    error=is_error,
                )

                if tc.function.name == "product_search" and not is_error:
                    for hit in output.get("hits", []):
                        if isinstance(hit.get("price"), (int, float)):
                            known_prices.append(float(hit["price"]))

                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": tc.id,
                        "content": json.dumps(output),
                    }
                )

        log.warn("research.budget_exhausted", steps=self.max_research_steps)
        return last_text, known_prices

    def _draft(self, parsed: AgentInput, research_summary: str, log: RunLogger) -> dict:
        user = (
            f"Original user request: {parsed.raw!r}\n"
            f"Parsed as: {parsed.kind} = {parsed.value!r}\n\n"
            f"Research summary:\n{research_summary.strip() or '(empty)'}\n\n"
            "Now produce the JSON recommendation."
        )
        response = _call_with_retry(
            lambda: self.client.chat.completions.create(
                model=self.model,
                messages=[
                    {"role": "system", "content": DRAFT_SYSTEM},
                    {"role": "user", "content": user},
                ],
                response_format={"type": "json_object"},
                max_tokens=1500,
            ),
            log,
            label="draft.api",
        )
        return _parse_json_object(response.choices[0].message.content or "")

    def _refine(self, draft: dict, check: QualityCheckResult, log: RunLogger) -> dict:
        issues_md = "\n".join(f"- [{i.code}] {i.message}" for i in check.issues)
        user = (
            f"Current draft:\n{json.dumps(draft, indent=2)}\n\n"
            f"Validation issues to fix:\n{issues_md}\n\n"
            "Return the corrected JSON object."
        )
        response = _call_with_retry(
            lambda: self.client.chat.completions.create(
                model=self.model,
                messages=[
                    {"role": "system", "content": REFINE_SYSTEM},
                    {"role": "user", "content": user},
                ],
                response_format={"type": "json_object"},
                max_tokens=1500,
            ),
            log,
            label="refine.api",
        )
        return _parse_json_object(response.choices[0].message.content or "")

    # ---------- helpers ----------

    @staticmethod
    def _research_user_message(parsed: AgentInput) -> str:
        if parsed.kind == "url":
            return (
                f"The user submitted this product URL: {parsed.value}\n"
                "Fetch it to confirm the product, then search for similar items "
                "in our catalog so we can compare. Report your findings."
            )
        return (
            f"The user wants a recommendation for: {parsed.value!r} (treated as {parsed.kind}).\n"
            "Search the catalog and confirm the top candidates. Report what you found."
        )

    @staticmethod
    def _coerce_recommendation(draft: dict, log: RunLogger) -> Optional[Recommendation]:
        try:
            return Recommendation(**draft)
        except ValidationError as exc:
            log.error("recommendation.invalid", errors=exc.errors())
            return None


# ---------- module-level helpers ----------

_FENCE_RE = re.compile(r"^```(?:json)?\s*(.*?)\s*```$", re.DOTALL | re.IGNORECASE)


def _parse_json_object(text: str) -> dict:
    """Pull a JSON object out of a model response, even if it sneaks in a code fence."""
    text = text.strip()
    fenced = _FENCE_RE.match(text)
    if fenced:
        text = fenced.group(1).strip()
    if not text.startswith("{"):
        start = text.find("{")
        end = text.rfind("}")
        if start == -1 or end == -1 or end <= start:
            raise ValueError(f"could not locate JSON object in model output: {text[:200]!r}")
        text = text[start : end + 1]
    return json.loads(text)


def _summarize_tool_output(tool_name: str, output: dict) -> str:
    if "error" in output:
        return f"error: {output['error']}"
    if tool_name == "product_search":
        hits = output.get("hits", [])
        names = ", ".join(h["name"] for h in hits[:3])
        return f"{len(hits)} hits" + (f": {names}" if names else "")
    if tool_name == "web_fetch_mock":
        return f"{output.get('title', '?')[:60]} ({len(output.get('excerpt', ''))} chars)"
    if tool_name == "quality_check":
        return f"passed={output.get('passed')} issues={len(output.get('issues', []))}"
    return "ok"
