import { parseSandboxTailscaleConfig } from '../../../src/config';

const unset = { oauthClientId: undefined, oauthClientSecret: undefined, tags: undefined, keyTtlSeconds: undefined };

describe('parseSandboxTailscaleConfig', () => {
  it('is off when nothing is set', () => {
    expect(parseSandboxTailscaleConfig(unset)).toBeUndefined();
  });

  it('parses a full config with the default key TTL', () => {
    expect(
      parseSandboxTailscaleConfig({ ...unset, oauthClientId: 'id', oauthClientSecret: 'secret', tags: 'tag:a, tag:b' }),
    ).toEqual({ oauthClientId: 'id', oauthClientSecret: 'secret', tags: ['tag:a', 'tag:b'], keyTtlSeconds: 300 });
  });

  it('fails when only part of the config is set', () => {
    expect(() => parseSandboxTailscaleConfig({ ...unset, oauthClientId: 'id' })).toThrow(/must be set together/);
  });

  it('rejects malformed tags', () => {
    expect(() =>
      parseSandboxTailscaleConfig({ ...unset, oauthClientId: 'id', oauthClientSecret: 'secret', tags: 'sandbox' }),
    ).toThrow(/invalid tag/);
  });
});
