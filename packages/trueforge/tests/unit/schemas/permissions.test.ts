import { ListPermissionsDataSchema, toListPermissionsData } from '../../../src/schemas/permissions';

describe('toListPermissionsData', () => {
  it('reports session READ as USE and drops actions sessions do not expose', () => {
    const data = toListPermissionsData({
      type: 'session',
      permissions: { owned: ['READ', 'MANAGE', 'DELETE'], shared: ['READ'], other: [], stray: ['WRITE'] },
    });

    expect(data).toEqual({
      type: 'session',
      permissions: { owned: ['USE', 'MANAGE', 'DELETE'], shared: ['USE'], other: [], stray: [] },
    });
    expect(ListPermissionsDataSchema.safeParse(data).success).toBe(true);
  });

  it('keeps artifact READ, WRITE and MANAGE', () => {
    const data = toListPermissionsData({
      type: 'artifact',
      permissions: { managed: ['READ', 'WRITE', 'MANAGE'], viewed: ['READ'], stray: ['DELETE', 'USE'] },
    });

    expect(data).toEqual({
      type: 'artifact',
      permissions: { managed: ['READ', 'WRITE', 'MANAGE'], viewed: ['READ'], stray: [] },
    });
    expect(ListPermissionsDataSchema.safeParse(data).success).toBe(true);
  });

  it('passes other resource types through unchanged', () => {
    const agent = toListPermissionsData({ type: 'agent', permissions: { a: ['USE', 'MANAGE', 'DELETE'] } });
    const tenant = toListPermissionsData({
      type: 'tenant',
      permissions: { agent: ['CREATE'], sandbox_environment: [] },
    });

    expect(agent).toEqual({ type: 'agent', permissions: { a: ['USE', 'MANAGE', 'DELETE'] } });
    expect(tenant).toEqual({ type: 'tenant', permissions: { agent: ['CREATE'], sandbox_environment: [] } });
    expect(ListPermissionsDataSchema.safeParse(agent).success).toBe(true);
    expect(ListPermissionsDataSchema.safeParse(tenant).success).toBe(true);
  });

  it('rejects session and artifact actions outside their own sets', () => {
    expect(ListPermissionsDataSchema.safeParse({ type: 'session', permissions: { s: ['READ'] } }).success).toBe(false);
    expect(ListPermissionsDataSchema.safeParse({ type: 'artifact', permissions: { a: ['USE'] } }).success).toBe(false);
    expect(ListPermissionsDataSchema.safeParse({ type: 'agent', permissions: { a: ['READ'] } }).success).toBe(false);
  });

  it('accepts schedule and sandbox_environment and rejects unknown types', () => {
    for (const type of ['schedule', 'sandbox_environment']) {
      expect(ListPermissionsDataSchema.safeParse({ type, permissions: { x: ['MANAGE', 'DELETE'] } }).success).toBe(
        true,
      );
    }
    expect(ListPermissionsDataSchema.safeParse({ type: 'unknown', permissions: {} }).success).toBe(false);
  });
});
