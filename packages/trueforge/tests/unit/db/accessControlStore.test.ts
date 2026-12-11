import { fromStoredGrantSubject, toStoredGrantSubjects } from '../../../src/db/accessControlStore';

describe('access control subject mapping', () => {
  it('stores tenant subjects as user `*` and drops other tenants', () => {
    expect(
      toStoredGrantSubjects({
        tenant_id: 't1',
        subjects: [
          { subject_type: 'user', subject_id: 'alice' },
          { subject_type: 'tenant', subject_id: 't1' },
          { subject_type: 'tenant', subject_id: 't2' },
        ],
      }),
    ).toEqual([
      { subject_type: 'user', subject_id: 'alice' },
      { subject_type: 'user', subject_id: '*' },
    ]);
  });

  it('reads user rows as session grant subjects and skips team and virtual account rows', () => {
    expect(fromStoredGrantSubject({ tenant_id: 't1', subject_type: 'user', subject_id: 'alice' })).toEqual({
      subject_type: 'user',
      subject_id: 'alice',
    });
    expect(fromStoredGrantSubject({ tenant_id: 't1', subject_type: 'user', subject_id: '*' })).toEqual({
      subject_type: 'tenant',
      subject_id: 't1',
    });
    expect(fromStoredGrantSubject({ tenant_id: 't1', subject_type: 'team', subject_id: 'team-1' })).toBeUndefined();
    expect(
      fromStoredGrantSubject({ tenant_id: 't1', subject_type: 'virtual_account', subject_id: 'va-1' }),
    ).toBeUndefined();
  });
});
