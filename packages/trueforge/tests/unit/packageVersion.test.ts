import { NODE_ENGINE, unsupportedNodeMessage } from '../../src/packageVersion';

describe('unsupportedNodeMessage', () => {
  it('reads the engines.node range from package.json', () => {
    expect(NODE_ENGINE).toMatch(/^>=\d+\.\d+\.\d+$/);
  });

  it('rejects versions below the minimum and accepts the rest', () => {
    const engine = '>=22.14.0';
    expect(unsupportedNodeMessage({ engine, current: '22.13.1' })).toContain('needs Node >=22.14.0');
    expect(unsupportedNodeMessage({ engine, current: '20.19.0' })).toContain('this is Node 20.19.0');
    expect(unsupportedNodeMessage({ engine, current: '22.14.0' })).toBeUndefined();
    expect(unsupportedNodeMessage({ engine, current: '22.23.2' })).toBeUndefined();
    expect(unsupportedNodeMessage({ engine, current: '24.0.0' })).toBeUndefined();
  });

  it('skips ranges it does not understand', () => {
    expect(unsupportedNodeMessage({ engine: '^22.14.0', current: '20.0.0' })).toBeUndefined();
    expect(unsupportedNodeMessage({ engine: undefined, current: '20.0.0' })).toBeUndefined();
  });
});
