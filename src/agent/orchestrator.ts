import { randomUUID } from 'node:crypto';
import { Logger, logger as rootLogger } from '../logger';
import { ToolCallLog, ToolOutput } from '../tools/types';
import { ToolRegistry, summarizeToolOutput } from '../tools';
import { qualityCheck, QualityCheckResult } from '../tools/qualityCheck';
import { parseInput, parseJsonObject } from './parser';
import { DRAFT_SYSTEM, REFINE_SYSTEM, RESEARCH_SYSTEM } from './prompts';
import { callWithRetry } from './retry';
import {
  AgentResult,
  LLMMessage,
  LLMProvider,
  LLMToolSchema,
  ParsedInput,
  Recommendation,
} from './types';

export interface OrchestratorOptions {
  llm: LLMProvider;
  tools: ToolRegistry;
  model: string;
  maxResearchSteps?: number;
  logger?: Logger;
}

const REQUIRED_REC_FIELDS = [
  'headline',
  'target_product_name',
  'category',
  'summary',
  'pros',
  'cons',
  'best_for',
  'price_note',
  'confidence',
];

export class Orchestrator {
  private readonly llm: LLMProvider;
  private readonly tools: ToolRegistry;
  private readonly model: string;
  private readonly maxResearchSteps: number;
  private readonly log: Logger;

  constructor(opts: OrchestratorOptions) {
    this.llm = opts.llm;
    this.tools = opts.tools;
    this.model = opts.model;
    this.maxResearchSteps = opts.maxResearchSteps ?? 6;
    this.log = opts.logger ?? rootLogger;
  }

  async run(userInput: string): Promise<AgentResult> {
    const runId = randomUUID().slice(0, 12);
    const runLog = this.log.child({ run_id: runId });
    const t0 = Date.now();

    const parsed = parseInput(userInput);
    runLog.info(
      { kind: parsed.kind, value: parsed.value, rejected: !!parsed.rejectedReason },
      'input.parsed',
    );

    if (parsed.rejectedReason) {
      return {
        input: parsed,
        recommendation: null,
        quality: null,
        tool_calls: [],
        refused: true,
        refusal_reason: parsed.rejectedReason,
        duration_ms: Date.now() - t0,
      };
    }

    const toolLogs: ToolCallLog[] = [];

    const { summary: researchSummary, knownPrices } = await this.research(
      parsed,
      toolLogs,
      runLog,
    );

    let draft = await this.draft(parsed, researchSummary, runLog);
    let check = qualityCheck(draft, knownPrices);
    runLog.info({ passed: check.passed, issues: check.issues.map((i) => i.code) }, 'quality.checked');

    if (!check.passed) {
      draft = await this.refine(draft, check, runLog);
      check = qualityCheck(draft, knownPrices);
      runLog.info(
        { passed: check.passed, issues: check.issues.map((i) => i.code) },
        'quality.rechecked',
      );
    }

    const recommendation = this.coerceRecommendation(draft, runLog);
    const duration = Date.now() - t0;
    runLog.info({ duration_ms: duration, has_rec: !!recommendation }, 'run.done');

    return {
      input: parsed,
      recommendation,
      quality: check,
      tool_calls: toolLogs,
      refused: false,
      refusal_reason: null,
      duration_ms: duration,
    };
  }

