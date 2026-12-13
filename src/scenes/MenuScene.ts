import Phaser from 'phaser';
import { CONFIG, THEMES, DIFFICULTIES } from '../config';
import { generateSeedCode } from '../utils/SeededRandom';
import { SEED_RE, normalizeSeed, dailySeed, shareUrl as seedShareUrl } from '../systems/Seed';
import { getSoundManager } from '../audio/SoundManager';
import { getInput } from '../input/InputManager';
import { getHighScores } from '../systems/HighScores';
import { Settings } from '../systems/Settings';
import { loadRun } from '../systems/ResumeRun';
import { AttractDemo } from '../menu/AttractDemo';
import { MenuUI, textInput, type Page, type Item } from '../menu/MenuUI';
import { canInstall, iosInstallHint, onInstallAvailable, promptInstall } from '../platform/pwa';
import { fullscreenSupported, isFullscreen, toggleFullscreen, onFullscreenChange } from '../platform/fullscreen';
import type { TVPairing } from '../platform/pairing';
import { controlsHTML, controlSections } from '../ui/ControlsReference';

type Mode = 'single' | 'coop' | 'versus';
const DIFFS = ['easy', 'normal', 'hard', 'ninja'];
let deepLinkDone = false;

export const isTV = (): boolean => !!(window as any).__LR_TV__;
const shareUrl = (seed: string, diff: string): string => seedShareUrl(location.origin, seed, diff);

export class MenuScene extends Phaser.Scene {
  private ui: MenuUI | null = null;
  private demo: AttractDemo | null = null;
  private starting = false;
  private seed = '';
  private diff = 'normal';

  constructor() { super({ key: 'MenuScene' }); }

  /** TV back key (window.lr2099OnBack): false at the root menu. */
  back(): boolean { return this.ui ? this.ui.back() : false; }

  create(): void {
    this.starting = false;
    this.events.once('shutdown', this.cleanup, this);
    this.cameras.main.setBackgroundColor(THEMES.cyber.background);
    this.input.keyboard?.resetKeys();
    const im = getInput();
    if (im.keyboard) im.keyboard.letters = false;
    im.swallow();
    const resumeAudio = () => getSoundManager().resume();
    this.input.once('pointerdown', resumeAudio);
    this.input.keyboard?.on('keydown', resumeAudio);
    window.addEventListener('keydown', resumeAudio, { once: true });
    getSoundManager().playMenuMusic();

    this.demo = new AttractDemo(this);
    const ui = this.ui = new MenuUI(isTV());
    this.seed = Settings.lastSeed;
    this.diff = DIFFS.includes(localStorage.getItem('lr2099.diff') ?? '') ? localStorage.getItem('lr2099.diff')! : 'normal';

    const tv = this.registry.get('tvPairing') as TVPairing | undefined;
    if (tv) {
      tv.sendState({ screen: 'menu' });
      ui.sideRender = (el, big) => this.renderPairing(el, tv, big);
      const upd = () => ui.renderSide();
      this.game.events.on('tvpairing', upd);
      ui.onDestroy(() => this.game.events.off('tvpairing', upd));
    }
    ui.onDestroy(onInstallAvailable(() => ui.render()));
    ui.onDestroy(onFullscreenChange(() => ui.render()));
    ui.push(this.mainPage(tv));
    if (!this.deepLink()) this.cameras.main.fadeIn(300);
  }

  private cleanup(): void {
    this.ui?.destroy(); this.ui = null;
    this.demo?.destroy(); this.demo = null;
    const im = getInput();
    if (im.keyboard) im.keyboard.letters = true;
  }

  update(time: number, delta: number): void {
    const im = getInput();
    im.update();
    this.demo?.update(time, delta);
    if (!this.starting) this.ui?.poll();
  }

