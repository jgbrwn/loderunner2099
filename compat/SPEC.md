# Lode Runner 2099 — cross-platform compatibility contract

This document is the written contract between the web game (this repo, the reference implementation) and any
port (the Go/Ebitengine desktop build in `loderunner2099-standalone`). A seed code must produce the **same levels,
the same Auto Tour art, the same music and the same simulation** on every build, so seeds can be shared across
platforms and so the attract demo, scores and "daily seed" mean the same thing everywhere.

The contract is enforced by golden fixtures that are generated from the real TypeScript code:

| Command | Output | Committed? |
| --- | --- | --- |
| `npm run compat:golden` | `compat/golden/*.json` (about 1.7 MB) | yes. `compat/golden.test.ts` rebuilds every fixture in memory during `npm test` and requires a byte-identical match |
| `npm run compat:art` | `compat/art/` (PNGs + `manifest.json`) | no (gitignored). Ports copy it into their own assets |

Both commands go through `compat/run.mjs`. It loads the TypeScript sources through Vite's SSR module loader, so
the code that runs is the same code that ships. `npm run compat:art` needs the `canvas` dev dependency's native
binding. If `node_modules/canvas/build` is missing, run `npm rebuild canvas`.

A port must reproduce every fixture exactly. Decode JSON numbers to float64 and compare with `==`. JS prints the
shortest round-trip form, so the comparison is exact.

---------------------------------------------------------------------------------------------------------------

## 1. Versions

| Constant | Where | Value | Hashed into seeds? | Bump when |
| --- | --- | --- | --- | --- |
| `GENERATOR_VERSION` | `src/level/LevelGenerator.ts` | `2` | no (it is sent as `g=` in share links) | generated layouts change for an existing seed (see note below) |
| `COMPOSER_VERSION` | `src/audio/Composer.ts` | `2` | **yes**: song hash input ends in `\|music${COMPOSER_VERSION}` | composed songs change |
| `SIM_VERSION` | `src/sim/types.ts` | `3` | no | tick-by-tick sim behaviour changes for identical map + inputs |
| `ART_TOUR_VERSION` | `src/systems/ArtTour.ts` | `'art2'` | **yes**: tour hash input `${seed}\|art2` | tour/backdrop order changes |

**In-place generator revisions.** `g=` is informational: no build parses it, and it is not hashed into any seed.
By request, the guard-pocket fairness revision below changed v2 layouts **in place** without bumping the number,
so a seed code now yields a different (fair) level than it did before that change. Nothing in a share link
distinguishes the two; both builds regenerate from the same source, so web and desktop stay bit-exact. Bump the
number again when a layout change should be *signalled* rather than silent.

All four are exported in `golden/contract.json → versions`. Workflow for a rules change: make the change, bump the
matching version, run `npm run compat:golden`, commit the fixture diff, then port the change. The port's CI fails
until it matches.

## 2. Seed codes

Code: `src/systems/Seed.ts`. Fixture: `golden/seed.json`.

* **Alphabet / normalisation.** `normalizeSeed(raw) = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)`.
  The result may be `''`.
  * Menu start: `s = normalizeSeed(seed || randomCode()) || randomCode()`. The fallback covers empty input and
    input that normalises to `''`, such as `"!!!"`. The chosen code is saved as setting `lastSeed`.
  * Seed text field: as you type, the text is upper-cased, characters matching `[^A-Z0-9]` are dropped, and it is
    capped at 8 characters.
  * Deep link `?seed=…&diff=…&mode=coop|versus&p=2` (MenuScene) goes through the menu start path above. An
    unknown `diff` becomes `normal`. `mode` wins over `p=2`, and `p=2` alone means co-op.
  * Hash link `#seed=…&diff=…&mode=…` (BootScene) normalises with **no** random fallback. If the result is empty,
    the game shows the menu.
  * **Unicode gotcha.** `toUpperCase` uses full Unicode case mapping, including special casing: `ß→SS`, `ﬁ→FI`,
    `ŉ→ʼN`, `İ` stays `İ` and is then stripped. Go's `strings.ToUpper` maps runes one to one and gives `ß→ß` (later
    stripped). The difference changes the seed: `"straße"` must become `STRASSE`. Port `toUpperCase` with a
    special-casing table (e.g. `golang.org/x/text/cases` with `language.Und`, then verify against
    `seed.json → normalize`). A practical shortcut: only the code points whose uppercase contains `[A-Z0-9]`
    matter. Those are ASCII `a–z` plus ligatures/special cases like `ß ﬀ ﬁ ﬂ ﬃ ﬄ ﬅ ﬆ ŉ ǰ ẖ ẗ ẘ ẙ ẚ`; everything
    else ends up stripped anyway. Fullwidth digits/letters (`１２３`) are **not** folded to ASCII.
