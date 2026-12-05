import { describe, it, expect } from 'vitest';
import { TileType } from '../config';
import { TileMap } from '../level/TileMap';
import { LevelGenerator } from '../level/LevelGenerator';
import { SeededRandom } from '../utils/SeededRandom';
import { World } from './World';
import { NO_INPUT, type SimEvent, type SimInput } from './types';

// Legend: . empty  # brick  = hard  H ladder  - pole  X trap  $ gold  P player  E guard  A assisted gold
function mapFrom(rows: string[]): TileMap {
  const m = new TileMap(rows[0].length, rows.length);
  rows.forEach((r, y) => [...r].forEach((c, x) => {
    const t = ({ '#': TileType.BRICK, '=': TileType.BRICK_HARD, H: TileType.LADDER, '-': TileType.POLE, X: TileType.BRICK_TRAP } as Record<string, TileType>)[c];
    if (t !== undefined) m.setTile(x, y, t);
    if (c === '$' || c === 'A') m.goldPositions.push({ x, y });
    if (c === 'A') m.enemyAssistedGoldPositions.push({ x, y });
    if (c === 'P') m.playerStart = { x, y };
    if (c === 'E') m.enemyStarts.push({ x, y });
  }));
  return m;
}
const inp = (p: Partial<SimInput>): SimInput => ({ ...NO_INPUT, ...p });
function run(w: World, n: number, input: SimInput = NO_INPUT, log?: SimEvent[]) {
  for (let i = 0; i < n; i++) { w.tick([input]); const e = w.drainEvents(); log?.push(...e); }
}

