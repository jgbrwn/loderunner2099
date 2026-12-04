/**
 * Golden compatibility fixtures (see compat/SPEC.md). Every builder runs the REAL game code and returns plain JSON
 * data; `npm run compat:golden` writes them to compat/golden/<name>.json and compat/golden.test.ts asserts that a
 * fresh in-memory build still matches the committed files byte-for-byte.
 */
import { CONFIG, DIFFICULTIES, THEMES, TileType } from '../src/config';
import { SeededRandom } from '../src/utils/SeededRandom';
import { LevelGenerator, GENERATOR_VERSION } from '../src/level/LevelGenerator';
import { maxEnemyAssistedGold } from '../src/level/SolvabilityChecker';
import type { TileMap } from '../src/level/TileMap';
import { World, ASSIST_MAX_CARRY_TICKS, MAX_CARRY_TICKS } from '../src/sim/World';
import * as SimTypes from '../src/sim/types';
import { NO_INPUT, type SimInput, type Dir, type SimEvent } from '../src/sim/types';
import { botInput } from '../src/menu/bot';
import { tourAt, backdropChapter, TOUR_POOL, AUTO } from '../src/systems/ArtTour';
import { composeSong, composeMenu, stingerNotes, hashString as fnv1a, Rng as ComposerRng, COMPOSER_VERSION, type Song, type StingerKind } from '../src/audio/Composer';
import { ART_TOUR_VERSION } from '../src/systems/ArtTour';
import { normalizeSeed, dailySeed, levelSeed, shareUrl, shareQuery, SEED_MAX_LEN } from '../src/systems/Seed';
import { Rng as ArtRng } from '../src/graphics/color';

export const DIFFS = ['easy', 'normal', 'hard', 'ninja'] as const;

/** Seeds used for the level grid. BP4STZZ9: `BP4STZZ9-L1` hashes to int32 -2^31, so SeededRandom starts at 2^31. */
export const LEVEL_SEEDS = ['ABC123', 'ZZ9QXK', 'D261128', 'LODERUN8', 'A', 'BP4STZZ9'];
export const LEVELS = [1, 2, 3, 5, 8, 13, 25, 40];

// ------------------------------------------------------------------ helpers
const TILE_CHARS = '0123456789a'; // TileType value -> one char (HOLE=10 -> 'a')
export const gridRows = (tiles: number[][]): string[] => tiles.map(r => r.map(t => TILE_CHARS[t]).join(''));
const boolRows = (b: boolean[][]): string[] => b.map(r => r.map(v => (v ? '1' : '0')).join(''));

function mapJson(m: TileMap): Record<string, unknown> {
  return {
    width: m.width, height: m.height, tiles: gridRows(m.tiles),
    playerStart: m.playerStart, enemyStarts: m.enemyStarts, goldPositions: m.goldPositions, exitLadders: m.exitLadders,
    lastSection: m.lastSection, holeDurationMultiplier: m.holeDurationMultiplier,
    enemyAssistedGoldPositions: m.enemyAssistedGoldPositions, enemyAssistedSpawns: m.enemyAssistedSpawns,
    goldDropCells: m.goldDropCells, corridorGoldPositions: m.corridorGoldPositions, buriedGoldPositions: m.buriedGoldPositions,
  };
}

/** Exactly what GameScene.newLevel does (seed string `${seed}-L${level}`, best-of-6). */
export function levelFor(seed: string, diff: string, level: number, candidates = 6, genSeed = `${seed}-L${level}`) {
  const gen = new LevelGenerator(genSeed, diff, level);
  const info = gen.generateWithInfo(candidates);
  return { gen, info };
}

// ------------------------------------------------------------------ rng
function rngSeq(next: () => number, n: number): number[] { return Array.from({ length: n }, next); }