* **Random code** (`generateSeedCode`, `src/utils/SeededRandom.ts`): 6 characters drawn from
  `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` with `Math.random()`. It is not reproducible and not part of the contract;
  only the alphabet and length are.
* **Daily seed**: `'D' + YY + MM + DD`, using the **UTC** date and two-digit zero-padded fields, e.g.
  `2026-11-28 → D261128`. The year is `getUTCFullYear() % 100`, so 2100 becomes `00`. It is played on `normal`
  difficulty in `single` mode.
* **Share links** (both carry `g=<GENERATOR_VERSION>`, currently `2`. Nothing parses `g` today.)
  * Menu share: `${origin}/?seed=${encodeURIComponent(seed)}&diff=${diff}&g=2`.
  * In-game address bar / share: `${origin}${pathname}?` + `URLSearchParams` in the order `seed, diff, g`, plus
    `&mode=coop|versus` when the mode is not `single`. Example: `seed=ABC123&diff=hard&g=2&mode=coop`.
* **Per-level seed strings** (`levelSeed`):
  * Level generation: `new LevelGenerator(`${seed}-L${level}`, difficulty, level).generateWithInfo()` (best of
    6 candidates).
  * Level World (sim): `seed: `${seed}-L${level}``. Inside, the World uses `new SeededRandom(`${seed}:sim`)`,
    i.e. `ABC123-L1:sim`. The World is recreated with the same map and seed on every retry (`failed` → restart).
  * Music: `composeSong(seedCode, level, difficulty)` (section 5).
  * Tour: `tourAt(seedCode, level)` and `backdropChapter(seedCode, level)` (section 4).
  * Attract demo: seed `DEMO${floor(Math.random()*1e6)}` (random, non-contract). The level is
    `LevelGenerator(seed, 'easy', 1 + n % 4).generateWithInfo(1)` (1 candidate, raw `seed` with no `-L`), the World
    seed is the same string, and the theme is `TOUR_POOL[n % 8]`, where `n` is the demo round counter.
    `golden/levels-demo.json` covers the generator half.

## 3. RNGs and hashes

Fixture: `golden/rng.json`. There are three independent generators. All use Mulberry32 output mixing:

```
t = state (see per-generator rule)
t = imul(t ^ (t >>> 15), t | 1)
t ^= t + imul(t ^ (t >>> 7), t | 61)
return ((t ^ (t >>> 14)) >>> 0) / 2^32
```

1. **`SeededRandom`** (levels, sim, attract bot; `src/utils/SeededRandom.ts`).
   * String seed: Java-style hash over **UTF-16 code units**, `h = ((h << 5) - h + unit) | 0`, then `Math.abs(h)`.
     `Math.abs(-2^31) = 2147483648` is not an int32. `BP4STZZ9-L1` hits this case, and a fixture covers it. Use
     int64/uint32 state.
   * Numeric seed: used as is. Only the tests use this (negative and >2^32 values are pinned in `rng.json`).
   * Step: `state += 0x6D2B79F5` as a **JS double**, so the state grows without bound. All later operations apply
     ToInt32/ToUint32, so a port can keep `uint32(state)` and add with wraparound. That stays bit-exact while the
     double is exact, i.e. for about 4.9 million draws per instance. Real games use far fewer
     (`longRun` pins 100k).
   * `range(min,max) = floor(next()*(max-min)) + min` (floor, not truncation: `range_neg`), `chance(p) = next() < p`,
     `pick(a) = a[range(0, a.length)]`, `shuffle`: Fisher–Yates with `i` from `len-1` down to `1`,
     `j = range(0, i+1)`.