describe('sim', () => {
  it('guard is trapped in a hole in an elevated single-thickness floor', () => {
    const w = new World(mapFrom([
      '..........',
      '.P....E...',
      '##########',
      '..........',
      '==========',
    ]), { seed: 1 });
    run(w, 2, inp({ digRight: true }));
    const log: SimEvent[] = [];
    let maxY = 0;
    for (let i = 0; i < 250; i++) { run(w, 1, NO_INPUT, log); maxY = Math.max(maxY, w.guards[0].cy); }
    expect(log.some(e => e.t === 'holeOpen' && e.x === 2 && e.y === 2)).toBe(true);
    expect(log.some(e => e.t === 'trap')).toBe(true);
    expect(maxY).toBe(2);
    expect(w.players[0].score).toBeGreaterThanOrEqual(75);
  });

  for (const holeTime of [1, 0.6]) it(`buried gold (holeTime ${holeTime}): trench through a 2-thick roof, pocket to pocket, grab gold, dig out the bottom`, () => {
    const w = new World(mapFrom([
      '..............',
      '.P............',
      '##############',
      '##############',
      '####...#######',
      '##############',
      '##############',
      '######.$######',
      '##############',
      '..............',
      '==============',
    ]), { seed: 1, holeTime });
    const p = w.players[0];
    const settle = () => { for (let i = 0; i < 60 && (w.shouldFall(p) || p.ox !== 0 || p.oy !== 0 || p.mode === 'dig'); i++) run(w, 1); };
    const walkTo = (x: number) => {
      for (let i = 0; i < 200 && p.cx !== x; i++) run(w, 1, inp(p.cx < x ? { right: true } : { left: true }));
      settle();
    };
    const dig = (d: -1 | 1) => { run(w, 1, inp(d < 0 ? { digLeft: true } : { digRight: true })); settle(); };
    walkTo(3); dig(1);            // hole (4,2)
    walkTo(2); dig(1);            // hole (3,2)
    walkTo(3);                    // drop into (3,2), stand on (3,3)
    expect([p.cx, p.cy]).toEqual([3, 2]);
    dig(1);                       // hole (4,3) under the first hole
    walkTo(4);                    // fall through into pocket 0
    expect([p.cx, p.cy]).toEqual([4, 4]);
    walkTo(5); dig(1);            // hole (6,5)
    walkTo(4); dig(1);            // hole (5,5)
    walkTo(5);                    // drop into (5,5)
    expect([p.cx, p.cy]).toEqual([5, 5]);
    dig(1);                       // hole (6,6)
    walkTo(6);                    // fall into pocket 1
    expect([p.cx, p.cy]).toEqual([6, 7]);
    walkTo(7);                    // gold
    expect(w.players[0].score).toBeGreaterThan(0);
    dig(-1);                      // dig the pocket floor at the gold's level
    walkTo(6);                    // ...and drop out underneath
    expect(p.alive).toBe(true);
    expect([p.cx, p.cy]).toEqual([6, 9]);
  });

  for (const holeTime of [1, 0.7]) it(`buried gold (holeTime ${holeTime}): 3-layer staircase cut through a solid roof into the pocket`, () => {
    const w = new World(mapFrom([
      '..............',
      '.P............',
      '##############',
      '##############',
      '##############',
      '#####.$#######',
      '##############',
      '..............',
      '==============',
    ]), { seed: 1, holeTime });
    const p = w.players[0];
    // brisk human-like play: hold the direction until centred on the target cell, no idle ticks
    const fallDone = () => { for (let i = 0; i < 60 && (w.shouldFall(p) || p.oy !== 0); i++) run(w, 1); };
    const walkTo = (x: number) => {
      const d = p.cx < x ? 1 : -1, k = inp(d > 0 ? { right: true } : { left: true });
      for (let i = 0; i < 200 && (p.cx !== x || (d > 0 ? p.ox < 0 : p.ox > 0)) && !w.shouldFall(p); i++) run(w, 1, k);
      fallDone();
    };
    const dig = (d: -1 | 1) => { run(w, 1, inp(d < 0 ? { digLeft: true } : { digRight: true })); for (let i = 0; i < 30 && p.mode === 'dig'; i++) run(w, 1); };
    walkTo(4); dig(1);            // (5,2)
    walkTo(3); dig(1);            // (4,2)
    walkTo(2); dig(1);            // (3,2)
    walkTo(3);                    // drop into (3,2)
    expect([p.cx, p.cy]).toEqual([3, 2]);
    walkTo(4); dig(1);            // stand on (4,3), dig (5,3)
    walkTo(3); dig(1);            // dig (4,3)
    walkTo(4);                    // drop into (4,3)
    expect([p.cx, p.cy]).toEqual([4, 3]);
    dig(1);                       // (5,4)
    walkTo(5);                    // fall through into the pocket
    expect([p.cx, p.cy]).toEqual([5, 5]);
    walkTo(6);
    expect(p.alive).toBe(true);
    expect(w.players[0].score).toBeGreaterThan(0);
  });

  it('trap brick can be entered from the side and fallen through', () => {
    const w = new World(mapFrom([
      'PX.....$',
      '#X######',
      '=.=.....',
      '========',
    ]), { seed: 1 });
    run(w, 40, inp({ right: true }));
    run(w, 40);
    expect(w.players[0].cx).toBe(1);
    expect(w.players[0].cy).toBe(2);
    expect(w.tile(1, 0)).toBe(TileType.BRICK_TRAP);
  });

  it('player falls through his own hole when nothing is below', () => {
    const w = new World(mapFrom([
      '.P.......$',
      '##########',
      '..........',
      '==========',
    ]), { seed: 1 });
    run(w, 1, inp({ digRight: true }));
    run(w, 30);
    expect(w.tile(2, 1)).toBe(TileType.HOLE);
    run(w, 60, inp({ right: true }));
    run(w, 30);
    expect(w.players[0].cy).toBe(2);
    expect(w.players[0].alive).toBe(true);
  });

  it('cannot dig with something on top of the brick', () => {
    const w = new World(mapFrom(['P$..', '####', '====']), { seed: 1 });
    run(w, 1, inp({ digRight: true }));
    run(w, 30);
    expect(w.tile(1, 1)).toBe(TileType.BRICK);
  });

  it('hole refilling on the player kills him', () => {
    const w = new World(mapFrom(['P...$', '#####', '#####']), { seed: 1 });
    const log: SimEvent[] = [];
    run(w, 1, inp({ digRight: true }), log);
    run(w, 30, NO_INPUT, log);
    run(w, 30, inp({ right: true }), log);
    expect(w.players[0].cy).toBe(1);
    run(w, 400, NO_INPUT, log);
    expect(log.some(e => e.t === 'playerDeath')).toBe(true);
    expect(w.status).toBe('failed');
  });

  it('guard killed by refilling hole respawns at the top', () => {
    const w = new World(mapFrom([
      '..........',
      '..........',
      'P.......E.',
      '##########',
      '==========',
    ]), { seed: 7 });
    w.started = true;
    const g = w.guards[0];
    (w as any).openHole(8, 3, 0);
    const log: SimEvent[] = [];
    run(w, 40, NO_INPUT, log);
    expect(g.mode).toBe('trapped');
    w.holes[0].ticks = 5;
    run(w, 10, NO_INPUT, log);
    expect(log.some(e => e.t === 'guardDeath')).toBe(true);
    run(w, 200, NO_INPUT, log);
    const sp = log.find(e => e.t === 'guardSpawn') as Extract<SimEvent, { t: 'guardSpawn' }>;
    expect(sp?.y).toBe(0);
    expect(w.players[0].score).toBe(150);
  });

  it('trapped guard drops carried gold above the hole', () => {
    const w = new World(mapFrom([
      '..........',
      'P...$...E.',
      '##########',
      '==========',
    ]), { seed: 3, holeTime: 3 } /* long enough to climb out before the refill */);
    w.started = true;
    (w as any).openHole(2, 2, 0);
    const log: SimEvent[] = [];
    run(w, 200, NO_INPUT, log);
    expect(log.some(e => e.t === 'guardGold')).toBe(true);
    expect(log.some(e => e.t === 'goldDrop' && e.x === 2 && e.y === 1)).toBe(true);
    // ...and does not grab it straight back while climbing out of the hole
    const g = w.guards[0];
    for (let i = 0; i < 1500 && !(g.mode !== 'trapped' && g.cy < 2); i++) run(w, 1, NO_INPUT, log);
    expect(g.cy).toBeLessThan(2);
    run(w, 30, NO_INPUT, log);
    expect(g.carry).toBe(-1);
    expect(w.goldAt(2, 1)).toBeTruthy();
  });

  it('enemy-assisted gold is fetched and dropped at a player-reachable spot', () => {
    const w = new World(mapFrom([
      '....................',
      '....................',
      '...........A........',
      '...........=........',
      '....................',
      'P..=......E.........',
      '====================',
    ]), { seed: 5 });
    w.started = true;
    expect(w.reach[2][11]).toBe(false);
    w.reach[5][15] = true;
    const log: SimEvent[] = [];
    run(w, 3000, NO_INPUT, log);
    expect(log.some(e => e.t === 'guardGold')).toBe(true);
    const drop = log.find(e => e.t === 'goldDrop') as Extract<SimEvent, { t: 'goldDrop' }>;
    expect(drop).toBeTruthy();
    expect(w.reach[drop.y][drop.x]).toBe(true);
  });

  it('is deterministic for the same seed and inputs, on generated levels', () => {
    for (const seed of ['ABCDEF', 'QWERTY', 'ZZ9XK2']) {
      const lvl = new LevelGenerator(`${seed}-L1`, 'hard', 1).generateWithInfo().map;
      const a = new World(lvl, { seed, enemySpeed: 1.2, holeTime: 0.8 });
      const b = new World(lvl, { seed, enemySpeed: 1.2, holeTime: 0.8 });
      const r = new SeededRandom(seed);
      let cur = NO_INPUT;
      for (let i = 0; i < 3000; i++) {
        if (i % 20 === 0) cur = inp({ left: r.chance(0.3), right: r.chance(0.3), up: r.chance(0.3), down: r.chance(0.2), digLeft: r.chance(0.1), digRight: r.chance(0.1) });
        a.tick([cur]); b.tick([cur]); a.drainEvents(); b.drainEvents();
        for (const g of a.guards) if (g.mode === 'trapped') expect(a.tile(g.cx, g.cy)).toBe(TileType.HOLE);
      }
      expect(a.snapshot()).toBe(b.snapshot());
    }
  });
});

