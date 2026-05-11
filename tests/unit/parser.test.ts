import { parseInput, parseJsonObject } from '../../src/agent/parser';

describe('parseInput', () => {
  it('treats multi-word text as a keyword query', () => {
    const p = parseInput('noise cancelling headphones');
    expect(p.kind).toBe('keyword');
    expect(p.value).toBe('noise cancelling headphones');
    expect(p.rejectedReason).toBeUndefined();
  });

  it('detects URL inputs', () => {
    const p = parseInput('https://example-shop.test/p/sony-wh-1000xm5');
    expect(p.kind).toBe('url');
    expect(p.rejectedReason).toBeUndefined();
  });

  it('treats a single word as a category', () => {
    const p = parseInput('audio');
    expect(p.kind).toBe('category');
  });

  it('rejects empty input', () => {
    const p = parseInput('   ');
    expect(p.rejectedReason).toContain('empty');
  });

  it.each(['aa', '????', 'aaaaaaa'])('rejects gibberish (%s)', (bad) => {
    expect(parseInput(bad).rejectedReason).toBeDefined();
  });
});

describe('parseJsonObject', () => {
  it('strips ```json fences', () => {
    expect(parseJsonObject('```json\n{"a": 1}\n```')).toEqual({ a: 1 });
  });

  it('handles leading and trailing prose', () => {
    const raw = 'Here is the result:\n{"a": 1, "b": 2}\nthanks';
    expect(parseJsonObject(raw)).toEqual({ a: 1, b: 2 });
  });

  it('throws on garbage', () => {
    expect(() => parseJsonObject('no json here')).toThrow();
  });

  it('throws when output is an array, not an object', () => {
    expect(() => parseJsonObject('[1, 2, 3]')).toThrow();
  });
});
