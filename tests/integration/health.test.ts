import { makeTestServer, TestServerHandles } from '../helpers/testServer';

describe('GET /health', () => {
  let handles: TestServerHandles;

  beforeAll(async () => {
    handles = await makeTestServer();
  });

  afterAll(async () => {
    await handles.app.close();
  });

  it('returns status, model, catalog size, and uptime', async () => {
    const res = await handles.app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      status: string;
      model: string;
      catalog_size: number;
      uptime_ms: number;
    };
    expect(body.status).toBe('ok');
    expect(body.model).toBe('fake-model');
    expect(body.catalog_size).toBeGreaterThan(0);
    expect(body.uptime_ms).toBeGreaterThanOrEqual(0);
  });
});
