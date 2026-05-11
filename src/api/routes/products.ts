import { FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { CatalogRepository } from '../../catalog/types';
import { ProductSearchQuerySchema } from '../dtos/recommendation.dto';
import { ValidationFailure } from '../middleware/errorHandler';

export interface ProductsDeps {
  catalog: CatalogRepository;
}

export async function registerProductRoutes(
  app: FastifyInstance,
  deps: ProductsDeps,
): Promise<void> {
  app.get('/products/search', async (req) => {
    let q: ReturnType<typeof ProductSearchQuerySchema.parse>;
    try {
      q = ProductSearchQuerySchema.parse(req.query);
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

    const result = await deps.catalog.search({
      query: q.q,
      category: q.category,
      limit: q.limit,
      page: q.page,
      sort: q.sort,
      order: q.order,
    });

    return {
      hits: result.hits.map((h) => ({
        product: h.product,
        score: h.score,
      })),
      total: result.total,
      page: result.page,
      limit: result.limit,
      query: { q: q.q, category: q.category ?? null, sort: q.sort, order: q.order },
    };
  });
}
