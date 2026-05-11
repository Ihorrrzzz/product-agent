import { CatalogRepository } from '../catalog/types';
import { Tool, ToolArgs, ToolOutput } from './types';

const KNOWN_HOST = 'example-shop.test';

export function makeWebFetchMockTool(repo: CatalogRepository): Tool {
  return {
    name: 'web_fetch_mock',
    description:
      'Fetch a product page by URL and return title and excerpt. This is a mock — ' +
      'it only resolves URLs from the example-shop.test catalog. Use it to confirm ' +
      'details for a specific product after finding candidates with product_search.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full URL of the product page.' },
      },
      required: ['url'],
    },
    handler: async (args: ToolArgs): Promise<ToolOutput> => {
      const url = typeof args.url === 'string' ? args.url : '';
      let matched = url.includes(KNOWN_HOST);
      let title = url;
      let excerpt = 'No content available for this URL.';

      if (matched) {
        const slug = url.replace(/\/+$/, '').split('/').pop() ?? '';
        const products = await repo.loadAll();
        const hit = products.find((p) => p.url && p.url.endsWith(slug));
        if (hit) {
          title = `${hit.name} — ${hit.brand}`;
          excerpt =
            `${hit.name} by ${hit.brand}. ${hit.description} ` +
            `Listed at $${hit.price.toFixed(2)} ${hit.currency}. ` +
            (hit.rating !== undefined
              ? `Rated ${hit.rating}/5 across ${hit.review_count ?? 0} reviews. `
              : '') +
            `Key features: ${hit.features.join(', ')}.`;
        } else {
          matched = false;
          excerpt = 'Page exists but no product data could be extracted.';
        }
      }

      return {
        url,
        title,
        excerpt,
        fetched_at: new Date().toISOString(),
        matched_known_pattern: matched,
      };
    },
  };
}
