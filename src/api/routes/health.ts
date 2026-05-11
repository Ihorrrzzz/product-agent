import { FastifyInstance } from 'fastify';
import { CatalogRepository } from '../../catalog/types';

export interface HealthDeps {
  startTime: number;
  model: string;
  catalog: CatalogRepository;
}

export async function registerHealthRoute(
  app: FastifyInstance,
  deps: HealthDeps,
): Promise<void> {
  app.get('/health', async () => {
    const catalogSize = await deps.catalog.size().catch(() => -1);
    return {
      status: 'ok',
      model: deps.model,
      catalog_size: catalogSize,
      uptime_ms: Date.now() - deps.startTime,
    };
  });
}
