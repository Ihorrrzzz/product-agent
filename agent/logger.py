"""JSON-line logger so we can grep agent runs after the fact.

Each line is a valid JSON object on stderr. Keeps the orchestrator
trace machine-readable without dragging in a logging framework.
"""
from __future__ import annotations

import json
import logging
import os
import sys
import time
import uuid
from contextlib import contextmanager
from typing import Any, Iterator, Optional


class _JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "ts": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(record.created)),
            "level": record.levelname,
            "event": record.getMessage(),
        }
        # Anything attached via `extra={"data": {...}}` ends up here.
        data = getattr(record, "data", None)
        if data:
            payload["data"] = data
        run_id = getattr(record, "run_id", None)
        if run_id:
            payload["run_id"] = run_id
        return json.dumps(payload, default=str)


def get_logger(name: str = "agent") -> logging.Logger:
    logger = logging.getLogger(name)
    if logger.handlers:
        return logger
    logger.setLevel(os.getenv("AGENT_LOG_LEVEL", "INFO"))
    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(_JsonFormatter())
    logger.addHandler(handler)
    logger.propagate = False
    return logger


class RunLogger:
    """Per-run logger. Every log line carries the run_id so traces are easy to follow."""

    def __init__(self, run_id: Optional[str] = None) -> None:
        self.run_id = run_id or uuid.uuid4().hex[:12]
        self._log = get_logger()

    def event(self, name: str, **data: Any) -> None:
        self._log.info(name, extra={"data": data, "run_id": self.run_id})

    def warn(self, name: str, **data: Any) -> None:
        self._log.warning(name, extra={"data": data, "run_id": self.run_id})

    def error(self, name: str, **data: Any) -> None:
        self._log.error(name, extra={"data": data, "run_id": self.run_id})

    @contextmanager
    def timed(self, name: str, **data: Any) -> Iterator[dict[str, Any]]:
        """Time a block. Yields a mutable dict that callers can stuff results into."""
        start = time.perf_counter()
        out: dict[str, Any] = {}
        self.event(f"{name}.start", **data)
        try:
            yield out
        except Exception as exc:
            elapsed = int((time.perf_counter() - start) * 1000)
            self.error(f"{name}.error", error=str(exc), duration_ms=elapsed, **data)
            raise
        elapsed = int((time.perf_counter() - start) * 1000)
        self.event(f"{name}.done", duration_ms=elapsed, **data, **out)
