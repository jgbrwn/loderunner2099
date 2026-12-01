// Phone controller page (/pad?code=ABCD). Protocol: docs/overhaul/PROTOCOL.md.
import './pad.css';
import { makeDpad, makeButton, vibrate, DPAD_SVG, WIDGET_CSS, type Dir } from '../ui/dpad';
import { PAD_BITS } from '../platform/padBits';
import { keepAwake } from '../platform/wakeLock';
import { initPWA, isStandalone } from '../platform/pwa';
import { lockGestures } from '../platform/mobile';
import { DEFAULT_BINDINGS, NUMPAD_DOWN, type Action } from '../input/InputManager';

initPWA();
lockGestures();
const st = document.createElement('style');
st.textContent = WIDGET_CSS;
document.head.appendChild(st);

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const COLORS: Record<number, string> = { 1: '#00ff88', 2: '#ffcc00' };
const ALPH = /[^ABCDEFGHJKMNPQRSTUVWXYZ23456789]/g;
const ls = (k: string, v?: string) => { try { if (v === undefined) return localStorage.getItem(k) ?? ''; localStorage.setItem(k, v); } catch { /* private mode */ } return ''; };
const clientId = ls('lr2099.padId') || (ls('lr2099.padId', Math.random().toString(36).slice(2, 12)), ls('lr2099.padId'));

const q = new URLSearchParams(location.search);
const codeIn = $<HTMLInputElement>('code'), nameIn = $<HTMLInputElement>('name');
codeIn.value = (q.get('code') || q.get('room') || '').toUpperCase().replace(ALPH, '').slice(0, 4);
{
  const shared = ls('lr2099.playerName');
  nameIn.value = shared || ls('lr2099.padName');
  if (!shared && nameIn.value) ls('lr2099.playerName', nameIn.value.trim().slice(0, 12));
}
codeIn.addEventListener('input', () => { codeIn.value = codeIn.value.toUpperCase().replace(ALPH, '').slice(0, 4); });

let ws: WebSocket | null = null;
let autoJoin = false;
let code = '', slot = 0, wantSlot = '1', bits = 0, active = false, retry = 0, inPlay = true;
let retryTimer: ReturnType<typeof setTimeout> | undefined, pingAt = 0, rtt = 0;
const lastState: Record<string, any> = {};

$('joinForm').addEventListener('submit', e => {
  e.preventDefault();
  const sub = (e as SubmitEvent).submitter as HTMLElement | null;
  wantSlot = sub?.dataset.slot ?? '1';
  code = codeIn.value;
  if (code.length !== 4) { $('joinMsg').textContent = 'Enter the 4-character code from the TV'; return; }
  ls('lr2099.padName', nameIn.value.trim());
  ls('lr2099.playerName', nameIn.value.trim().slice(0, 12));
  history.replaceState(null, '', `${location.pathname}?code=${code}`);
  goFull();
  start();
});
$('leave').addEventListener('click', () => { ls('lr2099.padCode', ''); stop(''); });
$('switch').addEventListener('click', () => {
  ls('lr2099.padCode', '');
  stop('Scan the QR on the other TV, or type its code');
  codeIn.value = '';
  codeIn.focus();
});

