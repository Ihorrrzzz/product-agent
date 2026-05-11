> ⚠️ Submitted as a test assignment. All rights reserved — see LICENSE.

# product-agent

An AI agent that drafts product recommendations for a social shopping
platform, exposed as a small Fastify + TypeScript HTTP API. You feed it a
product category, a keyword, or a URL from the catalog, and it returns a
structured recommendation that an editor can publish or revise.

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
- Log every step, tool call, and decision as JSON events.

Out of scope:

- Posting to the live site. The agent stops at "draft + structured
  output". Publishing is a human action.
- Real web crawling. `web_fetch_mock` is intentionally mocked so the
  project is reproducible offline.
- Multi-product comparison articles. The agent picks one target product
  and lists competitors as references, not full comparisons.
- Personalization based on user history. Out of scope for v0.

## 3. Business cases covered

1. **Category brief.** Editor gets assigned "best ANC headphones for
   office work". They POST that query and get a draft they can edit in
   5 minutes instead of 30.
2. **Single-product write-up.** Vendor sends a URL of a product they
   want featured. Agent fetches it, surfaces 2-3 competitors from the
   catalog, and drafts the comparison.
3. **Affiliate refresh.** Quarterly, every published recommendation
   gets re-run to refresh prices and competitor lists. The quality
   check surfaces any items where the price changed too much.
4. **Long-tail coverage.** Categories that don't get enough editor time
   at least get a passable first draft, so the catalog doesn't have
   empty landing pages.
5. **Newsletter blurbs.** The structured output (headline + 2-sentence
   summary + price) feeds straight into a newsletter template without
   re-editing.

## 4. Architecture overview

```
                +---------------------------+
   POST /recs ->|       parse_input         |
                +-------------+-------------+
                              |
                       (refused?)----yes--> 422 agent_refused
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
                |   200 AgentResult         |
                |  (recommendation + log)   |
                +---------------------------+
```

Layered structure (production-shaped):

```
src/
  api/                 # HTTP layer (Fastify): routes, middleware, DTOs
    routes/            # health, recommendations, products
    middleware/        # error handler, request logger
    dtos/              # Zod schemas for request/response shapes
    server.ts          # composition root for the HTTP server
  agent/               # planning + tool-using agent (no Fastify imports)
    orchestrator.ts    # multi-step research -> draft -> quality -> refine
    parser.ts          # input parsing + JSON-from-LLM extraction
    prompts.ts         # system prompts per stage (versionable)
    retry.ts           # exponential backoff for retryable LLM errors
    llm/openaiProvider.ts  # OpenAIProvider implements LLMProvider
    types.ts           # LLMProvider, LLMMessage, Recommendation, etc.
  tools/               # agent tools — pure functions over the catalog
    productSearch.ts
    webFetchMock.ts
    qualityCheck.ts
    types.ts
    index.ts           # buildToolRegistry(catalog)
  catalog/             # data layer
    types.ts           # Product schema (Zod), CatalogRepository interface
    repository.ts      # JsonFileCatalogRepository, InMemoryCatalogRepository
  config/env.ts        # Zod-validated environment config
  logger.ts            # structured logger (pino)
  index.ts             # process entry point: wires everything together
data/
  products.json        # 32-product fixture across audio, wearables,
                       # computing, home, fitness
tests/
  unit/                # parser, productSearch, qualityCheck, orchestrator
  integration/         # health, products, recommendations (Fastify inject)
  helpers/             # FakeLLM + product fixtures
```

Key design choices:

- The orchestrator depends on the `LLMProvider` interface, not on the
  OpenAI SDK. The `OpenAIProvider` is the only file that imports the
  `openai` package. Swapping in a different model vendor (or a mock for
  tests) does not touch agent logic.
- Tools take a `CatalogRepository`, not a file path. The same tool
  works against a JSON fixture, a future Postgres-backed repo, or an
  in-memory repo for tests.
- Request validation lives at the API boundary (`dtos/`). The agent
  itself trusts that its inputs are well-formed and focuses on the
  business logic.
- Errors are mapped to specific status codes by a single error handler:
  400 for validation, 422 for agent refusals, 502 for upstream LLM
  failures, 500 for everything else.

