/**
 * Last run in progress, persisted to localStorage so a browser refresh (or a trip back to the menu) can resume it.
 *
 * A run is just (seed, difficulty, level): levels are generated deterministically, so resuming regenerates the
 * level exactly as it was and starts it from the top, with score and lives restored. No sim state is saved, so
 * this never touches the golden-fixture parity with the desktop game.
 *
 * The snapshot is taken when a level starts, i.e. it describes the level you are playing right now. Dying within
 * a level therefore keeps the same level, with the lives you had when you entered it; completing a level stores
 * the next one, including the +1 life and the score from the level you just cleared.
 */
import { DIFFICULTIES } from '../config';
import { normalizeSeed } from '../systems/Seed';

const KEY = 'lr2099.run';

export interface SavedRun {
  seed: string;
  difficulty: string;
  level: number;
  mode: 'single' | 'coop' | 'versus';
  lives: number;
  scores: number[];   // per input slot (session totals)
  wins: number[];     // versus rounds won, per board
  unlimited: boolean;
}

export function saveRun(r: SavedRun): void {
  try { localStorage.setItem(KEY, JSON.stringify(r)); } catch { /* private mode: resume just won't persist */ }
}

export function loadRun(): SavedRun | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<SavedRun>;
    // A stored seed must already be canonical; normalizing a mangled value would silently resume a *different*
    // level, so reject anything normalizeSeed would change.
    if (typeof v.seed !== 'string') return null;
    const seed = normalizeSeed(v.seed);
    if (seed !== v.seed) return null;
    const difficulty = v.difficulty ?? '';
    if (!seed || !DIFFICULTIES[difficulty]) return null;
    const level = Math.floor(Number(v.level));
    if (!(level >= 1 && level <= 9999)) return null;
    const mode = v.mode === 'coop' || v.mode === 'versus' ? v.mode : 'single';
    const nums = (a: unknown, n: number): number[] => {
      const out = Array.isArray(a) ? a.slice(0, n).map(x => Math.max(0, Math.floor(Number(x)) || 0)) : [];
      while (out.length < n) out.push(0);
      return out;
    };
    return {
      seed, difficulty, level, mode,
      lives: Math.max(1, Math.floor(Number(v.lives)) || DIFFICULTIES[difficulty].lives),
      scores: nums(v.scores, 2), wins: nums(v.wins, 2), unlimited: !!v.unlimited,
    };
  } catch { return null; }
}

export function clearRun(): void {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
