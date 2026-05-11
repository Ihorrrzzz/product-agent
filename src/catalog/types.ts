import { z } from 'zod';

export const ProductSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  brand: z.string().min(1),
  category: z.string().min(1),
  subcategory: z.string().optional(),
  price: z.number().nonnegative(),
  currency: z.string().default('USD'),
  rating: z.number().min(0).max(5).optional(),
  review_count: z.number().int().nonnegative().optional(),
  description: z.string().default(''),
  features: z.array(z.string()).default([]),
  url: z.string().url().optional(),
});

export type Product = z.infer<typeof ProductSchema>;

export const ProductSearchOptionsSchema = z.object({
  query: z.string().default(''),
  category: z.string().optional(),
  limit: z.number().int().positive().max(50).default(10),
  page: z.number().int().positive().default(1),
  sort: z.enum(['relevance', 'price', 'rating', 'name']).default('relevance'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

export type ProductSearchOptions = z.infer<typeof ProductSearchOptionsSchema>;

export interface SearchHit {
  product: Product;
  score: number;
}

export interface SearchResult {
  hits: SearchHit[];
  total: number;
  page: number;
  limit: number;
}

export interface CatalogRepository {
  loadAll(): Promise<Product[]>;
  size(): Promise<number>;
  search(options: ProductSearchOptions): Promise<SearchResult>;
}
