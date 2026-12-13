import Phaser from 'phaser';
import { CONFIG, type Theme } from '../config';
import { controlSections, type ControlContext, type ControlSection } from './ControlsReference';
import { hex, mix } from '../graphics/color';

export type Measure = (text: string, size: number, bold: boolean) => number;

export interface HelpRowLayout { action: string; keys: string[]; inline: boolean; h: number }
export interface HelpLayout { size: number; lineH: number; columns: { title: string; rows: HelpRowLayout[] }[][] }

export const HELP_GEOM = {
  left: 52, colW: 404, gap: 48, top: 94, bottom: 478, rowPad: 5, keyGap: 16, headH: 22, sectionGap: 9,
} as const;

/** Wrap at the shared " · " alternative separator first, then at spaces for a single long alternative. */
export function wrapKeys(keys: string, width: number, size: number, measure: Measure): string[] {
  const out: string[] = [];
  let cur = '';
  const add = (part: string, sep: string) => {
    const next = cur ? cur + sep + part : part;
    if (cur && measure(next, size, false) > width) { out.push(cur); cur = part; } else cur = next;
  };
  for (const alt of keys.split(/\s+·\s+/)) {
    if (measure(alt, size, false) <= width) add(alt, ' · ');
    else for (const word of alt.split(/\s+/).filter(Boolean)) add(word, ' ');
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Measure the whole card before creating objects. Rows are single-line only when both strings truly fit;
 * otherwise keys wrap below their action. If either column would cross the footer, the type shrinks.
 */
export function layoutHelp(sections: ControlSection[], measure: Measure): HelpLayout {
  const g = HELP_GEOM;
  for (let size = 13; ; size -= 0.5) {
    const lineH = size + 3;
    const measured = sections.map(section => {
      let h = g.headH + g.sectionGap;
      const rows = section.rows.map(r => {
        const inner = g.colW - 2 * g.rowPad;
        const inline = measure(r.action, size, false) + g.keyGap + measure(r.keys, size, false) <= inner;
        const keys = inline ? [r.keys] : wrapKeys(r.keys, inner - 8, size, measure);
        const rh = lineH * (inline ? 1 : 1 + keys.length) + 2 * g.rowPad;
        h += rh + 1;
        return { action: r.action, keys, inline, h: rh };
      });
      return { section: { title: section.title, rows }, h };
    });
    // Balance whole sections across the two columns by measured height, preserving reading order inside each
    // column. The column containing the first section is always the left column.
    let best: number[][] = [], bestH = Infinity;
    for (let mask = 0; mask < 1 << measured.length; mask++) {
      const cols = [[], []] as number[][];
      measured.forEach((_, i) => cols[(mask >> i) & 1].push(i));
      if (!cols[0].includes(0)) continue;
      const h = Math.max(...cols.map(c => c.reduce((n, i) => n + measured[i].h, 0)));
      if (h < bestH) { bestH = h; best = cols; }
    }
    if (g.top + bestH <= g.bottom || size <= 8) {
      return { size, lineH, columns: best.map(c => c.map(i => measured[i].section)) };
    }
  }
}

/**
 * The paused card is contextual: desktop/mobile play does not need TV pairing instructions, and TV play does
 * not need the PC keyboard block. OPTIONS → CONTROLS remains the complete shared reference.
 */
export function helpSections(ctx: ControlContext): ControlSection[] {
  const all = controlSections(ctx);
  return ctx.tv ? all.filter((_, i) => i !== 0) : all.filter(s => !s.title.startsWith('TV'));
}

let ctx: CanvasRenderingContext2D | null = null;
const canvasMeasure: Measure = (text, size, bold) => {
  ctx ??= document.createElement('canvas').getContext('2d');
  if (!ctx) return text.length * size * 0.62;
  ctx.font = `${bold ? 'bold ' : ''}${size}px monospace`;
  return ctx.measureText(text).width;
};

/** Translucent, two-column Phaser reference card. All content comes from ControlsReference. */
export class HelpOverlay {
  readonly root: Phaser.GameObjects.Container;
  private graphics: Phaser.GameObjects.Graphics;
  private layout: HelpLayout;
  private stripes: { x: number; y: number; w: number; h: number }[] = [];
  onClose?: () => void;

  constructor(private scene: Phaser.Scene, private theme: Theme, ctxInfo: ControlContext, fromPause: boolean) {
    const W = CONFIG.GAME_WIDTH, H = CONFIG.GAME_HEIGHT, g = HELP_GEOM;
    this.root = scene.add.container(0, 0).setDepth(2000); // above the CRT overlay and pause card
    this.graphics = scene.add.graphics();
    this.root.add(this.graphics);

    this.text(g.left, 30, 'CONTROLS / HELP', 24, '#ff9ef5', 0, 0.5).setFontStyle('bold');
    this.text(g.left, 61, 'PAUSED · T C M B + − F11 WORK HERE', 12, hex(theme.hudText));
    const close = this.text(W - g.left, 31, 'H  CLOSE', 12, hex(theme.hudText), 1, 0.5);
    close.setInteractive({ useHandCursor: true }).on('pointerup', () => this.onClose?.());

    this.layout = layoutHelp(helpSections(ctxInfo), canvasMeasure);
    const { size, lineH } = this.layout;
    this.layout.columns.forEach((sections, col) => {
      const x = g.left + col * (g.colW + g.gap);
      let y = g.top;
      sections.forEach((section, si) => {
        this.text(x + g.rowPad, y, section.title, 13, col === 0 && si === 0 ? '#ff9ef5' : '#00ffff').setFontStyle('bold');
        y += g.headH;
        section.rows.forEach((row, ri) => {
          if (ri % 2 === 0) this.stripes.push({ x, y, w: g.colW, h: row.h });
          this.text(x + g.rowPad, y + g.rowPad, row.action, size, '#c8d8e8');
          if (row.inline) this.text(x + g.colW - g.rowPad, y + g.rowPad, row.keys[0], size, '#ffdd77', 1);
          else row.keys.forEach((k, ki) => this.text(x + g.rowPad + 8, y + g.rowPad + lineH * (ki + 1), k, size, '#ffdd77'));
          y += row.h + 1;
        });
        y += g.sectionGap;
      });
    });
    this.text(W / 2, H - 33, fromPause
      ? 'H / P RESUME   ·   ESC / BACK RETURN TO PAUSE   ·   R / N: USE PAUSE MENU'
      : 'H / ESC / BACK / P RESUME   ·   R / N: USE PAUSE MENU   ·   MOVEMENT & DIGGING PAUSED',
      12, '#a9b9ce', 0.5, 0.5);
    this.draw();
  }

  private text(x: number, y: number, value: string, size: number, color: string, ox = 0, oy = 0): Phaser.GameObjects.Text {
    const t = this.scene.add.text(x, y, value, {
      fontFamily: 'monospace', fontSize: `${size}px`, color,
    }).setOrigin(ox, oy).setResolution(2);
    this.root.add(t);
    return t;
  }

  private draw(): void {
    const W = CONFIG.GAME_WIDTH, H = CONFIG.GAME_HEIGHT, g = this.graphics, G = HELP_GEOM;
    g.clear();
    g.fillStyle(0x02030b, 0.72).fillRect(0, 0, W, H);
    g.fillStyle(this.theme.hudBg, 0.93).fillRoundedRect(28, 14, W - 56, H - 28, 14);
    g.lineStyle(2, this.theme.hudText, 0.85).strokeRoundedRect(28, 14, W - 56, H - 28, 14);
    g.lineStyle(1, mix(this.theme.hudText, this.theme.hudBg, 0.55), 0.8);
    g.lineBetween(G.left, 80, W - G.left, 80);
    g.lineBetween(G.left + G.colW + G.gap / 2, G.top, G.left + G.colW + G.gap / 2, G.bottom);
    g.lineBetween(G.left, H - 52, W - G.left, H - 52);
    g.fillStyle(this.theme.hudText, 0.055);
    for (const r of this.stripes) g.fillRect(r.x, r.y, r.w, r.h);
  }

  setTheme(theme: Theme): void { this.theme = theme; this.draw(); }
  destroy(): void { this.root.destroy(true); }
}