// fullscreen + landscape on the first tap (also covers auto-rejoin, which has no user gesture)
function goFull(): void {
  if (!isStandalone() && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
  (screen.orientation as any)?.lock?.('landscape').catch?.(() => {});
}
document.addEventListener('pointerdown', function first() {
  document.removeEventListener('pointerdown', first, true);
  if (active && !DESKTOP) goFull();
}, true);

function start(): void {
  active = true; retry = 0; slot = 0;
  $('join').hidden = true; $('ctl').hidden = false;
  (document.activeElement as HTMLElement | null)?.blur?.(); // keyboard play: no focused button to trigger
  setWho(Number(wantSlot));
  connect();
}
function stop(msg: string): void {
  clearRemoteKeys();
  active = false;
  clearTimeout(retryTimer);
  const w = ws; ws = null; w?.close();
  setBits(0);
  $('join').hidden = false; $('ctl').hidden = true;
  $('joinMsg').textContent = msg;
}

function connect(): void {
  if (!active) return;
  const p = new URLSearchParams({ code, id: clientId });
  if (slot || wantSlot) p.set('slot', String(slot || wantSlot));
  if (nameIn.value.trim()) p.set('name', nameIn.value.trim().slice(0, 24));
  const w = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/pad?${p}`);
  ws = w;
  conn('connecting…');
  w.onopen = () => { retry = 0; send({ t: 'in', b: bits }); };
  w.onmessage = ev => { try { onMsg(JSON.parse(String(ev.data))); } catch { /* ignore */ } };
  w.onclose = ev => {
    if (ws !== w || !active) return;
    if (ev.reason === 'kicked') { ls('lr2099.padCode', ''); stop('Disconnected by the TV'); return; }
    ws = null;
    conn('reconnecting…', true);
    retryTimer = setTimeout(connect, Math.min(5000, 300 * 2 ** retry++));
  };
}
const send = (m: object) => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); };

const ERRORS: Record<string, string> = {
  no_room: 'No TV found with that code', slot_taken: 'That player is already taken', full: 'This TV has too many phones', rate_limited: 'Too many tries — wait a minute',
};
function onMsg(m: any): void {
  switch (m.t) {
    case 'joined':
      slot = m.slot; setWho(slot); tvUp(m.tv !== false);
      ls('lr2099.padCode', code); ls('lr2099.padSlot', String(slot));
      break;
    case 'error':
      if (m.error === 'slot_taken' && autoJoin) { autoJoin = false; wantSlot = ''; slot = 0; return; } // retry: first free
      if (m.error === 'no_room') ls('lr2099.padCode', '');
      stop(ERRORS[m.error] ?? `Error: ${m.error}`);
      break;
    case 'tv': tvUp(!!m.up); break;
    case 'pong': rtt = Math.round(performance.now() - pingAt); tvUp(!document.body.classList.contains('tvdown')); break;
    case 'slot': slot = m.slot; setWho(slot); break;
    case 'rumble': vibrate(Math.min(1000, Number(m.ms) || 60)); break;
    case 'event':
      vibrate(m.e === 'death' ? [80, 40, 120] as any : m.e === 'clear' ? [40, 30, 40, 30, 120] as any : 30);
      if (padSound) beep(String(m.e));
      document.body.classList.remove('flash'); void document.body.offsetWidth; document.body.classList.add('flash');
      break;
    case 'state': Object.assign(lastState, m); renderState(); break;
  }
}
function setWho(s: number): void {
  const c = COLORS[s] ?? '#88aaff';
  document.body.style.setProperty('--pc', c);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', '#05010f');
  $('who').textContent = s >= 3 ? `SPECTATOR ${s}` : `P${s}`;
}
function conn(t: string, bad = false): void { $('conn').textContent = t; document.body.classList.toggle('tvdown', bad); }
function tvUp(up: boolean): void { conn(up ? `● ${code}${rtt ? ` · ${rtt}ms` : ''}` : 'TV offline — waiting…', !up); }

function renderState(): void {
  const s = lastState;
  const play = !s.screen || s.screen === 'play';
  if (play !== inPlay) { setBits(bits & ~(PAD_BITS.digLeft | PAD_BITS.digRight | PAD_BITS.back | PAD_BITS.confirm | PAD_BITS.down)); inPlay = play; }
  document.body.classList.toggle('menu', !play);
  actA.textContent = play ? '◀ DIG' : 'BACK';
  actB.textContent = play ? 'DIG ▶' : 'OK';
  const parts: string[] = [];
  if (s.screen && s.screen !== 'play') parts.push(String(s.screen).toUpperCase());
  if (s.level) parts.push(`LEVEL ${s.level}`);
  if (s.lives !== undefined) parts.push(`♥${s.lives < 0 ? '∞' : s.lives}`);
  if (s.gold) parts.push(`◆${s.gold[0]}/${s.gold[1]}`);
  if (s.score !== undefined) parts.push(`${s.score}`);
  $('info').textContent = parts.join('  ');
}

function setBits(b: number): void {
  if (b === bits) return;
  bits = b;
  send({ t: 'in', b });
}
const hold = (a: Action, down: boolean) => setBits(down ? bits | PAD_BITS[a] : bits & ~PAD_BITS[a]);

// widgets
const dp = $('dpad');
dp.className = 'dpad';
dp.innerHTML = DPAD_SVG;
let dir: Dir = null;
makeDpad(dp, (d, d2) => {
  let b = bits & ~(PAD_BITS.left | PAD_BITS.right | PAD_BITS.up | PAD_BITS.down);
  if (d) b |= PAD_BITS[d];
  if (d2) b |= PAD_BITS[d2];
  dir = d;
  setBits(b);
});
for (const el of Array.from(document.querySelectorAll<HTMLElement>('.sys .tbtn'))) makeButton(el, d => hold(el.dataset.a as Action, d), 20);
const actA = $('actA'), actB = $('actB');
makeButton(actA, d => hold(inPlay ? 'digLeft' : 'back', d));
makeButton(actB, d => hold(inPlay ? 'digRight' : 'confirm', d));
renderState();

// KEYBOARD (a computer opened /pad): same keys as the desktop game, sent to the TV as pad bits.
// Always active (also helps tablets with a keyboard); the legend only shows on non-touch devices.
const DESKTOP = !matchMedia('(pointer: coarse)').matches; // phones & tablets report a coarse primary pointer
$('kbd').hidden = $('kbdJoin').hidden = !DESKTOP;
const KEYMAP = new Map<string, Action>();
for (const [a, codes] of Object.entries(DEFAULT_BINDINGS[0]) as [Action, string[]][]) for (const c of codes) if (!KEYMAP.has(c)) KEYMAP.set(c, a);
// Keypad centre acts as a second down key in a level only; elsewhere it is plain Enter (menus), so it stays out of
// KEYMAP and is added per press. Filtering through KEYMAP keeps this honest if an alias ever becomes a binding.
const downAliases = new Set(NUMPAD_DOWN.filter(c => !KEYMAP.has(c)));
const aliasOf = (e: KeyboardEvent): Action | undefined =>
  inPlay && (downAliases.has(e.code) || downAliases.has(e.key)) ? 'down' : undefined;
const keysDown = new Map<string, Action>();
const forwardedKeys = new Set<string>();
const SHORTCUTS = new Set(['KeyT', 'KeyC', 'KeyM', 'KeyB', 'KeyR', 'KeyN', 'Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract']);
const clearRemoteKeys = (): void => {
  for (const code of forwardedKeys) send({ t: 'key', code, key: code.startsWith('Key') ? code.slice(3).toLowerCase() : code, down: false });
  forwardedKeys.clear();
};
const btnFor = (a: Action): HTMLElement | null => a === 'digLeft' || a === 'back' && !inPlay ? actA : a === 'digRight' || a === 'confirm' && !inPlay ? actB
  : document.querySelector<HTMLElement>(`.sys .tbtn[data-a="${a}"]`);
function keyBits(): void {
  let b = 0;
  for (const a of keysDown.values()) b |= PAD_BITS[a];
  for (const el of Array.from(document.querySelectorAll('.tbtn.kon'))) el.classList.remove('kon');
  for (const a of keysDown.values()) btnFor(a)?.classList.add('kon');
  setBits(b);
}
const onKey = (down: boolean) => (e: KeyboardEvent) => {
  if (!active || (e.target as HTMLElement | null)?.tagName === 'INPUT' || e.ctrlKey || e.metaKey || e.altKey) return;
  const a = KEYMAP.get(e.code) ?? aliasOf(e);
  if (a) {
    e.preventDefault();
    if (down) { if (e.repeat && keysDown.has(e.code)) return; keysDown.set(e.code, a); } else keysDown.delete(e.code);
    keyBits();
    return;
  }
  if (!SHORTCUTS.has(e.code)) return;
  e.preventDefault();
  if (down && e.repeat && forwardedKeys.has(e.code)) return;
  if (down) forwardedKeys.add(e.code); else forwardedKeys.delete(e.code);
  send({ t: 'key', code: e.code, key: e.key, down });
};
addEventListener('keydown', onKey(true));
addEventListener('keyup', onKey(false));
addEventListener('blur', () => { keysDown.clear(); clearRemoteKeys(); keyBits(); });

// "Sound on phone" (opt-in; audio normally plays on the TV only): tiny WebAudio SFX for TV events.
let padSound = ls('lr2099.padSound') === '1';
let actx: AudioContext | null = null;
const SFX: Record<string, [number, number, number][]> = {   // [freq, start s, dur s]
  gold: [[988, 0, 0.06], [1319, 0.06, 0.1]], trap: [[330, 0, 0.08], [247, 0.08, 0.12]],
  death: [[392, 0, 0.12], [294, 0.12, 0.12], [196, 0.24, 0.3]], clear: [[523, 0, 0.1], [659, 0.1, 0.1], [784, 0.2, 0.1], [1047, 0.3, 0.25]],
};
function beep(e: string): void {
  const notes = SFX[e];
  if (!notes) return;
  try {
    actx ??= new AudioContext();
    if (actx.state === 'suspended') void actx.resume();
    const t0 = actx.currentTime + 0.01;
    for (const [f, st, d] of notes) {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = 'square'; o.frequency.value = f;
      g.gain.setValueAtTime(0.08, t0 + st); g.gain.exponentialRampToValueAtTime(0.001, t0 + st + d);
      o.connect(g).connect(actx.destination); o.start(t0 + st); o.stop(t0 + st + d + 0.02);
    }
  } catch { /* no audio */ }
}
const sndBtn = document.createElement('button');
sndBtn.className = 'leave';
const sndLabel = () => { sndBtn.textContent = padSound ? '🔊 SOUND ON PHONE' : '🔇 SOUND ON TV'; };
sndLabel();
sndBtn.addEventListener('click', () => {
  padSound = !padSound; ls('lr2099.padSound', padSound ? '1' : '0'); sndLabel();
  if (padSound) beep('gold');   // also unlocks audio on iOS (user gesture)
});
$('leave').before(sndBtn);

// D-pad size (phone preference; smaller = more thumb travel headroom, larger = easier to hit).
const sizes = [0.6, 0.8, 1, 1.2];
let dscale = Number(ls('lr2099.dpadScale')) || 1;
const sizeBtn = document.createElement('button');
sizeBtn.className = 'leave';
const sizeLabel = () => {
  sizeBtn.textContent = `D-PAD SIZE: ${Math.round(dscale * 100)}%`;
  document.documentElement.style.setProperty('--dpad-scale', String(dscale));
};
sizeLabel();
sizeBtn.addEventListener('click', () => {
  const i = sizes.findIndex(v => v >= dscale - 0.01);
  dscale = sizes[(i + 1) % sizes.length];
  ls('lr2099.dpadScale', String(dscale)); sizeLabel(); vibrate(10);
});
sndBtn.after(sizeBtn);

setInterval(() => send({ t: 'in', b: bits }), 1000); // keepalive / resync
setInterval(() => { pingAt = performance.now(); send({ t: 'ping' }); }, 3000);
keepAwake(() => active);
addEventListener('blur', () => setBits(0));
document.addEventListener('visibilitychange', () => { if (document.hidden) setBits(0); else if (active && !ws) connect(); });
void dir;

// Auto-rejoin: the last TV this phone used (or an explicit ?slot=), unless the QR points at a different TV.
const saved = ls('lr2099.padCode');
if (!codeIn.value && saved) codeIn.value = saved;
if (codeIn.value.length === 4 && (q.get('slot') || codeIn.value === saved)) {
  wantSlot = q.get('slot') || ls('lr2099.padSlot') || '';
  if (!['1', '2', 'spec'].includes(wantSlot)) wantSlot = wantSlot && Number(wantSlot) > 2 ? 'spec' : '';
  code = codeIn.value; autoJoin = true; start();
}
