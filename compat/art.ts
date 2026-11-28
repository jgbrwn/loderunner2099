// `npm run compat:art` — renders the game's procedural art with node-canvas, using the exact drawing code the web
// build runs, into compat/art/ (gitignored): one atlas PNG per theme, every backdrop layer per variant, the CRT
// overlay, and manifest.json describing frames and layer motion. Format: see compat/SPEC.md "Art export".
import { createCanvas } from 'canvas';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { THEMES, CONFIG } from '../src/config';
import { setCanvasFactory } from '../src/graphics/canvas';
import { buildAtlas, P2_COLOR } from '../src/graphics/TileGraphics';
import { Background, BG_LAYER_SIZE } from '../src/graphics/Background';
import { drawCRTOverlay } from '../src/graphics/CRTOverlay';
import { stableStringify } from './stableJson';

const hex = (c: number | undefined) => (c === undefined ? undefined : '#' + c.toString(16).padStart(6, '0'));

export async function main(args: string[] = []) {
  const out = resolve(process.cwd(), args[0] ?? 'compat/art');
  setCanvasFactory((w, h) => createCanvas(w, h) as unknown as HTMLCanvasElement);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const png = (file: string, c: HTMLCanvasElement) => writeFileSync(resolve(out, file), (c as any).toBuffer('image/png'));

  const themes: Record<string, unknown> = {};
  for (const [key, theme] of Object.entries(THEMES)) {
    const { canvas, frames } = buildAtlas(theme);
    png(`atlas-${key}.png`, canvas);
    const backgrounds = [];
    for (let v = 0; v < Background.variants(theme); v++) {
      backgrounds.push(Background.defs(theme, v).map((d, i) => {
        const file = `bg-${key}-v${v}-${i}.png`;
        png(file, Background.drawLayer(theme, v, i));
        return { file, vx: d.vx, vy: d.vy, alpha: d.alpha };
      }));
    }
    const { id: _id, ...rest } = theme;
    const colors = Object.fromEntries(Object.entries(rest).filter(([, x]) => typeof x === 'number').map(([k, x]) => [k, hex(x as number)]));
    themes[key] = {
      name: theme.name, material: theme.material ?? 'circuit', glow: !!theme.glow, scanlines: !!theme.scanlines, colors,
      atlas: `atlas-${key}.png`, atlasSize: [canvas.width, canvas.height],
      frameOrder: frames.map(f => f.name),
      frames: Object.fromEntries(frames.map(f => [f.name, [f.x, f.y, f.w, f.h]])),
      backgrounds,
    };
  }
  png('crt-scanlines.png', drawCRTOverlay());

  const manifest = {
    cell: 32, atlasCols: 16, bgLayerSize: BG_LAYER_SIZE, gameSize: [CONFIG.GAME_WIDTH, CONFIG.GAME_HEIGHT],
    p2Color: hex(P2_COLOR), crt: 'crt-scanlines.png', themes,
  };
  writeFileSync(resolve(out, 'manifest.json'), stableStringify(manifest));
  console.log(`wrote ${Object.keys(themes).length} themes to ${out}`);
}
