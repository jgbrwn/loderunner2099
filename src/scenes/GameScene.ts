import Phaser from 'phaser';
import { toggleFullscreen, fullscreenSupported, isFullscreen } from '../platform/fullscreen';
import { CONFIG, DIFFICULTIES, THEMES, Theme } from '../config';
import { AUTO, backdropChapter, tourAt } from '../systems/ArtTour';
import { Background } from '../graphics/Background';
import { TileGraphics } from '../graphics/TileGraphics';
import { TileMap } from '../level/TileMap';
import { LevelGenerator } from '../level/LevelGenerator';
import { FieldView } from '../graphics/FieldView';
import { Hud } from '../graphics/Hud';
import { computeLayout, reducedMotion, type FieldLayout } from '../graphics/Layout';
import { CRTEffect } from '../graphics/CRTEffect';
import { generateSeedCode } from '../utils/SeededRandom';
import { levelSeed, shareQuery } from '../systems/Seed';
import { getSoundManager, type MusicMode } from '../audio/SoundManager';
import { getHighScores } from '../systems/HighScores';
import { Settings } from '../systems/Settings';
import { saveRun, clearRun } from '../systems/ResumeRun';
import { getInput, type Action } from '../input/InputManager';
import { World } from '../sim/World';
import { TICK_MS, type SimEvent, type SimInput } from '../sim/types';
import type { TVPairing, TVState } from '../platform/pairing';
import { HelpOverlay } from '../ui/HelpOverlay';

export type GameMode = 'single' | 'coop' | 'versus';
export interface GameInitData {
  difficulty?: string; seed?: string; mode?: GameMode; tv?: boolean; players?: number; unlimited?: boolean;
  /** Resume: start at this level instead of 1, with these session totals (see systems/ResumeRun). */
  level?: number; lives?: number; scores?: number[]; wins?: number[];
}

/** One playfield: a World + its renderer + HUD. Single/co-op use one board; versus uses two (same level). */
interface Board {
  world: World; view: FieldView; hud: Hud | null; layout: FieldLayout;
  /** Input slot of each sim player on this board. */
  inputs: number[];
  scores: number[];   // per input slot (session total)
  acc: number;
  waiting: boolean;   // failed, restart pending
  wins: number;       // versus round wins
}

type MenuItem = { label: () => string; act?: () => void; adj?: (d: number) => void };

const MUSIC_MODES: MusicMode[] = ['procedural', 'radio', 'soma', 'off'];
const MUSIC_LABELS: Record<MusicMode, string> = { procedural: 'SYNTH', radio: 'RADIO PARADISE', soma: 'SOMA FM', off: 'OFF' };
const SHORTCUT_MS = 1800;

/** Renders the deterministic sim (src/sim) and handles session flow (lives, levels, pause menu, versus rounds). */
export class GameScene extends Phaser.Scene {
  private boards: Board[] = [];
  private levelMap!: TileMap;
  private now = 0;
  private crtEffect!: CRTEffect;

  private mode: GameMode = 'single';
  private tvMode = false;
  private lives = 3;
  /** unlimited-lives (practice) mode: deaths cost nothing, the run never ends, no high-score entry */
  private unlimited = false;
  private level = 1;
  private seedCode = '';
  private difficulty = 'normal';
  private theme: Theme = THEMES.cyber;
  /** 'auto' first, then the fixed themes */
  private themeKeys = [AUTO, ...Object.keys(THEMES)];
  private themeIndex = 0;
  private zoneText!: Phaser.GameObjects.Text;
  private speedIndex: number = CONFIG.DEFAULT_SPEED_INDEX;
  /** Public: the TV idle screen watches this. */
  paused = false;
  public gameOver = false;
  private transitioning = false;
  private lastStepSound = 0;
  private lastIntensity = 0;
  private leaving = false;
  private tvKey = '';
  private awaitingStart = false;
  /** Resume values consumed once by create(), when the first world is built. */
  private resumeScores: number[] | null = null;
  private resumeWins: number[] | null = null;

  private messageText!: Phaser.GameObjects.Text;
  private readyText!: Phaser.GameObjects.Text;
  private messageTimer: Phaser.Time.TimerEvent | null = null;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;

  private menu: Phaser.GameObjects.Container | null = null;
  private menuText: Phaser.GameObjects.Text | null = null;
  private menuPanel: Phaser.GameObjects.Graphics | null = null;
  private menuItems: MenuItem[] = [];
  private menuSel = 0;
  private menuPage: 'main' | 'options' = 'main';
  private help: HelpOverlay | null = null;
  private helpFromPause = false;
  /** Scene-clock state is frozen while paused, including level/death delayed calls. */
  private frozenTime = 0;
  private frozenTweens: Phaser.Tweens.Tween[] = [];

  constructor() { super({ key: 'GameScene' }); }

