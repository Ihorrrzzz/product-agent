import { makeTestServer, TestServerHandles } from '../helpers/testServer';

describe('GET /products/search', () => {
  let handles: TestServerHandles;

  beforeAll(async () => {
    handles = await makeTestServer();
  });

  afterAll(async () => {
    await handles.app.close();
  });

  it('returns hits for a relevant query', async () => {
    const res = await handles.app.inject({
      method: 'GET',
      url: '/products/search?q=noise%20cancelling%20headphones&limit=3',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { hits: unknown[]; total: number };
    expect(body.hits.length).toBeGreaterThan(0);
    expect(body.total).toBeGreaterThan(0);
  });

  it('returns empty hits but 200 for no-match query', async () => {
    const res = await handles.app.inject({
      method: 'GET',
      url: '/products/search?q=zzqx-nothing-here',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { hits: unknown[]; total: number };
    expect(body.hits).toEqual([]);
    expect(body.total).toBe(0);
  });

  it('supports pagination', async () => {
    const page1 = await handles.app.inject({
      method: 'GET',
      url: '/products/search?q=&category=audio&limit=2&page=1',
    });
    const page2 = await handles.app.inject({
      method: 'GET',
      url: '/products/search?q=&category=audio&limit=2&page=2',
    });
    expect(page1.statusCode).toBe(200);
    expect(page2.statusCode).toBe(200);
    const b1 = page1.json() as { hits: Array<{ product: { id: string } }> };
    const b2 = page2.json() as { hits: Array<{ product: { id: string } }> };
    const ids1 = b1.hits.map((h) => h.product.id);
    const ids2 = b2.hits.map((h) => h.product.id);
    for (const id of ids1) expect(ids2).not.toContain(id);
  });

  it('rejects invalid sort with 400', async () => {
    const res = await handles.app.inject({
      method: 'GET',
      url: '/products/search?q=audio&sort=nonsense',
    });
    expect(res.statusCode).toBe(400);
    const body = res.json() as { error: string };
    expect(body.error).toBe('validation_error');
  });

  it('rejects limit > 50 with 400', async () => {
    const res = await handles.app.inject({
      method: 'GET',
      url: '/products/search?q=audio&limit=500',
    });
    expect(res.statusCode).toBe(400);
  });

  it('returns no hits when the catalog is empty', async () => {
    const empty = await makeTestServer({ products: [] });
    const res = await empty.app.inject({ method: 'GET', url: '/products/search?q=anything' });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { hits: unknown[] }).hits).toEqual([]);
    await empty.app.close();
  });
});
