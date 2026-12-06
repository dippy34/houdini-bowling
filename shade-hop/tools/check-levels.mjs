// Checks every level the game ships: the tutorial, the stored campaign and every stored daily town.
// Each must be solvable with room to aim, play through the real game controller, and (for generated
// levels) still fit the difficulty it was made for. Run: node tools/check-levels.mjs
import { World } from '../src/world.js';
import { Game } from '../src/game.js';
import { solve, analyze } from '../src/solver.js';
import { fits, MARGIN } from '../src/generator.js';
import { TUTORIAL, levelAt, dailyLevel, campaignTier, dailyTier, encode, decode } from '../src/levels.js';
import { CAMPAIGN, DAILY, DAILY_FROM } from '../src/levels-data.js';

let checks = 0, failed = 0;
const fail = (what) => { failed++; console.log(`FAIL ${what}`); };
const check = (ok, what) => { checks++; if (!ok) fail(what); };

/** Play the solver's solution through Game, the way the screen does. */
function replay(world, actions, what) {
  const g = new Game(world);
  for (const a of actions) {
    if ('hop' in a) {
      check(g.canHop(a.hop), `${what}: hop to ${a.hop} refused`);
      g.hop(a.hop);
    } else {
      check(g.beginSun(), `${what}: sun drag refused`);
      const r = g.setSun(a.sun);
      check(Math.abs(r.u - a.sun) < 1e-9, `${what}: sun stopped at ${r.u} before ${a.sun}`);
      g.endSun();
    }
  }
  check(g.won, `${what}: not won after the solution`);
  return g;
}

const t0 = Date.now();

// the tutorial: each level solvable, and each needs the sun except the first
for (const [i, L] of TUTORIAL.entries()) {
  const what = `tutorial ${i + 1} (${L.name})`;
  const world = new World({ ...L, number: i + 1 });
  const a = analyze(world, { margin: MARGIN });
  check(a.solved, `${what}: no solution with room to aim`);
  if (!a.solved) continue;
  check(L.sunOptional ? true : a.sunMoves >= 1, `${what}: can be solved without the sun`);
  check(!!L.tip, `${what}: no tip`);
  replay(world, a.actions, what);
}

// generated levels: solvable, fit their tier, survive encode/decode, unique
const seen = new Map();
function generated(text, tier, what, level) {
  check(encode(decode(text)) === text, `${what}: encode/decode round trip`);
  const world = new World(level);
  const a = analyze(world, { margin: MARGIN });
  check(fits(a, tier), `${what}: doesn't fit ${tier.name} (hops ${a.hops}, sun ${a.sunMoves}, dead ${a.dead}, exact ${a.exactHops}, frozen ${a.frozen})`);
  if (a.solved) replay(world, a.actions, what);
  check(world.w === tier.w && world.d === tier.d, `${what}: board size ${world.w}x${world.d}`);
  const key = text;
  check(!seen.has(key), `${what}: same town as ${seen.get(key)}`);
  seen.set(key, what);
  return a;
}

const stats = {};
const note = (tier, a) => {
  const s = (stats[tier] ??= { n: 0, hops: 0, sun: 0, dead: 0 });
  s.n++; s.hops += a.hops; s.sun += a.sunMoves; s.dead += a.dead;
};

check(CAMPAIGN.length >= 100, `only ${CAMPAIGN.length} stored campaign levels`);
for (let k = 0; k < CAMPAIGN.length; k++) {
  const index = k + TUTORIAL.length, L = levelAt(index), tier = campaignTier(k);
  check(L.tier === tier.name && L.number === index + 1 && L.id === `c${k}` && !!L.name, `campaign ${index + 1}: labels`);
  note(tier.name, generated(CAMPAIGN[k], tier, `campaign ${index + 1}`, L));
}

const [y, m, d] = DAILY_FROM.split('-').map(Number);
check(DAILY.length >= 365, `only ${DAILY.length} stored daily towns`);
for (let n = 1; n <= DAILY.length; n++) {
  const date = new Date(Date.UTC(y, m - 1, d + n - 1)).toISOString().slice(0, 10), L = dailyLevel(date), tier = dailyTier(date);
  check(L.number === n && L.daily === date && L.tier === tier.name, `daily ${date}: labels`);
  generated(DAILY[n - 1], tier, `daily ${date}`, L);
}

// the par the game shows is the solver's fewest hops with room to aim
for (const index of [0, 5, 6, 40, 100]) {
  const world = new World(levelAt(index));
  const s = solve(world, { margin: MARGIN });
  check(s.solved && s.hops >= 1, `level ${index + 1}: par`);
}

// following the hints reaches the cooler, even when each sun drag lands anywhere in the hinted range
let seed = 12345;
const rand = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);
function followHints(level, what, aim) {
  const world = new World(level), g = new Game(world);
  for (let step = 0; step < 120 && !g.won; step++) {
    const h = g.hint();
    if (!h) { fail(`${what}: no hint at step ${step}`); return; }
    if ('sun' in h) {
      check(h.lo <= h.sun + 1e-12 && h.sun <= h.hi + 1e-12 && h.lo >= g.u - 1e-12, `${what}: hint range ${h.lo}..${h.hi} around ${h.sun}`);
      const target = aim === 'mid' ? h.sun : aim === 'low' ? h.lo : aim === 'high' ? h.hi : h.lo + (h.hi - h.lo) * rand();
      g.beginSun(); g.setSun(target); g.endSun();
      check(Math.abs(g.u - target) < 1e-9, `${what}: sun stopped before the hinted time`);
      check(g.canHop(h.hop), `${what}: hinted hop not open after the sun move (aim ${aim})`);
      check(g.alive(), `${what}: stuck after the hinted sun move (aim ${aim})`);
      g.hop(h.hop);
    } else {
      check(g.canHop(h.hop), `${what}: hinted hop refused`);
      g.hop(h.hop);
    }
  }
  check(g.won, `${what}: hints did not reach the cooler (aim ${aim})`);
}
const hintLevels = [...TUTORIAL.map((_, i) => i), ...Array.from({ length: 60 }, (_, k) => TUTORIAL.length + k * 5).filter((i) => i < TUTORIAL.length + CAMPAIGN.length)];
for (const i of hintLevels) for (const aim of ['mid', 'low', 'high', 'rand', 'rand']) followHints(levelAt(i), `hints on level ${i + 1}`, aim);
for (let n = 1; n <= DAILY.length; n += 9) {
  const date = new Date(Date.UTC(y, m - 1, d + n - 1)).toISOString().slice(0, 10);
  for (const aim of ['mid', 'rand']) followHints(dailyLevel(date), `hints on daily ${date}`, aim);
}

const secs = ((Date.now() - t0) / 1000).toFixed(1);
for (const [tier, s] of Object.entries(stats)) {
  console.log(`  ${tier.padEnd(7)} ${String(s.n).padStart(3)} levels: ${(s.hops / s.n).toFixed(1)} hops, ${(s.sun / s.n).toFixed(1)} sun moves, ${(s.dead / s.n).toFixed(1)} dead ends on average`);
}
console.log(`${TUTORIAL.length} tutorial, ${CAMPAIGN.length} campaign and ${DAILY.length} daily levels: ${checks} checks, ${failed} failed (${secs} s)`);
process.exit(failed ? 1 : 0);