  init(data: GameInitData): void {
    this.difficulty = data.difficulty && DIFFICULTIES[data.difficulty] ? data.difficulty : 'normal';
    this.seedCode = data.seed || generateSeedCode();
    this.mode = data.mode === 'coop' || data.mode === 'versus' ? data.mode : data.players === 2 ? 'coop' : 'single';
    this.tvMode = !!data.tv;
    (window as any).LR2099TV?.setSinglePlayer?.(this.mode === 'single');
    this.lives = DIFFICULTIES[this.difficulty].lives;
    this.unlimited = !!data.unlimited && this.mode !== 'versus';
    this.level = data.level && data.level >= 1 ? Math.floor(data.level) : 1;
    if (this.level > 1 || data.lives !== undefined) {
      this.lives = Math.max(1, Math.floor(data.lives ?? this.lives));
      this.resumeScores = data.scores ?? null;
      this.resumeWins = data.wins ?? null;
    } else {
      this.resumeScores = this.resumeWins = null;
    }
    this.gameOver = this.paused = this.transitioning = this.leaving = this.awaitingStart = false;
    this.boards = [];
    this.menu = null;
    this.help = null;
    this.helpFromPause = false;
    this.frozenTweens = [];
    this.tvKey = '';
    this.themeIndex = Math.max(0, this.themeKeys.indexOf(Settings.theme));
    this.theme = this.resolveTheme();
    this.bgVariant = 0;
    this.speedIndex = Settings.speedIndex;
  }

  private get numPlayers(): number { return this.mode === 'single' ? 1 : 2; }
  private get tv(): TVPairing | undefined { return this.registry.get('tvPairing') as TVPairing | undefined; }

  create(): void {
    this.events.once('shutdown', this.cleanup, this);
    const input = getInput();
    input.keyboard && (input.keyboard.letters = true);
    // Android TV app: a connected BT controller is P2 and the remote + keyboard/keypad are P1. Ask whether one is
    // *connected* (APK 1.0.124+), not merely used since launch; older APKs only know gamepadSeen().
    const atv = (window as any).LR2099TV;
    const padReady = atv?.gamepadConnected ? atv.gamepadConnected() : atv?.gamepadSeen?.();
    if (this.tvMode && this.numPlayers === 2 && padReady) input.setTVRemoteP1();
    else input.setTwoPlayerKeys(this.numPlayers === 2);
    input.swallow();
    getSoundManager().resume();

    this.now = this.time.now;
    const layouts = computeLayout(this.mode === 'versus' ? 2 : 1);
    for (let i = 0; i < layouts.length; i++) {
      const layout = layouts[i];
      this.boards.push({
        world: null as unknown as World, layout,
        view: new FieldView(this, layout, this.theme), hud: this.mode === 'versus' ? null : new Hud(this, layout.hud, this.theme),
        inputs: this.mode === 'versus' ? [i] : this.mode === 'coop' ? [0, 1] : [0],
        scores: this.resumeScores ? [this.resumeScores[i] ?? 0, this.resumeScores[1] ?? 0] : [0, 0],
        acc: 0, waiting: false, wins: this.resumeWins?.[i] ?? 0,
      });
      if (this.mode === 'versus') this.boards[i].view.playerIndexOffset = i;
      const hud = this.boards[i].hud;
      if (hud) {
        hud.onSeed = () => this.copySeedLink();
        hud.onHelp = () => this.openHelp();
      }
    }

    const K = Phaser.Input.Keyboard.KeyCodes;
    const kb = this.input.keyboard!;
    kb.resetKeys();
    this.keys = {
      plus: kb.addKey(K.PLUS), plus2: kb.addKey(K.NUMPAD_ADD), minus: kb.addKey(K.MINUS), minus2: kb.addKey(K.NUMPAD_SUBTRACT),
      restart: kb.addKey(K.R), newLevel: kb.addKey(K.N), theme: kb.addKey(K.T), crt: kb.addKey(K.C),
      mute: kb.addKey(K.M), music: kb.addKey(K.B), help: kb.addKey(K.H),
    };

    this.messageText = this.add.text(CONFIG.GAME_WIDTH / 2, CONFIG.GAME_HEIGHT / 2 - 30, '', {
      fontFamily: 'monospace', fontSize: '24px', fontStyle: 'bold', color: '#ffffff', align: 'center', stroke: '#000000', strokeThickness: 5,
    }).setOrigin(0.5).setDepth(100).setResolution(2);

    this.readyText = this.add.text(CONFIG.GAME_WIDTH / 2, CONFIG.GAME_HEIGHT / 2 - 30,
      'READY\n\nPRESS DIRECTION OR DIG TO START', {
        fontFamily: 'monospace', fontSize: '24px', fontStyle: 'bold', color: '#ffffff', align: 'center', stroke: '#000000', strokeThickness: 5,
      }).setOrigin(0.5).setDepth(101).setResolution(2).setVisible(false);

    this.zoneText = this.add.text(CONFIG.GAME_WIDTH / 2, CONFIG.GAME_HEIGHT * 0.72, '', {
      fontFamily: 'monospace', fontSize: '20px', fontStyle: 'bold', color: '#ffffff', align: 'center', stroke: '#000000', strokeThickness: 5,
    }).setOrigin(0.5).setDepth(100).setResolution(2).setAlpha(0);

    this.cameras.main.setBackgroundColor(this.theme.background);
    this.crtEffect = new CRTEffect(this);
    if (this.theme.scanlines === false) this.crtEffect.setIntensity(0.3);
    if (!Settings.crt) this.crtEffect.setEnabled(false);

    this.newLevel();
    this.updateShareURL();
    if (this.mode === 'versus') this.buildVersusHud();
    if (this.mode === 'versus') this.showMessage('VERSUS — FIRST TO CLEAR WINS', 2200);
  }

