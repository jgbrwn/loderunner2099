import { TileType } from '../config';
import { TileMap } from './TileMap';

/**
 * Level solver v2 (classic Lode Runner movement model).
 *
 * Nodes: one per grid cell ("static" cell) plus one "in a freshly dug hole" node per cell.
 * Edges: walk L/R (when supported / on ladder / on pole), climb up (on ladder), climb/drop down,
 * fall (unsupported), dig L/R (then drop into the hole), and a 2-layer trench macro
 * (dig x+d, step back, dig x, drop, dig x+d one row lower, drop) and its 3-layer staircase extension.
 * A hole node with no outgoing edge is a death trap (hole refills on the player).
 *
 * Solvable iff the gold SCCs (Tarjan condensation) form a chain reachable from the start and the
 * exit (row 0, exit ladders enabled) is reachable from the last gold's SCC.
 * Enemy-assisted gold: gold the player can't reach, sitting under open sky (guard respawns at
 * (x,0) and falls onto it) from where a guard (no digging) can walk to >=2 "drop cells" in the
 * terminal SCC (the SCC the player finishes in).
 */

export interface Position { x: number; y: number; }

export interface SolvabilityResult {
  solvable: boolean;
  score: number;
  debug: string;
  directGold: number;
  enemyAssistedGold: number;
  unreachableGold: number;
  enemyAssistedPositions: Position[];
  analysis?: LevelAnalysis;
}

export interface LevelAnalysis {
  W: number; H: number;
  /** player-reachable from start (static cells + hole nodes at index N+i) */
  reach: Uint8Array;
  /** player-reachable without any digging */
  reachNoDig: Uint8Array;
  comp: Int32Array;
  startComp: number;
  terminalComp: number;
  /** cells from which row 0 is reachable once exit ladders are shown */
  canExit: Uint8Array;
  /** player-safe cells where carried gold may be dropped (in terminal SCC, can exit) */
  dropCells: Position[];
  digRequiredGold: number;
  deathTrapHoles: number;
  oneWayCells: number;
  mainSize: number;
  tourLength: number;
  /** gold cells a single guard can turn into an inescapable trap (see guardTrapGold) */
  guardTrapGold: Position[];
  /** dropCells minus those inside a guard-trappable pocket */
  safeDropCells: Position[];
}

const DIG = 1;
const MAXE = 10;

export class MoveGraph {
  readonly W: number; readonly H: number; readonly N: number;
  readonly cnt: Uint8Array;
  readonly to: Int16Array;
  readonly kind: Uint8Array;
  deathTrapHoles = 0;
  private t: Uint8Array;
  private built = new Set<number>();

