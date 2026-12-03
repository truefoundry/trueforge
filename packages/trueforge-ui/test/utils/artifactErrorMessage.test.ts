import { describe, expect, it } from 'vitest';

import { artifactErrorMessage } from '@/utils/artifactErrorMessage.js';

const fallback = "Couldn't load a preview of this file.";

function failure(statusCode: number) {
  return Object.assign(new Error('failed'), { statusCode });
}

describe('artifactErrorMessage', () => {
  it('says the caller has no access on a 403', () => {
    expect(artifactErrorMessage({ error: failure(403), fallback })).toBe(
      "You don't have access to open this artifact.",
    );
  });

  it('says the artifact or file is gone on a 404', () => {
    expect(artifactErrorMessage({ error: failure(404), fallback })).toBe(
      'This artifact or file was not found. It may have been removed.',
    );
  });

  it('keeps the generic message for other statuses and for errors without one', () => {
    expect(artifactErrorMessage({ error: failure(500), fallback })).toBe(fallback);
    expect(artifactErrorMessage({ error: new Error('network'), fallback })).toBe(fallback);
    expect(artifactErrorMessage({ error: 'nope', fallback })).toBe(fallback);
    expect(artifactErrorMessage({ error: null, fallback })).toBe(fallback);
  });
});
