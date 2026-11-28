import { CONFIG } from '../config';
import { newCanvas } from './canvas';

/** CRT scanline + aperture-grille overlay (GAME_WIDTH x GAME_HEIGHT), drawn once and shown as an image by CRTEffect. */
export function drawCRTOverlay(): HTMLCanvasElement {
  const w = CONFIG.GAME_WIDTH, h = CONFIG.GAME_HEIGHT;
  const c = newCanvas(w, h);
  const ctx = c.getContext('2d')!;
  // scanlines (every other base row = every 2nd/4th device row at 1080p/4K)
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  for (let y = 1; y < h; y += 2) ctx.fillRect(0, y, w, 1);
  // faint RGB aperture-grille triads
  const tri = ['rgba(255,0,60,0.05)', 'rgba(0,255,90,0.04)', 'rgba(40,90,255,0.06)'];
  for (let x = 0; x < w; x++) { ctx.fillStyle = tri[x % 3]; ctx.fillRect(x, 0, 1, h); }
  return c;
}