  private cleanup(): void {
    this.resumePresentationClock();
    getInput().setGameplayAliases(false);
    this.crtEffect?.destroy();
    for (const b of this.boards) { b.view.destroy(); b.hud?.destroy(); }
    this.vsHud?.destroy(); this.vsHud = null;
    this.boards = [];
    this.menu?.destroy(); this.menu = null;
    this.help?.destroy(); this.help = null;
    this.messageTimer = null;
    const sm = getSoundManager();
    sm.setEscape(false);
    sm.stopMusic();
    getInput().setTwoPlayerKeys(false);
  }

  // ---------------- level lifecycle ----------------
  private get artChoice(): string { return this.themeKeys[this.themeIndex]; }
  /** Theme for the current level: the fixed choice, or the Auto Tour stop (same seed+level => same art). */
  private resolveTheme(level = this.level): Theme {
    return this.artChoice === AUTO ? THEMES[tourAt(this.seedCode, level).key] : THEMES[this.artChoice];
  }
  /** Backdrop variant: Auto Tour shows the other backdrop when it revisits a set; a fixed theme alternates
   *  backdrops in independently scheduled 2–3-level chapters. */
  private resolveBgVariant(level = this.level): number {
    const stop = tourAt(this.seedCode, level);
    return this.artChoice === AUTO ? stop.visit : backdropChapter(this.seedCode, level);
  }
  private bgVariant = 0;
  private applyTheme(theme: Theme, bgVariant = this.resolveBgVariant()): void {
    this.theme = theme; this.bgVariant = bgVariant;
    this.cameras.main.setBackgroundColor(theme.background);
    for (const b of this.boards) { b.view.setTheme(theme, bgVariant); b.hud?.setTheme(theme); }
    if (this.mode === 'versus') this.buildVersusHud();
    this.crtEffect.applyTheme(theme);
    this.crtEffect.setEnabled(Settings.crt);
  }
  /** Brief environment name card (Auto Tour only, when the zone changes or a run starts). */
  private showZone(): void {
    this.zoneText.setText(`— ${this.theme.name} —`).setColor('#' + this.theme.hudText.toString(16).padStart(6, '0')).setAlpha(0);
    this.tweens.killTweensOf(this.zoneText);
    this.tweens.add({ targets: this.zoneText, alpha: 1, duration: 350, hold: 1700, yoyo: true });
  }
  /** Build the next level's art during the level-complete outro so the switch doesn't hitch. */
  private prewarmTheme(level: number): void {
    const t = this.resolveTheme(level), v = this.resolveBgVariant(level);
    if (t !== this.theme) new TileGraphics(this).generateTextures(t);
    Background.prepare(this, t, v);
  }

  private newLevel(): void {
    this.awaitingStart = true;
    // A delayed level/death callback resumes with its remaining time, not the time spent reading help.
    this.now = this.time.now;
    this.rememberRun();
    const next = this.resolveTheme(), v = this.resolveBgVariant();
    if (next !== this.theme || v % Background.variants(next) !== this.bgVariant % Background.variants(next)) this.applyTheme(next, v);
    if (this.artChoice === AUTO && (this.level === 1 || tourAt(this.seedCode, this.level).first)) this.showZone();
    const gen = new LevelGenerator(levelSeed(this.seedCode, this.level), this.difficulty, this.level);
    this.levelMap = gen.generateWithInfo().map;
    for (const b of this.boards) this.startWorld(b);
    this.transitioning = false;
    getSoundManager().startLevelMusic(this.seedCode, this.level, this.difficulty);
  }

  /** (Re)start the current level on one board from the stored map. */
  private startWorld(b: Board): void {
    const input = getInput();
    input.update();
    input.requireGameplayRelease(b.inputs);
    const d = DIFFICULTIES[this.difficulty];
    b.world = new World(this.levelMap, {
      seed: levelSeed(this.seedCode, this.level), players: b.inputs.length, enemySpeed: d.enemySpeed, holeTime: d.holeTime,
    });
    b.acc = 0;
    b.waiting = false;
    this.awaitingStart = true;
    // In a level the keypad centre is a second down key (NUM change), so enable it only while playing.
    getInput().setGameplayAliases(true);
    this.readyToStart();
    if (!this.boards.some(o => o !== b && o.world?.exitsRevealed)) getSoundManager().setEscape(false);
    b.view.setWorld(b.world, this.now);
  }

  private restartLevel(): void {
    for (const b of this.boards) this.startWorld(b);
    this.transitioning = false;
    getSoundManager().setEscape(false);
  }

  // ---------------- main loop ----------------
  update(time: number, delta: number): void {
    this.now = time;
    const input = getInput();
    input.update();
    if (this.help) this.updateHelp();
    else if (this.menu) this.updateMenu();
    else this.handleSystemKeys();
    if (this.leaving) return;

    if (this.paused) this.now = this.frozenTime;
    else this.now = time;
    if (!this.paused && !this.gameOver && !this.transitioning) {
      if (this.awaitingStart && this.boards.every(b => b.world.started)) {
        this.awaitingStart = false;
        this.readyText.setVisible(false);
        this.messageText.setY(CONFIG.GAME_HEIGHT / 2 - 30);
      }
      const speed = CONFIG.SPEED_MULTIPLIERS[this.speedIndex];
      for (const b of this.boards) {
        if (b.waiting || b.world.status !== 'playing' || !b.view.introDone(this.now)) continue;
        b.acc += Math.min(delta, 250) * speed;
        const inputs: SimInput[] = b.inputs.map(i => {
          const a = input.get(i);
          return { left: a.left, right: a.right, up: a.up, down: a.down, digLeft: a.digLeft, digRight: a.digRight };
        });
        let steps = 0;
        while (b.acc >= TICK_MS && steps++ < 12) {
          b.acc -= TICK_MS;
          b.world.tick(inputs);
          for (const e of b.world.drainEvents()) this.onEvent(b, e, time);
          if (b.world.status !== 'playing' || this.transitioning || this.gameOver) break;
        }
        if (steps >= 12) b.acc = 0;
        if (this.transitioning || this.gameOver) break;
      }
      if (time - this.lastIntensity > 200) { this.lastIntensity = time; this.updateMusicIntensity(); }
    }
    for (const b of this.boards) b.view.render(this.now, b.acc / TICK_MS);
    if (!this.paused) this.crtEffect.update();
    this.updateHUD();
    this.sendTVState();
  }