  // ---------------- pages ----------------
  private mainPage(tv?: TVPairing): Page {
    const items: Item[] = [
      { label: () => { const r = loadRun(); return r ? `RESUME ${r.seed} L${r.level}` : 'RESUME'; },
        value: () => { const r = loadRun(); return r ? `${r.difficulty.toUpperCase()}${r.unlimited ? ' ∞' : ''}` : ''; },
        visible: () => !!loadRun(), cls: 'accent', act: () => this.resume() },
      { label: 'PLAY', act: () => this.ui!.push(this.diffPage('single')), cls: 'accent' },
      { label: tv ? 'CO-OP' : '2 PLAYERS', act: () => this.ui!.push(tv ? this.diffPage('coop') : this.twoPage()) },
      { label: 'VERSUS', act: () => this.ui!.push(this.diffPage('versus')), visible: () => !!tv },
      { label: 'DAILY SEED', value: undefined, act: () => this.start('single', 'normal', dailySeed()) },
      { label: 'ENTER SEED', act: () => this.ui!.push(this.seedPage()) },
    ];
    if (tv) items.push(
      { label: 'PAIR A CONTROLLER', act: () => this.ui!.push({ title: 'PAIR A PHONE', side: true, items: [{ label: 'DONE', act: () => this.ui!.back() }] }) },
      { label: 'DISCONNECT CONTROLLERS', act: () => { tv.kickAll(); this.ui!.toast('CONTROLLERS DISCONNECTED'); } },
      { label: 'NEW PAIRING CODE', act: () => { tv.newCode(); this.ui!.toast('NEW CODE'); } },
    );
    items.push(
      { label: 'PLAYER NAME', value: () => Settings.playerName || 'PLAYER', act: () => this.ui!.push(this.namePage()) },
      { label: 'OPTIONS', act: () => this.ui!.push(this.optionsPage()) },
      { label: 'HIGH SCORES', act: () => this.ui!.push(this.scoresPage()) },
      { label: 'PLAY ON TV', visible: () => !tv, act: () => this.ui!.push(this.tvPage()) },
      { label: 'GET THE DESKTOP VERSION!', cls: 'accent',
        act: () => { window.open('https://jgbrwn.itch.io/lode-runner-2099', '_blank', 'noopener,noreferrer'); } },
      { label: 'INSTALL APP', visible: () => !tv && (canInstall() || iosInstallHint()), act: () => this.install() },
      { label: () => (isFullscreen() ? 'EXIT FULLSCREEN' : 'FULLSCREEN'), visible: () => !(window as any).__LR_APP__ && fullscreenSupported(),
        act: () => { void toggleFullscreen(); } },
    );
    return { items };
  }

  private twoPage(): Page {
    return {
      title: '2 PLAYERS',
      body: 'P1: WASD + Q/E  ·  P2: ARROWS / IJKL + U/O / NUMPAD<br>or gamepads',
      items: [
        { label: 'CO-OP  (ONE BOARD)', act: () => this.ui!.push(this.diffPage('coop')) },
        { label: 'VERSUS (SPLIT SCREEN)', act: () => this.ui!.push(this.diffPage('versus')) },
        { label: 'BACK', act: () => this.ui!.back(), cls: 'dim' },
      ],
    };
  }

  private diffPage(mode: Mode, seed?: string): Page {
    const items: Item[] = DIFFS.map(d => ({
      label: d.toUpperCase(),
      act: () => this.start(mode, d, seed),
    }));
    if (mode !== 'versus') items.push(this.livesItem());
    items.push({ label: 'BACK', act: () => this.ui!.back(), cls: 'dim' });
    const title = mode === 'single' ? 'DIFFICULTY' : mode === 'coop' ? 'CO-OP · DIFFICULTY' : 'VERSUS · DIFFICULTY';
    return { title, items, focus: Math.max(0, DIFFS.indexOf(this.diff)) };
  }

  private livesItem(): Item {
    return { label: 'LIVES', value: () => (Settings.unlimitedLives ? 'UNLIMITED ∞' : 'CLASSIC'),
      cycle: () => { Settings.unlimitedLives = !Settings.unlimitedLives; } };
  }

  private seedPage(): Page {
    const inp = textInput({ value: this.seed, max: 8, placeholder: 'RANDOM', filter: SEED_RE, onEnter: v => { this.seed = v; this.ui!.render(); } });
    inp.addEventListener('input', () => { this.seed = inp.value; });
    const has = () => this.seed.length > 0;
    return {
      title: 'SEED',
      body: 'Same seed + difficulty = same levels.<br>Share a link to race a friend.',
      items: [
        { label: 'SEED', input: inp },
        { label: 'DIFFICULTY', value: () => this.diff.toUpperCase(), cycle: d => { this.diff = DIFFS[(DIFFS.indexOf(this.diff) + d + 4) % 4]; } },
        this.livesItem(),
        { label: 'START', cls: 'accent', act: () => this.start('single', this.diff, this.seed || undefined) },
        { label: 'COPY LINK', visible: has, act: () => this.copyLink() },
        { label: 'SHARE…', visible: () => has() && !!navigator.share, act: () => {
          navigator.share({ title: 'Lode Runner 2099', text: `Beat seed ${this.seed} [${this.diff.toUpperCase()}]`, url: shareUrl(this.seed, this.diff) }).catch(() => {});
        } },
        { label: 'BACK', act: () => this.ui!.back(), cls: 'dim' },
      ],
    };
  }

