"""CLI entry point. Run a single recommendation against the agent.

Examples:
    python main.py "noise cancelling headphones under $400"
    python main.py "https://example-shop.test/p/sony-wh-1000xm5"
    python main.py            # uses a default sample input
"""
from __future__ import annotations

import argparse
import json
import sys

from dotenv import load_dotenv

from agent import Orchestrator


DEFAULT_INPUT = "noise cancelling over-ear headphones for office use"


def main() -> int:
    load_dotenv()

    parser = argparse.ArgumentParser(description="Run the product recommendation agent.")
    parser.add_argument("query", nargs="?", default=DEFAULT_INPUT, help="Product category, keyword, or URL.")
    parser.add_argument("--json-only", action="store_true", help="Print only the JSON result.")
    args = parser.parse_args()

    agent = Orchestrator()
    result = agent.run(args.query)

    payload = result.model_dump(mode="json")
    if args.json_only:
        print(json.dumps(payload, indent=2))
        return 0 if not result.refused else 2

    print("=" * 72)
    print(f"INPUT: {args.query}")
    print("=" * 72)
    print()
    print(result.human_summary())
    print()
    print("-" * 72)
    print("Tool calls:")
    for call in result.tool_calls:
        print(f"  - {call.tool} ({call.duration_ms}ms): {call.output_summary}")
    print()
    print("-" * 72)
    print("Quality check:", "PASSED" if result.quality and result.quality.passed else "ISSUES")
    if result.quality:
        for issue in result.quality.issues:
            print(f"  - [{issue.code}] {issue.message}")
    print()
    print(f"Total duration: {result.duration_ms}ms")
    return 0 if not result.refused else 2


if __name__ == "__main__":
    sys.exit(main())