  private handleSystemKeys(): void {
    const input = getInput();
    const JD = Phaser.Input.Keyboard.JustDown;
    const k = this.keys;
    if (this.gameOver) {
      // H is deliberately inert here: game-over only offers restart or return to the main menu.
      if (input.anyJustPressed('confirm') || input.anyJustPressed('digLeft') || input.anyJustPressed('digRight') || JD(k.restart)) this.restartGame();
      else if (input.anyJustPressed('back')) this.returnToMenu();
      return;
    }
    if (JD(k.help)) { this.openHelp(); return; }
    if (input.anyJustPressed('pause') || input.anyJustPressed('back')) { this.openMenu(); return; }
    this.handleSafeShortcuts();
    this.handleRunShortcuts();
  }

  /** Non-destructive shortcuts are also available while the help reference is open. R/N never are. */
  private handleSafeShortcuts(): boolean {
    const JD = Phaser.Input.Keyboard.JustDown;
    const k = this.keys;
    let handled = false;
    if (JD(k.theme)) { this.cycleTheme(1); handled = true; }
    if (JD(k.crt)) { this.showMessage(this.toggleCRT() ? 'CRT ON' : 'CRT OFF', SHORTCUT_MS); handled = true; }
    if (JD(k.mute)) { this.showMessage(getSoundManager().toggle() ? 'SOUND ON' : 'SOUND OFF', SHORTCUT_MS); handled = true; }
    if (JD(k.music)) { this.showMessage(`MUSIC: ${MUSIC_LABELS[this.cycleMusic(1)]}`, SHORTCUT_MS); handled = true; }
    if (JD(k.plus) || JD(k.plus2)) { this.showMessage(`SPEED ${this.setSpeed(1)}×`, SHORTCUT_MS); handled = true; }
    if (JD(k.minus) || JD(k.minus2)) { this.showMessage(`SPEED ${this.setSpeed(-1)}×`, SHORTCUT_MS); handled = true; }
    return handled;
  }

  private handleRunShortcuts(): void {
    const JD = Phaser.Input.Keyboard.JustDown;
    if (JD(this.keys.restart) && !this.transitioning) { this.restartLevel(); this.showMessage(`LEVEL ${this.level} RESTARTED`, SHORTCUT_MS); }
    if (JD(this.keys.newLevel)) {
      this.seedCode = generateSeedCode(); this.restartGame(); this.updateShareURL();
      this.showMessage(`NEW SEED: ${this.seedCode}`, SHORTCUT_MS);
    }
  }

  // ---------------- pause menu ----------------
  private helpText(): string {
    return this.numPlayers === 2 ? 'P1 WASD + Q/E    P2 ARROWS + ,/.' : 'ARROWS move   Z/X dig';
  }

  private pauseGame(): void {
    if (this.paused) return;
    this.paused = true;
    this.frozenTime = this.now;
    this.time.paused = true;
    // Preserve active and delayed tweens (including their original paused flags), never completed ones.
    this.frozenTweens = this.tweens.getTweens().filter(t => !t.isPaused()
      && !t.isPending() && !t.isPendingRemove() && !t.isRemoved() && !t.isFinished() && !t.isDestroyed());
    for (const t of this.frozenTweens) t.pause();
    getInput().setGameplayAliases(false);
    getSoundManager().pauseMusic();
  }

  private resumePresentationClock(): void {
    if (this.time) this.time.paused = false;
    for (const t of this.frozenTweens) if (!t.isDestroyed()) t.resume();
    this.frozenTweens = [];
  }

  private openMenu(): void {
    if (this.menu || this.help || this.gameOver) return;
    this.pauseGame();
    this.showMessage('');
    const W = CONFIG.GAME_WIDTH, H = CONFIG.GAME_HEIGHT;
    const c = this.add.container(0, 0).setDepth(200);
    const g = this.add.graphics();
    this.menuPanel = g; // panel is sized to the text in renderMenu()
    this.menuText = this.add.text(W / 2, H / 2, '', {
      fontFamily: 'monospace', fontSize: '20px', fontStyle: 'bold', color: '#ffffff', align: 'center', lineSpacing: 8,
    }).setOrigin(0.5).setResolution(2);
    c.add([g, this.menuText]);
    this.menu = c;
    this.setMenuPage('main');
  }

  private resumeGame(): void {
    this.menu?.destroy();
    this.menu = null; this.menuText = null; this.menuPanel = null;
    this.help?.destroy(); this.help = null;
    this.helpFromPause = false;
    this.paused = false;
    this.resumePresentationClock();
    this.now = this.time.now;
    if (!this.gameOver) getInput().setGameplayAliases(true); // back in the level: the keypad centre moves down again
    // Clear edge state and hold gameplay at neutral until every held control is released.
    const input = getInput();
    input.swallow();
    input.requireGameplayRelease();
    this.input.keyboard?.resetKeys();
    getSoundManager().resumeMusic();
    this.readyToStart();
  }