  private async research(
    parsed: ParsedInput,
    toolLogs: ToolCallLog[],
    log: Logger,
  ): Promise<{ summary: string; knownPrices: number[] }> {
    const toolSchemas: LLMToolSchema[] = this.tools
      .list()
      .filter((t) => t.name !== 'quality_check')
      .map((t) => ({ name: t.name, description: t.description, parameters: t.inputSchema }));

    const messages: LLMMessage[] = [
      { role: 'system', content: RESEARCH_SYSTEM },
      { role: 'user', content: this.researchUserMessage(parsed) },
    ];
    const knownPrices: number[] = [];
    let lastText = '';

    for (let step = 1; step <= this.maxResearchSteps; step += 1) {
      const response = await callWithRetry(
        () =>
          this.llm.complete({
            model: this.model,
            messages,
            tools: toolSchemas,
            maxTokens: 1024,
          }),
        log,
        'research.api',
      );
      lastText = response.content ?? '';

      messages.push({
        role: 'assistant',
        content: response.content,
        tool_calls: response.toolCalls.length > 0 ? response.toolCalls : undefined,
      });

      if (response.toolCalls.length === 0) {
        log.info({ steps: step, chars: lastText.length }, 'research.complete');
        return { summary: lastText, knownPrices };
      }

      for (const tc of response.toolCalls) {
        const tStart = Date.now();
        let output: ToolOutput;
        let isError = false;
        try {
          output = await this.tools.run(tc.name, tc.arguments);
        } catch (err) {
          output = { error: (err as Error).message };
          isError = true;
        }
        const duration = Date.now() - tStart;

        toolLogs.push({
          tool: tc.name,
          input: tc.arguments,
          output_summary: summarizeToolOutput(tc.name, output),
          duration_ms: duration,
          error: isError ? true : undefined,
        });
        log.info(
          { step, tool: tc.name, duration_ms: duration, error: isError },
          'tool.call',
        );

        if (tc.name === 'product_search' && !isError) {
          const hits = Array.isArray(output.hits) ? output.hits : [];
          for (const h of hits) {
            const price = (h as { price?: unknown }).price;
            if (typeof price === 'number') knownPrices.push(price);
          }
        }

        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(output),
        });
      }
    }

    log.warn({ steps: this.maxResearchSteps }, 'research.budget_exhausted');
    return { summary: lastText, knownPrices };
  }

  private async draft(
    parsed: ParsedInput,
    researchSummary: string,
    log: Logger,
  ): Promise<Record<string, unknown>> {
    const user =
      `Original user request: ${JSON.stringify(parsed.raw)}\n` +
      `Parsed as: ${parsed.kind} = ${JSON.stringify(parsed.value)}\n\n` +
      `Research summary:\n${researchSummary.trim() || '(empty)'}\n\n` +
      'Now produce the JSON recommendation.';

    const response = await callWithRetry(
      () =>
        this.llm.complete({
          model: this.model,
          messages: [
            { role: 'system', content: DRAFT_SYSTEM },
            { role: 'user', content: user },
          ],
          responseFormat: 'json_object',
          maxTokens: 1500,
        }),
      log,
      'draft.api',
    );
    return parseJsonObject(response.content ?? '');
  }

  private async refine(
    draft: Record<string, unknown>,
    check: QualityCheckResult,
    log: Logger,
  ): Promise<Record<string, unknown>> {
    const issues = check.issues.map((i) => `- [${i.code}] ${i.message}`).join('\n');
    const user =
      `Current draft:\n${JSON.stringify(draft, null, 2)}\n\n` +
      `Validation issues to fix:\n${issues}\n\n` +
      'Return the corrected JSON object.';

    const response = await callWithRetry(
      () =>
        this.llm.complete({
          model: this.model,
          messages: [
            { role: 'system', content: REFINE_SYSTEM },
            { role: 'user', content: user },
          ],
          responseFormat: 'json_object',
          maxTokens: 1500,
        }),
      log,
      'refine.api',
    );
    return parseJsonObject(response.content ?? '');
  }

  private researchUserMessage(parsed: ParsedInput): string {
    if (parsed.kind === 'url') {
      return (
        `The user submitted this product URL: ${parsed.value}\n` +
        'Fetch it to confirm the product, then search for similar items ' +
        'in our catalog so we can compare. Report your findings.'
      );
    }
    return (
      `The user wants a recommendation for: ${JSON.stringify(parsed.value)} ` +
      `(treated as ${parsed.kind}).\n` +
      'Search the catalog and confirm the top candidates. Report what you found.'
    );
  }

  private coerceRecommendation(
    draft: Record<string, unknown>,
    log: Logger,
  ): Recommendation | null {
    for (const f of REQUIRED_REC_FIELDS) {
      if (!(f in draft)) {
        log.error({ missing: f }, 'recommendation.invalid');
        return null;
      }
    }
    if (
      draft.confidence !== 'low' &&
      draft.confidence !== 'medium' &&
      draft.confidence !== 'high'
    ) {
      log.error({ confidence: draft.confidence }, 'recommendation.invalid_confidence');
      return null;
    }

    const competitors = Array.isArray(draft.competitors)
      ? (draft.competitors.filter((c) => typeof c === 'object' && c !== null) as Array<
          Record<string, unknown>
        >)
      : [];

    return {
      headline: String(draft.headline),
      target_product_id:
        typeof draft.target_product_id === 'string' ? draft.target_product_id : null,
      target_product_name: String(draft.target_product_name),
      category: String(draft.category),
      summary: String(draft.summary),
      pros: Array.isArray(draft.pros) ? draft.pros.map(String) : [],
      cons: Array.isArray(draft.cons) ? draft.cons.map(String) : [],
      best_for: Array.isArray(draft.best_for) ? draft.best_for.map(String) : [],
      competitors: competitors.map((c) => ({
        product_id: String(c.product_id ?? ''),
        name: String(c.name ?? ''),
        price: typeof c.price === 'number' ? c.price : 0,
        notable: String(c.notable ?? ''),
      })),
      price_note: String(draft.price_note),
      confidence: draft.confidence,
    };
  }
}

export function humanSummary(result: AgentResult): string {
  if (result.refused) return `Refused: ${result.refusal_reason}`;
  const r = result.recommendation;
  if (!r) return 'No recommendation produced.';
  const lines: string[] = [
    `# ${r.headline}`,
    '',
    `**Product:** ${r.target_product_name}  (${r.category})`,
    `**Price:** ${r.price_note}`,
    `**Confidence:** ${r.confidence}`,
    '',
    r.summary,
    '',
    '**Pros**',
    ...r.pros.map((p) => `- ${p}`),
    '',
    '**Cons**',
    ...r.cons.map((c) => `- ${c}`),
    '',
    '**Best for**',
    ...r.best_for.map((b) => `- ${b}`),
  ];
  if (r.competitors.length > 0) {
    lines.push('', '**Worth comparing against**');
    for (const c of r.competitors) {
      lines.push(`- ${c.name} ($${c.price.toFixed(2)}) — ${c.notable}`);
    }
  }
  return lines.join('\n');
}
