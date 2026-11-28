// Seed-code handling shared by the menu, boot deep link and game scene. Part of the cross-platform compatibility
// contract (compat/SPEC.md): a seed code typed, shared or linked must yield the same game on every build.

import { GENERATOR_VERSION } from '../level/LevelGenerator';

/** Share links carry `g=<GENERATOR_VERSION>` (informational: no build parses it today). */
export const SHARE_G = String(GENERATOR_VERSION);

/** Characters stripped from seed codes (after upper-casing). */
export const SEED_RE = /[^A-Z0-9]/g;
export const SEED_MAX_LEN = 8;

/** Canonical seed code: upper-cased, non [A-Z0-9] removed, first 8 chars. May be '' (caller picks a random code). */
export const normalizeSeed = (raw: string): string => raw.toUpperCase().replace(SEED_RE, '').slice(0, SEED_MAX_LEN);

/** Today's shared seed: 'D' + YYMMDD in UTC. */
export const dailySeed = (d = new Date()): string =>
  'D' + String(d.getUTCFullYear() % 100).padStart(2, '0') + String(d.getUTCMonth() + 1).padStart(2, '0') + String(d.getUTCDate()).padStart(2, '0');

/** Seed string for level generation and the level's World (sim RNG = `${levelSeed}:sim`). */
export const levelSeed = (seedCode: string, level: number): string => `${seedCode}-L${level}`;

/** Menu share link: `${origin}/?seed=…&diff=…&g=2` (diff is not URL-encoded; it is always a difficulty key). */
export const shareUrl = (origin: string, seed: string, diff: string): string =>
  `${origin}/?seed=${encodeURIComponent(seed)}&diff=${diff}&g=${SHARE_G}`;

/** In-game share/address-bar query (URLSearchParams order: seed, diff, g, [mode]). */
export function shareQuery(seed: string, diff: string, mode: 'single' | 'coop' | 'versus'): string {
  const p = new URLSearchParams({ seed, diff, g: SHARE_G });
  if (mode !== 'single') p.set('mode', mode);
  return p.toString();
}
