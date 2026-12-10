import type { ArtifactPushLimits } from '../../../src/core/artifacts/ArtifactsProvider';
import { checkArtifactPush } from '../../../src/core/artifacts/pushChecks';
import type { ArtifactDirMetadata } from '../../../src/core/sandbox/artifacts/artifactTransfer';

const LIMITS: ArtifactPushLimits = { max_files: 3, max_total_bytes: 1500 };

type File = ArtifactDirMetadata['files'][number];

function file(relative_path: string, size_bytes = 100): File {
  return { relative_path, size_bytes, sha256_b64: 'c2hh' };
}

function check(
  files: File[],
  options: { error?: string; entry_point?: string | null; path?: string; base_path?: string } = {},
) {
  const failed = options.error !== undefined;
  return checkArtifactPush({
    path: options.path ?? '/home/trueforge/report',
    metadata: {
      success: !failed,
      exit_code: failed ? 1 : 0,
      error: options.error ?? null,
      base_path: options.base_path ?? '/home/trueforge/report',
      files,
    },
    entry_point: options.entry_point === undefined ? 'index.html' : options.entry_point,
    limits: LIMITS,
  });
}

function errors(...args: Parameters<typeof check>): string {
  const result = check(...args);
  return result.ok ? '' : result.errors.join('\n');
}

describe('checkArtifactPush', () => {
  it('returns the files and total size', () => {
    expect(check([file('index.html'), file('img/chart.png')])).toEqual({
      ok: true,
      base_path: '/home/trueforge/report',
      files: [file('index.html'), file('img/chart.png')],
      total_bytes: 200,
      entry_point: 'index.html',
    });
  });

  it('defaults entry_point to the only file', () => {
    expect(check([file('report.md')], { entry_point: null })).toMatchObject({ ok: true, entry_point: 'report.md' });
  });

  it("binds a single file to the requested file's parent dir", () => {
    expect(
      check([file('report.md')], {
        path: '/home/trueforge/report.md',
        base_path: '/home/trueforge',
        entry_point: null,
      }),
    ).toMatchObject({ ok: true, base_path: '/home/trueforge', entry_point: 'report.md' });
  });

  it.each<[string, File[], Parameters<typeof check>[1], string]>([
    ['base_path outside the requested dir', [file('index.html')], { base_path: '/etc' }, 'do not match path'],
    [
      'a different file than the requested one',
      [file('secret.txt')],
      { path: '/home/trueforge/report.md', base_path: '/home/trueforge', entry_point: null },
      'do not match path',
    ],
    [
      'several files for a requested file',
      [file('report.md'), file('secret.txt')],
      { path: '/home/trueforge/report.md', base_path: '/home/trueforge', entry_point: null },
      'do not match path',
    ],
    ['sandbox metadata error', [], { error: 'symlinks are not allowed: a' }, 'symlinks'],
    ['empty dir', [], {}, 'no files'],
    ['too many files', ['index.html', 'a.txt', 'b.txt', 'c.txt'].map(n => file(n)), {}, 'too many files'],
    ['empty file', [file('index.html'), file('a.txt', 0)], {}, 'empty file: a.txt'],
    ['unsafe relative path', [file('index.html'), file('../x.txt')], {}, 'invalid path'],
    ['total over limit', [file('index.html', 900), file('a.txt', 900)], {}, 'total size'],
    ['entry_point missing', [file('index.html')], { entry_point: 'main.html' }, 'entry_point'],
    [
      'no entry_point with several files',
      [file('index.html'), file('a.txt')],
      { entry_point: null },
      'entry_point is required',
    ],
  ])('rejects %s', (_name, files, options, expected) => {
    expect(errors(files, options)).toContain(expected);
  });
});
