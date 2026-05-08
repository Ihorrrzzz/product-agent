from agent.tools import (
    PRODUCT_SEARCH,
    QUALITY_CHECK,
    WEB_FETCH,
    load_products,
    product_search,
    quality_check,
    run_tool,
    web_fetch_mock,
)


def test_load_products_parses_catalog():
    products = load_products()
    assert len(products) >= 15
    # spot-check a known entry
    sony = next(p for p in products if p.id == "p-001")
    assert sony.brand == "Sony"
    assert sony.price == 399.0
    assert "active-noise-cancellation" in sony.features


def test_product_search_finds_anc_headphones():
    hits = product_search("noise cancelling headphones")
    assert hits, "expected at least one hit for ANC headphones"
    top_brands = {h.product.brand for h in hits[:3]}
    # Sony, Bose and Apple should all be in the top results for this query
    assert top_brands & {"Sony", "Bose", "Apple"}


def test_product_search_respects_category_filter():
    hits = product_search("recovery", category="fitness")
    assert hits
    assert all(h.product.category == "fitness" for h in hits)


def test_product_search_no_match_returns_empty():
    hits = product_search("zxqv unicorn moon-rocks")
    assert hits == []


def test_product_search_handler_shape():
    out = run_tool("product_search", {"query": "headphones", "limit": 3})
    assert "hits" in out
    assert len(out["hits"]) <= 3
    for h in out["hits"]:
        assert {"product_id", "name", "price", "score"} <= set(h.keys())


def test_web_fetch_mock_known_url():
    result = web_fetch_mock("https://example-shop.test/p/sony-wh-1000xm5")
    assert result.matched_known_pattern
    assert "Sony" in result.title
    assert "399" in result.excerpt


def test_web_fetch_mock_unknown_url():
    result = web_fetch_mock("https://other-store.test/some-item")
    assert not result.matched_known_pattern


def test_web_fetch_mock_unknown_slug_on_known_host():
    result = web_fetch_mock("https://example-shop.test/p/never-existed")
    assert not result.matched_known_pattern


def test_quality_check_passes_on_valid_draft():
    draft = _good_draft()
    result = quality_check(draft, known_prices=[399.0])
    assert result.passed, f"unexpected issues: {result.issues}"
    assert not result.errors()


def test_quality_check_catches_missing_field():
    draft = _good_draft()
    del draft["pros"]
    result = quality_check(draft, known_prices=[399.0])
    assert not result.passed
    assert any(i.code == "missing_field" for i in result.issues)


def test_quality_check_catches_short_summary():
    draft = _good_draft()
    draft["summary"] = "too short"
    result = quality_check(draft, known_prices=[399.0])
    assert not result.passed
    assert any(i.code == "summary_too_short" for i in result.issues)


def test_quality_check_catches_hallucinated_price():
    draft = _good_draft()
    draft["price_note"] = "Listed at $1234.56 retail"
    result = quality_check(draft, known_prices=[399.0])
    assert not result.passed
    assert any(i.code == "hallucinated_price" for i in result.issues)


def test_quality_check_accepts_real_price_with_dollar_sign():
    draft = _good_draft()
    draft["price_note"] = "$399 at major retailers"
    result = quality_check(draft, known_prices=[399.0])
    assert result.passed


def test_tool_specs_well_formed():
    for spec in (PRODUCT_SEARCH, WEB_FETCH, QUALITY_CHECK):
        assert spec.name and spec.description
        assert spec.input_schema["type"] == "object"
        assert "properties" in spec.input_schema
        # required fields must reference real properties
        for field in spec.input_schema.get("required", []):
            assert field in spec.input_schema["properties"]


def _good_draft() -> dict:
    return {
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
            {"product_id": "p-003", "name": "Bose QuietComfort 45", "price": 329.0, "notable": "lighter fit"},
        ],
        "price_note": "Listed at $399 USD on the catalog",
        "confidence": "high",
    }
