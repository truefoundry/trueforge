import { isSafeFileName, toSafeFileName } from '../../../src/core/util/fileName';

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

describe('toSafeFileName', () => {
  it.each([
    ['Résumé (final).pdf', 'Résumé (final).pdf'],
    ['Screenshot at 6.50\u202fPM.png', 'Screenshot at 6.50 PM.png'],
    ['Q3: report?.pdf', 'Q3_ report_.pdf'],
    ['../../etc/passwd', '.._.._etc_passwd'],
    [`${'é'.repeat(200)}.png`, `${'é'.repeat(46)}.png`],
    ['..', 'file'],
    ['', 'file'],
  ])('turns %j into %j', (name, expected) => {
    expect(toSafeFileName(name)).toBe(expected);
    expect(isSafeFileName(expected)).toBe(true);
  });

  it('keeps the prefix when shortening, within the length limit', () => {
    expect(toSafeFileName(`${'a'.repeat(251)}.png`, { prefix: 'F1-' })).toBe(`F1-${'a'.repeat(46)}.png`);
    const ulidPrefix = '01arz3ndektsv4rrffq69g5fav-';
    expect(toSafeFileName(`${'😀'.repeat(59)}.png`, { prefix: ulidPrefix })).toBe(
      `${ulidPrefix}${'😀'.repeat(46)}.png`,
    );
    expect(toSafeFileName('..', { prefix: 'F1-' })).toBe('F1-file');
  });
});