## 5. Setup

Requires Node.js 20+.

```bash
npm install
cp .env.example .env
# put a real key in .env when you're ready to hit OpenAI:
# OPENAI_API_KEY=sk-...
```

Scripts:

| Command | What it does |
| --- | --- |
| `npm run dev` | Run the server with hot reload (via `tsx`). |
| `npm run build` | Compile TypeScript to `dist/`. |
| `npm start` | Run the compiled server (`node dist/src/index.js`). |
| `npm test` | Run all unit + integration tests with Jest. |
| `npm run test:coverage` | Same with a coverage report. |
| `npm run lint` | ESLint over `src` and `tests`. |
| `npm run format` | Prettier over `src` and `tests`. |

Default port is `3000`. Override via `PORT` and `HOST` in `.env`.

## 6. API

### `GET /health`

```json
{
  "status": "ok",
  "model": "gpt-4o-mini",
  "catalog_size": 32,
  "uptime_ms": 18432
}
```

### `GET /products/search`

Query params: `q`, `category`, `limit` (1-50, default 10), `page`
(default 1), `sort` (`relevance` | `price` | `rating` | `name`),
`order` (`asc` | `desc`).

```bash
curl 'http://localhost:3000/products/search?q=noise%20cancelling&category=audio&limit=3'
```

```json
{
  "hits": [
    {
      "product": {
        "id": "p-001",
        "name": "Sony WH-1000XM5",
        "brand": "Sony",
        "category": "audio",
        "price": 399.0,
        "rating": 4.6,
        "features": ["active-noise-cancellation", "30h-battery", "..."]
      },
      "score": 5.46
    }
  ],
  "total": 4,
  "page": 1,
  "limit": 3,
  "query": { "q": "noise cancelling", "category": "audio", "sort": "relevance", "order": "desc" }
}
```

Invalid query params return 400:

```json
{
  "error": "validation_error",
  "details": [{ "path": "sort", "message": "Invalid enum value..." }]
}
```

### `POST /recommendations`

Body: `{ "query": string }`.

```bash
curl -X POST http://localhost:3000/recommendations \
  -H 'content-type: application/json' \
  -d '{"query": "noise cancelling headphones for office use"}'
```

200 response (truncated):

```json
{
  "recommendation": {
    "headline": "Sony WH-1000XM5: best-in-class ANC for office focus",
    "target_product_id": "p-001",
    "target_product_name": "Sony WH-1000XM5",
    "category": "audio",
    "summary": "The Sony WH-1000XM5 deliver the strongest active noise cancellation in the catalog...",
    "pros": ["class-leading ANC", "30-hour battery", "multipoint pairing"],
    "cons": ["case is bulkier than competitors"],
    "best_for": ["open-plan offices", "frequent travelers"],
    "competitors": [
      { "product_id": "p-003", "name": "Bose QuietComfort 45", "price": 329.0, "notable": "lighter fit" }
    ],
    "price_note": "Listed at $399 USD on the catalog",
    "confidence": "high"
  },
  "quality": { "passed": true, "issues": [] },
  "tool_calls": [
    { "tool": "product_search", "input": { "...": "..." }, "output_summary": "4 hits: Sony, Bose, Apple", "duration_ms": 2 }
  ],
  "duration_ms": 7432
}
```

Status codes:

- `200` — recommendation produced (quality may or may not have passed).
- `400` — request body failed validation (missing/wrong-type `query`).
- `422` — agent refused: empty string, too short, gibberish.
- `502` — upstream LLM error (rate limit, 5xx, network).
- `500` — anything else (the error handler logs the stack).

## 7. How to test / verify

```bash
npm test                 # all tests
npm run test:coverage    # with coverage report in coverage/
```

What's covered:

- **Unit:** `parser` (URL/keyword/category/gibberish/JSON extraction),
  `productSearch` (relevance, category filter, limit, hit shape),
  `qualityCheck` (every rule path), and `orchestrator` (happy path,
  refine-on-bad-draft, refusal, malformed model output) — all with a
  `FakeLLM` so they run offline.
- **Integration:** `/health`, `/products/search` (happy path, no-match,
  pagination, invalid params, empty catalog), and `/recommendations`
  (happy path, validation failures, agent refusal, upstream error,
  malformed model output, empty catalog).

