import { FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { Orchestrator } from '../../agent/orchestrator';
import { RecommendationRequestSchema } from '../dtos/recommendation.dto';
import { AgentRefusal, ValidationFailure } from '../middleware/errorHandler';

export interface RecommendationsDeps {
  orchestrator: Orchestrator;
}

export async function registerRecommendationRoutes(
  app: FastifyInstance,
  deps: RecommendationsDeps,
): Promise<void> {
  app.post('/recommendations', async (req) => {
    let body: ReturnType<typeof RecommendationRequestSchema.parse>;
    try {
      body = RecommendationRequestSchema.parse(req.body);
    } catch (err) {
      if (err instanceof ZodError) {
        throw new ValidationFailure(
          err.issues.map((i) => ({
            path: i.path.join('.') || '(root)',
            message: i.message,
          })),
        );
      }
      throw err;
    }

    const result = await deps.orchestrator.run(body.query);

    if (result.refused) {
      throw new AgentRefusal(result.refusal_reason ?? 'agent refused');
    }

    return {
      recommendation: result.recommendation,
      quality: result.quality,
      tool_calls: result.tool_calls,
      duration_ms: result.duration_ms,
    };
  });
}
