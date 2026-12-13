import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RadioPlayer } from './Radio';

class FakeAudio {
  static last: FakeAudio;
  paused = true;
  preload = '';
  src = '';
  volume = 1;
  play = vi.fn(async () => { this.paused = false; });
  pause = vi.fn(() => { this.paused = true; });
  load = vi.fn();
  removeAttribute = vi.fn();
  constructor() { FakeAudio.last = this; }
}

describe('RadioPlayer pause', () => {
  beforeEach(() => {
    vi.stubGlobal('Audio', FakeAudio);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('keeps a stream paused when its asynchronous start finishes', async () => {
    const radio = new RadioPlayer();
    const starting = radio.start(0.5, 'rp');
    radio.pause();
    await starting;
    expect(FakeAudio.last.paused).toBe(true);
    expect(FakeAudio.last.play).not.toHaveBeenCalled();
    radio.tryPlay();
    expect(FakeAudio.last.paused).toBe(false);
    radio.stop();
  });
});
