import { qualityCheck } from '../../src/tools/qualityCheck';
import { goodDraft } from '../helpers/fixtures';

describe('qualityCheck', () => {
  it('passes on a complete draft', () => {
    const result = qualityCheck(goodDraft(), [399.0]);
    expect(result.passed).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it('flags missing required fields', () => {
    const draft = goodDraft();
    delete (draft as Record<string, unknown>).pros;
    const result = qualityCheck(draft, [399.0]);
    expect(result.passed).toBe(false);
    expect(result.issues.some((i) => i.code === 'missing_field')).toBe(true);
  });

  it('flags too-short summary', () => {
    const draft = goodDraft();
    draft.summary = 'too short';
    const result = qualityCheck(draft, [399.0]);
    expect(result.passed).toBe(false);
    expect(result.issues.some((i) => i.code === 'summary_too_short')).toBe(true);
  });

  it('flags a price not in research', () => {
    const draft = goodDraft();
    draft.price_note = 'Listed at $1234.56 retail';
    const result = qualityCheck(draft, [399.0]);
    expect(result.issues.some((i) => i.code === 'hallucinated_price')).toBe(true);
  });

  it('flags a price_note with no price at all', () => {
    const draft = goodDraft();
    draft.price_note = 'price varies by retailer';
    const result = qualityCheck(draft, [399.0]);
    expect(result.issues.some((i) => i.code === 'no_price_in_note')).toBe(true);
  });

  it('accepts a real price written with a dollar sign', () => {
    const draft = goodDraft();
    draft.price_note = '$399 at major retailers';
    expect(qualityCheck(draft, [399.0]).passed).toBe(true);
  });

  it('flags a bad confidence label', () => {
    const draft = goodDraft();
    (draft as Record<string, unknown>).confidence = 'maybe';
    const result = qualityCheck(draft, [399.0]);
    expect(result.issues.some((i) => i.code === 'bad_confidence')).toBe(true);
  });
});
