"""Orchestrator tests. We fake the OpenAI client so these run offline."""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Optional

import pytest

from agent.orchestrator import Orchestrator, parse_input, _parse_json_object


# ---------- input parsing ----------

def test_parse_input_keyword():
    parsed = parse_input("noise cancelling headphones")
    assert parsed.kind == "keyword"
    assert parsed.value == "noise cancelling headphones"
    assert not parsed.is_rejected


def test_parse_input_url():
    parsed = parse_input("https://example-shop.test/p/sony-wh-1000xm5")
    assert parsed.kind == "url"
    assert not parsed.is_rejected


def test_parse_input_single_word_is_category():
    parsed = parse_input("audio")
    assert parsed.kind == "category"


def test_parse_input_rejects_empty():
    parsed = parse_input("   ")
    assert parsed.is_rejected
    assert "empty" in (parsed.rejected_reason or "")


def test_parse_input_rejects_gibberish():
    for bad in ["aa", "????", "aaaaaaa"]:
        assert parse_input(bad).is_rejected, f"expected {bad!r} to be rejected"


# ---------- JSON extraction ----------

def test_parse_json_object_handles_fence():
    raw = "```json\n{\"a\": 1}\n```"
    assert _parse_json_object(raw) == {"a": 1}


def test_parse_json_object_handles_leading_prose():
    raw = "Here is the result:\n{\"a\": 1, \"b\": 2}\nthanks"
    assert _parse_json_object(raw) == {"a": 1, "b": 2}


def test_parse_json_object_raises_on_garbage():
    with pytest.raises(ValueError):
        _parse_json_object("no json here")


# ---------- end-to-end with fake OpenAI client ----------

@dataclass
class _FuncCall:
    name: str
    arguments: str  # JSON string, like the real SDK


@dataclass
class _ToolCall:
    id: str
    function: _FuncCall
    type: str = "function"


@dataclass
class _Message:
    content: Optional[str] = None
    tool_calls: Optional[list[_ToolCall]] = None


@dataclass
class _Choice:
    message: _Message
    finish_reason: str = "stop"


@dataclass
class _Response:
    choices: list[_Choice]


def _resp_text(text: str) -> _Response:
    return _Response(choices=[_Choice(message=_Message(content=text))])


def _resp_tool(calls: list[tuple[str, str, dict]]) -> _Response:
    """calls = list of (id, name, args_dict)"""
    tcs = [_ToolCall(id=cid, function=_FuncCall(name=name, arguments=json.dumps(args))) for cid, name, args in calls]
    return _Response(
        choices=[_Choice(message=_Message(content=None, tool_calls=tcs), finish_reason="tool_calls")]
    )


@dataclass
class _Completions:
    queue: list[_Response] = field(default_factory=list)
    seen: list[dict] = field(default_factory=list)

    def create(self, **kwargs):
        self.seen.append(kwargs)
        if not self.queue:
            raise AssertionError("FakeClient ran out of canned responses")
        return self.queue.pop(0)


@dataclass
class _Chat:
    completions: _Completions = field(default_factory=_Completions)


@dataclass
class FakeClient:
    chat: _Chat = field(default_factory=_Chat)


def _good_draft_json() -> str:
    return json.dumps(
        {
            "headline": "Sony WH-1000XM5: best-in-class ANC for office focus",
            "target_product_id": "p-001",
            "target_product_name": "Sony WH-1000XM5",
            "category": "audio",
            "summary": (
                "The Sony WH-1000XM5 are the strongest pick for office use given "
                "their adaptive ANC, 30-hour battery and reliable multipoint Bluetooth."
            ),
            "pros": ["class-leading ANC", "30 hour battery", "multipoint pairing"],
            "cons": ["case is bulkier than competitors"],
            "best_for": ["open-plan offices", "frequent travelers"],
            "competitors": [
                {
                    "product_id": "p-003",
                    "name": "Bose QuietComfort 45",
                    "price": 329.0,
                    "notable": "lighter fit",
                }
            ],
            "price_note": "Listed at $399 USD on our catalog",
            "confidence": "high",
        }
    )


def test_run_happy_path():
    fake = FakeClient()
    q = fake.chat.completions.queue
    # Research turn 1: search the catalog
    q.append(_resp_tool([("tu_1", "product_search", {"query": "noise cancelling headphones", "category": "audio", "limit": 3})]))
    # Research turn 2: fetch the top hit
    q.append(_resp_tool([("tu_2", "web_fetch_mock", {"url": "https://example-shop.test/p/sony-wh-1000xm5"})]))
    # Research turn 3: text summary, no more tool calls
    q.append(_resp_text(
        "Top candidates: Sony WH-1000XM5 ($399), Bose QC45 ($329), Apple AirPods Pro 2 ($249). "
        "Sony has the strongest ANC."
    ))
    # Draft stage
    q.append(_resp_text(_good_draft_json()))

    agent = Orchestrator(client=fake, model="fake-model")
    result = agent.run("noise cancelling headphones for the office")

    assert not result.refused
    assert result.recommendation is not None
    assert result.recommendation.target_product_id == "p-001"
    assert result.quality and result.quality.passed
    assert [c.tool for c in result.tool_calls] == ["product_search", "web_fetch_mock"]
    assert len(fake.chat.completions.seen) == 4


def test_run_refines_when_draft_is_thin():
    fake = FakeClient()
    q = fake.chat.completions.queue
    # Research stage: one search so known_prices gets populated
    q.append(_resp_tool([("tu_1", "product_search", {"query": "anc headphones", "category": "audio"})]))
    q.append(_resp_text("Sony WH-1000XM5 priced at $399 with 30 hour battery and ANC."))
    # First draft is broken: short summary, only one pro
    bad = json.loads(_good_draft_json())
    bad["summary"] = "Too short."
    bad["pros"] = ["good"]
    q.append(_resp_text(json.dumps(bad)))
    # Refine produces the good draft
    q.append(_resp_text(_good_draft_json()))

    agent = Orchestrator(client=fake, model="fake-model")
    result = agent.run("anc headphones")

    assert result.recommendation is not None
    assert result.quality and result.quality.passed
    # 2 research turns + 1 draft + 1 refine = 4 API calls
    assert len(fake.chat.completions.seen) == 4
    assert any(c.tool == "product_search" for c in result.tool_calls)


def test_run_refuses_empty_input():
    agent = Orchestrator(client=FakeClient(), model="fake-model")
    result = agent.run("")
    assert result.refused
    assert "empty" in (result.refusal_reason or "")
