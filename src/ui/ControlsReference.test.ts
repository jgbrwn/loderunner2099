import { describe, expect, it } from 'vitest';
import { controlSections, controlsHTML } from './ControlsReference';

const text = (twoPlayer: boolean) => controlSections({ twoPlayer }).flatMap(s => [s.title, ...s.rows.flatMap(r => [r.action, r.keys])]).join('\n');

describe('shared controls reference', () => {
  it('documents every in-game shortcut and safe help behavior', () => {
    const t = text(false);
    for (const expected of [
      'Z / X', 'Q / E', 'NUMPAD 7 / 9', 'DOWN (GAMEPLAY ONLY)',
      'CONTROLS / HELP', 'R IN PLAY', 'N IN PLAY', 'CLICK / TAP',
      'P  ·  PAUSE / MEDIA', 'ESC / BACKSPACE / BACK', 'NUMPAD + / −',
      'LEVEL ART / CRT', 'T / C', 'SOUND FX / MUSIC MODE', 'M / B',
      'D-PAD / LEFT STICK', 'X / B', 'LB / RB', 'LT / RT',
      'PAIR A CONTROLLER', 'A / B = DIG LEFT / RIGHT', 'F11',
    ]) expect(t, expected).toContain(expected);
    expect(t).toContain('T C M B + − F11 WORK HERE');
    expect(t).toContain('QUIT TO MAIN MENU');
    expect(t).toContain('PAUSE MENU → QUIT TO MENU');
    expect(t).not.toMatch(/ESC\s*[×x]\s*2/i);
  });

  it('keeps both distinct shared-keyboard layouts exact', () => {
    const t = text(true);
    expect(t).toContain('P1 MOVE\nW A S D');
    expect(t).toContain('P1 DIG LEFT / RIGHT\nQ / E  ·  Z / X');
    expect(t).toContain('P2 MOVE\nARROWS  ·  I J K L  ·  NUMPAD 8 2 4 6');
    expect(t).toContain('P2 DIG LEFT / RIGHT\n, / .  ·  U / O  ·  NUMPAD 7 / 9');
    expect(t).toContain('P2 NUMPAD 5');
  });

  it('renders the same definitions for the DOM options page', () => {
    const sections = controlSections({ twoPlayer: true, versus: true, tv: true });
    const html = controlsHTML(sections);
    expect(html.match(/<section/g)).toHaveLength(sections.length);
    expect(html).toContain('VERSUS · SHARED KEYBOARD');
    expect(html).toContain('TV REMOTE &#38; PHONE PAD');
  });
});

describe('help overlay layout', () => {
  // Deliberately wider than DejaVu: Windows Consolas/fallback fonts must still fit.
  const wide = (s: string, size: number, bold: boolean) => s.length * size * (bold ? 0.66 : 0.64);
  it('keeps every row inside its column and above the footer', async () => {
    const { layoutHelp, helpSections, HELP_GEOM: g } = await import('./HelpOverlay');
    for (const ctx of [{ twoPlayer: false }, { twoPlayer: true }, { twoPlayer: true, versus: true, tv: true }, { twoPlayer: false, tv: true }]) {
      const lay = layoutHelp(helpSections(ctx), wide);
      expect(lay.size).toBeGreaterThanOrEqual(10.5);
      for (const col of lay.columns) {
        let y = g.top;
        for (const sec of col) {
          y += g.headH;
          for (const r of sec.rows) {
            for (const k of r.keys) expect(wide(k, lay.size, false), k).toBeLessThanOrEqual(g.colW - 2 * g.rowPad);
            if (r.inline) expect(wide(r.action, lay.size, false) + g.keyGap + wide(r.keys[0], lay.size, false)).toBeLessThanOrEqual(g.colW - 2 * g.rowPad);
            y += r.h + 1;
          }
          y += g.sectionGap;
        }
        expect(y).toBeLessThanOrEqual(g.bottom);
      }
    }
  });
});
