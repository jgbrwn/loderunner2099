// The single control reference used by Options > Controls and the in-game help overlay.
// Keep these descriptions in sync with InputManager, GameScene's Phaser shortcuts, and the TV/pad docs.
export interface ControlRow { action: string; keys: string }
export interface ControlSection { title: string; rows: ControlRow[] }

export interface ControlContext {
  twoPlayer: boolean;
  /** Versus is a shared-keyboard two-player game, but each player has a separate board. */
  versus?: boolean;
  tv?: boolean;
}

export function controlSections(ctx: ControlContext): ControlSection[] {
  const sections: ControlSection[] = [];
  if (ctx.twoPlayer) {
    sections.push({ title: ctx.versus ? 'VERSUS · SHARED KEYBOARD' : 'CO-OP · SHARED KEYBOARD', rows: [
      { action: 'P1 MOVE', keys: 'W A S D' },
      { action: 'P1 DIG LEFT / RIGHT', keys: 'Q / E  ·  Z / X' },
      { action: 'P2 MOVE', keys: 'ARROWS  ·  I J K L  ·  NUMPAD 8 2 4 6' },
      { action: 'P2 DIG LEFT / RIGHT', keys: ', / .  ·  U / O  ·  NUMPAD 7 / 9' },
      { action: 'P2 NUMPAD 5', keys: 'DOWN (GAMEPLAY ONLY)' },
    ] });
  } else {
    sections.push({ title: 'KEYBOARD', rows: [
      { action: 'MOVE', keys: 'ARROWS  ·  WASD  ·  NUMPAD 8 2 4 6' },
      { action: 'NUMPAD 5', keys: 'DOWN (GAMEPLAY ONLY)' },
      { action: 'DIG LEFT / RIGHT', keys: 'Z / X  ·  Q / E  ·  NUMPAD 7 / 9' },
    ] });
  }
  sections.push({ title: 'IN GAME', rows: [
    { action: 'CONTROLS / HELP', keys: 'H  ·  PAUSE MENU → CONTROLS / HELP' },
    { action: 'PAUSE / PAUSE MENU', keys: 'P  ·  PAUSE / MEDIA ⏯  ·  GAMEPAD START' },
    { action: 'BACK / MENU BACK', keys: 'ESC / BACKSPACE / BACK  ·  GAMEPAD SELECT' },
    { action: 'QUIT TO MAIN MENU', keys: 'PAUSE MENU → QUIT TO MENU' },
    { action: 'RESTART LEVEL', keys: 'R IN PLAY  ·  PAUSE MENU IN HELP' },
    { action: 'NEW SEED / NEW RUN', keys: 'N IN PLAY  ·  PAUSE MENU IN HELP' },
    { action: 'GAME SPEED', keys: '+ / −  ·  NUMPAD + / −' },
    { action: 'LEVEL ART / CRT', keys: 'T / C' },
    { action: 'SOUND FX / MUSIC MODE', keys: 'M / B' },
    { action: 'SEED LINK', keys: 'CLICK / TAP “SEED …” IN HUD TO COPY' },
    { action: 'HELP CLOSE', keys: 'H / ESC / BACK / P  ·  T C M B + − F11 WORK HERE' },
    { action: 'FULLSCREEN', keys: 'F11 (BROWSER / DEVICE)  ·  PAUSE MENU OPTION' },
  ] });
  sections.push({ title: 'GAMEPAD', rows: [
    { action: 'MOVE', keys: 'D-PAD / LEFT STICK' },
    { action: 'DIG LEFT / RIGHT', keys: 'X / B  ·  LB / RB  ·  LT / RT' },
    { action: 'PAUSE / BACK', keys: 'START / SELECT' },
    { action: 'MENU OK / BACK', keys: 'A / SELECT  ·  DIG BUTTONS IN PAUSE' },
  ] });
  sections.push({ title: ctx.tv ? 'TV REMOTE & PHONE PAD' : 'TV / PHONE PAIRING', rows: [
    { action: 'TV PAIRING', keys: ctx.tv ? 'MAIN MENU → PAIR A CONTROLLER' : 'MAIN MENU → PLAY ON TV · TV: PAIR A CONTROLLER' },
    { action: 'PHONE / REMOTE MOVE', keys: 'D-PAD / DIRECTIONS  ·  A / B = DIG LEFT / RIGHT' },
    { action: 'PHONE / REMOTE SYSTEM', keys: 'PAUSE = PAUSE MENU  ·  BACK / OK = MENUS' },
    { action: 'REMOTE / TV DIG', keys: '⏪ / ⏩  ·  PREVIOUS / NEXT  ·  CHANNEL UP / DOWN' },
    { action: 'TV HELP', keys: 'PAUSE → CONTROLS / HELP  ·  BACK RETURNS TO PAUSE' },
  ] });
  return sections;
}

export function controlsHTML(sections: ControlSection[]): string {
  const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  return sections.map(section => `<section class="controls-section"><h3>${esc(section.title)}</h3><table>${section.rows.map(row => `<tr><td>${esc(row.action)}</td><td class="n">${esc(row.keys)}</td></tr>`).join('')}</table></section>`).join('');
}

