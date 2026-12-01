// Unified input: keyboard (2 key sets), Gamepad API, touch, TV remote keys, remote phone pads.
// A single global instance owns all window listeners, so scenes never leak them.
export interface InputActions {
  left: boolean; right: boolean; up: boolean; down: boolean;
  digLeft: boolean; digRight: boolean;
  pause: boolean; back: boolean; confirm: boolean;
}
export type Action = keyof InputActions;
export const ACTIONS: Action[] = ['left', 'right', 'up', 'down', 'digLeft', 'digRight', 'pause', 'back', 'confirm'];
const GAMEPLAY_ACTIONS: Action[] = ['left', 'right', 'up', 'down', 'digLeft', 'digRight'];
export const emptyActions = (): InputActions =>
  ({ left: false, right: false, up: false, down: false, digLeft: false, digRight: false, pause: false, back: false, confirm: false });

export interface InputSource {
  /** OR this source's state for `player` into out. */
  poll(player: number, out: InputActions): void;
  destroy?(): void;
}

/** Key bindings by KeyboardEvent.code or .key. Rebindable via setBindings(). */
export type KeyBindings = Record<Action, string[]>;
const SYSTEM: Pick<KeyBindings, 'pause' | 'back' | 'confirm'> = {
  pause: ['KeyP', 'Pause', 'MediaPlayPause', 'MediaPlay', 'MediaPause'],
  back: ['Escape', 'Backspace', 'GoBack', 'BrowserBack'],
  confirm: ['Enter', 'NumpadEnter', 'Space'],
};
/** Original IBM-PC Lode Runner numeric keypad: 8/2/4/6 move, 7 dig left, 9 dig right. Matched by KeyboardEvent.code,
 *  so it works with NumLock on or off (and on Bluetooth keypads, whose code is Numpad* too). */
export const NUMPAD = { left: ['Numpad4'], right: ['Numpad6'], up: ['Numpad8'], down: ['Numpad2'], digLeft: ['Numpad7'], digRight: ['Numpad9'] };
/** Keypad centre. In a level it is a second down key (next to 2). Everywhere else it is unbound, exactly as before
 *  this change (only NumpadEnter selects in menus), so menu navigation is untouched. Like an arrow key it also covers
 *  NumLock off, where the browser reports 'Clear' (code 'NumLock' on Windows, 'Numpad5' on X11) and the key itself
 *  arrives as '5'. Matched by code/key, not keyCode. */
export const NUMPAD_DOWN = ['Numpad5', 'Clear', 'NumLock', '5'];
export const DEFAULT_BINDINGS: KeyBindings[] = [
  { // P1: arrows + WASD + numpad, dig Z/X, Q/E or numpad 7/9; TV remote media keys dig
    left: ['ArrowLeft', 'KeyA', ...NUMPAD.left], right: ['ArrowRight', 'KeyD', ...NUMPAD.right],
    up: ['ArrowUp', 'KeyW', ...NUMPAD.up], down: ['ArrowDown', 'KeyS', ...NUMPAD.down],
    digLeft: ['KeyZ', 'KeyQ', ...NUMPAD.digLeft, 'MediaRewind', 'MediaTrackPrevious', 'ChannelUp'],
    digRight: ['KeyX', 'KeyE', ...NUMPAD.digRight, 'MediaFastForward', 'MediaTrackNext', 'ChannelDown'], ...SYSTEM,
  },
  { // P2: IJKL, dig U/O
    left: ['KeyJ'], right: ['KeyL'], up: ['KeyI'], down: ['KeyK'], digLeft: ['KeyU'], digRight: ['KeyO'],
    pause: [], back: [], confirm: [],
  },
];
/** Shared keyboard, 2 players: P1 = WASD (dig Q/E or Z/X), P2 = arrows/IJKL/numpad (dig , . / U O / numpad 7 9). */
export const TWO_PLAYER_BINDINGS: KeyBindings[] = [
  { left: ['KeyA'], right: ['KeyD'], up: ['KeyW'], down: ['KeyS'], digLeft: ['KeyQ', 'KeyZ'], digRight: ['KeyE', 'KeyX'], ...SYSTEM },
  { left: ['ArrowLeft', 'KeyJ', ...NUMPAD.left], right: ['ArrowRight', 'KeyL', ...NUMPAD.right],
    up: ['ArrowUp', 'KeyI', ...NUMPAD.up], down: ['ArrowDown', 'KeyK', ...NUMPAD.down],
    digLeft: ['Comma', 'KeyU', ...NUMPAD.digLeft], digRight: ['Period', 'KeyO', ...NUMPAD.digRight], pause: [], back: [], confirm: [] },
];

/** A key set with nothing bound. */
const NO_KEYS: KeyBindings = { left: [], right: [], up: [], down: [], digLeft: [], digRight: [], pause: [], back: [], confirm: [] };

