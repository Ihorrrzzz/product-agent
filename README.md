# product-agent

An AI agent that drafts product recommendations for a social shopping
platform. You feed it a product category, a keyword, or a URL from the
catalog, and it returns a structured recommendation that an editor can
publish or revise.

## 1. Problem statement

Social shopping platforms live or die by good product picks. The way it
usually works in practice: an editor or community manager spends 20-40
minutes per recommendation cross-checking specs, reading reviews, and
comparing competitors. The output is one paragraph + a pro/con list.

Most of that 20 minutes is mechanical: which products in the catalog
match this category, what is each one priced at, what does the page
actually say. That part is a great fit for an agent. Final voice and
final approval still belong to a human.

This project is the agent half of that workflow. It produces a draft
that is correct on the facts and shaped like the platform's editorial
template, so the editor can spend their time on judgment instead of
typing prices into a doc.

## 2. What the agent does

In scope:
- Take a product category (e.g. "noise cancelling headphones"), a
  keyword, or a catalog URL.
- Search the local product knowledge base, optionally fetch a specific
  product page (mock), and pull together a research summary.
- Produce a structured `Recommendation` object with headline, summary,
  pros/cons, best-for personas, competitor refs, price note, and a
  confidence label.
- Validate the draft against editorial rules and refine once if it
  fails.
- Log every step, tool call, and decision as JSON-line events.

Out of scope:
- Posting to the live site. The agent stops at "draft + structured
  output". Publishing is a human action.
- Real web crawling. `web_fetch_mock` is intentionally mocked so the
  test assignment is reproducible offline.
- Multi-product comparison articles. The agent picks one target product
  and lists competitors as references, not full comparisons.
- Personalization based on user history. Out of scope for v0.

## 3. Business cases covered

1. **Category brief.** Editor gets assigned "best ANC headphones for
   office work". They run `python main.py "noise cancelling headphones
   for office use"` and get a draft they can edit in 5 minutes instead
   of 30.
2. **Single-product write-up.** Vendor sends a URL of a product they
   want featured. Agent fetches it, surfaces 2-3 competitors from the
   catalog, and drafts the comparison.
3. **Affiliate refresh.** Quarterly, every published recommendation
   gets re-run to refresh prices and competitor lists. Quality check
   surfaces any items where the price changed too much.
4. **Long-tail coverage.** Categories that don't get enough editor time
   (drinkware, fleece jackets) at least get a passable first draft, so
   the catalog doesn't have empty landing pages.
5. **Newsletter blurbs.** The structured output (headline + 2-sentence
   summary + price) feeds straight into a newsletter template without
   re-editing.

## 4. Architecture overview

```
                +---------------------------+
   user input ->|       parse_input         |
                +-------------+-------------+
                              |
                       (refused?)----yes-->  refusal result
                              |no
                              v
                +---------------------------+        +-------------------+
                |   research stage (loop)   |<------>|  product_search   |
                |   model + tool calls      |<------>|  web_fetch_mock   |
                +-------------+-------------+        +-------------------+
                              |
                              | research summary + known prices
                              v
                +---------------------------+
                |   draft stage (model)     |  -> JSON Recommendation
                +-------------+-------------+
                              |
                              v
                +---------------------------+
                |   quality_check (rules)   |
                +-------------+-------------+
                       |             |
                   passed        failed -> refine once -> recheck
                       |             |
                       v             v
                +---------------------------+
                |       AgentResult         |
                |  (recommendation + log)   |
                +---------------------------+
```

Files:
- `agent/orchestrator.py` — pipeline + retries with exponential backoff.
- `agent/tools.py` — `product_search`, `web_fetch_mock`, `quality_check`.
- `agent/models.py` — Pydantic models for input, draft, output, logs.
- `agent/prompts.py` — system prompts for research, draft, refine.
- `agent/logger.py` — JSON-line logger keyed by `run_id`.
- `data/products.json` — 18-entry catalog.
- `main.py` — CLI entry point.

## 5. Setup

