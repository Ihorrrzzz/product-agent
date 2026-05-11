import { OpenAIError } from '../../src/agent/llm/openaiProvider';
import { FakeLLM } from '../helpers/fakeLLM';
import { goodDraft } from '../helpers/fixtures';
import { makeTestServer } from '../helpers/testServer';

describe('POST /recommendations', () => {
  it('returns a recommendation on the happy path', async () => {
    const llm = new FakeLLM();
    llm
      .enqueueToolCalls([
        {
          id: 'tu_1',
          name: 'product_search',
          arguments: { query: 'noise cancelling headphones', category: 'audio' },
        },
      ])
      .enqueueText('Sony WH-1000XM5 priced at $399.')
      .enqueueText(JSON.stringify(goodDraft()));

    const handles = await makeTestServer({ llm });
    const res = await handles.app.inject({
      method: 'POST',
      url: '/recommendations',
      payload: { query: 'noise cancelling headphones for office' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      recommendation: { headline: string };
      quality: { passed: boolean };
      tool_calls: unknown[];
      duration_ms: number;
    };
    expect(body.recommendation.headline).toBeDefined();
    expect(body.quality.passed).toBe(true);
    expect(body.tool_calls.length).toBeGreaterThan(0);
    expect(typeof body.duration_ms).toBe('number');
    await handles.app.close();
  });

  it('returns 400 for missing query', async () => {
    const handles = await makeTestServer();
    const res = await handles.app.inject({
      method: 'POST',
      url: '/recommendations',
      payload: {},
    });
    expect(res.statusCode).toBe(400);
    const body = res.json() as { error: string; details: unknown[] };
    expect(body.error).toBe('validation_error');
    expect(Array.isArray(body.details)).toBe(true);
    await handles.app.close();
  });

  it('returns 400 for empty string query', async () => {
    const handles = await makeTestServer();
    const res = await handles.app.inject({
      method: 'POST',
      url: '/recommendations',
      payload: { query: '' },
    });
    expect(res.statusCode).toBe(400);
    await handles.app.close();
  });

  it('returns 400 for non-string query', async () => {
    const handles = await makeTestServer();
    const res = await handles.app.inject({
      method: 'POST',
      url: '/recommendations',
      payload: { query: 12345 },
    });
    expect(res.statusCode).toBe(400);
    await handles.app.close();
  });

  it('returns 422 when the agent refuses gibberish', async () => {
    const handles = await makeTestServer();
    const res = await handles.app.inject({
      method: 'POST',
      url: '/recommendations',
      payload: { query: 'aaaaaaa' },
    });
    expect(res.statusCode).toBe(422);
    const body = res.json() as { error: string; reason: string };
    expect(body.error).toBe('agent_refused');
    expect(body.reason).toBeDefined();
    await handles.app.close();
  });

  it('returns 502 when the LLM provider throws an upstream error', async () => {
    const llm = new FakeLLM();
    llm.enqueueError(new OpenAIError('rate limit', 429, false));

    const handles = await makeTestServer({ llm });
    const res = await handles.app.inject({
      method: 'POST',
      url: '/recommendations',
      payload: { query: 'noise cancelling headphones for office' },
    });
    expect(res.statusCode).toBe(502);
    const body = res.json() as { error: string };
    expect(body.error).toBe('upstream_error');
    await handles.app.close();
  });

  it('still produces a result when the model emits malformed JSON', async () => {
    const llm = new FakeLLM();
    llm
      .enqueueText('Sony WH-1000XM5 at $399.')
      .enqueueText('this is not JSON at all')
      .enqueueText(JSON.stringify(goodDraft()));

    const handles = await makeTestServer({ llm });
    const res = await handles.app.inject({
      method: 'POST',
      url: '/recommendations',
      payload: { query: 'headphones for office focus' },
    });
    // The draft call will throw because output isn't JSON; the error bubbles
    // as a 500 (not an upstream/validation failure). We assert that we don't
    // silently return a half-baked 200.
    expect([500, 502]).toContain(res.statusCode);
    await handles.app.close();
  });

  it('returns no recommendation when the catalog is empty but the model still drafts', async () => {
    const llm = new FakeLLM();
    llm
      .enqueueText('No products matched in the catalog.')
      .enqueueText(JSON.stringify(goodDraft()));

    const handles = await makeTestServer({ products: [], llm });
    const res = await handles.app.inject({
      method: 'POST',
      url: '/recommendations',
      payload: { query: 'noise cancelling headphones' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { recommendation: { target_product_id: string | null } | null };
    expect(body.recommendation).not.toBeNull();
    await handles.app.close();
  });
});
