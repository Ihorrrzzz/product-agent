import { InMemoryCatalogRepository } from '../../src/catalog/repository';
import { makeProductSearchTool } from '../../src/tools/productSearch';
import { SAMPLE_PRODUCTS } from '../helpers/fixtures';

const repo = new InMemoryCatalogRepository(SAMPLE_PRODUCTS);
const tool = makeProductSearchTool(repo);

describe('productSearch tool', () => {
  it('finds ANC headphones for a relevant query', async () => {
    const out = await tool.handler({ query: 'noise cancelling headphones' });
    const hits = out.hits as Array<{ brand: string }>;
    expect(hits.length).toBeGreaterThan(0);
    const brands = new Set(hits.slice(0, 3).map((h) => h.brand));
    expect([...brands].some((b) => ['Sony', 'Bose', 'Apple'].includes(b))).toBe(true);
  });

  it('returns empty hits when nothing matches', async () => {
    const out = await tool.handler({ query: 'zxqv unicorn moon-rocks' });
    expect(out.hits).toEqual([]);
    expect(out.total).toBe(0);
  });

  it('respects a category filter', async () => {
    const out = await tool.handler({ query: 'recovery', category: 'fitness' });
    const hits = out.hits as Array<{ category: string }>;
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.category === 'fitness')).toBe(true);
  });

  it('respects limit', async () => {
    const out = await tool.handler({ query: 'headphones', limit: 2 });
    expect((out.hits as unknown[]).length).toBeLessThanOrEqual(2);
  });

  it('shapes each hit with the expected fields', async () => {
    const out = await tool.handler({ query: 'headphones' });
    const hits = out.hits as Array<Record<string, unknown>>;
    for (const h of hits) {
      expect(h).toEqual(
        expect.objectContaining({
          product_id: expect.any(String),
          name: expect.any(String),
          brand: expect.any(String),
          price: expect.any(Number),
          score: expect.any(Number),
        }),
      );
    }
  });
});