  private closeMenu(): void { this.resumeGame(); }

  private setMenuPage(page: 'main' | 'options'): void {
    this.menuPage = page;
    this.menuSel = 0;
    const sm = getSoundManager();
    const fx = (fn: (d: number) => unknown) => (d = 1) => { fn(d); sm.playMenuSelect(); };
    this.menuItems = page === 'main' ? [
      { label: () => 'RESUME', act: () => this.closeMenu() },
      { label: () => 'RESTART LEVEL', act: () => { this.closeMenu(); if (!this.transitioning) this.restartLevel(); } },
      { label: () => 'NEW SEED', act: () => this.restartWithNewSeed() },
      { label: () => 'CONTROLS / HELP', act: () => this.openHelp(true) },
      { label: () => 'OPTIONS', act: () => this.setMenuPage('options') },
      ...(fullscreenSupported() ? [{ label: () => `FULLSCREEN  ◀ ${isFullscreen() ? 'ON' : 'OFF'} ▶`, act: () => { void toggleFullscreen().then(() => this.renderMenu()); }, adj: () => { void toggleFullscreen().then(() => this.renderMenu()); } }] : []),
      { label: () => 'QUIT TO MENU', act: () => this.returnToMenu() },
    ] : [
      { label: () => `MUSIC  ◀ ${MUSIC_LABELS[sm.getMusicMode()]} ▶`, act: fx(() => this.cycleMusic(1)), adj: fx(d => this.cycleMusic(d)) },
      { label: () => `SOUND  ◀ ${sm.isEnabled() ? 'ON' : 'OFF'} ▶`, act: fx(() => sm.toggle()), adj: fx(() => sm.toggle()) },
      { label: () => `CRT  ◀ ${this.crtOn() ? 'ON' : 'OFF'} ▶`, act: fx(() => this.toggleCRT()), adj: fx(() => this.toggleCRT()) },
      { label: () => `REDUCED MOTION  ◀ ${Settings.reducedMotion.toUpperCase()} ▶`, act: fx(() => this.cycleReducedMotion(1)), adj: fx(d => this.cycleReducedMotion(d)) },
      { label: () => `LEVEL ART  ◀ ${this.artLabel()} ▶`, act: () => this.cycleTheme(1), adj: d => this.cycleTheme(d) },
      { label: () => `SPEED  ◀ x${CONFIG.SPEED_MULTIPLIERS[this.speedIndex]} ▶`, act: fx(() => this.setSpeed(1, true)), adj: fx(d => this.setSpeed(d)) },
      { label: () => 'BACK', act: () => this.setMenuPage('main') },
    ];
    this.renderMenu();
  }

  private renderMenu(): void {
    if (!this.menuText) return;
    const title = this.menuPage === 'main' ? 'PAUSED' : 'OPTIONS';
    const lines = this.menuItems.map((it, i) => (i === this.menuSel ? `» ${it.label()} «` : it.label()));
    const foot = this.menuPage === 'main' ? `\n${this.helpText()}` : '';
    this.menuText.setText(`${title}\n\n${lines.join('\n')}\n${foot}`);
    this.menuText.setFontSize(this.menuPage === 'main' ? 20 : 18);
    this.drawMenuPanel();
  }

  /** Backdrop + panel that always encloses the menu text (min 400x300) with padding, whatever the font metrics. */
  private drawMenuPanel(): void {
    const g = this.menuPanel, t = this.menuText;
    if (!g || !t) return;
    const W = CONFIG.GAME_WIDTH, H = CONFIG.GAME_HEIGHT;
    const pw = Math.min(W - 16, Math.max(400, Math.ceil(t.width) + 56));
    const ph = Math.min(H - 16, Math.max(300, Math.ceil(t.height) + 44));
    g.clear();
    g.fillStyle(0x000000, 0.62).fillRect(0, 0, W, H);
    g.fillStyle(this.theme.hudBg, 0.95).fillRoundedRect(W / 2 - pw / 2, H / 2 - ph / 2, pw, ph, 10);
    g.lineStyle(2, this.theme.hudText, 0.9).strokeRoundedRect(W / 2 - pw / 2, H / 2 - ph / 2, pw, ph, 10);
  }

  private updateMenu(): void {
    const input = getInput();
    const jp = (a: Action) => input.anyJustPressed(a);
    const sm = getSoundManager();
    const n = this.menuItems.length;
    if (jp('up')) { this.menuSel = (this.menuSel + n - 1) % n; sm.playMenuSelect(); }
    else if (jp('down')) { this.menuSel = (this.menuSel + 1) % n; sm.playMenuSelect(); }
    else if (jp('left') || jp('right')) this.menuItems[this.menuSel].adj?.(jp('left') ? -1 : 1);
    else if (jp('confirm') || jp('digRight')) { sm.playMenuConfirm(); this.menuItems[this.menuSel].act?.(); }
    else if (jp('pause')) this.closeMenu();
    else if (jp('back') || jp('digLeft')) { if (this.menuPage === 'options') this.setMenuPage('main'); else this.closeMenu(); }
    else return;
    this.renderMenu();
  }

