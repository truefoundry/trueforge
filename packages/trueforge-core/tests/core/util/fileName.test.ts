import { isSafeFileName } from '../../../src/core/util/fileName';

describe('isSafeFileName', () => {
  it.each(['shot.png', '.hidden', 'Résumé für Zoë.pdf', 'Q3 report (final) - v2.html', 'a'.repeat(255)])(
    'accepts %j',
    name => {
      expect(isSafeFileName(name)).toBe(true);
    },
  );

  it.each([
    '',
    '.',
    '..',
    ' padded.txt',
    'padded.txt ',
    'a/b.png',
    'a\\b.png',
    'a\nb',
    'a\u202eb',
    'a:b',
    'a'.repeat(256),
    'é'.repeat(128),
  ])('rejects %j', name => {
    expect(isSafeFileName(name)).toBe(false);
  });
});
