// Cross-platform parity guard: regenerates every golden fixture in memory and requires it to match the committed
// compat/golden/*.json byte-for-byte. If this fails, a change altered seeded output (levels, tour, music, sim):
// either revert it, or bump the relevant version (see compat/SPEC.md), run `npm run compat:golden` and port the change.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { GOLDEN } from './golden';
import { stableStringify } from './stableJson';

const dir = resolve(process.cwd(), 'compat/golden');

describe('golden compatibility fixtures', () => {
  it('fixture set matches the registry', () => {
    const files = readdirSync(dir).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).sort();
    expect(files).toEqual(Object.keys(GOLDEN).sort());
  });
  for (const [name, build] of Object.entries(GOLDEN)) {
    it(`${name}.json is unchanged`, () => {
      const want = readFileSync(resolve(dir, `${name}.json`), 'utf8');
      const got = stableStringify(build());
      // compare parsed first for a readable diff, then the exact text
      if (got !== want) expect(JSON.parse(got)).toEqual(JSON.parse(want));
      expect(got === want, `${name}.json differs textually; run npm run compat:golden`).toBe(true);
    }, 120_000);
  }
});