2. **Composer `Rng`** (`src/audio/Composer.ts`): `state = seed >>> 0 || 1` (0 becomes 1). Each step does
   `state = (state + K) >>> 0`. `int(lo,hi) = lo + floor(next()*(hi-lo+1))`, `pick(a) = a[floor(next()*a.length)]`,
   `chance(p) = next() < p`. Seed hash: **FNV-1a 32-bit** over UTF-16 code units
   (`h = 2166136261; h ^= unit; h = imul(h, 16777619)`, result `>>> 0`).
3. **Art `Rng`** (`src/graphics/color.ts`; Auto Tour and procedural art): `state = seed >>> 0`, then
   `state += K` (JS double, same remark as 1). It has no `|| 1`. ArtTour hashes with the same FNV-1a.

Note that Go strings are UTF-8 bytes. Every hash above iterates **UTF-16 code units**, so use
`utf16.Encode([]rune(s))`. The fixtures include `é`, `日本` and `😀` (a surrogate pair).

## 4. Auto Tour and backdrops

Code: `src/systems/ArtTour.ts`. Fixture: `golden/tour.json` (12 seeds × levels 1–60, plus custom pools).

* `TOUR_POOL = ['cyber','dungeon','palace','foundry','neon','matrix','sunset','classic']`.
* `tourAt(seed, level, pool)`: `rng = ArtRng(fnv1a(`${seed}|art2`))`. Walk levels from 1. When the bag is empty,
  refill it with `pool` and shuffle with `j = floor(next()*(i+1))` for `i = len-1 … 1`. If `bag[0] === last` and
  there is more than one entry, swap `bag[0]` and `bag[1]`. Each level takes `bag.shift()` for one level. The
  return value is `{key, chapter (0-based stop index), first (level === stop start; always true with len 1), visit
  (how many times key was used before)}`.
* `backdropChapter(seed, level)`: `rng = ArtRng(fnv1a(`${seed}|art2|backdrop`))`. Chapters start at level 1, and
  each chapter's length is `next() < 0.5 ? 2 : 3`. It returns the 0-based chapter index containing `level`.
* GameScene: with Auto Tour, theme = `THEMES[tourAt(seed, level).key]` and backdrop variant = `stop.visit`. With a
  fixed theme, the backdrop variant = `backdropChapter(seed, level)`. Either way the variant actually drawn is
  `variant % Background.variants(theme)`. Classic has 1 variant; every other theme has 2. The "zone" banner shows
  on level 1 and whenever `stop.first`.

## 5. Music

Code: `src/audio/Composer.ts`. Fixtures: `golden/songs.json` (the menu song and 3 full level songs including all
stingers) and `golden/song-headers.json` (6 seeds × 4 difficulties × 7 levels: bpm, key, scale, style, per-section
note counts, first lead notes).

* Level song: `composeSong(seedCode, level, difficulty)`. Hash input:
  `${seed}|${level}|${difficulty}|music${COMPOSER_VERSION}`.
* Menu: `composeMenu() = composeSong('menu-theme-2099', 0, 'normal', {style:'synthwave', mellow:true})`.
* Stingers: `stingerNotes(song, kind)` for `gold | death | clear | trap | exit`.
* `bpm = Math.round(base * tempoMul * (mellow ? 0.92 : 1))`, with
  `tempoMul = (DIFF_TEMPO[d] ?? 1) * (1 + min(level,30) * 0.003)` and `escapeBpm = Math.round(bpm * 1.12)`. Evaluate
  the multiplications left to right in float64 (see section 8).
* `progB === progA` compares object references. In a port, compare indices into the progression table, not
  contents.

## 6. Difficulty table, config and sim constants

Fixture: `golden/contract.json`.

* `difficulties`: the full `DIFFICULTIES` table. `lives` is the starting lives; `enemySpeed` and `holeTime` feed
  the World; the remaining fields feed the generator.
* `worldDerived`: per-difficulty values read back from a real `World`:
  `guardSpeed = round(RUN_SPEED * 0.8 * enemySpeed)`, `holeTicks = round(300 * holeTime)`,
  `trapTicks = round(holeTicks * 0.7)`. Example: normal → `trapTicks = 241`, because `345*0.7` is
  `241.49999999999997` in float64.
