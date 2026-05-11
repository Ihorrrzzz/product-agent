import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
  CatalogRepository,
  Product,
  ProductSchema,
  ProductSearchOptions,
  SearchHit,
  SearchResult,
} from './types';

const TOKEN_RE = /[a-z0-9]+/g;

function tokens(text: string): Set<string> {
  return new Set(text.toLowerCase().match(TOKEN_RE) ?? []);
}

function haystack(p: Product): string {
  return [
    p.name,
    p.brand,
    p.category,
    p.subcategory ?? '',
    p.description,
    p.features.join(' '),
  ].join(' ');
}

function relevanceScore(p: Product, qTokens: Set<string>, category?: string): number {
  const docTokens = tokens(haystack(p));
  let overlap = 0;
  for (const t of qTokens) if (docTokens.has(t)) overlap += 1;

  const categoryMatch =
    !!category &&
    (p.category.toLowerCase() === category.toLowerCase() ||
      (p.subcategory ?? '').toLowerCase() === category.toLowerCase());

  if (overlap === 0 && !categoryMatch) return 0;

  let score = overlap;
  if (categoryMatch) score += 2;
  if (p.rating !== undefined) score += Math.min(p.rating / 10, 0.5);
  return Number(score.toFixed(2));
}

function comparator(sort: ProductSearchOptions['sort'], order: ProductSearchOptions['order']) {
  const dir = order === 'asc' ? 1 : -1;
  return (a: SearchHit, b: SearchHit): number => {
    if (sort === 'relevance') {
      // relevance is always best-first; `order` flips the direction.
      if (a.score !== b.score) return (a.score - b.score) * dir;
      const ra = a.product.rating ?? 0;
      const rb = b.product.rating ?? 0;
      if (ra !== rb) return rb - ra;
      return a.product.name.localeCompare(b.product.name);
    }
    if (sort === 'price') return (a.product.price - b.product.price) * dir;
    if (sort === 'rating') return ((a.product.rating ?? 0) - (b.product.rating ?? 0)) * dir;
    return a.product.name.localeCompare(b.product.name) * dir;
  };
}

export function searchProducts(
  products: Product[],
  options: ProductSearchOptions,
): SearchResult {
  const qTokens = tokens(options.query);

  let scored: SearchHit[] = products.map((p) => ({
    product: p,
    score: relevanceScore(p, qTokens, options.category),
  }));

  const hasQuery = options.query.trim().length > 0;
  if (hasQuery || options.category) {
    scored = scored.filter((s) => s.score > 0);
  }

  scored.sort(comparator(options.sort, options.order));
  const total = scored.length;
  const start = (options.page - 1) * options.limit;
  const hits = scored.slice(start, start + options.limit);

  return { hits, total, page: options.page, limit: options.limit };
}

export class JsonFileCatalogRepository implements CatalogRepository {
  private products: Product[] | null = null;

  constructor(private readonly path: string) {}

  async loadAll(): Promise<Product[]> {
    if (this.products) return this.products;
    const raw = await readFile(this.path, 'utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(`catalog at ${this.path} is not valid JSON: ${(err as Error).message}`);
    }
    const ArraySchema = z.array(ProductSchema);
    const result = ArraySchema.safeParse(parsed);
    if (!result.success) {
      throw new Error(`catalog at ${this.path} failed schema validation: ${result.error.message}`);
    }
    this.products = result.data;
    return this.products;
  }

  async size(): Promise<number> {
    return (await this.loadAll()).length;
  }

  async search(options: ProductSearchOptions): Promise<SearchResult> {
    return searchProducts(await this.loadAll(), options);
  }
}

export class InMemoryCatalogRepository implements CatalogRepository {
  constructor(private readonly products: Product[]) {}

  async loadAll(): Promise<Product[]> {
    return this.products;
  }

  async size(): Promise<number> {
    return this.products.length;
  }

  async search(options: ProductSearchOptions): Promise<SearchResult> {
    return searchProducts(this.products, options);
  }
}

export function defaultCatalogPath(): string {
  return resolve(__dirname, '..', '..', 'data', 'products.json');
}
