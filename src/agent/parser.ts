import { ParsedInput } from './types';

const URL_RE = /^https?:\/\/\S+$/i;
// Reject obviously empty/random input before we burn an API call on it.
const GIBBERISH_RE = /^[a-z]{1,3}$|^([a-z])\1{4,}$|^[!@#$%^&*()_+=\-[\]{}|\\:;"'<>,.?/]+$/i;

export function parseInput(raw: string): ParsedInput {
  const text = (raw ?? '').trim();
  if (!text) {
    return { raw, kind: 'keyword', value: '', rejectedReason: 'empty input' };
  }
  if (text.length < 3) {
    return { raw, kind: 'keyword', value: text, rejectedReason: 'input too short' };
  }
  if (GIBBERISH_RE.test(text)) {
    return {
      raw,
      kind: 'keyword',
      value: text,
      rejectedReason: 'input does not look like a product query',
    };
  }
  if (URL_RE.test(text)) {
    return { raw, kind: 'url', value: text };
  }
  // Single word = category, multi-word = keyword. The two paths converge later;
  // the distinction is mostly for logging.
  const kind = text.includes(' ') ? 'keyword' : 'category';
  return { raw, kind, value: text.toLowerCase() };
}

const FENCE_RE = /^```(?:json)?\s*([\s\S]*?)\s*```$/i;

export function parseJsonObject(text: string): Record<string, unknown> {
  let body = text.trim();
  const fenced = body.match(FENCE_RE);
  if (fenced) body = fenced[1].trim();
  if (!body.startsWith('{')) {
    const start = body.indexOf('{');
    const end = body.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) {
      throw new Error(`could not locate JSON object in model output: ${body.slice(0, 200)}`);
    }
    body = body.slice(start, end + 1);
  }
  const parsed: unknown = JSON.parse(body);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('model output parsed as non-object JSON');
  }
  return parsed as Record<string, unknown>;
}