export function buildRng() {
  const strings = ['', 'A', 'a', 'ABC123', 'ABC123-L1', 'ABC123-L1:sim', 'D261128-L40', 'LODERUN8-L13', 'DEMO123456',
    'AGAYUZW4', 'BP4STZZ9-L1', 'é', '日本', '😀', 'menu-theme-2099', 'x'.repeat(64)];
  const numbers = [0, 1, 42, 1234, -1, -123456, 2147483647, 2147483648, 4294967295, 4294967296, 0x6D2B79F5];
  const seeded = [
    ...strings.map(s => { const r = new SeededRandom(s); return { seed: s, initialState: (r as any).seed as number, next: rngSeq(() => r.next(), 24) }; }),
    ...numbers.map(n => { const r = new SeededRandom(n); return { seed: n, initialState: (r as any).seed as number, next: rngSeq(() => r.next(), 24) }; }),
  ];
  // derived helpers (range/pick/shuffle/chance) on one stream, to pin their float->int rules
  const r = new SeededRandom('helpers');
  const helpers = {
    seed: 'helpers',
    range_0_28: rngSeq(() => r.range(0, 28), 12),
    range_neg: rngSeq(() => r.range(-2, 3), 12),
    chance_0_3: rngSeq(() => (r.chance(0.3) ? 1 : 0), 12),
    pick: rngSeq(() => r.pick([10, 20, 30, 40, 50]), 12),
    shuffle: r.shuffle(Array.from({ length: 20 }, (_, i) => i)),
    after: rngSeq(() => r.next(), 4),
  };
  // long run: state after many draws (the JS state is a growing double; low 32 bits must match a uint32 port)
  const long = new SeededRandom('long-run');
  for (let i = 0; i < 100000; i++) long.next();
  const longRun = { seed: 'long-run', draws: 100000, stateMod2p32: ((long as any).seed as number) % 4294967296, next: rngSeq(() => long.next(), 4) };

  const fnvStrings = ['', 'a', 'ABC123|art2', 'ABC123|art2|backdrop', 'ABC123|1|normal|music2', 'menu-theme-2099|0|normal|music2', '😀'];
  const composer = [0, 1, 0xdeadbeef, fnv1a('ABC123|1|normal|music2')].map(s => {
    const g = new ComposerRng(s);
    return { seed: s, next: rngSeq(() => g.next(), 12), int_0_11: rngSeq(() => g.int(0, 11), 8) };
  });
  const art = [0, 7, 1234, 4294967295].map(s => { const g = new ArtRng(s); return { seed: s, next: rngSeq(() => g.next(), 12) }; });
  return {
    seededRandom: seeded, helpers, longRun,
    fnv1a: fnvStrings.map(s => ({ s, hash: fnv1a(s) })),
    composerRng: composer, artRng: art,
  };
}

// ------------------------------------------------------------------ levels
export function buildLevels(seeds = LEVEL_SEEDS, diffs: readonly string[] = DIFFS, levels = LEVELS) {
  const out: Record<string, unknown>[] = [];
  for (const seed of seeds) for (const diff of diffs) for (const level of levels) {
    const { gen, info } = levelFor(seed, diff, level);
    out.push({
      seed, difficulty: diff, level, generatorSeed: `${seed}-L${level}`, candidates: 6,
      initialRngState: (new SeededRandom(`${seed}-L${level}`) as any).seed,
      arch: gen.lastArch, stats: info.stats, map: mapJson(info.map),
    });
  }
  return { generatorVersion: GENERATOR_VERSION, tileChars: TILE_CHARS, levels: out };
}

/** Attract-demo boards: LevelGenerator(`DEMO<n>`, 'easy', 1 + round % 4).generateWithInfo(1). */
export function buildDemoLevels() {
  const out: Record<string, unknown>[] = [];
  for (const [i, seed] of ['DEMO0', 'DEMO123456', 'DEMO999999', 'DEMO42'].entries()) {
    const level = 1 + ((i + 1) % 4);
    const { gen, info } = levelFor(seed, 'easy', level, 1, seed);
    out.push({ generatorSeed: seed, difficulty: 'easy', level, candidates: 1, arch: gen.lastArch, stats: info.stats, map: mapJson(info.map) });
  }
  return { levels: out };
}

// ------------------------------------------------------------------ tour
export function buildTour() {
  const seeds = ['ABC123', 'ZZ9QXK', 'D261128', 'LODERUN8', 'A', 'BP4STZZ9', '', 'DEMO42', 'Q', 'HELLO', '23456789', 'XYZ'];
  const N = 60;
  return {
    pool: TOUR_POOL, levels: N,
    note: 'per seed, arrays indexed by level-1 (levels 1..N); variant for Auto Tour = visit, fixed theme = backdropChapter',
    seeds: seeds.map(seed => {
      const stops = Array.from({ length: N }, (_, i) => tourAt(seed, i + 1));
      return {
        seed,
        key: stops.map(s => s.key), chapter: stops.map(s => s.chapter), first: stops.map(s => (s.first ? 1 : 0)), visit: stops.map(s => s.visit),
        backdropChapter: Array.from({ length: N }, (_, i) => backdropChapter(seed, i + 1)),
      };
    }),
    // custom pool (tourAt's optional parameter) and a single-entry pool (no swap possible)
    customPools: [['cyber', 'neon', 'matrix'], ['classic']].map(pool => ({ pool, seed: 'ABC123', key: Array.from({ length: 20 }, (_, i) => tourAt('ABC123', i + 1, pool).key) })),
  };
}