/** Merge gameplay-only aliases into a key set without touching the shared defaults. */
function mergeBindings(base: KeyBindings, extra?: KeyBindings): KeyBindings {
  if (!extra) return base;
  const out = { ...base } as KeyBindings;
  for (const a of ACTIONS) if (extra[a].length) out[a] = [...base[a], ...extra[a]];
  return out;
}
export class KeyboardSource implements InputSource {
  private down = new Set<string>();
  private bound = new Set<string>();
  /** keys pressed since the last frame: a tap shorter than one frame still registers */
  private tapped = new Set<string>();
  /** When false, letter keys (KeyA..KeyZ) are ignored, e.g. while a seed text field is focused in a menu. */
  letters = true;
  constructor(private target: Window, public bindings: KeyBindings[] = DEFAULT_BINDINGS) {
    this.rebuild();
    target.addEventListener('keydown', this.onDown);
    target.addEventListener('keyup', this.onUp);
    target.addEventListener('blur', this.onBlur);
  }
  setBindings(b: KeyBindings[]): void { this.bindings = b; this.rebuild(); }
  private rebuild() { this.bound = new Set(this.bindings.flatMap(b => Object.values(b).flat())); }
  private onDown = (e: KeyboardEvent) => {
    this.down.add(e.code); this.down.add(e.key); this.tapped.add(e.code); this.tapped.add(e.key);
    if ((this.bound.has(e.code) || this.bound.has(e.key)) && e.code !== 'Escape' && (e.target as HTMLElement | null)?.tagName !== 'INPUT') e.preventDefault();
  };
  /** A remote keyboard is injected into the TV's native event path. Phaser 4 still reads the
   * legacy numeric keyCode for its Key objects, while our InputManager reads code/key. Supply both. */
  remoteKey(code: string, key: string, down: boolean): void {
    if (!/^[A-Za-z0-9_]{1,40}$/.test(code) || key.length > 40) return;
    let keyCode = 0;
    if (/^Key[A-Z]$/.test(code)) keyCode = code.charCodeAt(3);
    else if (code === 'Equal') keyCode = 187;
    else if (code === 'Minus') keyCode = 189;
    else if (code === 'NumpadAdd') keyCode = 107;
    else if (code === 'NumpadSubtract') keyCode = 109;
    if (!keyCode) return; // only forwarded game shortcuts reach this path
    this.target.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key, keyCode, which: keyCode, bubbles: true }));
  }
  private onUp = (e: KeyboardEvent) => { this.down.delete(e.code); this.down.delete(e.key); };
  private onBlur = () => this.down.clear();
  endFrame(): void { this.tapped.clear(); }
  isDown(code: string): boolean { return this.down.has(code); }
  poll(player: number, out: InputActions): void {
    const b = this.bindings[player];
    if (!b) return;
    for (const a of ACTIONS) {
      if (!out[a] && b[a].some(k => (this.down.has(k) || this.tapped.has(k)) && (this.letters || !k.startsWith('Key')))) out[a] = true;
    }
  }
  destroy(): void {
    this.target.removeEventListener('keydown', this.onDown);
    this.target.removeEventListener('keyup', this.onUp);
    this.target.removeEventListener('blur', this.onBlur);
  }
}

/** Standard-mapping gamepads; connected pads are assigned to players in index order. */
export class GamepadSource implements InputSource {
  deadzone = 0.5;
  poll(player: number, out: InputActions): void {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return;
    const pads = Array.from(navigator.getGamepads()).filter((p): p is Gamepad => !!p && p.connected);
    const p = pads[player];
    if (!p) return;
    const b = (i: number) => !!p.buttons[i]?.pressed;
    const ax = p.axes[0] ?? 0, ay = p.axes[1] ?? 0;
    out.left ||= b(14) || ax < -this.deadzone;
    out.right ||= b(15) || ax > this.deadzone;
    out.up ||= b(12) || ay < -this.deadzone;
    out.down ||= b(13) || ay > this.deadzone;
    out.digLeft ||= b(2) || b(4) || b(6);
    out.digRight ||= b(1) || b(5) || b(7);
    out.confirm ||= b(0);
    out.pause ||= b(9);
    out.back ||= b(8);
  }
}

/** Generic state source, e.g. on-screen touch controls (player 0). */
export class StateSource implements InputSource {
  constructor(public player: number, public read: () => Partial<InputActions>) {}
  poll(player: number, out: InputActions): void {
    if (player !== this.player) return;
    const s = this.read();
    for (const a of ACTIONS) if (s[a]) out[a] = true;
  }
}

