import { parseRedisSentinelNodes } from '../../../src/runtime/redis';

describe('parseRedisSentinelNodes', () => {
  it('parses hostnames with and without a port', () => {
    expect(parseRedisSentinelNodes('sentinel-0.redis:26380, sentinel-1.redis')).toEqual([
      { host: 'sentinel-0.redis', port: 26380 },
      { host: 'sentinel-1.redis', port: 26379 },
    ]);
  });

  it('strips brackets from IPv6 addresses so net.connect can resolve them', () => {
    expect(parseRedisSentinelNodes('[::1]:26380,[fd00::10]')).toEqual([
      { host: '::1', port: 26380 },
      { host: 'fd00::10', port: 26379 },
    ]);
  });

  it('keeps the last-colon split for unbracketed entries', () => {
    expect(parseRedisSentinelNodes('fd00::10:5000,10.0.0.5:26380')).toEqual([
      { host: 'fd00::10', port: 5000 },
      { host: '10.0.0.5', port: 26380 },
    ]);
  });

  it.each(['fd00::10', '::1', '2001:db8::1', 'fe80::a00:27ff:fe4e:66a1', '::ffff:10.0.0.5', 'fd00::1:abcd'])(
    'rejects the unbracketed IPv6 address %s',
    entry => {
      expect(() => parseRedisSentinelNodes(entry)).toThrow('[ipv6]:port for an IPv6 sentinel');
    },
  );

  it.each([
    '[]:26379',
    '[fd00::10',
    '[fd00::10]26380',
    '[fd00::10]:',
    '[fd00::10]:0',
    '[fd00::10]:65536',
    '[db.internal]:26379',
  ])('rejects the malformed bracketed entry %s', entry => {
    expect(() => parseRedisSentinelNodes(entry)).toThrow('Invalid REDIS_SENTINEL_NODES entry');
  });
});