describe('enemy-assisted gold on generated levels', () => {
  it('a guard picks it up and drops it only on drop cells', () => {
    let tested = 0, delivered = 0;
    for (let i = 0; i < 60 && tested < 6; i++) {
      const lvl = new LevelGenerator(`AS${i}-L3`, i % 2 ? 'ninja' : 'hard', 3).generateWithInfo().map;
      if (!lvl.enemyAssistedGoldPositions.length) continue;
      tested++;
      const w = new World(lvl, { seed: i });
      w.started = true;
      // Keep the idle player out of harm's way so the run isn't cut short.
      w.players[0].cx = -5; w.players[0].cy = -5;
      const log: SimEvent[] = [];
      for (let t = 0; t < 4000 && !log.some(e => e.t === 'goldDrop'); t++) { w.tick([]); log.push(...w.drainEvents()); }
      const assisted = new Set(lvl.enemyAssistedGoldPositions.map(g => `${g.x},${g.y}`));
      const pick = log.find(e => e.t === 'guardGold' && assisted.has(`${e.x},${e.y}`));
      expect(pick, `seed AS${i}`).toBeTruthy();
      for (const e of log) if (e.t === 'goldDrop') { expect(lvl.isGoldDropCell(e.x, e.y)).toBe(true); delivered++; }
    }
    console.log("assisted tested", tested, "delivered", delivered);
    expect(tested).toBeGreaterThan(0);
    expect(delivered).toBeGreaterThan(0);
  });
});