Requires Python 3.11+.

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# put a real key in .env:
# OPENAI_API_KEY=sk-...
```

Then:

```bash
python main.py "noise cancelling headphones for office use"
```

Optional env vars:
- `AGENT_MODEL` — override the OpenAI model (default `gpt-4o-mini`).
- `AGENT_MAX_RESEARCH_STEPS` — cap on tool-use turns during research (default `6`).
- `AGENT_LOG_LEVEL` — log level for the JSON logger (default `INFO`).

## 6. How to test / verify

Unit tests don't need an API key — the orchestrator test fakes the
OpenAI client.

```bash
pytest -q
```

What's covered:
- `tests/test_tools.py` — every tool, plus the input schema shape.
- `tests/test_orchestrator.py` — input parsing, JSON extraction
  edge cases, an end-to-end happy path with a faked client, and a
  refine-on-bad-draft path.

Manual scenarios I've used:

| Input | What should happen |
| --- | --- |
| `"noise cancelling headphones for office use"` | Multi-step research, Sony/Bose/Apple surface, draft passes quality check first try. |
| `"https://example-shop.test/p/sony-wh-1000xm5"` | Agent fetches the URL first, then searches for similar items. |
| `"  "` | Refused, never hits the model. |
| `"asdfasdf"` | Refused as gibberish, never hits the model. |
| `"recovery"` | Treated as a single-word category, finds Theragun + Hypervolt. |

## 7. Example inputs and outputs

### Example A — keyword query

Input:
```
python main.py "noise cancelling headphones for office use"
```

Trimmed JSON output (`--json-only`):
```json
{
  "input": {"raw": "noise cancelling headphones for office use", "kind": "keyword", "value": "noise cancelling headphones for office use"},
  "recommendation": {
    "headline": "Sony WH-1000XM5: the office-focus pick",
    "target_product_id": "p-001",
    "target_product_name": "Sony WH-1000XM5",
    "category": "audio",
    "summary": "The Sony WH-1000XM5 deliver the strongest active noise cancellation in the catalog, with 30 hours of battery and reliable multipoint Bluetooth — a fit for open-plan offices and travel days.",
    "pros": ["class-leading ANC", "30-hour battery", "multipoint pairing"],
    "cons": ["case is bulkier than competitors"],
    "best_for": ["open-plan offices", "frequent travelers"],
    "competitors": [
      {"product_id": "p-003", "name": "Bose QuietComfort 45", "price": 329.0, "notable": "lighter fit, similar ANC"},
      {"product_id": "p-002", "name": "Apple AirPods Pro 2", "price": 249.0, "notable": "earbud form factor"}
    ],
    "price_note": "Listed at $399 USD on the catalog",
    "confidence": "high"
  },
  "quality": {"passed": true, "issues": []},
  "tool_calls": [
    {"tool": "product_search", "input": {"query": "noise cancelling headphones", "category": "audio"}, "output_summary": "5 hits: Sony WH-1000XM5, Apple AirPods Pro 2, Bose QuietComfort 45", "duration_ms": 2},
    {"tool": "web_fetch_mock", "input": {"url": "https://example-shop.test/p/sony-wh-1000xm5"}, "output_summary": "Sony WH-1000XM5 — Sony (244 chars)", "duration_ms": 1}
  ]
}
```

### Example B — URL input

Input:
```
python main.py "https://example-shop.test/p/theragun-pro"
```

Output highlights:
- `input.kind == "url"`
- First tool call is `web_fetch_mock` on the submitted URL.
- Follow-up call is `product_search` for `"recovery"` to find the
  Hypervolt 2 as a competitor.
- `recommendation.competitors` includes Hypervolt 2 at $299.

## 8. Trade-offs and limitations

1. **`web_fetch_mock` is a mock.** It only resolves URLs from the
   `example-shop.test` host. Wiring up a real fetcher means adding
   robots.txt respect, content extraction (Readability or similar),
   caching, and rate limiting. None of that is hard, but it's not in
   scope here.
2. **The catalog is tiny.** 18 products is enough to demo ranking and
   competitor selection. Real catalogs are 5-7 orders of magnitude
   bigger and you'd want a vector index plus structured filters, not a
   token-overlap scorer.
3. **Quality check is rule-based, not editorial.** It catches missing
   fields, short summaries, and hallucinated prices. It doesn't catch
   "the summary is bland", "the headline is clickbait", or "this
   product is wrong for the persona". Those still need a human.
4. **Single-target output only.** The schema assumes one target
   product. Comparison articles ("Top 5 ANC headphones") would need a
   different output shape and a different prompt template.

## 9. Next steps for production

- Replace `web_fetch_mock` with a real fetcher (httpx + readability +
  cache). Honor robots.txt, set a reasonable User-Agent, cap content
  size.
- Replace the keyword scorer with hybrid retrieval: BM25 over name +
  description, vector over the long-form copy, structured filters for
  category/price/rating.
- Move the prompts into versioned files and run an offline eval set on
  every prompt change. Track quality-check pass rate, hallucinated
  price rate, and editor edit distance.
- Wrap the orchestrator behind a job queue (Celery / RQ) so a refresh
  job over 10k items doesn't block the CLI.
- Add observability beyond the JSON logger: structured traces (OTel),
  per-stage latency dashboards, cost-per-recommendation tracking.
- Move secrets to a real secret store. The `.env` file is fine for the
  test assignment, not for prod.

## 10. Real-world usage

**Is this in production?** No. This is an interview-scope prototype.
The interesting questions about production aren't about the agent loop
- they're about the data, the editorial workflow, and the eval harness,
none of which are here.

Who could plausibly use something like this once it's productionized:

- **Smaller affiliate-content sites** (think a niche review blog with a
  catalog of a few thousand SKUs). They already do this work manually
  and have a thin team. The bar for "useful" is low: get an editor 70%
  of the way to a publishable draft. Productionizing means a real
  fetcher, a real catalog index, an eval set drawn from past published
  pieces, and a human-in-the-loop UI.
- **Marketplace seller tools** (Etsy/Amazon-style). Sellers writing
  listings benefit from competitor-aware drafts. Productionizing here
  means tighter integration with the product taxonomy, brand-safety
  filters, and cost controls — listings are high-volume and low-margin.
- **Internal merch teams at consumer brands** drafting comparison
  pages, gift guides, and category landing pages. Productionizing means
  brand-voice prompts, legal/claims review, and asset-pipeline hooks
  (image alts, schema.org markup).

The common productionization checklist for any of these:
real retrieval over a real catalog, a real fetcher with caching and
respect for robots.txt, an offline eval set with regression tests on
prompt changes, cost monitoring, a human review UI, prompt and model
versioning, and a clear rollback plan when the model gets swapped.