* `sim`: every numeric export of `src/sim/types.ts`, plus `assistMaxCarryTicks` = 1500 and `maxCarryTicks` = 1800
  from `World.ts`. `tileType`: the `TileType`
  enum. `config`: `CONFIG`. `themes`: every theme's palette, as JS numbers (`0xRRGGBB`).
* `maxEnemyAssistedGold` per difficulty.
* Session rules (GameScene, not fixture-checked). Lives start at `DIFFICULTIES[d].lives`. Each player death in
  single/co-op costs 1 life (co-op shares one pool), and the game ends at 0. A level clear gives +1 life (not in
  unlimited mode) and goes to `level + 1`. Score comes from sim `score` events (`SCORE`: gold 250, trap 75, guard
  death 75, level 1500). `failed` restarts the level with a fresh World after 1.5 s. Versus runs two Worlds with
  1 player each on the same map and seed; the first `complete` wins the round. Unlimited (practice) mode never
  removes lives and is unavailable in versus.

## 7. Golden fixture catalogue

| File | Contents |
| --- | --- |
| `contract.json` | versions, config, difficulties, derived World timings, sim constants, tile ids, theme palettes |
| `seed.json` | `normalizeSeed` on 25 tricky inputs (with the raw `toUpperCase` result), daily seeds for 6 UTC instants, level seed strings, share URL/query formats |
| `rng.json` | SeededRandom streams for 16 strings and 11 numbers (with initial state), helper functions, a 100k-draw long run, FNV-1a, Composer Rng, Art Rng |
| `levels.json` | 6 seeds × 4 difficulties × levels {1,2,3,5,8,13,25,40} = 192 levels: generator seed, initial RNG state, chosen archetype, stats, full map (`tiles` rows as one character per cell from `0123456789a` = TileType value, rows indexed `[y]`), player/enemy starts, gold, exit ladders, assisted/corridor/buried gold, drop cells, last section |
| `levels-demo.json` | attract-demo levels (1 candidate, raw `DEMO<n>` seed) |
| `tour.json` | tour keys/chapters/first/visit and backdrop chapters for 12 seeds × 60 levels, plus custom pools |
| `songs.json`, `song-headers.json` | see section 5 |
| `sim-*.json` (11) | simulation traces, see below |

**Sim traces** (`compat/golden.ts → TRACE_CASES`). The cases cover: level completes (easy, plus normal with
enemy-assisted gold), long dig-heavy runs, ninja corridor gold, the gold courier, last-gold sections, the int32-min
seed, two co-op runs, and a monkey-driven run with repeated restarts. Each file holds the case, World options, the
map, and `attempts[]` (a new attempt starts whenever the board restarts after `failed`). Each attempt has:

* `initial`: full state before tick 1, plus `tiles`, `reach` (rows of `0/1`) and `exitLadders`.
* `inputs`: one string per player. Character *k* is the input for tick *k+1*, from the base64 alphabet
  `A–Z a–z 0–9 + /`; the value's bits are 0 left, 1 right, 2 up, 3 down, 4 digLeft, 5 digRight. Replay these.
  The bot and monkey that produced them are **not** part of the contract.
* `events`: every `SimEvent` in emission order, tagged with `tick` (= `tickCount` after the tick).
* `digests`: full deep state every 120 ticks (`tickCount % 120 == 0`): all actor fields, golds, holes, status,
  courier, `rngState` (= sim SeededRandom state mod 2^32).
* `final`: the state after the last tick, including `tiles`.

The sim is a fixed 60 Hz step. `World.tick(inputs)` does nothing unless `status === 'playing'`. Otherwise it
increments `tickCount`, records `px,py`, ticks players in index order, updates the courier, ticks guards in index
order, ticks holes, then checks players.

