import { CatalogRepository } from '../catalog/types';
import { Tool, ToolArgs, ToolOutput } from './types';

export function makeProductSearchTool(repo: CatalogRepository): Tool {
  return {
    name: 'product_search',
    description:
      'Search the local product knowledge base. Returns matching products with ' +
      'name, brand, category, price, rating, and a relevance score. Use this first ' +
      'to discover candidate products by keyword or category.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: "Free-text query, e.g. 'noise cancelling headphones'.",
        },
        category: {
          type: 'string',
          description: "Optional category hint, e.g. 'audio'.",
        },
        limit: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
      },
      required: ['query'],
    },
    handler: async (args: ToolArgs): Promise<ToolOutput> => {
      const query = typeof args.query === 'string' ? args.query : '';
      const category = typeof args.category === 'string' ? args.category : undefined;
      const limit = typeof args.limit === 'number' ? args.limit : 5;

      const result = await repo.search({
        query,
        category,
        limit,
        page: 1,
        sort: 'relevance',
        order: 'desc',
      });

      return {
        hits: result.hits.map((h) => ({
          product_id: h.product.id,
          name: h.product.name,
          brand: h.product.brand,
          category: h.product.category,
          price: h.product.price,
          currency: h.product.currency,
          rating: h.product.rating ?? null,
          review_count: h.product.review_count ?? null,
          features: h.product.features,
          url: h.product.url ?? null,
          score: h.score,
        })),
        total: result.total,
      };
    },
  };
}