  private optionsPage(): Page {
    const sm = getSoundManager();
    const cyc = <T>(list: T[], cur: T, d: number): T => list[(list.indexOf(cur) + d + list.length) % list.length];
    const themes = ['auto', ...Object.keys(THEMES)];
    const idle = [0, 2, 5, 10, 15, 30];
    const tvMode = isTV();
    return {
      title: 'OPTIONS',
      items: [
        { label: 'MUSIC', value: () => ({ procedural: 'SYNTH', radio: 'RADIO PARADISE', soma: 'SOMA SPACE STATION', off: 'OFF' } as any)[sm.getMusicMode()],
          cycle: d => sm.setMusicMode(cyc(['procedural', 'radio', 'soma', 'off'] as const as any[], sm.getMusicMode(), d)) },
        { label: 'SOUND FX', value: () => (sm.isEnabled() ? 'ON' : 'OFF'), cycle: () => { sm.toggle(); } },
        { label: 'LEVEL ART', value: () => Settings.theme === 'auto' ? 'AUTO TOUR' : THEMES[Settings.theme].name.toUpperCase(),
          cycle: d => { Settings.theme = cyc(themes, Settings.theme, d); } },
        { label: 'CRT EFFECT', value: () => (Settings.crt ? 'ON' : 'OFF'), cycle: () => { Settings.crt = !Settings.crt; } },
        { label: 'GAME SPEED', value: () => `${CONFIG.SPEED_MULTIPLIERS[Settings.speedIndex]}×`,
          cycle: d => { Settings.speedIndex = Math.max(0, Math.min(CONFIG.SPEED_MULTIPLIERS.length - 1, Settings.speedIndex + d)); } },
        { label: 'REDUCED MOTION', value: () => Settings.reducedMotion.toUpperCase(),
          cycle: d => { Settings.reducedMotion = cyc(['auto', 'on', 'off'] as const as any[], Settings.reducedMotion, d); } },
        { label: 'IDLE SCREEN', visible: () => tvMode, value: () => (Settings.idleMinutes ? `${Settings.idleMinutes} MIN` : 'OFF'),
          cycle: d => { Settings.idleMinutes = cyc(idle, idle.includes(Settings.idleMinutes) ? Settings.idleMinutes : 5, d); } },
        { label: 'DIAGNOSTICS', visible: () => tvMode, act: () => this.ui!.push(this.diagPage()) },
        { label: 'REMOTE SIDEWAYS', visible: () => tvMode && !!(window as any).LR2099TV?.setRotateRemote,
          value: () => (Settings.remoteSideways ? 'ON (HOLD SIDEWAYS)' : 'OFF'),
          cycle: () => { Settings.remoteSideways = !Settings.remoteSideways; (window as any).LR2099TV?.setRotateRemote(Settings.remoteSideways); } },
        { label: 'RADIO WHEN IDLE', visible: () => tvMode, value: () => ({ off: 'OFF', rp: 'RADIO PARADISE', soma: 'SOMA SPACE STATION' } as Record<string, string>)[Settings.idleRadio],
          cycle: (d: number) => { const a = ['off', 'rp', 'soma'] as const; Settings.idleRadio = a[(a.indexOf(Settings.idleRadio) + (d || 1) + 3) % 3]; } },
        { label: 'CONTROLS', act: () => this.ui!.push(this.controlsPage()) },
        { label: 'BACK', act: () => this.ui!.back(), cls: 'dim' },
      ],
    };
  }

  /** TV troubleshooting (audio output path, test tone, audio status, remote key readout). */
  private diagPage(): Page {
    const sm = getSoundManager();
    const cyc = <T>(list: T[], cur: T, d: number): T => list[(list.indexOf(cur) + d + list.length) % list.length];
    return {
      title: 'DIAGNOSTICS',
      items: [
        { label: 'AUDIO OUTPUT', 
          value: () => ({ auto: `AUTO (${sm.resolvedPath().toUpperCase()})`, low: 'LOW LATENCY', safe: 'SAFE', media: 'MEDIA STREAM' } as Record<string, string>)[sm.getAudioPath()],
          cycle: d => { sm.setAudioPath(cyc(['auto', 'safe', 'media', 'low'] as const as any[], sm.getAudioPath(), d)); this.ui!.toast(sm.testTone(), 3500); } },
        { label: 'PLAY TEST TONE', act: () => { void sm.resume(); this.ui!.toast(sm.testTone(), 4000); } },
        { label: 'AUDIO STATUS', act: () => { void sm.resume(); this.ui!.toast(sm.audioDebug(), 5000); } },
        { label: () => { const k = (window as any).LR2099TV?.lastKey?.(); return `REMOTE TEST  ${k ? k.slice(0, 22) : 'PRESS A BUTTON'}`; },
          visible: () => !!(window as any).LR2099TV?.lastKey, act: () => {} },
        { label: 'BACK', act: () => this.ui!.back(), cls: 'dim' },
      ],
    };
  }

