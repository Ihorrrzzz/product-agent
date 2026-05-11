import { Orchestrator } from '../../src/agent/orchestrator';
import { InMemoryCatalogRepository } from '../../src/catalog/repository';
import { buildToolRegistry } from '../../src/tools';
import { FakeLLM } from '../helpers/fakeLLM';
import { SAMPLE_PRODUCTS, goodDraft } from '../helpers/fixtures';

function setup() {
  const catalog = new InMemoryCatalogRepository(SAMPLE_PRODUCTS);
  const tools = buildToolRegistry(catalog);
  const llm = new FakeLLM();
  const orchestrator = new Orchestrator({ llm, tools, model: 'fake-model' });
  return { catalog, tools, llm, orchestrator };
}

describe('Orchestrator', () => {
  it('runs the happy path: research, draft, quality-pass', async () => {
    const { llm, orchestrator } = setup();
    llm
      .enqueueToolCalls([
        {
          id: 'tu_1',
          name: 'product_search',
          arguments: { query: 'noise cancelling headphones', category: 'audio', limit: 3 },
        },
      ])
      .enqueueToolCalls([
        {
          id: 'tu_2',
          name: 'web_fetch_mock',
          arguments: { url: 'https://example-shop.test/p/sony-wh-1000xm5' },
        },
      ])
      .enqueueText(
        'Top candidates: Sony WH-1000XM5 ($399), Bose QC45 ($329). Sony has the strongest ANC.',
      )
      .enqueueText(JSON.stringify(goodDraft()));

    const result = await orchestrator.run('noise cancelling headphones for office');
    expect(result.refused).toBe(false);
    expect(result.recommendation).not.toBeNull();
    expect(result.recommendation?.target_product_id).toBe('p-001');
    expect(result.quality?.passed).toBe(true);
    expect(result.tool_calls.map((c) => c.tool)).toEqual(['product_search', 'web_fetch_mock']);
    expect(llm.seen.length).toBe(4);
  });

  it('refines a bad draft once and passes the recheck', async () => {
    const { llm, orchestrator } = setup();

    llm
      .enqueueToolCalls([
        {
          id: 'tu_1',
          name: 'product_search',
          arguments: { query: 'anc headphones', category: 'audio' },
        },
      ])
      .enqueueText('Sony WH-1000XM5 priced at $399 with 30 hour battery and ANC.');

    const bad = goodDraft();
    bad.summary = 'Too short.';
    bad.pros = ['only one'];
    llm.enqueueText(JSON.stringify(bad)).enqueueText(JSON.stringify(goodDraft()));

    const result = await orchestrator.run('anc headphones');
    expect(result.quality?.passed).toBe(true);
    expect(llm.seen.length).toBe(4);
    expect(result.tool_calls.some((c) => c.tool === 'product_search')).toBe(true);
  });

  it('refuses empty input without calling the model', async () => {
    const { llm, orchestrator } = setup();
    const result = await orchestrator.run('');
    expect(result.refused).toBe(true);
    expect(result.refusal_reason).toMatch(/empty/);
    expect(llm.seen.length).toBe(0);
  });

  it('refuses gibberish input without calling the model', async () => {
    const { llm, orchestrator } = setup();
    const result = await orchestrator.run('aaaaaaa');
    expect(result.refused).toBe(true);
    expect(llm.seen.length).toBe(0);
  });

  it('returns no recommendation if the model output cannot be coerced', async () => {
    const { llm, orchestrator } = setup();
    llm
      .enqueueText('Sony WH-1000XM5 priced at $399.')
      .enqueueText(JSON.stringify({ headline: 'oops' }))
      .enqueueText(JSON.stringify({ headline: 'still bad' }));

    const result = await orchestrator.run('noise cancelling headphones');
    expect(result.recommendation).toBeNull();
    expect(result.quality?.passed).toBe(false);
  });
});