describe('last-gold section', () => {
  // drop-in room (hard walls) whose only way out is the hidden ladder in its mouth shaft
  const room = () => {
    const m = mapFrom([
      '..........',
      '..........',
      '..P.......',
      '#####.====',
      '=.....=...',
      '=$....=...',
      '==========',
    ]);
    for (let y = 0; y <= 5; y++) m.exitLadders.push({ x: 5, y });
    return m;
  };
  it('falling in before the rest of the gold leaves you stuck; last gold opens the shaft ladder out', () => {
    const w = new World(room(), { seed: 't', players: 1 });
    const log: SimEvent[] = [];
    run(w, 120, inp({ right: true }), log);
    expect([w.players[0].cx, w.players[0].cy]).toEqual([5, 5]);
    run(w, 120, inp({ up: true }), log);
    expect(w.players[0].cy).toBe(5);              // no way up yet
    run(w, 160, inp({ left: true }), log);        // grab the (last) gold
    expect(log.some(e => e.t === 'exitReveal')).toBe(true);
    run(w, 160, inp({ right: true }), log);
    run(w, 300, inp({ up: true }), log);
    expect(log.some(e => e.t === 'complete')).toBe(true);
  });
  it('generator: forced last sections are one-way rooms with a hidden ladder escape and stay solvable', async () => {
    const { DIFFICULTIES } = await import('../config');
    const { analyzeLevel, MoveGraph } = await import('../level/SolvabilityChecker');
    const keep = DIFFICULTIES.normal.lastSection;
    DIFFICULTIES.normal.lastSection = 1;
    try {
      let built = 0;
      for (let s = 0; s < 12; s++) {
        const m = new LevelGenerator(`LS${s}`, 'normal', 5).generate();
        expect(analyzeLevel(m, m.enemyAssistedGoldPositions).solvable).toBe(true);
        const r = m.lastSection;
        if (!r) continue;
        built++;
        const W = m.width, start = m.playerStart.y * W + m.playerStart.x, inside = r.y1 * W + (r.mx === r.x1 ? r.x0 : r.x1);
        expect(m.goldPositions.some(g => g.x >= r.x0 && g.x <= r.x1 && g.y === r.y1)).toBe(true);
        const g = new MoveGraph(m, false);
        expect(g.bfs([start])[inside]).toBe(1);         // you can drop in
        expect(g.bfs([inside])[start]).toBe(0);         // ...but not get back out
        expect(new MoveGraph(m, true).bfs([inside])[start]).toBe(1); // until the ladder shows
      }
      expect(built).toBeGreaterThan(8);
    } finally { DIFFICULTIES.normal.lastSection = keep; }
  });
  it('regression 9CNAP7 L4: a guard that falls into the sealed last-gold room is recycled, never stuck in it', async () => {
    const { DIFFICULTIES } = await import('../config');
    const d = DIFFICULTIES.normal;
    const m = new LevelGenerator('9CNAP7-L4', 'normal', 4).generate();
    const r = m.lastSection!;
    expect(r).toBeTruthy();
    const w = new World(m, { seed: '9CNAP7-L4', players: 1, enemySpeed: d.enemySpeed, holeTime: d.holeTime });
    w.started = true;
    const inRoom = (x: number, y: number) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
    // Layouts changed when the generator started rejecting guard-sealable gold pockets, so no guard now
    // wanders into this room on its own. Put one inside directly: the invariant under test is the recycling
    // behaviour, not a particular guard's path across a particular map.
    Object.assign(w.guards[0], { cx: r.x0, cy: r.y1, ox: 0, oy: 0, mode: 'idle', dir: null, acc: 0 });
    const log: SimEvent[] = [];
    for (let i = 0; i < 230 && w.status === 'playing'; i++) {
      run(w, 1, NO_INPUT, log);
      for (const g of w.guards) if (g.mode !== 'dead') expect(inRoom(g.cx, g.cy)).toBe(false);
    }
    const v = log.find(e => e.t === 'guardVanish');
    expect(v && inRoom((v as any).x, (v as any).y)).toBe(true);
    expect(log.some(e => e.t === 'guardDeath')).toBe(false); // no score, not a kill
    expect(log.some(e => e.t === 'guardSpawn')).toBe(true);    // back at the top
    expect(w.players[0].score).toBe(0);
  });

  it('ordinary carried gold cannot stay hostage to a guard deadlock', () => {
    const w = new World(mapFrom(['P.$..E..', '########', '========']), { seed: 4 });
    w.started = true;
    const g = w.guards[0];
    // Pin the pathological state: the guard is unable to make delivery progress while holding ordinary gold.
    const gold = w.golds[0];
    Object.assign(g, { cx: 4, cy: 1, carry: gold.id, carryAge: 30 * 60 - 1, carryTimer: 0 });
    Object.assign(gold, { x: 4, y: 1, carriedBy: g.id });
    const log: SimEvent[] = [];
    run(w, 1, NO_INPUT, log);
    expect(g.carry).toBe(-1);
    expect(gold.carriedBy).toBe(-1);
    const drop = log.find(e => e.t === 'goldDrop');
    expect(drop && w.reach[drop.y][drop.x]).toBe(true);
  });

  it('two guards meeting on a one-cell ladder finish passing instead of deadlocking', () => {
    const m = mapFrom([
      '=H=====',
      '=H=====',
      '=H=====',
      '=H=====',
      '=HHP===',
      '=======',
    ]);
    m.enemyStarts = [{ x: 2, y: 3 }, { x: 2, y: 2 }];
    const w = new World(m, { seed: 1 });
    w.started = true;
    // Pin the head-on setup, not an artificial pass-through: lower wants up, upper wants down.
    (w as any).decide = (g: any) => g.id === 0 ? 'U' : 'D';
    let passed = false;
    for (let i = 0; i < 300; i++) {
      run(w, 1);
      if (w.guards[0].cy < w.guards[1].cy || w.guards[1].cx !== 2) { passed = true; break; }
    }
    expect(passed).toBe(true);
  });

  it('regression D261204 L1: no gold sits in a pocket the level\'s guards can seal', async () => {
    // The original D261204-L1 put gold at (0,10) on a four-cell floor whose only exits were three digs and a
    // ladder, under a hard-brick roof. Three guards inside left the player no legal move (verified: death in
    // 3 ticks). The generator now rejects such layouts, so this seed produces a different, fair map.
    const { analyzeLevel } = await import('../level/SolvabilityChecker');
    const m = new LevelGenerator('D261204-L1', 'normal', 1).generate();
    const res = analyzeLevel(m, m.enemyAssistedGoldPositions, 1);
    expect(res.solvable).toBe(true);
    expect(res.analysis!.guardTrapGold).toEqual([]);
    expect(m.goldPositions.length).toBeGreaterThan(0);
  });

  it('the guard-trap check flags the original D261204 chamber and spares open floors', async () => {
    const { analyzeLevel } = await import('../level/SolvabilityChecker');
    // Original D261204-L1 normal, preserved as tiles so the regression cannot silently stop biting.
    const rows = [
      '............................', '............................', '..$........2....$...........',
      '..############H####H.#H#.#H#', '......#.$####.H....H.#H...H$', '#H#XXX#######.H###.H..XXXXH#',
      '#H#...#.$####.H....H......H.', '0H....#######.H....H.1..$.H.', 'XXXXH#..H######H#H####H#####',
      '....#...H######H############', '$...#...H......H............', '###H####H###H.###H#.$###H##H',
      '...H....H...H....H.##...H..H', '...H....H...H....H......H..H', '...H...$....HP...H......H..H',
      '############################',
    ];
    const { TileMap } = await import('../level/TileMap');
    const { TileType } = await import('../config');
    const m = new TileMap();
    for (let y = 0; y < rows.length; y++) for (let x = 0; x < 28; x++) {
      const c = rows[y][x];
      const t = c === '#' ? TileType.BRICK : c === 'X' ? TileType.BRICK_HARD : c === 'H' ? TileType.LADDER
        : c === '$' ? TileType.GOLD : TileType.EMPTY;
      m.setTile(x, y, t);
      if (c === '$') m.goldPositions.push({ x, y });
      if (c === 'P') m.playerStart = { x, y };
      if (/[0-9]/.test(c)) m.enemyStarts.push({ x, y });
    }
    const res = analyzeLevel(m, [], 0);
    expect(res.analysis!.guardTrapGold.some(p => p.x === 0 && p.y === 10)).toBe(true);
    // the chamber must not be offered to guards as a safe place to hand gold back
    expect(res.analysis!.safeDropCells.some(c => c.y === 10 && c.x <= 3)).toBe(false);
    // open ground floors are not traps: gold on the bottom row of this map is fine
    expect(res.analysis!.guardTrapGold.some(p => p.y === 14)).toBe(false);
  });
});
