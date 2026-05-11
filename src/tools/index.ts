import { CatalogRepository } from '../catalog/types';
import { makeProductSearchTool } from './productSearch';
import { QUALITY_CHECK_TOOL, qualityCheck } from './qualityCheck';
import { Tool, ToolArgs, ToolOutput } from './types';
import { makeWebFetchMockTool } from './webFetchMock';

export { qualityCheck };
export type { QualityCheckResult, QualityIssue } from './qualityCheck';
export type { Tool, ToolArgs, ToolCallLog, ToolOutput } from './types';

export interface ToolRegistry {
  list(): Tool[];
  get(name: string): Tool | undefined;
  run(name: string, args: ToolArgs): Promise<ToolOutput>;
}

export function buildToolRegistry(repo: CatalogRepository): ToolRegistry {
  const tools: Tool[] = [
    makeProductSearchTool(repo),
    makeWebFetchMockTool(repo),
    QUALITY_CHECK_TOOL,
  ];
  const byName = new Map(tools.map((t) => [t.name, t]));

  return {
    list: () => tools,
    get: (name) => byName.get(name),
    run: async (name, args) => {
      const tool = byName.get(name);
      if (!tool) throw new Error(`unknown tool: ${name}`);
      return tool.handler(args);
    },
  };
}

export function summarizeToolOutput(name: string, output: ToolOutput): string {
  if ('error' in output && typeof output.error === 'string') {
    return `error: ${output.error}`;
  }
  if (name === 'product_search') {
    const hits = Array.isArray(output.hits) ? output.hits : [];
    const names = hits
      .slice(0, 3)
      .map((h) => (h as { name?: string }).name ?? '?')
      .join(', ');
    return `${hits.length} hits${names ? `: ${names}` : ''}`;
  }
  if (name === 'web_fetch_mock') {
    const title = typeof output.title === 'string' ? output.title : '?';
    const excerpt = typeof output.excerpt === 'string' ? output.excerpt : '';
    return `${title.slice(0, 60)} (${excerpt.length} chars)`;
  }
  if (name === 'quality_check') {
    const issues = Array.isArray(output.issues) ? output.issues : [];
    return `passed=${output.passed} issues=${issues.length}`;
  }
  return 'ok';
}
