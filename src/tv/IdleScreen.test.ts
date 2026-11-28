import { describe, expect, it } from 'vitest';
import { idleEligible } from './IdleScreen';

function scenes(game?: { paused?: boolean; gameOver?: boolean; started?: boolean[] }) {
  return {
    isActive: (key: string) => key === (game ? 'GameScene' : 'MenuScene'),
    getScene: () => game && {
      paused: game.paused,
      gameOver: game.gameOver,
      boards: game.started?.map(started => ({ world: { started } })),
    },
  };
}

describe('TV idle eligibility', () => {
  it('allows the menu, pause, and game over', () => {
    expect(idleEligible(scenes())).toBe(true);
    expect(idleEligible(scenes({ paused: true, started: [true] }))).toBe(true);
    expect(idleEligible(scenes({ gameOver: true, started: [true] }))).toBe(true);
  });

  it('allows a level before its first gameplay input', () => {
    expect(idleEligible(scenes({ started: [false] }))).toBe(true);
  });

  it('does not interrupt active gameplay', () => {
    expect(idleEligible(scenes({ started: [true] }))).toBe(false);
  });

  it('waits for every versus board to be unstarted', () => {
    expect(idleEligible(scenes({ started: [false, false] }))).toBe(true);
    expect(idleEligible(scenes({ started: [true, false] }))).toBe(false);
  });

  it('does not treat an uninitialised or inactive game as a waiting level', () => {
    expect(idleEligible(scenes({}))).toBe(false);
    expect(idleEligible({ isActive: () => false, getScene: () => undefined })).toBe(false);
  });
});
