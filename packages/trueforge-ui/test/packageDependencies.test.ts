import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

type Manifest = {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

const readManifest = (relativePath: string): Manifest =>
  JSON.parse(readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')) as Manifest;

// Parses a caret range like "^5.0.14" into [major, minor, patch].
const caretFloor = (range: string): [number, number, number] => {
  const match = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(range.trim());
  if (!match) throw new Error(`Expected a caret range, got "${range}"`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
};

const atLeast = (a: [number, number, number], b: [number, number, number]): boolean => {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i]! > b[i]!;
  }
  return true;
};

describe('package dependencies', () => {
  const ui = readManifest('../package.json');

  // @assistant-ui needs zustand 5 (useShallow). Without a direct dependency,
  // npm consumers can hoist zustand 4 from @openuidev/* and the bundle fails.
  it.each(['core', 'react'])('declares a zustand range that satisfies @assistant-ui/%s', pkg => {
    const declared = ui.dependencies?.zustand;
    expect(declared, 'zustand must be a direct dependency').toBeDefined();

    const upstream = readManifest(`../node_modules/@assistant-ui/${pkg}/package.json`);
    const required = upstream.peerDependencies?.zustand ?? upstream.dependencies?.zustand;
    expect(required, `@assistant-ui/${pkg} no longer lists zustand`).toBeDefined();

    const ours = caretFloor(declared!);
    const theirs = caretFloor(required!);
    expect(ours[0]).toBe(theirs[0]);
    expect(atLeast(ours, theirs)).toBe(true);
  });
});
