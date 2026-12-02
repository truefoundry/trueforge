import { isSafeRelativePath } from '../../../src/core/artifacts/artifactPath';

describe('isSafeRelativePath', () => {
  it.each(['index.html', 'data/a.csv', 'a/b/c'])('accepts %s', path => {
    expect(isSafeRelativePath(path)).toBe(true);
  });

  it.each(['', '/abs', 'a/', 'a//b', './a', 'a/../b', '..', 'a\\b'])('rejects %j', path => {
    expect(isSafeRelativePath(path)).toBe(false);
  });
});