  // ---------------- controls / help ----------------
  private openHelp(fromPause = false): void {
    if (this.help || this.gameOver || (fromPause && !this.menu)) return;
    this.helpFromPause = fromPause;
    this.pauseGame();
    this.menu?.setVisible(false);
    this.help = new HelpOverlay(this, this.theme, {
      twoPlayer: this.numPlayers === 2, versus: this.mode === 'versus', tv: this.tvMode,
    }, fromPause);
    this.help.onClose = () => this.closeHelp(false);
    this.input.keyboard?.resetKeys();
    getInput().swallow();
  }

  private closeHelp(toPause: boolean): void {
    if (!this.help) return;
    this.help.destroy(); this.help = null;
    if (toPause && this.helpFromPause && this.menu) {
      this.helpFromPause = false;
      this.menu.setVisible(true);
      this.input.keyboard?.resetKeys();
      getInput().swallow();
      this.renderMenu();
      return;
    }
    this.resumeGame();
  }

  private updateHelp(): void {
    const input = getInput();
    const JD = Phaser.Input.Keyboard.JustDown;
    if (JD(this.keys.help) || input.anyJustPressed('pause')) { this.closeHelp(false); return; }
    if (input.anyJustPressed('back')) { this.closeHelp(true); return; }
    // Deliberately do not call handleRunShortcuts: R and N cannot restart from a reference modal.
    this.handleSafeShortcuts();
  }

  // ---------------- options ----------------
  private crtOn(): boolean { return Settings.crt; }
  private toggleCRT(): boolean {
    // The saved preference is authoritative; a theme may not silently turn CRT back on.
    const on = !Settings.crt;
    Settings.crt = on;
    this.crtEffect.setEnabled(on);
    return on;
  }
  private cycleMusic(d: number): MusicMode {
    const sm = getSoundManager();
    const i = MUSIC_MODES.indexOf(sm.getMusicMode());
    const m = MUSIC_MODES[(i + d + MUSIC_MODES.length) % MUSIC_MODES.length];
    sm.setMusicMode(m);
    if (this.paused) sm.pauseMusic();
    return m;
  }
  private setSpeed(d: number, wrap = false): number {
    const n = CONFIG.SPEED_MULTIPLIERS.length;
    this.speedIndex = wrap ? (this.speedIndex + d + n) % n : Math.max(0, Math.min(n - 1, this.speedIndex + d));
    Settings.speedIndex = this.speedIndex;
    return CONFIG.SPEED_MULTIPLIERS[this.speedIndex];
  }
  private artLabel(): string { return this.artChoice === AUTO ? 'AUTO TOUR' : this.theme.name.toUpperCase(); }
  private cycleTheme(d: number): void {
    const n = this.themeKeys.length;
    this.themeIndex = (this.themeIndex + d + n) % n;
    Settings.theme = this.artChoice;
    this.applyTheme(this.resolveTheme());
    this.help?.setTheme(this.theme);
    if (!this.menu && !this.help) this.showMessage(`LEVEL ART: ${this.artLabel()}`, SHORTCUT_MS);
    getSoundManager().playMenuSelect();
  }

  // ---------------- events ----------------
  private onEvent(b: Board, e: SimEvent, time: number): void {
    const sm = getSoundManager();
    const tv = this.tvMode ? this.tv : undefined;
    const slot = (p: number) => b.inputs[p] ?? 0;
    b.view.onEvent(e, time);
    switch (e.t) {
      case 'score': b.scores[slot(e.p)] += e.amount; break;
      case 'digStart': sm.playDig(); break;
      case 'holeFill': sm.playHoleFill(); break;
      case 'gold':
        sm.playGold(); sm.stinger('gold');
        tv?.event('gold', slot(e.p));
        break;
      case 'trap': {
        sm.playEnemyTrapped(); sm.stinger('trap');
        const h = b.world.holes.find(h => h.x === e.x && h.y === e.y);
        const p = h ? slot(h.by) : b.inputs[0];
        tv?.event('trap', p); tv?.rumble(p, 40);
        break;
      }
      case 'fall': sm.playFall(); break;
      case 'step':
        if (time - this.lastStepSound > 90) { e.climb ? sm.playClimb() : sm.playStep(); this.lastStepSound = time; }
        break;
      case 'exitReveal':
        sm.playExitAppear(); sm.setEscape(true); sm.stinger('exit');
        this.showMessage(this.mode === 'versus' ? `P${b.inputs[0] + 1}: EXIT OPEN!` : 'EXIT AT TOP!', 1600);
        break;
      case 'playerDeath':
        sm.playDeath(); sm.stinger('death');
        tv?.rumble(slot(e.p), 300); tv?.event('death', slot(e.p));
        if (this.mode === 'versus') { this.showMessage(`P${slot(e.p) + 1} DOWN`, 1000); break; }
        if (this.unlimited) { if (b.world.players.some(p => p.alive)) this.showMessage(`P${e.p + 1} DOWN`, 1000); break; }
        this.lives--;
        if (this.lives <= 0) this.endGame();
        else if (b.world.players.some(p => p.alive)) this.showMessage(`P${e.p + 1} DOWN  LIVES: ${this.lives}`, 1200);
        break;
      case 'failed':
        if (this.gameOver) break;
        b.waiting = true;
        if (this.mode !== 'versus') { this.transitioning = true; this.showMessage(this.unlimited ? 'TRY AGAIN' : `LIVES: ${this.lives}`, 1500); }
        this.time.delayedCall(1500, () => {
          if (this.leaving || !b.waiting || !this.boards.includes(b)) return;
          this.startWorld(b);
          if (this.mode !== 'versus') this.transitioning = false;
        });
        break;
      case 'complete': this.winLevel(b); break;
    }
  }

