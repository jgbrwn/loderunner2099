import { describe, it, expect, beforeEach } from 'vitest';
import { saveRun, loadRun, clearRun, type SavedRun } from './ResumeRun';

// Minimal localStorage shim (node test environment has none).
const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as any).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
});

const run: SavedRun = {
  seed: '9CNAP7', difficulty: 'normal', level: 4, mode: 'single',
  lives: 5, scores: [12345, 0], wins: [0, 0], unlimited: false,
};

describe('resume run', () => {
  it('round-trips seed, difficulty, level, lives, scores and unlimited', () => {
    saveRun({ ...run, unlimited: true, scores: [111, 222], mode: 'coop' });
    const r = loadRun()!;
    expect(r.seed).toBe('9CNAP7');
    expect(r.difficulty).toBe('normal');
    expect(r.level).toBe(4);
    expect(r.lives).toBe(5);
    expect(r.scores).toEqual([111, 222]);
    expect(r.unlimited).toBe(true);
    expect(r.mode).toBe('coop');
  });

  it('is empty before anything is saved and after clearing', () => {
    expect(loadRun()).toBeNull();
    saveRun(run);
    expect(loadRun()).not.toBeNull();
    clearRun();
    expect(loadRun()).toBeNull();
  });

  it('a new run overwrites the previous one', () => {
    saveRun(run);
    saveRun({ ...run, seed: 'ABC123', level: 1, lives: 3 });
    expect(loadRun()!.seed).toBe('ABC123');
    expect(loadRun()!.level).toBe(1);
  });

  it('rejects corrupt or nonsensical saves instead of crashing the menu', () => {
    store.set('lr2099.run', 'not json');
    expect(loadRun()).toBeNull();
    for (const bad of [
      { ...run, seed: '!!bad seed!!' },
      { ...run, difficulty: 'impossible' },
      { ...run, level: 0 },
      { ...run, level: -3 },
      { ...run, level: NaN },
      { ...run, level: 1e9 },
    ]) {
      store.set('lr2099.run', JSON.stringify(bad));
      expect(loadRun(), JSON.stringify(bad)).toBeNull();
    }
  });

  it('tolerates a save with missing fields', () => {
    store.set('lr2099.run', JSON.stringify({ seed: '9CNAP7', difficulty: 'hard', level: 7 }));
    const r = loadRun()!;
    expect(r.level).toBe(7);
    expect(r.mode).toBe('single');
    expect(r.lives).toBeGreaterThanOrEqual(1);
    expect(r.scores).toEqual([0, 0]);
    expect(r.unlimited).toBe(false);
  });

  it('a private-mode storage failure is not fatal', () => {
    (globalThis as any).localStorage = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
    };
    expect(() => saveRun(run)).not.toThrow();
    expect(loadRun()).toBeNull();
    expect(() => clearRun()).not.toThrow();
  });
});
