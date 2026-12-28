import { isSafeFileName, sanitizeFileName } from '../../../src/core/util/fileName';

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

describe('sanitizeFileName', () => {
  it.each([
    ['shot.png', 'shot.png'],
    ['../../etc/passwd', 'passwd'],
    ['C:\\Users\\me\\shot.png', 'shot.png'],
    ['a:b*c?.png', 'a_b_c_.png'],
    ['a\u202egnp.exe', 'a_gnp.exe'],
    ['  two   spaces .txt ', 'two spaces .txt'],
    ['Résumé.pdf', 'Résumé.pdf'],
    ['', 'file'],
    ['..', 'file'],
    ['dir/', 'file'],
  ])('turns %j into %j', (name, expected) => {
    expect(sanitizeFileName(name)).toBe(expected);
  });

  it('shortens a long name to 255 bytes, keeping the extension', () => {
    const sanitized = sanitizeFileName(`${'é'.repeat(200)}.png`);
    expect(Buffer.byteLength(sanitized)).toBeLessThanOrEqual(255);
    expect(sanitized).toMatch(/^é+\.png$/);
  });

  it.each(['../a', 'a\u0000b', ' . ', 'x'.repeat(300), `${'y'.repeat(300)}.${'z'.repeat(40)}`])(
    'always returns a safe name for %j',
    name => {
      expect(isSafeFileName(sanitizeFileName(name))).toBe(true);
    },
  );
});