  private controlsPage(): Page {
    const body = () => {
      const el = document.createElement('div');
      el.className = 'controls-page';
      // Include both keyboard layouts and one copy of every common section.
      const single = controlSections({ twoPlayer: false, tv: isTV() });
      const shared = controlSections({ twoPlayer: true, tv: isTV() });
      el.innerHTML = controlsHTML([single[0], shared[0], ...single.slice(1)]);
      return el;
    };
    return {
      title: 'CONTROLS',
      body,
      items: [{ label: 'BACK', act: () => this.ui!.back(), cls: 'dim' }],
    };
  }

  private tvPage(): Page {
    const o = location.origin, tvUrl = `${o}/tv`, apk = `${o}/app`;
    const copy = (u: string) => () => {
      const ok = () => this.ui?.toast('COPIED');
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(u).then(ok, () => this.ui?.toast(u, 6000));
      else this.ui?.toast(u, 6000);
    };
    const body = `<b>Smart TV browser:</b> open <code>${tvUrl}</code><br><br>`
      + `<b>Android / Google TV</b> (e.g. Onn 4K): download the app from <code>${apk}</code> `
      + `(sideload with the Downloader app, or a USB stick).<br><br>`
      + `Then scan the QR code on the TV with this phone to use it as a controller.`;
    return { title: 'PLAY ON TV', body, items: [
      { label: 'COPY TV LINK', act: copy(tvUrl) },
      { label: 'COPY APP LINK', act: copy(apk) },
      { label: 'BACK', act: () => this.ui!.back(), cls: 'dim' },
    ] };
  }

  private namePage(): Page {
    if (isTV()) return this.tvNamePage();
    const inp = textInput({ value: Settings.playerName, max: 12, placeholder: 'PLAYER', filter: /[^A-Z0-9 _-]/g, onEnter: v => { Settings.playerName = v.trim(); this.ui!.render(); } });
    inp.addEventListener('input', () => { Settings.playerName = inp.value.trim(); });
    return {
      title: 'PLAYER NAME',
      body: 'Used on the high score table on this device.<br>On TV with phone controllers, each phone sets its own name.',
      items: [
        { label: 'NAME', input: inp },
        { label: 'DONE', cls: 'accent', act: () => this.ui!.back() },
      ],
    };
  }

  /** TV: arcade-style name entry (◀ ▶ pick a letter, OK adds it). Works with the remote, BT controllers and
   *  phone pads alike — the Android TV system keyboard can't be driven by a gamepad and its keystrokes don't
   *  reliably reach the WebView. */
  private tvNamePage(): Page {
    const CH = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_ '.split('');
    let i = 0;
    const show = (c: string) => (c === ' ' ? 'SPACE' : c);
    return {
      title: 'PLAYER NAME',
      body: 'Used on the high score table on this device.<br>◀ ▶ choose a letter · OK adds it',
      focus: 1,
      items: [
        { label: () => `NAME  ${Settings.playerName || '—'}${Settings.playerName.length < 12 ? '_' : ''}`, act: () => {} },
        { label: 'LETTER', value: () => show(CH[i]), cycle: d => { i = (i + d + CH.length) % CH.length; },
          ok: () => { if (Settings.playerName.length < 12) Settings.playerName = Settings.playerName + CH[i]; } },
        { label: 'DELETE', act: () => { Settings.playerName = Settings.playerName.slice(0, -1); this.ui!.render(); } },
        { label: 'CLEAR', act: () => { Settings.playerName = ''; this.ui!.render(); } },
        { label: 'DONE', cls: 'accent', act: () => { Settings.playerName = Settings.playerName.trim(); this.ui!.back(); } },
      ],
    };
  }

