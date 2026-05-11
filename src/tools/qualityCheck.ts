import { Tool, ToolArgs, ToolOutput } from './types';

export interface QualityIssue {
  code: string;
  message: string;
  severity: 'error' | 'warning';
}

export interface QualityCheckResult {
  passed: boolean;
  issues: QualityIssue[];
}

// Require an explicit $ so we don't false-positive on numbers inside product
// names like "QuietComfort 45". Editorial copy uses $ for prices anyway.
const PRICE_RE = /\$\s?(\d{1,5}(?:\.\d{1,2})?)/g;
export const MIN_SUMMARY_CHARS = 80;
export const REQUIRED_TOP_LEVEL: ReadonlyArray<string> = [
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

function findPrices(text: string): number[] {
  const out: number[] = [];
  for (const match of text.matchAll(PRICE_RE)) {
    out.push(parseFloat(match[1]));
  }
  return out;
}

export function qualityCheck(
  draft: Record<string, unknown>,
  knownPrices?: number[],
): QualityCheckResult {
  const issues: QualityIssue[] = [];

  for (const key of REQUIRED_TOP_LEVEL) {
    if (!(key in draft)) {
      issues.push({
        code: 'missing_field',
        message: `required field '${key}' is missing`,
        severity: 'error',
      });
    }
  }

  const summary = typeof draft.summary === 'string' ? draft.summary : '';
  if (summary.length < MIN_SUMMARY_CHARS) {
    issues.push({
      code: 'summary_too_short',
      message: `summary is ${summary.length} chars, need at least ${MIN_SUMMARY_CHARS}`,
      severity: 'error',
    });
  }

  const minCounts: Array<[string, number]> = [
    ['pros', 2],
    ['cons', 1],
    ['best_for', 1],
  ];
  for (const [key, minN] of minCounts) {
    const value = draft[key];
    const arr = Array.isArray(value) ? value : [];
    if (arr.length < minN) {
      issues.push({
        code: `${key}_too_few`,
        message: `'${key}' has ${arr.length} entries, need >= ${minN}`,
        severity: 'error',
      });
    }
  }

  const confidence = draft.confidence;
  if (confidence !== 'low' && confidence !== 'medium' && confidence !== 'high') {
    issues.push({
      code: 'bad_confidence',
      message: `confidence must be low/medium/high, got ${JSON.stringify(confidence)}`,
      severity: 'error',
    });
  }

  const priceNote = typeof draft.price_note === 'string' ? draft.price_note : '';
  const foundPrices = findPrices(priceNote);
  if (foundPrices.length === 0) {
    issues.push({
      code: 'no_price_in_note',
      message: 'price_note must mention a numeric price',
      severity: 'error',
    });
  } else if (knownPrices && knownPrices.length > 0) {
    // Catch hallucinated numbers — every price the model wrote down
    // should be within $1 of a real price we surfaced during research.
    for (const p of foundPrices) {
      const close = knownPrices.some((kp) => Math.abs(p - kp) <= 1.0);
      if (!close) {
        issues.push({
          code: 'hallucinated_price',
          message: `price $${p.toFixed(2)} in price_note does not match any researched price`,
          severity: 'error',
        });
      }
    }
  }

  const passed = !issues.some((i) => i.severity === 'error');
  return { passed, issues };
}

export const QUALITY_CHECK_TOOL: Tool = {
  name: 'quality_check',
  description:
    "Validate a recommendation draft against the platform's editorial rules: " +
    'required fields, minimum summary length, prices that match researched data, ' +
    'and well-formed confidence label. Returns a list of issues if any.',
  inputSchema: {
    type: 'object',
    properties: {
      draft: { type: 'object', description: 'The recommendation draft to validate.' },
      known_prices: {
        type: 'array',
        items: { type: 'number' },
        description: 'Prices from research that the draft is allowed to reference.',
      },
    },
    required: ['draft'],
  },
  handler: async (args: ToolArgs): Promise<ToolOutput> => {
    const draft = (args.draft ?? {}) as Record<string, unknown>;
    const known = Array.isArray(args.known_prices)
      ? (args.known_prices.filter((n) => typeof n === 'number') as number[])
      : undefined;
    const result = qualityCheck(draft, known);
    return { passed: result.passed, issues: result.issues };
  },
};
