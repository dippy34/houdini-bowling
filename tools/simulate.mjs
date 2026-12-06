// Drives the real-time BallRunner (fixed time steps, no rendering) and checks that it agrees with
// the rules the solver uses:
//   1. every level's "show me" solution (every move aimable within ±2°), replayed through the runner
//      the way the in-game replay plays it, reaches the pin;
//   2. rolling without ever moving the camera does not reach the pin (unless a level says moving is
//      optional);
//   3. random players, who move the camera to random views at random checkpoints (half of them views
//      where something lines up, half anywhere at all), see exactly what a step-by-step reference
//      model (written straight from the solver's transitions) predicts;
//   4. a person can keep up: the ball doesn't wait for anyone (time only stops while the camera
//      moves), so for each move of the solution this finds how long the window is in which starting
//      that move still reaches the pin (the other moves made on time). Every window must be at least
//      MIN_WINDOW seconds.
// Run: node tools/simulate.mjs
import { World, solve, makeView } from '../src/logic.js';
import { solveAimable } from '../src/aim.js';
import { BallRunner } from '../src/ball.js';
import { LEVELS } from '../src/levels.js';

const DT = 1 / 60;
const MIN_WINDOW = 0.4; // seconds
const D = Math.PI / 180;
let failures = 0;

/**
 * Rolls the ball. At the start and at every checkpoint, `policy(checkpoint, runner, view)` returns
 * the views to move the camera to, in order (moving is instant here: time stands still meanwhile).
 */
function run(world, startView, policy, onEvent = () => {}) {
  let view = startView, end = null, t = 0;
  const runner = new BallRunner(world, (type, data) => {
    if (type === 'end') end = data.reason;
    onEvent(type, data, runner);
  });
  const move = (cp) => {
    for (const nv of policy(cp, runner, view) || []) {
      if (nv === view) continue;
      view = nv;
      runner.onView(view);
    }
  };
  runner.hold = () => true;
  move('start');
  runner.roll();
  while (!end && t < 300) {
    runner.update(DT, view);
    t += DT;
    if (runner.held) { move(runner.lastCheckpoint); runner.release(); }
  }
  return { end, t, runner };
}

// --- timing: moves made at a clock time, the way a person plays -----------------------------------
/** The solution's moves, grouped by the checkpoint they follow (0: before the ball rolls). */
function moveGroups(sol) {
  const groups = [];
  let cp = 0;
  for (const a of sol.path) {
    if (a.type !== 'view') { cp++; continue; }
    const g = groups[groups.length - 1];
    if (g && g.cp === cp) g.views.push(a.view); else groups.push({ cp, views: [a.view] });
  }
  return groups;
}

/**
 * Plays the solution with every group of moves made right at its checkpoint, except group `free`,
 * which is made at clock time T (T < 0: before rolling). Returns whether the pin was reached.
 */
function playTimed(world, groups, free, T, onCheckpoint) {
  let view = world.startView, end = null, t = 0, cps = 0, freeDone = free < 0;
  const runner = new BallRunner(world, (type, data) => { if (type === 'end') end = data.reason; });
  const apply = (views) => { for (const nv of views) if (nv !== view) { view = nv; runner.onView(view); } };
  const dueAt = (n) => groups.filter((g, i) => i !== free && g.cp === n).flatMap((g) => g.views);
  runner.hold = () => { cps++; if (onCheckpoint) onCheckpoint(cps, t); return dueAt(cps).length > 0; };
  apply(dueAt(0));
  if (!freeDone && T < 0) { apply(groups[free].views); freeDone = true; }
  runner.roll();
  while (!end && t < 120) {
    if (!freeDone && t >= T - 1e-9) { apply(groups[free].views); freeDone = true; }
    runner.update(DT, view);
    t += DT;
    if (runner.held) { apply(dueAt(cps)); runner.release(); }
  }
  return end === 'goal';
}

/** The shortest window, in seconds, in which one of the solution's moves can be made (Infinity: none is timed). */
function tightestWindow(world, sol) {
  const groups = moveGroups(sol);
  const at = new Map();
  playTimed(world, groups, -1, 0, (c, t) => { if (!at.has(c)) at.set(c, t); });
  let tightest = Infinity;
  groups.forEach((g, i) => {
    if (g.cp === 0) return; // made before rolling: no hurry
    const nominal = at.get(g.cp);
    const Ts = [-1];
    for (let T = 0; T < nominal + 3; T += DT) Ts.push(T);
    const works = Ts.map((T) => playTimed(world, groups, i, T));
    const k = Ts.findIndex((T) => T >= nominal - 1e-9);
    if (k < 0 || !works[k]) { tightest = 0; return; }
    let a = k, b = k;
    while (a > 0 && works[a - 1]) a--;
    while (b < Ts.length - 1 && works[b + 1]) b++;
    if (a > 0) tightest = Math.min(tightest, Ts[b] - Ts[a] + DT);
  });
  return tightest;
}

