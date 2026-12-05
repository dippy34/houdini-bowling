// Drives the real-time BallRunner (fixed time steps, no rendering) and checks that it agrees with
// the rules the solver uses:
//   1. every level's solution, replayed through the runner the way the in-game hint plays it,
//      reaches the pin;
//   2. rolling without ever turning does not reach the pin (unless a level says turning is optional);
//   3. random players, who turn at random checkpoints, see exactly what a step-by-step reference
//      model (written straight from the solver's transitions) predicts.
// Run: node tools/simulate.mjs
import { World, solve } from '../src/logic.js';
import { BallRunner } from '../src/ball.js';
import { LEVELS } from '../src/levels.js';

const DT = 1 / 60;
let failures = 0;

/**
 * Rolls the ball. At the start and at every checkpoint, `policy(checkpoint, runner, view)` returns
 * the views to turn to, in order (turning is instant here: time stands still while the view turns).
 */
function run(world, startView, policy, onEvent = () => {}) {
  let view = startView, end = null, t = 0;
  const runner = new BallRunner(world, (type, data) => {
    if (type === 'end') end = data.reason;
    onEvent(type, data, runner);
  });
  const turn = (cp) => {
    for (const nv of policy(cp, runner, view) || []) {
      if (nv === view) continue;
      view = nv;
      runner.onView(view);
    }
  };
  runner.hold = () => true;
  turn('start');
  runner.roll();
  while (!end && t < 300) {
    runner.update(DT, view);
    t += DT;
    if (runner.held) { turn(runner.lastCheckpoint); runner.release(); }
  }
  return { end, t, runner };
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

  // 1. the solution, replayed the way the hint replays it
  const sol = solve(world);
  let idx = 0;
  const solRun = run(world, lvl.view, (cp) => {
    if (cp !== 'start') idx++; // the runner has just taken the 'mid' or 'edge' step the solver took
    const views = [];
    while (sol.path[idx] && sol.path[idx].type === 'view') views.push(sol.path[idx++].view);
    return views;
  });
  if (solRun.end !== 'goal') problems.push(`the solution ended "${solRun.end}"`);

  // 2. never turning
  const still = run(world, lvl.view, () => []);
  if (still.end === 'goal' && !lvl.turnOptional) problems.push('reached the pin without turning');
  if (lvl.turnOptional && still.end !== 'goal') problems.push(`the no-turn run ended "${still.end}"`);

  // 3. random players against the reference model
  let seed = 12345 + n * 7919;
  const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const ends = {};
  for (let trial = 0; trial < 400 && !problems.length; trial++) {
    let ref = { b: world.start.block, d: world.start.dir, h: 0, v: lvl.view };
    let mismatch = null;
    const same = (runner) => runner.block === ref.b && runner.dir === ref.d && runner.half === ref.h;
    const r = run(world, lvl.view, (cp, runner) => {
      if (mismatch) return [];
      if (cp !== 'start') {
        ref = refStep(world, ref, 'auto');
        if (!same(runner)) mismatch = `after "${cp}" the runner is at (${runner.block},${runner.dir},${runner.half}), the rules say (${ref.b},${ref.d},${ref.h})`;
      }
      const views = [];
      while (!ref.won && rand() < 0.3) {
        const nv = (ref.v + 1 + Math.floor(rand() * 3)) % 4;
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

  if (problems.length) failures++;
  const turns = sol.path.filter((a) => a.type === 'view').length;
  const tally = Object.entries(ends).map(([k, v]) => `${k} ${v}`).join(', ');
  console.log(`${problems.length ? '✗' : '✓'} ${name} solution ${solRun.t.toFixed(1)}s (${turns} turns), never turning → ${still.end}; random runs: ${tally}` +
    (problems.length ? '\n    ' + problems.join('\n    ') : ''));
});

console.log(failures ? `${failures} level(s) disagree` : 'the runner and the rules agree on every level');
process.exit(failures ? 1 : 0);