  constructor(map: TileMap, exitEnabled: boolean) {
    const W = (this.W = map.width), H = (this.H = map.height), N = (this.N = W * H);
    const t = (this.t = new Uint8Array(N));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let v = map.tiles[y][x];
      if (v === TileType.HOLE) v = TileType.BRICK;
      t[y * W + x] = v;
    }
    if (exitEnabled) for (const e of map.exitLadders) t[e.y * W + e.x] = TileType.LADDER;
    this.cnt = new Uint8Array(2 * N);
    this.to = new Int16Array(2 * N * MAXE);
    this.kind = new Uint8Array(2 * N * MAXE);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) this.buildCell(x, y);
  }

  tile(x: number, y: number): number {
    if (x < 0 || x >= this.W || y < 0 || y >= this.H) return TileType.BRICK_HARD;
    return this.t[y * this.W + x];
  }
  /** blocks horizontal entry / climbing into */
  solid(x: number, y: number): boolean {
    const v = this.tile(x, y);
    return v === TileType.BRICK || v === TileType.BRICK_HARD;  // trap bricks are passable
  }
  ladder(x: number, y: number): boolean {
    const v = this.tile(x, y);
    return v === TileType.LADDER || v === TileType.LADDER_EXIT;
  }
  /** something to stand on below (x,y) */
  supportBelow(x: number, y: number): boolean {
    const v = this.tile(x, y + 1);
    return v === TileType.BRICK || v === TileType.BRICK_HARD || v === TileType.LADDER || v === TileType.LADDER_EXIT;
  }
  stable(x: number, y: number): boolean {
    return this.ladder(x, y) || this.tile(x, y) === TileType.POLE || this.supportBelow(x, y);
  }

  private add(from: number, to: number, kind: number): void {
    const c = this.cnt[from];
    for (let k = 0; k < c; k++) if (this.to[from * MAXE + k] === to) return;
    if (c >= MAXE) return;
    this.to[from * MAXE + c] = to;
    this.kind[from * MAXE + c] = kind;
    this.cnt[from] = c + 1;
  }

  private buildCell(x: number, y: number): void {
    const W = this.W, H = this.H, i = y * W + x, v = this.tile(x, y);
    if (v === TileType.BRICK || v === TileType.BRICK_HARD) return;
    if (!this.stable(x, y)) {
      if (y + 1 < H) this.add(i, i + W, 0);
      return;
    }
    if (x > 0 && !this.solid(x - 1, y)) this.add(i, i - 1, 0);
    if (x < W - 1 && !this.solid(x + 1, y)) this.add(i, i + 1, 0);
    if (y > 0 && this.ladder(x, y) && !this.solid(x, y - 1)) this.add(i, i - W, 0);
    if (y + 1 < H) {
      const b = this.tile(x, y + 1);
      if (this.ladder(x, y + 1)) this.add(i, i + W, 0);
      else if ((this.ladder(x, y) || v === TileType.POLE) && b !== TileType.BRICK && b !== TileType.BRICK_HARD) this.add(i, i + W, 0);
    }
    // digging: must be standing on something (not hanging)
    if (v === TileType.POLE || !this.supportBelow(x, y)) return;
    for (const d of [-1, 1]) {
      const tx = x + d, ty = y + 1;
      if (tx < 0 || tx >= W || ty >= H) continue;
      if (this.tile(tx, ty) !== TileType.BRICK || this.tile(tx, y) !== TileType.EMPTY) continue;
      this.add(i, this.holeNode(tx, ty), DIG);
      // 2-layer trench: step back to x-d, dig (x,y+1), drop in, dig (x+d,y+2), drop in
      const bx = x - d;
      if (ty + 1 < H && v === TileType.EMPTY && this.tile(x, ty) === TileType.BRICK &&
          bx >= 0 && bx < W && !this.solid(bx, y) && this.tile(bx, y) !== TileType.POLE && this.supportBelow(bx, y)) {
        const under = this.tile(x, ty + 1);
        if ((under === TileType.BRICK || under === TileType.BRICK_HARD) && this.tile(tx, ty + 1) === TileType.BRICK) {
          this.add(i, this.holeNode(tx, ty + 1), DIG);
        }
      }
      // 3-layer staircase (buried gold under three bricks): dig x+d, x, x-d on the top layer (stepping back
      // each time), drop into x-d, walk to x and dig (x+d,y+2), back to x-d and dig (x,y+2), drop into x,
      // dig (x+d,y+3), drop in. Needs firm footing at each stand cell; ~6 digs, well inside every hole time.
      const cx = x - 2 * d;
      if (ty + 2 < H && v === TileType.EMPTY && cx >= 0 && cx < W && bx >= 0 && bx < W &&
          this.tile(x, ty) === TileType.BRICK && this.tile(bx, ty) === TileType.BRICK &&
          this.tile(bx, y) === TileType.EMPTY &&
          !this.solid(cx, y) && this.tile(cx, y) !== TileType.POLE && this.supportBelow(cx, y) &&
          this.tile(tx, ty + 1) === TileType.BRICK && this.tile(x, ty + 1) === TileType.BRICK && this.solid(bx, ty + 1) &&
          this.tile(tx, ty + 2) === TileType.BRICK && this.solid(x, ty + 2)) {
        this.add(i, this.holeNode(tx, ty + 2), DIG);
      }
    }
  }

  /** Node for "player just dropped into a dug hole at (hx,hy)"; builds its edges lazily. */
  private holeNode(hx: number, hy: number): number {
    const W = this.W, n = this.N + hy * W + hx;
    if (this.built.has(n)) return n;
    this.built.add(n);
    if (!this.supportBelow(hx, hy)) {
      if (hy + 1 < this.H) this.add(n, n - this.N + W, 0);
    } else {
      if (hx > 0 && !this.solid(hx - 1, hy)) this.add(n, n - this.N - 1, 0);
      if (hx < W - 1 && !this.solid(hx + 1, hy)) this.add(n, n - this.N + 1, 0);
      if (this.cnt[n] === 0) this.deathTrapHoles++;
    }
    return n;
  }

  bfs(sources: number[], noDig = false, out?: Uint8Array, dist?: Int16Array): Uint8Array {
    const seen = out ?? new Uint8Array(2 * this.N);
    const q = new Int16Array(2 * this.N);
    let h = 0, tl = 0;
    for (const s of sources) if (!seen[s]) { seen[s] = 1; q[tl++] = s; if (dist) dist[s] = 0; }
    while (h < tl) {
      const u = q[h++], c = this.cnt[u];
      for (let k = 0; k < c; k++) {
        if (noDig && this.kind[u * MAXE + k] === DIG) continue;
        const w = this.to[u * MAXE + k];
        if (!seen[w]) { seen[w] = 1; q[tl++] = w; if (dist) dist[w] = dist[u] + 1; }
      }
    }
    return seen;
  }

  /** Tarjan SCC (iterative). Component ids are in reverse topological order (sinks first). */
  scc(): Int32Array {
    const M = 2 * this.N;
    const index = new Int32Array(M).fill(-1), low = new Int32Array(M), comp = new Int32Array(M).fill(-1);
    const stack: number[] = [], onStack = new Uint8Array(M);
    const cs: number[] = [], ks: number[] = [];
    let idx = 0, nc = 0;
    for (let s = 0; s < M; s++) {
      if (index[s] !== -1) continue;
      cs.push(s); ks.push(0); index[s] = low[s] = idx++; stack.push(s); onStack[s] = 1;
      while (cs.length) {
        const u = cs[cs.length - 1], k = ks[ks.length - 1];
        if (k < this.cnt[u]) {
          ks[ks.length - 1] = k + 1;
          const w = this.to[u * MAXE + k];
          if (index[w] === -1) {
            index[w] = low[w] = idx++; stack.push(w); onStack[w] = 1; cs.push(w); ks.push(0);
          } else if (onStack[w] && index[w] < low[u]) low[u] = index[w];
        } else {
          cs.pop(); ks.pop();
          if (cs.length) { const p = cs[cs.length - 1]; if (low[u] < low[p]) low[p] = low[u]; }
          if (low[u] === index[u]) {
            let w: number;
            do { w = stack.pop()!; onStack[w] = 0; comp[w] = nc; } while (w !== u);
            nc++;
          }
        }
      }
    }
    return comp;
  }
}