// --- the reference model: one solver transition at a time --------------------------------------
function refStep(world, st, action) {
  const to = (b, extra) => ({ ...st, ...extra, b, won: b === world.goal });
  if (action === 'auto') {
    if (st.h === 0) {
      const j = world.liftTarget(st.b, st.d, 1, st.v);
      return to(j >= 0 ? j : st.b, { h: 1 });
    }
    const res = world.decide(st.b, st.d, st.v);
    if (res.kind === 'fall') return { ...st, dead: true };
    if (res.kind === 'wall') return { ...st, d: (st.d + 2) % 4, h: 0 };
    if (res.to === world.goal) return to(res.to, { h: 0 });
    const j = world.liftTarget(res.to, st.d, 0, st.v);
    return to(j >= 0 ? j : res.to, { h: 0 });
  }
  const j = world.liftTarget(st.b, st.d, st.h, action.view);
  return to(j >= 0 ? j : st.b, { v: action.view });
}

LEVELS.forEach((lvl, n) => {
  const name = `${String(n + 1).padStart(2)}. ${lvl.name.padEnd(18)}`;
  const world = new World(lvl);
  const problems = [];

  // 1. the solution, replayed the way "show me" replays it
  const aimable = solveAimable(world, { minAim: 2 });
  const sol = aimable.solved ? aimable : solve(world);
  if (!aimable.solved) problems.push('no solution with room to aim');
  let idx = 0;
  const solRun = run(world, world.startView, (cp) => {
    if (cp !== 'start') idx++; // the runner has just taken the 'mid' or 'edge' step the solver took
    const views = [];
    while (sol.path[idx] && sol.path[idx].type === 'view') views.push(sol.path[idx++].view);
    return views;
  });
  if (solRun.end !== 'goal') problems.push(`the solution ended "${solRun.end}"`);

  // 2. never moving the camera
  const still = run(world, world.startView, () => []);
  if (still.end === 'goal' && !lvl.turnOptional) problems.push('reached the pin without moving the camera');
  if (lvl.turnOptional && still.end !== 'goal') problems.push(`the run without moving ended "${still.end}"`);

  // 3. random players against the reference model
  let seed = 12345 + n * 7919;
  const rand = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const cand = world.candidates().views;
  const ends = {};
  for (let trial = 0; trial < 400 && !problems.length; trial++) {
    let ref = { b: world.start.block, d: world.start.dir, h: 0, v: world.startView };
    let mismatch = null;
    const same = (runner) => runner.block === ref.b && runner.dir === ref.d && runner.half === ref.h;
    const r = run(world, world.startView, (cp, runner) => {
      if (mismatch) return [];
      if (cp !== 'start') {
        ref = refStep(world, ref, 'auto');
        if (!same(runner)) mismatch = `after "${cp}" the runner is at (${runner.block},${runner.dir},${runner.half}), the rules say (${ref.b},${ref.d},${ref.h})`;
      }
      const views = [];
      while (!ref.won && rand() < 0.3) {
        const nv = rand() < 0.5 ? cand[Math.floor(rand() * cand.length)] : makeView((rand() * 360 - 180) * D, rand() * 90 * D);
        ref = refStep(world, ref, { view: nv });
        views.push(nv);
      }
      return views;
    });
    ends[r.end] = (ends[r.end] || 0) + 1;
    if (!mismatch) {
      const last = ref.won ? ref : refStep(world, ref, 'auto');
      if (r.end === 'goal' && !last.won) mismatch = 'the runner reached the pin, the rules say it did not';
      if (r.end === 'fall' && !last.dead) mismatch = 'the runner fell, the rules say it did not';
      if (r.end !== 'goal' && last.won) mismatch = `the rules say the pin was reached, the runner ended "${r.end}"`;
    }
    if (mismatch) problems.push(`random run ${trial}: ${mismatch}`);
  }

  // 4. timing
  const window = tightestWindow(world, sol);
  if (window < MIN_WINDOW) problems.push(`a move of the solution has to be started within ${window.toFixed(2)}s`);

  if (problems.length) failures++;
  const moves = sol.path.filter((a) => a.type === 'view').length;
  const tally = Object.entries(ends).map(([k, v]) => `${k} ${v}`).join(', ');
  console.log(`${problems.length ? '✗' : '✓'} ${name} solution ${solRun.t.toFixed(1)}s (${moves} camera moves, tightest window ${window === Infinity ? 'none' : window.toFixed(2) + 's'}),` +
    ` never moving → ${still.end}; random runs: ${tally}` + (problems.length ? '\n    ' + problems.join('\n    ') : ''));
});

console.log(failures ? `${failures} level(s) disagree` : 'the runner and the rules agree on every level');
process.exit(failures ? 1 : 0);