**Sealed last-gold room (SIM_VERSION 2).** If the map has a `lastSection` and the exit ladders are not yet
revealed, then at the end of `tickGuard` (after the movement loop, only on ticks where the guard got that far, so
not while dead, spawning, before `started`, or trapped) a guard whose cell `(cx,cy)` lies inside
`x0..x1 × y0..y1` is recycled: emit `{ t: 'guardVanish', g, x: cx, y: cy }`, then set `mode = 'dead'`,
`spawnTicks = GUARD_RESPAWN_TICKS`, `holeX = -1`, `dir = null`. No score, no `guardDeath`. It respawns through the
normal dead → `spawnGuard` path, still carrying any gold it held. Without this, a guard that dropped in could
never leave and sat on the gold that must be taken last (regression: seed 9CNAP7, normal, level 4).

**Guard-sealable gold pockets (generator, in-place v2 revision).** Static solvability is geometry only and never
models a guard, but a guard is not a wall you can route around: the player cannot enter a cell a guard occupies
(`World.tryMove`), cannot dig a brick a guard stands on or directly above (`World.tryDig`), and dies on contact.
`findGuardTrapGold(map, graph, directGold, guardCount)` therefore floods each gold's floor — sideways between
supported cells, stopping at walls, map edges and ledges you would fall off — and lists the independent ways out
(climbs, ledges, digs), each with the guard positions that cancel it (the landing cell, or the brick plus the cell
above it). Gold is rejected when the guards can cover every exit at once, or when the floor has no more standing
room than the guards can occupy alongside the player. Open floors are unaffected. The LAST-GOLD SECTION is exempt:
it is an intentional one-way room whose hidden ladder appears once the other gold is taken, and guards that fall
in are recycled out. Gold pockets are also removed from `goldDropCells`, so the carried-gold hand-back can never
drop gold into the trap it is meant to solve. Two implementation notes that matter for parity: the check runs with
the level's *planned* guard count because guards are placed after validation, and `enemyCount()` must be evaluated
exactly once per candidate — it draws seeded RNG, so calling it twice changes both the count and the map.
Regression: D261204 normal L1, gold (0,10) on a four-cell floor with three digs and one ladder out under a
hard-brick roof; three guards inside left the player no legal move.

**Guard-on-guard deadlocks (SIM_VERSION 3).** A guard whose normal movement step fails because another guard occupies
its destination increments `stuckTicks`; successful movement and failures not caused by a guard reset it. At 60
consecutive guard-blocked ticks, the upper guard of a vertical encounter (or the lower-ID guard of a horizontal one)
takes a legal horizontal sidestep onto a supported, unoccupied cell, preferring the direction away from the target
player. `yieldX` pins that adjacent column and `yieldTicks` holds the guard aside for 60 ticks, so the chase AI cannot
immediately reverse into the same collision before the other guard has cleared it. If there is no legal sidestep,
the upper guard retreats up a vertical shaft (or the lower guard retreats down); a same-direction follower may also
back out of a queue. Every movement is ordinary and collision-free: no teleporting, overlap, score event, RNG use,
or level-map change. This resolves the D261204 normal L1 ladder deadlock where the lower guard cannot reverse into
the brick below. The static trap bricks and gold in that section are unchanged and remain dig-reachable.

**Carried-gold progress guarantee (SIM_VERSION 3).** `carryAge` advances for every carried gold, not just assisted
gold. Assisted gold keeps its 25-second forced-delivery deadline. Ordinary gold held continuously for 30 seconds
is also handed back using the existing `forceDrop` nearest-vetted-reachable-cell path. This is a last resort against
multi-guard queues that cannot be resolved by a sidestep alone. Short carries, trap drops, gold positions on the
initial map, scoring, and player movement are unchanged.

## 8. JS semantics a port must reproduce

* **Float evaluation order.** Evaluate `a * b * c` as `(a*b)*c` in float64 at runtime. Go folds untyped constant
  expressions with exact arithmetic: `math.Round(345 * 0.7)` gives 242 in Go, while JS gives 241. Use typed
  `float64` variables. Go may also fuse `x*y + z` into an FMA on arm64/ppc64/s390x, which changes the last bit.
  Write `float64(x*y) + z` to force rounding (this applies to the level generator's `funScore` sums, composer
  tempo, and anything else accumulated). Keep summation order identical.
* **`Math.round(x)`** = `floor(x + 0.5)`, i.e. half rounds toward +∞. Go's `math.Round` rounds half away from
  zero. The two agree for positives, and the contract only rounds positives, but use `math.Floor(x+0.5)` to be
  safe.
