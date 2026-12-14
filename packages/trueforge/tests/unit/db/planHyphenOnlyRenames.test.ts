import { HYPHEN_ONLY_NAME_RE, planUniqueHyphenOnlyNames, type NamedRow } from '../../../src/db/planHyphenOnlyRenames';

// Legacy names share a 59-character normalized base, so the index digits are truncated away.
function sameBaseRows(tenantId: string, count: number): NamedRow[] {
  return Array.from({ length: count }, (_, index) => ({
    tenant_id: tenantId,
    name: `a.${'b'.repeat(58)}${index}`,
  }));
}

describe('planUniqueHyphenOnlyNames', () => {
  it('gives every renamed row of a tenant a distinct valid name', () => {
    const rows = sameBaseRows('tenant-1', 300);
    const names = [...planUniqueHyphenOnlyNames(rows).values()];

    expect(names).toHaveLength(300);
    expect(new Set(names).size).toBe(300);
    for (const name of names) {
      expect(name).toMatch(HYPHEN_ONLY_NAME_RE);
    }
  });

  it('skips rows whose names are already hyphen-only', () => {
    const fine: NamedRow = { tenant_id: 'tenant-1', name: 'already-fine' };
    const legacy: NamedRow = { tenant_id: 'tenant-1', name: 'needs.rename' };
    const names = planUniqueHyphenOnlyNames([fine, legacy]);

    expect(names.has(fine)).toBe(false);
    expect(names.get(legacy)).toMatch(HYPHEN_ONLY_NAME_RE);
  });
});
