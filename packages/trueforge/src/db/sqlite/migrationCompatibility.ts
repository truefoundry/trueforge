/** An applied history must be a prefix of the migrations shipped by this application. */
export function assertMigrationHistory(input: { applied: readonly string[]; available: readonly string[] }): void {
  const expected = [...input.available].sort();
  for (const [index, name] of input.applied.entries()) {
    if (expected[index] !== name) {
      throw new Error(
        `SQLite migration history incompatible with running application at ${name}; use a compatible release or verified recovery copy`,
      );
    }
  }
}
