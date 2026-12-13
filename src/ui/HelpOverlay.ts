import Phaser from 'phaser';
import { CONFIG, type Theme } from '../config';
import { controlSections, type ControlContext } from './ControlsReference';
import { hex, mix } from '../graphics/color';

/** Translucent, two-column Phaser reference card. All content comes from ControlsReference. */
export class HelpOverlay {
  readonly root: Phaser.GameObjects.Container;
  private graphics: Phaser.GameObjects.Graphics;
  private texts: Phaser.GameObjects.Text[] = [];
  onClose?: () => void;

  constructor(private scene: Phaser.Scene, private theme: Theme, ctx: ControlContext, fromPause: boolean) {
    const W = CONFIG.GAME_WIDTH, H = CONFIG.GAME_HEIGHT;
    this.root = scene.add.container(0, 0).setDepth(2000); // above the CRT overlay and pause card
    this.graphics = scene.add.graphics();
    this.root.add(this.graphics);

    const title = this.text(48, 27, 'CONTROLS / HELP', 25, '#ffffff', 0, 0.5);
    title.setFontStyle('bold');
    const subtitle = 'PAUSED · T C M B + − F11 WORK HERE';
    this.text(48, 62, subtitle, 13, hex(theme.hudText));
    const close = this.text(W - 48, 31, 'H  CLOSE', 12, hex(theme.hudText), 1, 0.5);
    close.setInteractive({ useHandCursor: true }).on('pointerup', () => this.onClose?.());

    const sections = controlSections(ctx);
    const rows = sections.reduce((n, s) => n + s.rows.length, 0);
    // Compact only when the shared reference grows; the current desktop reference fits at 13px.
    const size = rows > 27 ? 12 : 13;
    const line = size + 3;
    const left = 48, right = 494, colW = 418;
    let y = [96, 96];
    sections.forEach((section, si) => {
      const col = si < 2 ? 0 : 1;
      const x = col === 0 ? left : right;
      this.text(x, y[col], section.title, 14, si === 0 ? '#ff9ef5' : hex(theme.hudText));
      y[col] += 22;
      for (const row of section.rows) {
        const label = this.text(x + 8, y[col], row.action, size, '#c8d8e8');
        const value = this.text(x + colW, y[col], row.keys, size, '#ffdd77', 1);
        // Keep long reference values in their own column rather than colliding with the labels.
        const max = Math.max(120, colW - label.width - 16);
        if (value.width > max) {
          value.setOrigin(0, 0).setX(x + 12).setY(y[col] + line - 1);
          value.setFontSize(size - 1).setWordWrapWidth(colW - 12);
          y[col] += value.height + 5;
        } else y[col] += line;
      }
      y[col] += 10;
    });
    const panelBottom = Math.min(H - 48, Math.max(380, Math.max(...y) + 3));
    this.text(W / 2, H - 34, fromPause
      ? 'H / P RESUME   ·   ESC / BACK RETURN TO PAUSE   ·   R / N: USE PAUSE MENU'
      : 'H / ESC / BACK / P RESUME   ·   R / N: USE PAUSE MENU   ·   MOVEMENT & DIGGING PAUSED',
      12, '#a9b9ce', 0.5, 0.5);
    this.draw(panelBottom);
  }

  private text(x: number, y: number, value: string, size: number, color: string, ox = 0, oy = 0): Phaser.GameObjects.Text {
    const t = this.scene.add.text(x, y, value, {
      fontFamily: 'monospace', fontSize: `${size}px`, color, lineSpacing: 2,
    }).setOrigin(ox, oy).setResolution(2);
    this.texts.push(t); this.root.add(t);
    return t;
  }

  private draw(bottom: number): void {
    const W = CONFIG.GAME_WIDTH, H = CONFIG.GAME_HEIGHT, g = this.graphics;
    g.clear();
    g.fillStyle(0x02030b, 0.76).fillRect(0, 0, W, H);
    g.fillStyle(this.theme.hudBg, 0.94).fillRoundedRect(28, 16, W - 56, H - 32, 14);
    g.lineStyle(2, this.theme.hudText, 0.85).strokeRoundedRect(28, 16, W - 56, H - 32, 14);
    g.lineStyle(1, mix(this.theme.hudText, this.theme.hudBg, 0.55), 0.8);
    g.lineBetween(48, 80, W - 48, 80);
    g.lineBetween(474, 94, 474, bottom);
    g.lineBetween(48, H - 54, W - 48, H - 54);
  }

  setTheme(theme: Theme): void { this.theme = theme; this.draw(Math.min(CONFIG.GAME_HEIGHT - 48, 478)); }
  destroy(): void { this.root.destroy(true); }
}
