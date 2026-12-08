import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteDecisionModelStore } from '../../../src/db/sqlite/decision-model-store/SqliteDecisionModelStore';
import { createStoredDecisionModelRouting } from '../../../src/runtime/storedDecisionModelRouting';

async function createResolver() {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const decisionModelStore = new SqliteDecisionModelStore(db);
  return { decisionModelStore, resolve: createStoredDecisionModelRouting({ decisionModelStore }) };
}

function manifest(name: string) {
  return {
    name,
    type: 'custom' as const,
    model_id: 'decider-1',
    base_url: 'https://decisions.example.com/v1',
    auth: { api_key: 'key' },
  };
}

describe('createStoredDecisionModelRouting', () => {
  it('is unavailable until the tenant configures a decision model', async () => {
    const { resolve } = await createResolver();
    await expect(resolve('default')).resolves.toEqual({ status: 'unavailable', reason: 'no_decision_model' });
  });

  it('routes with the stored decision model and the default routing prompts', async () => {
    const { decisionModelStore, resolve } = await createResolver();
    await decisionModelStore.upsertDecisionModel({
      tenant_id: 'default',
      name: 'default',
      manifest: manifest('default'),
    });

    const resolution = await resolve('default');

    expect(resolution.status).toBe('available');
    if (resolution.status === 'available') {
      expect(resolution.routing.moveDownConfidence).toBeGreaterThan(0);
      expect(resolution.routing.question.conversation.instructions).not.toBe('');
      expect(resolution.routing.decisionModelForTurn({ sessionId: 's', turnId: 't' }).client).toBeDefined();
    }
  });

  it('only routes with the default decision model', async () => {
    const { decisionModelStore, resolve } = await createResolver();
    await decisionModelStore.upsertDecisionModel({ tenant_id: 'default', name: 'first', manifest: manifest('first') });
    await decisionModelStore.upsertDecisionModel({
      tenant_id: 'default',
      name: 'second',
      manifest: manifest('second'),
    });

    // The first model created claims the default; the second does not.
    await expect(resolve('default')).resolves.toMatchObject({ status: 'available' });

    await decisionModelStore.clearDefaultDecisionModel({ tenant_id: 'default', name: 'first' });
    await expect(resolve('default')).resolves.toEqual({ status: 'unavailable', reason: 'no_decision_model' });

    await decisionModelStore.setDefaultDecisionModel({ tenant_id: 'default', name: 'second' });
    await expect(resolve('default')).resolves.toMatchObject({ status: 'available' });
  });

  it('does not use another tenant’s decision model', async () => {
    const { decisionModelStore, resolve } = await createResolver();
    await decisionModelStore.upsertDecisionModel({
      tenant_id: 'other',
      name: 'default',
      manifest: manifest('default'),
    });
    await expect(resolve('default')).resolves.toMatchObject({ status: 'unavailable' });
  });
});