// ------------------------------------------------------------------ songs
const STINGERS: StingerKind[] = ['gold', 'death', 'clear', 'trap', 'exit'];
function songJson(s: Song) {
  return { ...s, stingers: Object.fromEntries(STINGERS.map(k => [k, stingerNotes(s, k)])) };
}
export const SONG_CASES: [string, number, string][] = [['ABC123', 1, 'normal'], ['D261128', 7, 'hard'], ['LODERUN8', 31, 'ninja']];
export function buildSongs() {
  return {
    note: 'NoteEvent arrays per 16th step; stingers = stingerNotes(song, kind) as [offsetSteps, midi, durSteps]',
    menu: songJson(composeMenu()),
    level: SONG_CASES.map(([seed, level, diff]) => ({ seed, level, difficulty: diff, song: songJson(composeSong(seed, level, diff)) })),
  };
}
/** Cheap header-only coverage over many (seed, level, difficulty) combos: everything but the note grids. */
export function buildSongHeaders() {
  const out: unknown[] = [];
  for (const seed of ['ABC123', 'ZZ9QXK', 'D261128', 'LODERUN8', 'A', 'BP4STZZ9']) for (const diff of DIFFS) for (const level of [1, 2, 3, 10, 30, 31, 99]) {
    const s = composeSong(seed, level, diff);
    const notes = (secs: typeof s.sections) => secs.map(x => x.steps.reduce((n, st) => n + st.length, 0));
    out.push({
      seed, level, difficulty: diff, bpm: s.bpm, escapeBpm: s.escapeBpm, key: s.key, scale: s.scale, style: s.style,
      sectionNoteCounts: notes(s.sections), escapeNoteCounts: notes(s.escape),
      firstLead: s.sections[1].steps.flat().filter(e => e.ch === 'lead').slice(0, 6).map(e => e.midi),
    });
  }
  return { songs: out };
}

// ------------------------------------------------------------------ sim traces
const INPUT_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** bit0 left, bit1 right, bit2 up, bit3 down, bit4 digLeft, bit5 digRight -> base64 char */
export const encodeInput = (i: SimInput): string =>
  INPUT_CHARS[(+i.left) | (+i.right << 1) | (+i.up << 2) | (+i.down << 3) | (+i.digLeft << 4) | (+i.digRight << 5)];

/** Deterministic "monkey" input for a second player / pure scripted runs: holds a random action for 4-40 ticks. */
function monkey(seed: string) {
  const r = new SeededRandom(seed);
  let cur: SimInput = NO_INPUT, left = 0;
  return (): SimInput => {
    if (left-- <= 0) {
      left = r.range(4, 40);
      const k = r.range(0, 12);
      cur = [
        NO_INPUT, { ...NO_INPUT, left: true }, { ...NO_INPUT, right: true }, { ...NO_INPUT, up: true }, { ...NO_INPUT, down: true },
        { ...NO_INPUT, left: true }, { ...NO_INPUT, right: true }, { ...NO_INPUT, up: true, left: true }, { ...NO_INPUT, down: true, right: true },
        { ...NO_INPUT, digLeft: true }, { ...NO_INPUT, digRight: true }, { ...NO_INPUT, left: true, right: true, digLeft: true, digRight: true },
      ][k];
      if (cur.digLeft || cur.digRight) left = r.range(1, 4);
    }
    return cur;
  };
}

/** Deep snapshot (all actor fields) — copied, since the World mutates its objects in place. */
function worldState(w: World) {
  return JSON.parse(JSON.stringify({
    t: w.tickCount, status: w.status, started: w.started, exitsRevealed: w.exitsRevealed, courier: w.courier,
    assistStuck: (w as any).assistStuck, rngState: ((w as any).rng.seed as number) % 4294967296,
    goldRemaining: w.goldRemaining(),
    players: w.players, guards: w.guards, golds: w.golds, holes: w.holes,
  }));
}
const evJson = (tick: number, e: SimEvent) => ({ tick, ...e });