  private updateMusicIntensity(): void {
    let best = 0;
    for (const b of this.boards) {
      const w = b.world;
      const total = Math.max(1, w.golds.length);
      let near = 0;
      for (const p of w.players) {
        if (!p.alive) continue;
        for (const g of w.guards) {
          if (g.mode === 'dead') continue;
          const d = Math.abs(g.cx - p.cx) + Math.abs(g.cy - p.cy);
          near = Math.max(near, 1 - Math.min(d, 10) / 10);
        }
      }
      best = Math.max(best, 0.7 * (1 - w.goldRemaining() / total) + 0.3 * near);
    }
    getSoundManager().setIntensity(best);
  }

  // ---------------- session flow ----------------
  private winLevel(b: Board): void {
    if (this.transitioning) return;
    this.transitioning = true;
    const sm = getSoundManager();
    sm.stinger('clear');
    sm.stopMusic();
    sm.setEscape(false);
    sm.playLevelComplete();
    this.tv?.event('clear');
    if (this.mode === 'versus') {
      b.wins++;
      const [w1, w2] = this.boards.map(x => x.wins);
      this.showMessage(`P${b.inputs[0] + 1} WINS ROUND ${this.level}!\n\n+1500 BONUS\n\nROUNDS  P1 ${w1} : ${w2} P2`, 2600);
      this.time.delayedCall(400, () => { if (!this.leaving) this.prewarmTheme(this.level + 1); });
      this.time.delayedCall(1700, () => { for (const x of this.boards) x.view.playOutro(this.now); });
      this.time.delayedCall(2750, () => { if (this.leaving) return; this.level++; this.newLevel(); });
      return;
    }
    if (!this.unlimited) this.lives++;
    this.showMessage(`LEVEL ${this.level} COMPLETE!\n\n+1500 BONUS${this.unlimited ? '' : '\n+1 LIFE!'}`, 2000);
    this.level++;
    this.time.delayedCall(400, () => { if (!this.leaving) this.prewarmTheme(this.level); });
    this.time.delayedCall(1100, () => b.view.playOutro(this.now));
    this.time.delayedCall(2150, () => { if (!this.leaving) this.newLevel(); });
  }

  /**
   * Save the run so a browser refresh can resume it: this level, at its start, with the current session totals.
   * Not called on game over (the run is finished) or when the game was restarted from level 1.
   */
  private rememberRun(): void {
    const scores = [0, 0], wins: number[] = [];
    for (const b of this.boards) for (let i = 0; i < 2; i++) scores[i] += b.scores[i];
    for (const b of this.boards) wins.push(b.wins);
    saveRun({ seed: this.seedCode, difficulty: this.difficulty, level: this.level, mode: this.mode,
      lives: this.lives, scores, wins, unlimited: this.unlimited });
  }

  private totalScore(): number { return this.boards.reduce((s, b) => s + b.scores[0] + b.scores[1], 0); }

  private endGame(): void {
    this.gameOver = true;
    getInput().setGameplayAliases(false);
    clearRun();
    getSoundManager().stopMusic();
    const hs = getHighScores();
    const score = this.totalScore();
    const tail = '\n\nENTER / OK restart   ESC / BACK menu';
    let who = Settings.playerName || 'PLAYER';
    if (this.mode !== 'single') {
      const pads = (this.tv as any)?.pads as { name: string }[] | undefined;
      const names = pads?.map(p => p.name).filter(Boolean) ?? [];
      who = this.mode === 'coop'
        ? (names.length ? names.join(' & ').slice(0, 24) : `${who} +1`)
        : (names[0] || who);
    }
    if (hs.isHighScore(score)) {
      const rank = hs.addScore({ name: who, score, level: this.level, difficulty: this.difficulty, seed: this.seedCode });
      this.showMessage(`GAME OVER\n\nNEW HIGH SCORE!\nRANK: #${rank}\nSCORE: ${score}${tail}`);
    } else {
      const top = hs.getTopScore();
      this.showMessage(`GAME OVER\n\nSCORE: ${score}${top ? `\nHIGH SCORE: ${top.score}` : ''}${tail}`);
    }
  }

  private restartGame(): void {
    clearRun();
    this.lives = DIFFICULTIES[this.difficulty].lives;
    for (const b of this.boards) { b.scores = [0, 0]; b.wins = 0; }
    this.level = 1;
    this.gameOver = false;
    if (this.menu) this.closeMenu();
    this.paused = false;
    this.showMessage('');
    this.newLevel();
  }

  /** Pause menu ▸ NEW SEED: a fresh run with the same difficulty, mode, lives rule and TV pairing. */
  private restartWithNewSeed(): void {
    if (this.leaving) return;
    this.leaving = true;
    clearRun();
    getInput().swallow();
    this.scene.restart({
      seed: generateSeedCode(), difficulty: this.difficulty, mode: this.mode,
      tv: this.tvMode, unlimited: this.unlimited,
    } as GameInitData);
  }

  private cycleReducedMotion(d: number): void {
    const opts = ['auto', 'on', 'off'] as const;
    Settings.reducedMotion = opts[(opts.indexOf(Settings.reducedMotion) + d + 3) % 3];
    const on = reducedMotion();
    for (const b of this.boards) b.view.setReducedMotion(on);
    this.crtEffect.refresh();
  }

