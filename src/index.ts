import { Orchestrator } from './agent/orchestrator';
import { OpenAIProvider } from './agent/llm/openaiProvider';
import { JsonFileCatalogRepository, defaultCatalogPath } from './catalog/repository';
import { getEnv } from './config/env';
import { logger } from './logger';
import { buildServer } from './api/server';
import { buildToolRegistry } from './tools';

async function main(): Promise<void> {
  const env = getEnv();
  const catalogPath = env.CATALOG_PATH ?? defaultCatalogPath();
  const catalog = new JsonFileCatalogRepository(catalogPath);
  await catalog.loadAll();

  const llm = new OpenAIProvider(env.OPENAI_API_KEY);
  const tools = buildToolRegistry(catalog);
  const orchestrator = new Orchestrator({
    llm,
    tools,
    model: env.AGENT_MODEL,
    maxResearchSteps: env.AGENT_MAX_RESEARCH_STEPS,
  });

  const app = await buildServer({
    catalog,
    orchestrator,
    model: env.AGENT_MODEL,
    startTime: Date.now(),
  });

  try {
    await app.listen({ host: env.HOST, port: env.PORT });
    logger.info({ host: env.HOST, port: env.PORT }, 'server.listening');
  } catch (err) {
    logger.error({ err: (err as Error).message }, 'server.failed_to_start');
    process.exit(1);
  }
}

if (require.main === module) {
  main().catch((err) => {
    logger.error({ err: (err as Error).message }, 'startup.error');
    process.exit(1);
  });
}