export interface TraceCase { name: string; seed: string; difficulty: string; level: number; players: 1 | 2; driver: 'bot' | 'monkey'; ticks: number }
/** Chosen for coverage: level completes, assisted/corridor gold + courier, last-gold sections, long dig-heavy runs, co-op. */
export const TRACE_CASES: TraceCase[] = [
  { name: 'zz9qxk-easy-L4-bot-complete', seed: 'ZZ9QXK', difficulty: 'easy', level: 4, players: 1, driver: 'bot', ticks: 4000 },
  { name: 'q2w3e4-normal-L3-bot-assisted-complete', seed: 'Q2W3E4', difficulty: 'normal', level: 3, players: 1, driver: 'bot', ticks: 4000 },
  { name: 'zz9qxk-normal-L4-bot-long', seed: 'ZZ9QXK', difficulty: 'normal', level: 4, players: 1, driver: 'bot', ticks: 4000 },
  { name: 'loderun8-hard-L2-bot-digs', seed: 'LODERUN8', difficulty: 'hard', level: 2, players: 1, driver: 'bot', ticks: 4500 },
  { name: 'hello-ninja-L4-bot-corridors', seed: 'HELLO', difficulty: 'ninja', level: 4, players: 1, driver: 'bot', ticks: 4000 },
  { name: 'd261128-normal-L8-bot-courier', seed: 'D261128', difficulty: 'normal', level: 8, players: 1, driver: 'bot', ticks: 3000 },
  { name: 'zz9qxk-hard-L3-bot-lastsection', seed: 'ZZ9QXK', difficulty: 'hard', level: 3, players: 1, driver: 'bot', ticks: 4000 },
  { name: 'bp4stzz9-hard-L1-bot', seed: 'BP4STZZ9', difficulty: 'hard', level: 1, players: 1, driver: 'bot', ticks: 3000 },
  { name: 'loderun8-easy-L2-coop', seed: 'LODERUN8', difficulty: 'easy', level: 2, players: 2, driver: 'bot', ticks: 3600 },
  { name: 'zz9qxk-normal-L8-coop', seed: 'ZZ9QXK', difficulty: 'normal', level: 8, players: 2, driver: 'bot', ticks: 3600 },
  { name: 'a-hard-L13-monkey', seed: 'A', difficulty: 'hard', level: 13, players: 1, driver: 'monkey', ticks: 2500 },
];
const DIGEST_EVERY = 120;

/**
 * Runs World like GameScene does: one board, sim seed `${seed}-L${level}`, difficulty enemySpeed/holeTime. On 'failed'
 * the board restarts with a fresh World on the same map (GameScene.startWorld) when a monkey drives a player; the run
 * ends on 'complete', on a bot-only 'failed', or after `ticks` total ticks. Every tick's input is recorded so the sim
 * can be replayed without the bot. P1 = attract bot (src/menu/bot.ts) or monkey; P2 (co-op) = monkey.
 */
export function runTrace(c: TraceCase) {
  const { info } = levelFor(c.seed, c.difficulty, c.level);
  const map = info.map;
  const d = DIFFICULTIES[c.difficulty];
  const opts = { seed: `${c.seed}-L${c.level}`, players: c.players, enemySpeed: d.enemySpeed, holeTime: d.holeTime };
  const m1 = monkey(`${c.name}|p1`), m2 = monkey(`${c.name}|p2`);
  const attempts: unknown[] = [];
  let total = 0;
  while (total < c.ticks) {
    const w = new World(map, opts);
    const memo = { dir: null as Dir, at: -99 };
    const initial = { ...worldState(w), tiles: gridRows(w.tiles), reach: boolRows(w.reach), exitLadders: w.exitLadders };
    const inputs: string[] = c.players === 2 ? ['', ''] : [''];
    const events: unknown[] = [];
    const digests: unknown[] = [];
    while (total < c.ticks && w.status === 'playing') {
      const ins: SimInput[] = [c.driver === 'bot' ? botInput(w, memo) : m1()];
      if (c.players === 2) ins.push(m2());
      ins.forEach((x, i) => (inputs[i] += encodeInput(x)));
      w.tick(ins);
      total++;
      for (const e of w.drainEvents()) events.push(evJson(w.tickCount, e));
      if (w.tickCount % DIGEST_EVERY === 0) digests.push(worldState(w));
    }
    attempts.push({ initial, inputs, events, digests, final: { ...worldState(w), tiles: gridRows(w.tiles) } });
    // a bot-only board would just replay the same attempt; restart only when a monkey drives someone
    if (w.status !== 'failed' || (c.driver === 'bot' && c.players === 1)) break;
  }
  return { ...c, simSeed: opts.seed, options: opts, digestEvery: DIGEST_EVERY, map: mapJson(map), attempts };
}

