"""Agent tools.

Each tool is a small callable with an attached JSON schema. The orchestrator
adapts the schema to whatever shape the model SDK wants (currently OpenAI).
We keep them dependency-light so the unit tests stay fast.
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from .models import (
    Product,
    QualityCheckResult,
    QualityIssue,
    SearchHit,
    WebFetchResult,
)


DATA_DIR = Path(__file__).resolve().parent.parent / "data"
PRODUCTS_PATH = DATA_DIR / "products.json"


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    input_schema: dict
    handler: Callable[[dict], dict]


# ---------- product search ----------

_TOKEN_RE = re.compile(r"[a-z0-9]+")


def _tokens(text: str) -> set[str]:
    return set(_TOKEN_RE.findall(text.lower()))


def load_products(path: Path = PRODUCTS_PATH) -> list[Product]:
    raw = json.loads(path.read_text())
    return [Product(**p) for p in raw]


def _score(product: Product, query_tokens: set[str], category: str | None) -> float:
    haystack = " ".join(
        [
            product.name,
            product.brand,
            product.category,
            product.subcategory or "",
            product.description,
            " ".join(product.features),
        ]
    )
    p_tokens = _tokens(haystack)
    overlap = len(query_tokens & p_tokens)
    category_match = bool(
        category
        and category.lower() in (product.category.lower(), (product.subcategory or "").lower())
    )
    if overlap == 0 and not category_match:
        return 0.0
    score = float(overlap)
    if category_match:
        score += 2.0
    # Mild boost so well-reviewed items float when scores tie
    if product.rating:
        score += min(product.rating / 10.0, 0.5)
    return score


def product_search(query: str, category: str | None = None, limit: int = 5) -> list[SearchHit]:
    products = load_products()
    qtok = _tokens(query)
    scored = [(p, _score(p, qtok, category)) for p in products]
    scored = [(p, s) for p, s in scored if s > 0]
    scored.sort(key=lambda x: x[1], reverse=True)
    return [SearchHit(product=p, score=round(s, 2)) for p, s in scored[:limit]]


def _product_search_handler(args: dict) -> dict:
    hits = product_search(
        query=args["query"],
        category=args.get("category"),
        limit=int(args.get("limit", 5)),
    )
    return {
        "hits": [
            {
                "product_id": h.product.id,
                "name": h.product.name,
                "brand": h.product.brand,
                "category": h.product.category,
                "price": h.product.price,
                "currency": h.product.currency,
                "rating": h.product.rating,
                "review_count": h.product.review_count,
                "features": h.product.features,
                "url": h.product.url,
                "score": h.score,
            }
            for h in hits
        ]
    }


PRODUCT_SEARCH = ToolSpec(
    name="product_search",
    description=(
        "Search the local product knowledge base. Returns matching products with "
        "name, brand, category, price, rating, and a relevance score. Use this "
        "first to discover candidate products by keyword or category."
    ),
    input_schema={
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "Free-text query, e.g. 'noise cancelling headphones'."},
            "category": {"type": "string", "description": "Optional category hint, e.g. 'audio'."},
            "limit": {"type": "integer", "minimum": 1, "maximum": 20, "default": 5},
        },
        "required": ["query"],
    },
    handler=_product_search_handler,
)


# ---------- web fetch (mock) ----------

_KNOWN_HOST = "example-shop.test"


def web_fetch_mock(url: str) -> WebFetchResult:
    """Mock fetcher. Recognizes our example shop URLs and synthesizes a page-like blob."""
    matched = _KNOWN_HOST in url
    title = url
    excerpt = "No content available for this URL."
    if matched:
        slug = url.rstrip("/").rsplit("/", 1)[-1]
        for p in load_products():
            if p.url and p.url.endswith(slug):
                title = f"{p.name} — {p.brand}"
                excerpt = (
                    f"{p.name} by {p.brand}. {p.description} "
                    f"Listed at ${p.price:.2f} {p.currency}. "
                    f"Rated {p.rating}/5 across {p.review_count} reviews. "
                    f"Key features: {', '.join(p.features)}."
                )
                break
        else:
            matched = False
            excerpt = "Page exists but no product data could be extracted."
    return WebFetchResult(
        url=url,
        title=title,
        excerpt=excerpt,
        fetched_at=datetime.now(timezone.utc),
        matched_known_pattern=matched,
    )


def _web_fetch_handler(args: dict) -> dict:
    res = web_fetch_mock(args["url"])
    return {
        "url": res.url,
        "title": res.title,
        "excerpt": res.excerpt,
        "fetched_at": res.fetched_at.isoformat(),
        "matched_known_pattern": res.matched_known_pattern,
    }


WEB_FETCH = ToolSpec(
    name="web_fetch_mock",
    description=(
        "Fetch a product page by URL and return title and excerpt. This is a mock — "
        "it only resolves URLs from the example-shop.test catalog. Use it to confirm "
        "details for a specific product after finding candidates with product_search."
    ),
    input_schema={
        "type": "object",
        "properties": {
            "url": {"type": "string", "description": "Full URL of the product page."},
        },
        "required": ["url"],
    },
    handler=_web_fetch_handler,
)


# ---------- quality check ----------

# Require an explicit $ so we don't false-positive on numbers inside product names
# like "QuietComfort 45". Editorial copy uses $ for prices anyway.
_PRICE_RE = re.compile(r"\$\s?(\d{1,5}(?:\.\d{1,2})?)")
MIN_SUMMARY_CHARS = 80
REQUIRED_TOP_LEVEL = {
    "headline",
    "target_product_name",
    "category",
    "summary",
    "pros",
    "cons",
    "best_for",
    "price_note",
    "confidence",
}


def quality_check(draft: dict, known_prices: list[float] | None = None) -> QualityCheckResult:
    issues: list[QualityIssue] = []

    # required fields
    missing = REQUIRED_TOP_LEVEL - set(draft.keys())
    for key in sorted(missing):
        issues.append(QualityIssue(code="missing_field", message=f"required field '{key}' is missing"))

    summary = draft.get("summary", "") or ""
    if len(summary) < MIN_SUMMARY_CHARS:
        issues.append(
            QualityIssue(
                code="summary_too_short",
                message=f"summary is {len(summary)} chars, need at least {MIN_SUMMARY_CHARS}",
            )
        )

    for key, min_n in (("pros", 2), ("cons", 1), ("best_for", 1)):
        items = draft.get(key) or []
        if len(items) < min_n:
            issues.append(
                QualityIssue(code=f"{key}_too_few", message=f"'{key}' has {len(items)} entries, need >= {min_n}")
            )

    confidence = draft.get("confidence")
    if confidence not in {"low", "medium", "high"}:
        issues.append(
            QualityIssue(code="bad_confidence", message=f"confidence must be low/medium/high, got {confidence!r}")
        )

    price_note = draft.get("price_note", "") or ""
    found_prices = [float(m) for m in _PRICE_RE.findall(price_note)]
    if not found_prices:
        issues.append(QualityIssue(code="no_price_in_note", message="price_note must mention a numeric price"))
    elif known_prices is not None:
        # Catch hallucinated numbers — every price the model wrote down
        # should be within $1 of a real price we surfaced during research.
        for p in found_prices:
            if not any(abs(p - kp) <= 1.0 for kp in known_prices):
                issues.append(
                    QualityIssue(
                        code="hallucinated_price",
                        message=f"price ${p:.2f} in price_note does not match any researched price",
                    )
                )

    return QualityCheckResult(passed=not any(i.severity == "error" for i in issues), issues=issues)


def _quality_check_handler(args: dict) -> dict:
    draft = args["draft"]
    known = args.get("known_prices")
    res = quality_check(draft, known_prices=known)
    return res.model_dump()


QUALITY_CHECK = ToolSpec(
    name="quality_check",
    description=(
        "Validate a recommendation draft against the platform's editorial rules: "
        "required fields, minimum summary length, prices that match researched data, "
        "and well-formed confidence label. Returns a list of issues if any."
    ),
    input_schema={
        "type": "object",
        "properties": {
            "draft": {"type": "object", "description": "The recommendation draft to validate."},
            "known_prices": {
                "type": "array",
                "items": {"type": "number"},
                "description": "Prices from research that the draft is allowed to reference.",
            },
        },
        "required": ["draft"],
    },
    handler=_quality_check_handler,
)


ALL_TOOLS: list[ToolSpec] = [PRODUCT_SEARCH, WEB_FETCH, QUALITY_CHECK]
TOOLS_BY_NAME: dict[str, ToolSpec] = {t.name: t for t in ALL_TOOLS}


def run_tool(name: str, args: dict) -> dict:
    spec = TOOLS_BY_NAME.get(name)
    if spec is None:
        raise KeyError(f"unknown tool: {name}")
    return spec.handler(args)
