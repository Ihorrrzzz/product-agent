import { Orchestrator } from '../../src/agent/orchestrator';
import { buildServer } from '../../src/api/server';
import { CatalogRepository } from '../../src/catalog/types';
import { InMemoryCatalogRepository } from '../../src/catalog/repository';
import { buildToolRegistry } from '../../src/tools';
import { FakeLLM } from './fakeLLM';
import { SAMPLE_PRODUCTS } from './fixtures';

export interface TestServerHandles {
  app: Awaited<ReturnType<typeof buildServer>>;
  llm: FakeLLM;
  catalog: CatalogRepository;
}

export async function makeTestServer(
  opts: { products?: typeof SAMPLE_PRODUCTS; llm?: FakeLLM } = {},
): Promise<TestServerHandles> {
  const products = opts.products ?? SAMPLE_PRODUCTS;
  const catalog = new InMemoryCatalogRepository(products);
  const tools = buildToolRegistry(catalog);
  const llm = opts.llm ?? new FakeLLM();
  const orchestrator = new Orchestrator({ llm, tools, model: 'fake-model' });
  const app = await buildServer({
    catalog,
    orchestrator,
    model: 'fake-model',
    startTime: Date.now(),
  });
  await app.ready();
  return { app, llm, catalog };
}
