import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import { WellFormedJsonPlugin } from '../../../src/db/postgres/wellFormedJsonPlugin';

interface TestTable {
  id: number;
  payload: Record<string, unknown>;
}

interface TestDatabase {
  sample: TestTable;
}

function createTestDb(): Kysely<TestDatabase> {
  return new Kysely<TestDatabase>({
    dialect: new PostgresDialect({ pool: new Pool() }),
    plugins: [new WellFormedJsonPlugin()],
  });
}

describe('WellFormedJsonPlugin', () => {
  it('sanitizes plain objects in primitive insert rows', async () => {
    const db = createTestDb();
    try {
      const query = db
        .insertInto('sample')
        .values({ id: 1, payload: { message: '\ud83d', nested: '\u0000' } })
        .compile();

      expect(query.parameters).toEqual([1, '{"message":"","nested":""}']);
    } finally {
      await db.destroy();
    }
  });

  it('sanitizes plain objects in value nodes', async () => {
    const db = createTestDb();
    try {
      const query = db
        .updateTable('sample')
        .set({ payload: { status: 'error', message: '\ud83d' } })
        .where('id', '=', 1)
        .compile();

      expect(query.parameters).toEqual(['{"status":"error","message":""}', 1]);
    } finally {
      await db.destroy();
    }
  });

  it('leaves arrays and dates unchanged', async () => {
    const db = createTestDb();
    const createdAt = new Date('2026-12-03T09:15:26.574Z');
    try {
      const query = db
        .selectNoFrom([
          expressionBuilder => expressionBuilder.val(['\ud83d']).as('array_value'),
          expressionBuilder => expressionBuilder.val(createdAt).as('date_value'),
        ])
        .compile();

      expect(query.parameters).toEqual([['\ud83d'], createdAt]);
    } finally {
      await db.destroy();
    }
  });
});