Manual scenarios:

| Input | What should happen |
| --- | --- |
| `POST /recommendations { "query": "noise cancelling headphones for office use" }` | Multi-step research, Sony/Bose surface, draft passes quality check first try. |
| `POST /recommendations { "query": "https://example-shop.test/p/sony-wh-1000xm5" }` | Agent fetches the URL first, then searches for similar items. |
| `POST /recommendations { "query": "  " }` | 422, never hits the model. |
| `POST /recommendations { "query": "asdfasdf" }` | 422, never hits the model. |
| `POST /recommendations { "foo": "bar" }` | 400, `validation_error`. |
| `GET /products/search?q=recovery&category=fitness` | Theragun + Hypervolt + Bowflex surface. |
| `GET /products/search?sort=junk` | 400, `validation_error`. |

## 8. Trade-offs and limitations

1. **`web_fetch_mock` is a mock.** It only resolves URLs from the
   `example-shop.test` host. A real fetcher means adding robots.txt
   respect, content extraction (Readability or similar), caching, and
   rate limiting.
2. **The catalog is a 32-row JSON file.** Real catalogs are 5-7 orders
   of magnitude bigger and you'd want a vector index plus structured
   filters, not a token-overlap scorer. The `CatalogRepository`
   interface is the seam to plug that in.
3. **Quality check is rule-based, not editorial.** It catches missing
   fields, short summaries, and hallucinated prices. It doesn't catch
   "the summary is bland", "the headline is clickbait", or "this
   product is wrong for the persona". Those still need a human.
4. **Single-target output only.** The schema assumes one target
   product. Comparison articles ("Top 5 ANC headphones") would need a
   different output shape and a different prompt template.
5. **No auth, no rate limiting.** The API is intentionally minimal —
   adding `@fastify/rate-limit` and an auth plugin is the obvious next
   layer once it's deployed anywhere shared.

## 9. Next steps for production

- Replace `web_fetch_mock` with a real fetcher (undici/got + a
  readability extractor + cache). Honor robots.txt, set a reasonable
  User-Agent, cap content size.
- Replace the keyword scorer with hybrid retrieval: BM25 over name +
  description, vector embeddings over the long-form copy, structured
  filters for category/price/rating.
- Move the prompts into versioned files and run an offline eval set on
  every prompt change. Track quality-check pass rate, hallucinated
  price rate, and editor edit distance.
- Wrap the orchestrator behind a job queue (BullMQ) so a refresh job
  over 10k items doesn't tie up the HTTP server.
- Add observability beyond `pino`: OpenTelemetry traces, per-stage
  latency dashboards, cost-per-recommendation tracking.
- Auth + rate limiting + per-tenant quotas at the API boundary.
- Move secrets to a real secret store. `.env` is fine for local, not
  for prod.

## 10. Real-world usage

**Is this in production?** No. This is an interview-scope prototype.
The interesting questions about production aren't about the agent loop
— they're about the data, the editorial workflow, and the eval harness,
none of which are here.

Who could plausibly use something like this once it's productionized:

- **Smaller affiliate-content sites** (a niche review blog with a few
  thousand SKUs). They already do this work manually and have a thin
  team. The bar for "useful" is low: get an editor 70% of the way to a
  publishable draft. Productionizing means a real fetcher, a real
  catalog index, an eval set drawn from past published pieces, and a
  human-in-the-loop UI.
- **Marketplace seller tools** (Etsy/Amazon-style). Sellers writing
  listings benefit from competitor-aware drafts. Productionizing here
  means tighter integration with the product taxonomy, brand-safety
  filters, and cost controls — listings are high-volume and low-margin.
- **Internal merch teams at consumer brands** drafting comparison
  pages, gift guides, and category landing pages. Productionizing means
  brand-voice prompts, legal/claims review, and asset-pipeline hooks
  (image alts, schema.org markup).

The common productionization checklist for any of these: real retrieval
over a real catalog, a real fetcher with caching and respect for
robots.txt, an offline eval set with regression tests on prompt
changes, cost monitoring, a human review UI, prompt and model
versioning, and a clear rollback plan when the model gets swapped.