// ------------------------------------------------------------------ contract constants
/** Versions, grid/config, difficulty table, sim constants, tile ids, theme palettes — everything a port hard-codes. */
function buildContract() {
  const sim = Object.fromEntries(Object.entries(SimTypes).filter(([, v]) => typeof v === 'number' || (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every(x => typeof x === 'number'))));
  const tileType = Object.fromEntries(Object.entries(TileType).filter(([k]) => isNaN(Number(k))));
  const themes = Object.fromEntries(Object.entries(THEMES).map(([k, t]) => [k, { ...t }]));
  return {
    versions: { generator: GENERATOR_VERSION, composer: COMPOSER_VERSION, sim: SimTypes.SIM_VERSION, artTour: ART_TOUR_VERSION },
    config: CONFIG, tileType, difficulties: DIFFICULTIES,
    maxEnemyAssistedGold: Object.fromEntries(DIFFS.map(d => [d, maxEnemyAssistedGold(d)])),
    // World-derived per-difficulty timings, read back from a real World (float evaluation order matters: e.g. normal
    // trapTicks = round(345 * 0.7) = round(241.49999999999997) = 241, not 242)
    worldDerived: Object.fromEntries(DIFFS.map(d => {
      const w = new World(levelFor('ABC123', d, 1).info.map, { seed: 'contract', players: 1, enemySpeed: DIFFICULTIES[d].enemySpeed, holeTime: DIFFICULTIES[d].holeTime }) as any;
      return [d, { guardSpeed: w.guardSpeed, holeTicks: w.holeTicks, trapTicks: w.trapTicks }];
    })),
    assistMaxCarryTicks: ASSIST_MAX_CARRY_TICKS,
    maxCarryTicks: MAX_CARRY_TICKS,
    sim, tourPool: TOUR_POOL, autoThemeKey: AUTO, themes,
  };
}

// ------------------------------------------------------------------ seed codes
const SEED_INPUTS = [
  '', 'abc123', 'ABC123', ' a-b_c 1.2/3 ', 'lowercase8chars', 'TOOLONGSEED123', '!!!', 'ß', 'straße', 'ﬁx', 'ǆ1', 'İstanbul',
  'café', 'ÀÉÎÕÜ', '１２３', 'Ⅻ', 'µ', 'ŉ', 'αβγ', 'D261128', 'zz9qxk', '12345678', '😀seed', 'a\u0000b', 'tab\tsep',
];
function buildSeed() {
  const dates = ['2026-11-28T00:00:00Z', '2026-11-28T23:59:59.999Z', '2000-01-01T00:00:00Z', '2099-12-31T12:00:00Z', '2009-02-03T04:05:06Z', '2100-03-04T00:00:00Z'];
  return {
    maxLen: SEED_MAX_LEN,
    normalize: SEED_INPUTS.map(input => ({ input, upper: input.toUpperCase(), out: normalizeSeed(input) })),
    daily: dates.map(iso => ({ utc: iso, seed: dailySeed(new Date(iso)) })),
    levelSeed: [['ABC123', 1], ['ABC123', 12], ['D261128', 100]].map(([s, l]) => ({ seed: s, level: l, out: levelSeed(s as string, l as number) })),
    simSeed: 'World RNG seed = `${levelSeed}:sim` (e.g. ' + `${levelSeed('ABC123', 1)}:sim)`,
    shareUrl: [['ABC123', 'normal'], ['ZZ9QXK', 'ninja']].map(([s, d]) => ({ seed: s, diff: d, out: shareUrl('https://example.com', s, d) })),
    shareQuery: (['single', 'coop', 'versus'] as const).map(m => ({ seed: 'ABC123', diff: 'hard', mode: m, out: shareQuery('ABC123', 'hard', m) })),
  };
}

// ------------------------------------------------------------------ registry
export const GOLDEN: Record<string, () => unknown> = {
  contract: buildContract,
  seed: buildSeed,
  rng: buildRng,
  levels: () => buildLevels(),
  'levels-demo': buildDemoLevels,
  tour: buildTour,
  songs: buildSongs,
  'song-headers': buildSongHeaders,
  ...Object.fromEntries(TRACE_CASES.map(c => [`sim-${c.name}`, () => runTrace(c)])),
};