export function maxEnemyAssistedGold(difficultyKey: string): number {
  return ({ easy: 1, normal: 1, hard: 1, ninja: 2 } as Record<string, number>)[difficultyKey] ?? 0;
}

/**
 * Full analysis. `assisted` = gold positions the caller declares enemy-assisted (they are
 * validated); if undefined, unreachable gold that qualifies is auto-classified as assisted.
 */
export function analyzeLevel(map: TileMap, assisted?: Position[], maxAssisted = 3, guardCount?: number): SolvabilityResult {
  const W = map.width, H = map.height, N = W * H;
  const g = new MoveGraph(map, false);
  const start = map.playerStart.y * W + map.playerStart.x;
  const reach = g.bfs([start]);
  const reachNoDig = g.bfs([start], true);
  const comp = g.scc();
  const startComp = comp[start];

  const golds: Position[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (map.tiles[y][x] === TileType.GOLD) golds.push({ x, y });
  const isDeclared = (p: Position) => !!assisted && assisted.some(a => a.x === p.x && a.y === p.y);

  const direct: Position[] = [], other: Position[] = [];
  for (const p of golds) {
    if (!isDeclared(p) && reach[p.y * W + p.x]) direct.push(p); else other.push(p);
  }
  // chain gold SCCs in topological order (higher comp id = earlier)
  const comps = [...new Set(direct.map(p => comp[p.y * W + p.x]))].sort((a, b) => b - a);
  let chainOk = true, broken = 0;
  let prev = startComp;
  const firstNodeOf = new Map<number, number>();
  for (const p of direct) { const c = comp[p.y * W + p.x]; if (!firstNodeOf.has(c)) firstNodeOf.set(c, p.y * W + p.x); }
  let prevNode = start;
  for (const c of comps) {
    if (c !== prev) {
      const r = g.bfs([prevNode]);
      if (!r[firstNodeOf.get(c)!]) { chainOk = false; broken++; continue; }
    }
    prev = c; prevNode = firstNodeOf.get(c)!;
  }
  const terminalComp = prev;

  // exit reachability (reverse BFS on G2 from row 0)
  const g2 = new MoveGraph(map, true);
  const canExit = reverseReach(g2, Array.from({ length: W }, (_, x) => x));
  const lastCells: number[] = [];
  for (let i = 0; i < N; i++) if (comp[i] === terminalComp && reach[i]) lastCells.push(i);
  const terminalGold = direct.filter(p => comp[p.y * W + p.x] === terminalComp).map(p => p.y * W + p.x);
  const exitFrom = terminalGold.length ? terminalGold : [start];
  const exitOk = exitFrom.some(i => canExit[i]);

  // drop cells: empty standing cells in terminal comp that can exit
  const dropCells: Position[] = [];
  const dropMask = new Uint8Array(N);
  for (const i of lastCells) {
    const x = i % W, y = (i / W) | 0;
    if (y < 1 || map.tiles[y][x] !== TileType.EMPTY || !canExit[i]) continue;
    const b = g.tile(x, y + 1);
    if (b !== TileType.BRICK && b !== TileType.BRICK_HARD) continue;
    dropCells.push({ x, y }); dropMask[i] = 1;
  }

  // enemy-assisted classification
  const assistedOk: Position[] = [];
  let unreachable = 0;
  for (const p of other) {
    if (assistedOk.length < maxAssisted && isAssistable(map, g, p, dropMask)) assistedOk.push(p);
    else unreachable++;
  }
  const solvable = chainOk && exitOk && unreachable === 0 && golds.length > 0;

  // metrics
  let digReq = 0;
  for (const p of direct) if (!reachNoDig[p.y * W + p.x]) digReq++;
  let mainSize = 0, oneWay = 0;
  for (let i = 0; i < N; i++) if (reach[i]) { if (comp[i] === startComp) mainSize++; else if (!canExit[i]) oneWay++; }
  const tourLength = solvable ? tour(g, start, direct.map(p => p.y * W + p.x)) : 0;

  // Guard-aware fairness. The static graph above proves geometry only: it never models a guard standing in
  // the way. A pocket whose every exit can be neutralised by a guard merely OCCUPYING a cell is a guaranteed
  // death, not a puzzle (regression: D261204 normal L1, chamber around gold (0,10)). Such gold is rejected,
  // and cells inside those pockets are not offered to guards as safe drop targets.
  // The LAST-GOLD SECTION is deliberately a one-way room: its hidden exit ladder is revealed only once every
  // other gold is taken, and guards that fall in are recycled out (World.tickGuard). It is an intended set
  // piece, not an accidental death pocket, so gold inside it is exempt from this check.
  const ls = map.lastSection;
  const inLastSection = (p: Position) => !!ls && p.x >= ls.x0 && p.x <= ls.x1 && p.y >= ls.y0 && p.y <= ls.y1;
  // `guardCount` lets the generator pass the level's PLANNED guards: it validates before placing them, so
  // map.enemyStarts is still empty there and the real count would otherwise default to 1 and miss 3-guard traps.
  const guardTrapGold = findGuardTrapGold(map, g, direct.filter(p => !inLastSection(p)),
    Math.max(1, guardCount ?? map.enemyStarts.length));
  const trapMask = new Uint8Array(N);
  for (const t of guardTrapGold) for (const i of trapPocketCells(map, g, t)) trapMask[i] = 1;
  const safeDropCells = dropCells.filter(c => !trapMask[c.y * W + c.x]);

  const total = golds.length || 1;
  const score = (direct.length + assistedOk.length) / total * (exitOk ? 1 : 0.5) * (chainOk ? 1 : 0.8);
  return {
    solvable, score,
    debug: `gold=${golds.length} direct=${direct.length} assisted=${assistedOk.length} unreach=${unreachable} chain=${chainOk ? 'ok' : 'broken:' + broken} exit=${exitOk}`,
    directGold: direct.length, enemyAssistedGold: assistedOk.length, unreachableGold: unreachable,
    enemyAssistedPositions: assistedOk,
    analysis: {
      W, H, reach, reachNoDig, comp, startComp, terminalComp, canExit, dropCells,
      digRequiredGold: digReq, deathTrapHoles: g.deathTrapHoles, oneWayCells: oneWay, mainSize, tourLength,
      guardTrapGold, safeDropCells,
    },
  };
}

/**
 * Gold in a pocket too small to survive the level's own guards.
 *
 * The static graph proves geometry only; it never models a guard. But a guard is not a wall you can route
 * around: the player cannot enter a cell a guard occupies (World.tryMove), cannot dig a brick a guard stands
 * on or directly above (World.tryDig), and dies on contact. So a small enclosed floor with only a handful of
 * exits is not a puzzle when the level fields enough guards to stand in it — it is a guaranteed death.
 *
 * Rule: flood the gold's floor (sideways between supported cells, plus the ladder cells hanging directly off
 * it) and count the independent ways out — climbs, ledges and digs, each recorded with the cells a guard could
 * occupy to cancel it. If the guards outnumber the room, i.e. they can cover the floor cells AND every exit at
 * the same time, reject the layout. Open floors and rooms with spare space are unaffected.
 *
 * Deterministic and purely geometric, so the Go port reproduces it exactly.
 * Regression: D261204 normal L1 — gold (0,10) on a 4-cell floor with three digs and one ladder out; three
 * guards inside kill the player within a few ticks, and climbing back out is impossible (hard-brick roof).
 */
export function findGuardTrapGold(map: TileMap, g: MoveGraph, direct: Position[], guardCount = 3): Position[] {
  const W = map.width, N = g.N;
  const out: Position[] = [];
  const solid = (x: number, y: number) => { const t = g.tile(x, y); return t === TileType.BRICK || t === TileType.BRICK_HARD; };
  const open = (x: number, y: number) => x >= 0 && x < g.W && y >= 0 && y < g.H && !solid(x, y);
  for (const p of direct) {
    const start = p.y * W + p.x;
    if (!g.stable(p.x, p.y)) continue;              // collected while falling past; cannot be cornered on it
    // Enclosed floor: lateral run of supported cells. A ledge you would fall off is an exit, not more floor.
    const floor = new Set<number>([start]);
    const q = [start];
    const exits: string[][] = [];                   // each exit = guard positions that cancel it
    while (q.length) {
      const u = q.shift()!;
      const x = u % W, y = (u / W) | 0;
      for (const d of [-1, 1]) {
        const nx = x + d;
        if (!open(nx, y)) continue;
        if (g.stable(nx, y)) { const v = y * W + nx; if (!floor.has(v)) { floor.add(v); q.push(v); } }
        else if (open(nx, y + 1)) exits.push([`${nx},${y}`]);
      }
      if (g.ladder(x, y) && open(x, y - 1)) exits.push([`${x},${y - 1}`]);
      if (open(x, y + 1) && g.ladder(x, y + 1)) exits.push([`${x},${y + 1}`]);
      for (let k = 0; k < g.cnt[u]; k++) {
        if (g.kind[u * MAXE + k] !== DIG) continue;
        const v = g.to[u * MAXE + k];
        if (v < N) continue;
        const hv = v - N, hx = hv % W, hy = (hv / W) | 0;
        exits.push([`${hx},${hy}`, `${hx},${hy - 1}`]);
      }
    }
    if (floor.size > 12) continue;                  // open floor: guards cannot cover it
    if (!exits.length) { out.push(p); continue; }   // sealed with no exit at all
    const kinds = [...new Map(exits.map(e => [e.slice().sort().join('|'), e])).values()];
    // Guards needed to seal the room: one per independent exit, and enough bodies to occupy the floor too.
    // A guard standing on a floor cell is itself lethal on approach, so the room must hold the player plus
    // leave somewhere to retreat to. If the floor is no bigger than the guard count, there is nowhere to go.
    // Two independent lethal conditions, either is enough to reject:
    //  (a) the guards can stand on every exit at once, so there is no way out;
    //  (b) the floor offers no more standing room than the guards can occupy plus the player, so simply
    //      being in the room with them is fatal. A 4-cell chamber with 3 guards leaves one cell, and the
    //      player must cross a guard to reach it.
    const sealers = kinds.length;                   // independent exits (worst case: one guard each)
    const standingRoom = floor.size;                // cells the player and guards must share
    if (sealers <= guardCount || standingRoom - 1 <= guardCount) out.push(p);
  }
  return out;
}

/** Cells of the pocket a trap gold sits in (used to keep guard drop targets out of it). */
function trapPocketCells(map: TileMap, g: MoveGraph, p: Position): number[] {
  const W = map.width;
  const start = p.y * W + p.x;
  const seen = new Set<number>([start]), q = [start];
  while (q.length && seen.size < 96) {
    const u = q.shift()!;
    for (let k = 0; k < g.cnt[u]; k++) {
      const v = g.to[u * MAXE + k];
      if (v >= g.N || seen.has(v)) continue;
      seen.add(v); q.push(v);
    }
  }
  return [...seen];
}

function reverseReach(g: MoveGraph, targets: number[]): Uint8Array {
  const M = 2 * g.N;
  // build reverse adjacency (CSR)
  const deg = new Int32Array(M + 1);
  for (let u = 0; u < M; u++) for (let k = 0; k < g.cnt[u]; k++) deg[g.to[u * MAXE + k] + 1]++;
  for (let i = 0; i < M; i++) deg[i + 1] += deg[i];
  const fill = deg.slice(), rev = new Int32Array(deg[M]);
  for (let u = 0; u < M; u++) for (let k = 0; k < g.cnt[u]; k++) rev[fill[g.to[u * MAXE + k]]++] = u;
  const seen = new Uint8Array(M), q = new Int32Array(M);
  let h = 0, tl = 0;
  for (const s of targets) if (!seen[s]) { seen[s] = 1; q[tl++] = s; }
  while (h < tl) {
    const v = q[h++];
    for (let j = deg[v]; j < deg[v + 1]; j++) { const u = rev[j]; if (!seen[u]) { seen[u] = 1; q[tl++] = u; } }
  }
  return seen;
}

/** Guard falls from (x,0) onto the gold (sky ledge) — or, for guard-corridor gold, drops down the corridor's
 *  chimney and walks to it — then walks (no digging) to >=2 drop cells. */
export function isAssistable(map: TileMap, g: MoveGraph, p: Position, dropMask: Uint8Array): boolean {
  const corridor = map.corridorGoldPositions?.find(c => c.x === p.x && c.y === p.y);
  if (corridor) {
    if (!g.bfs([corridor.sx], true)[p.y * g.W + p.x]) return false;
  } else {
    for (let y = 0; y < p.y; y++) if (map.tiles[y][p.x] !== TileType.EMPTY) return false;
  }
  if (!g.supportBelow(p.x, p.y)) return false;
  const r = g.bfs([p.y * g.W + p.x], true);
  let n = 0;
  for (let i = 0; i < g.N; i++) if (r[i] && dropMask[i]) n++;
  return n >= 2;
}

/** Greedy nearest-neighbour tour length start -> all gold (BFS steps). */
function tour(g: MoveGraph, start: number, golds: number[]): number {
  const left = new Set(golds);
  let cur = start, total = 0;
  const dist = new Int16Array(2 * g.N);
  while (left.size) {
    dist.fill(-1);
    g.bfs([cur], false, undefined, dist);
    let best = -1, bd = 1e9;
    for (const q of left) if (dist[q] >= 0 && dist[q] < bd) { bd = dist[q]; best = q; }
    if (best < 0) break;
    total += bd; left.delete(best); cur = best;
  }
  return total;
}

/** Backward-compatible wrapper. */
export class SolvabilityChecker {
  private difficultyKey = 'normal';
  setDifficulty(key: string): void { this.difficultyKey = key; }
  checkSolvability(map: TileMap): SolvabilityResult {
    const declared = map.enemyAssistedGoldPositions.length ? map.enemyAssistedGoldPositions : undefined;
    return analyzeLevel(map, declared, maxEnemyAssistedGold(this.difficultyKey));
  }
  isSolvable(map: TileMap): boolean { return this.checkSolvability(map).solvable; }
}
