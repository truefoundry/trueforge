import { stringifyJson } from '../../../src/db/postgres/sqlExpressions';

describe('stringifyJson', () => {
  it.each([
    ['trailing lone high surrogate', ['a\ud83d'], '["a"]'],
    ['lone low surrogate', ['\ude00b'], '["�b"]'],
    ['NUL', ['a\u0000b'], '["ab"]'],
  ])('sanitizes PostgreSQL-incompatible characters in %s', (_name, value, expected) => {
    expect(stringifyJson(value)).toBe(expected);
  });

  it('preserves valid surrogate pairs', () => {
    expect(stringifyJson(['😀'])).toBe('["😀"]');
  });

  it('preserves literal escape text', () => {
    expect(stringifyJson(['\\ud83d'])).toBe('["\\\\ud83d"]');
  });

  it('preserves a literal backslash before a lone surrogate', () => {
    expect(stringifyJson(['\\\ud83d'])).toBe('["\\\\"]');
  });

  it('sanitizes nested objects and arrays', () => {
    expect(stringifyJson({ nested: [{ value: '\ud83d' }, '\u0000'] })).toBe('{"nested":[{"value":""},""]}');
  });

  it('preserves JSON.stringify undefined semantics', () => {
    expect(stringifyJson(undefined)).toBeUndefined();
  });
});