* **`Math.floor` vs truncation** on negative values (`SeededRandom.range(-2,3)`): use `math.Floor`, not `int()`.
* **Integer ops.** `|0`, `>>>0`, `Math.imul` are 32-bit. `Math.abs(int32 min)` = 2^31 (section 3). `x % n` in JS
  takes the sign of the dividend, the same as Go for ints.
* **Strings** are UTF-16. Hashes, `.length`, `charCodeAt` and `slice` count code units (section 3). Seed codes
  are ASCII after normalisation, but the raw input is not.
* **Sorting.** `Array.prototype.sort` with a comparator is **stable** (TimSort in V8). Use `sort.SliceStable`.
  The comparators in LevelGenerator/SolvabilityChecker are numeric and break ties by original order.
* **Iteration order.** `Map`/`Set`/object keys iterate in insertion order (integer-like object keys come first,
  ascending). Mirror this with slices and ordered maps. Example: World's gold list is `goldPositions` first, then
  `GOLD` tiles in row-major grid order, deduplicated.
* **Reference equality.** For example, composer `progB === progA` (section 5).
* **Guard AI BFS cache.** It is keyed on closure identity, which is always fresh, so it never hits. A port can
  compute without caching.
* **Number printing** (fixtures only): JS `String(number)` prints the shortest round-trip form, and Go
  `strconv.FormatFloat(f, 'g', -1, 64)` mostly agrees. Compare parsed float64s, not text.

## 9. Not part of the contract (`Math.random` and runtime-only)

These can differ freely between builds: `generateSeedCode`, the attract-demo seed number, SoundManager noise
buffers, sample offsets and SFX pitch jitter, the MusicEngine noise offset, FieldView particles, laser jitter and
screen shake, CRT flicker, TV pairing codes and phone-pad ids. Also excluded: audio synthesis (voices, mixing,
timing jitter; only the composed note data is contract), frame interpolation, and all UI layout.

## 10. Art export (`npm run compat:art`)

The procedural art draws through `src/graphics/canvas.ts` (`newCanvas` / `setCanvasFactory`). The exporter swaps
in node-canvas and calls the same functions the game uses (`buildAtlas`, `Background.drawLayer`, `drawCRTOverlay`).
The output was checked pixel-identical to the in-game textures when the exporter was written. `compat/art/`
contains:

```
manifest.json
atlas-<theme>.png            512x256, 32 px cells, 16 columns
bg-<theme>-v<variant>-<i>.png  512x512, seamlessly tiling, layer i drawn back to front
crt-scanlines.png            960x540 overlay
```

```jsonc
{
  "cell": 32, "atlasCols": 16, "bgLayerSize": 512, "gameSize": [960, 540], "p2Color": "#ffaa33",
  "crt": "crt-scanlines.png",
  "themes": {
    "<key>": {                                  // classic cyber dungeon foundry matrix neon palace sunset
      "name": "CYBER BLUE", "material": "circuit", "glow": true, "scanlines": false,
      "colors": { "background": "#0a0a1a", "brick": "…", …, "exitLadder"?: "…" },
      "atlas": "atlas-<key>.png", "atlasSize": [512, 256],
      "frameOrder": ["brick0", …],               // atlas order: index i at cell (i % 16, floor(i / 16))
      "frames": { "<name>": [x, y, w, h], … },   // TileGraphics frame names
      "backgrounds": [ [ {"file": "bg-<key>-v0-0.png", "vx": 4, "vy": 0, "alpha": 1}, … ], [ …variant 1… ] ]
    }
  }
}
```

Backdrop layers are TileSprites over a `colors.background` fill, with `tilePositionX = t_seconds * vx` and
`tilePositionY = t_seconds * vy`. The texture offset therefore grows over time, and the content moves at −v px/s.
Each layer is drawn at its `alpha`. Layers are static when reduced motion is on. The CRT overlay covers the full
screen. Its flicker and vignette are runtime effects and are not exported.

Not exported (Phaser Graphics drawn at runtime, which a port reimplements): the HUD bar and panels, laser beams,
pause/menu boxes, text and fonts, particles, and the field glow/vignette filters.
