import { z } from 'zod';

export const RecommendationRequestSchema = z.object({
  query: z
    .string({ required_error: 'query is required', invalid_type_error: 'query must be a string' })
    .min(1, 'query must not be empty')
    .max(500, 'query must be 500 chars or fewer'),
});

export type RecommendationRequest = z.infer<typeof RecommendationRequestSchema>;

export const ProductSearchQuerySchema = z.object({
  q: z.string().max(500).optional().default(''),
  category: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
  page: z.coerce.number().int().min(1).optional().default(1),
  sort: z.enum(['relevance', 'price', 'rating', 'name']).optional().default('relevance'),
  order: z.enum(['asc', 'desc']).optional().default('desc'),
});

export type ProductSearchQuery = z.infer<typeof ProductSearchQuerySchema>;