/** Phone controllers over WebSocket. Feed it decoded messages; it keeps the latest state per player. */
export class RemotePadSource implements InputSource {
  private state = new Map<number, InputActions>();
  /** Set full or partial action state for a player. */
  feed(player: number, actions: Partial<InputActions>): void {
    const s = this.state.get(player) ?? emptyActions();
    for (const a of ACTIONS) if (a in actions) s[a] = !!actions[a];
    this.state.set(player, s);
  }
  /** Accepts {p, a:{...}} or {player, actions:{...}} or {p, action, down}. Returns false if unrecognised. */
  feedMessage(msg: unknown): boolean {
    if (!msg || typeof msg !== 'object') return false;
    const m = msg as Record<string, any>;
    const player = Number(m.p ?? m.player ?? 0) | 0;
    if (m.a || m.actions) { this.feed(player, m.a ?? m.actions); return true; }
    if (typeof m.action === 'string' && (ACTIONS as string[]).includes(m.action)) { this.feed(player, { [m.action]: !!m.down }); return true; }
    return false;
  }
  disconnect(player: number): void { this.state.delete(player); }
  poll(player: number, out: InputActions): void {
    const s = this.state.get(player);
    if (s) for (const a of ACTIONS) if (s[a]) out[a] = true;
  }
}

export class InputManager {
  readonly keyboard: KeyboardSource | null;
  readonly gamepad = new GamepadSource();
  readonly remote = new RemotePadSource();
  /** Whether the gameplay-only keypad alias is active (see setGameplayAliases). */
  private aliasesOn = false;
  /** The key sets without aliases; the keyboard gets these, merged with aliases when enabled. */
  private base: KeyBindings[] = DEFAULT_BINDINGS;
  private extra: InputSource[] = [];
  private cur: InputActions[] = [emptyActions(), emptyActions()];
  private prev: InputActions[] = [emptyActions(), emptyActions()];
  private gameplayRelease = [false, false];

  constructor(target: Window | null = typeof window !== 'undefined' ? window : null) {
    this.keyboard = target ? new KeyboardSource(target) : null;
  }
  addSource(s: InputSource): () => void {
    this.extra.push(s);
    return () => { this.extra = this.extra.filter(x => x !== s); };
  }
  setTwoPlayerKeys(on: boolean): void {
    this.base = on ? TWO_PLAYER_BINDINGS : DEFAULT_BINDINGS;
    this.applyAliases();
  }
  /** Aliases that apply only while playing a level, so menu keys are unchanged. The scene enables them on entering
   *  a level and disables them on pausing / game over / leaving. */
  setGameplayAliases(on: boolean): void {
    this.aliasesOn = on;
    this.applyAliases();
  }
  /** The alias belongs to the keypad, so it follows the cluster: the key set that moves with 8/2/4/6 gets it (P1
   *  normally, P2 on a shared keyboard). No other key set gains a 5. */
  private applyAliases(): void {
    const alias = { ...NO_KEYS, down: [...NUMPAD_DOWN] };
    this.keyboard?.setBindings(this.base.map(b =>
      this.aliasesOn && NUMPAD.up.every(k => b.up.includes(k)) ? mergeBindings(b, alias) : b));
  }
  /** Android TV 2P with a BT controller: the remote and any keyboard/keypad (every key set) drive P1; the native
   *  controller drives P2. The keyboard must not also drive P2, or one key would move both players. */
  setTVRemoteP1(): void {
    const none: KeyBindings = { left: [], right: [], up: [], down: [], digLeft: [], digRight: [], pause: [], back: [], confirm: [] };
    this.base = [{ ...DEFAULT_BINDINGS[0] }, none];
    this.applyAliases();
  }
  /** Call once per frame before reading. */
  update(): void {
    for (let p = 0; p < this.cur.length; p++) {
      this.prev[p] = this.cur[p];
      const out = emptyActions();
      this.keyboard?.poll(p, out);
      this.gamepad.poll(p, out);
      this.remote.poll(p, out);
      for (const s of this.extra) s.poll(p, out);
      // Level entry (including TV idle wake-up) requires a fresh press. Unlike swallow(), this also holds
      // gamepad/phone controls at neutral until a real release, rather than only clearing their pressed edge.
      if (this.gameplayRelease[p]) {
        if (GAMEPLAY_ACTIONS.some(a => out[a])) for (const a of GAMEPLAY_ACTIONS) out[a] = false;
        else this.gameplayRelease[p] = false;
      }
      this.cur[p] = out;
    }
    this.keyboard?.endFrame();
  }
  get(player: number): InputActions { return this.cur[player] ?? emptyActions(); }
  justPressed(player: number, a: Action): boolean { return !!this.cur[player]?.[a] && !this.prev[player]?.[a]; }
  /** Any player pressed (menus). */
  anyJustPressed(a: Action): boolean { return this.cur.some((_, p) => this.justPressed(p, a)); }
  /** Ignore gameplay controls until they have returned to neutral; system controls remain available. */
  requireGameplayRelease(players: number[] = [0, 1]): void {
    for (const p of players) if (p >= 0 && p < this.gameplayRelease.length) this.gameplayRelease[p] = true;
  }
  /** Clear edge state (e.g. on scene change, so a held key doesn't re-trigger). */
  swallow(): void { this.prev = this.cur.map(c => ({ ...c })); }
}

let instance: InputManager | null = null;
export function getInput(): InputManager { return (instance ??= new InputManager()); }
