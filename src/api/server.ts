import Fastify, { FastifyInstance } from 'fastify';
import { Orchestrator } from '../agent/orchestrator';
import { CatalogRepository } from '../catalog/types';
import { getEnv } from '../config/env';
import { errorHandler } from './middleware/errorHandler';
import { registerRequestLogger } from './middleware/requestLogger';
import { registerHealthRoute } from './routes/health';
import { registerProductRoutes } from './routes/products';
import { registerRecommendationRoutes } from './routes/recommendations';

export interface BuildServerOptions {
  catalog: CatalogRepository;
  orchestrator: Orchestrator;
  model: string;
  startTime?: number;
}

function resolveLogLevel(): string {
  try {
    return getEnv().LOG_LEVEL;
  } catch {
    return 'info';
  }
}

export async function buildServer(opts: BuildServerOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: resolveLogLevel() },
    disableRequestLogging: true,
    bodyLimit: 1024 * 64,
  });

  app.setErrorHandler(errorHandler);
  registerRequestLogger(app);

  await registerHealthRoute(app, {
    startTime: opts.startTime ?? Date.now(),
    model: opts.model,
    catalog: opts.catalog,
  });
  await registerProductRoutes(app, { catalog: opts.catalog });
  await registerRecommendationRoutes(app, { orchestrator: opts.orchestrator });

  return app;
}