  /** Click / tap the HUD seed: copy this game's share link. */
  private copySeedLink(): void {
    const url = this.getShareURL();
    const done = (ok: boolean) => this.showMessage(ok ? `LINK COPIED\n${this.seedCode}` : url, ok ? 1400 : 4000);
    const fallback = (): boolean => {
      try {
        const ta = document.createElement('textarea');
        ta.value = url; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
        document.body.appendChild(ta); ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch { return false; }
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(() => done(true), () => done(fallback()));
    else done(fallback());
  }

  private returnToMenu(): void {
    if (this.leaving) return;
    this.leaving = true;
    getInput().swallow();
    this.scene.start('MenuScene');
  }

  /** Show the level-entry prompt until every board has received fresh gameplay input. */
  readyToStart(): void {
    if (this.leaving || this.paused || this.gameOver || !this.boards.some(b => !b.world.started)) return;
    this.awaitingStart = true;
    this.readyText.setVisible(true);
    this.messageText.setY(CONFIG.GAME_HEIGHT / 2 - 100);
  }

  private showMessage(text: string, duration?: number): void {
    this.messageText.setY(CONFIG.GAME_HEIGHT / 2 - (this.awaitingStart ? 100 : 30));
    this.messageText.setText(text);
    this.messageTimer?.remove();
    this.messageTimer = duration ? this.time.delayedCall(duration, () => this.messageText.setText('')) : null;
  }

  private vsHud: Phaser.GameObjects.Container | null = null;
  private vsTexts: Phaser.GameObjects.Text[] = [];
  /** Versus: one large shared bar above both fields (P1 left, level centre, P2 right) — readable on a TV. */
  private buildVersusHud(): void {
    this.vsHud?.destroy();
    const [a, b] = this.boards.map(x => x.layout);
    const fw = b.hud.w, x0 = a.x, x1 = b.x + fw, H = 40, y = a.y - H - 8;
    const th = this.theme;
    const c = this.add.container(0, 0).setDepth(50);
    const g = this.add.graphics();
    g.fillStyle(th.hudBg, 0.95).fillRoundedRect(x0, y, x1 - x0, H, 6);
    g.lineStyle(1, th.hudText, 0.7).strokeRoundedRect(x0, y, x1 - x0, H, 6);
    const st = (color: string) => ({ fontFamily: 'monospace', fontSize: '20px', fontStyle: 'bold', color, stroke: '#000000', strokeThickness: 3 });
    this.vsTexts = [
      this.add.text(x0 + 12, y + H / 2, '', st('#00ff88')).setOrigin(0, 0.5),
      this.add.text(x1 - 12, y + H / 2, '', st('#ffcc00')).setOrigin(1, 0.5),
      this.add.text((x0 + x1) / 2, y + H / 2, '', st('#ffffff')).setOrigin(0.5, 0.5),
    ];
    c.add([g, ...this.vsTexts]);
    this.vsHud = c;
  }

  private updateHUD(): void {
    const sm = getSoundManager();
    const music = sm.getMusicMode();
    const diff = DIFFICULTIES[this.difficulty].name;
    for (const b of this.boards) {
      const w = b.world;
      const base = { level: this.level, goldTotal: w.golds.length, goldLeft: w.goldRemaining(), difficulty: diff, seed: this.seedCode, music };
      if (this.mode === 'versus') {
        const p = b.inputs[0];
        const t = this.vsTexts[p];
        if (t) t.setText(`P${p + 1}  ${String(b.scores[p]).padStart(6, '0')}   ◆ ${base.goldTotal - base.goldLeft}/${base.goldTotal}   ★ ${b.wins}`);
        this.vsTexts[2]?.setText(`LV ${String(this.level).padStart(2, '0')}`);
      } else if (this.mode === 'coop') {
        b.hud?.update({ ...base, score: b.scores[0], score2: b.scores[1], lives: this.unlimited ? -1 : this.lives });
      } else {
        b.hud?.update({ ...base, score: b.scores[0], lives: this.unlimited ? -1 : this.lives });
      }
    }
  }

  /** Mirror game status to paired phones (TV mode); pads switch dig ↔ BACK/OK from `screen`. */
  private sendTVState(): void {
    if (!this.tvMode) return;
    const tv = this.tv;
    if (!tv) return;
    const w = this.boards[0].world;
    const s: TVState & Record<string, unknown> = {
      screen: this.gameOver ? 'over' : this.paused ? 'pause' : 'play', mode: this.mode, level: this.level,
      lives: this.mode === 'versus' ? undefined : this.unlimited ? -1 : this.lives, score: this.totalScore(),
      gold: [w.golds.length - w.goldRemaining(), w.golds.length],
    };
    if (this.mode === 'versus') s.wins = this.boards.map(b => b.wins);
    const key = JSON.stringify(s);
    if (key === this.tvKey) return;
    this.tvKey = key;
    tv.sendState(s);
  }

  private shareParams(): string { return shareQuery(this.seedCode, this.difficulty, this.mode); }
  private updateShareURL(): void {
    if (this.tvMode) return;
    window.history.replaceState({}, '', `${window.location.pathname}?${this.shareParams()}`);
  }
  getShareURL(): string {
    return `${window.location.origin}${window.location.pathname}?${this.shareParams()}`;
  }
}