  private scoresPage(): Page {
    const s = getHighScores().getScores();
    const esc = (t: string) => t.replace(/[<>&"]/g, c => `&#${c.charCodeAt(0)};`);
    const body = s.length
      ? `<table>${s.map((e, i) => `<tr><td>${i + 1}.</td><td>${esc(e.name)}</td><td class="n">${e.score}</td><td>L${e.level}</td><td>${e.difficulty.slice(0, 3).toUpperCase()}</td></tr>`).join('')}</table>`
      : 'No scores yet — go set one!';
    return { title: 'HIGH SCORES', body, items: [{ label: 'BACK', act: () => this.ui!.back(), cls: 'dim' }] };
  }

  private install(): void {
    if (canInstall()) { void promptInstall(); return; }
    this.ui!.push({
      title: 'INSTALL',
      body: 'On iPhone / iPad: tap <b>Share</b> <span style="font-size:1.3em">⎙</span><br>then <b>Add to Home Screen</b>.',
      items: [{ label: 'OK', act: () => this.ui!.back() }],
    });
  }

  private copyLink(): void {
    const url = shareUrl(this.seed, this.diff);
    const ok = () => this.ui?.toast('LINK COPIED');
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(ok, () => this.ui?.toast(url, 5000));
    else this.ui?.toast(url, 5000);
  }

  private renderPairing(el: HTMLElement, tv: TVPairing, big: boolean): void {
    const slot = (n: number) => {
      const p = tv.pads.find(x => x.slot === n);
      const name = p ? p.name.replace(/[<>&"]/g, '') : '— EMPTY —';
      return `<div class="slot p${n}${p ? ' on' : ''}"><b>P${n}</b>${name}</div>`;
    };
    const spect = tv.pads.filter(p => p.slot > 2).length;
    el.innerHTML = tv.code
      ? `<div>SCAN TO USE YOUR PHONE</div><img class="qr${big ? ' big' : ''}" alt="" src="${tv.qrImageUrl()}">
         <div class="pairhint">OR OPEN /pad ON A PHONE OR COMPUTER<br>ENTER THIS CODE · COMPUTER KEYBOARD WORKS</div>
         <div class="url">${location.host}/pad</div><div class="code">${tv.code}</div>
         <div class="slots">${slot(1)}${slot(2)}</div>${spect ? `<div class="url">+${spect} watching</div>` : ''}`
      : `<div>${tv.connected ? '' : 'CONNECTING…'}</div>`;
  }

  // ---------------- start ----------------
  /** Continue the run saved by GameScene: same seed/difficulty, at the start of the level you were on. */
  private resume(): void {
    const r = loadRun();
    if (!r || this.starting) return;
    this.starting = true;
    getSoundManager().resume();
    getSoundManager().stopMusic();
    this.ui?.root.style.setProperty('transition', 'opacity .25s');
    if (this.ui) this.ui.root.style.opacity = '0';
    this.cameras.main.fadeOut(250, 0, 0, 0);
    this.time.delayedCall(260, () => this.scene.start('GameScene', {
      difficulty: r.difficulty, seed: r.seed, mode: r.mode, tv: isTV(), unlimited: r.unlimited,
      level: r.level, lives: r.lives, scores: r.scores, wins: r.wins,
    }));
  }

  private start(mode: Mode, difficulty: string, seed?: string): void {
    if (this.starting) return;
    this.starting = true;
    const s = normalizeSeed(seed || generateSeedCode()) || generateSeedCode();
    Settings.lastSeed = s;
    this.diff = difficulty;
    try { localStorage.setItem('lr2099.diff', difficulty); } catch { /* ignore */ }
    getSoundManager().resume();
    getSoundManager().stopMusic();
    this.ui?.root.style.setProperty('transition', 'opacity .25s');
    if (this.ui) this.ui.root.style.opacity = '0';
    this.cameras.main.fadeOut(250, 0, 0, 0);
    this.time.delayedCall(260, () => this.scene.start('GameScene', { difficulty, seed: s, mode, tv: isTV(), unlimited: mode !== 'versus' && Settings.unlimitedLives }));
  }

  /** ?seed=XXX&diff=normal[&mode=coop|versus][&p=2] starts that game once per page load. */
  private deepLink(): boolean {
    if (deepLinkDone) return false;
    deepLinkDone = true;
    const q = new URLSearchParams(location.search);
    const seed = q.get('seed'), diff = q.get('diff') ?? 'normal';
    if (!seed) return false;
    const m = q.get('mode');
    const mode: Mode = m === 'coop' || m === 'versus' ? m : q.get('p') === '2' ? 'coop' : 'single';
    this.start(mode, DIFFICULTIES[diff] ? diff : 'normal', seed);
    return true;
  }
}
