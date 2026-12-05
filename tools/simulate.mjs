// Plays every level's solution through the real-time BallRunner (fixed time steps, no rendering),
// turning the stage between decisions the way the in-game "show me" does. Checks that the animated
// ball and the solver agree. Run: node tools/simulate.mjs
import { World, solve } from '../src/logic.js';
import { BallRunner } from '../src/ball.js';
import { LEVELS } from '../src/levels.js';

let bad = 0;
for (const lvl of LEVELS) {
  const world = new World(lvl);
  const { path } = solve(world);
  let step = 0, end = null;
  const runner = new BallRunner(world, (type, data) => {
    if (type === 'decide') step++;
    if (type === 'end') end = data;
  });
  runner.throw();
  let t = 0;
  while (!end && t < 120) {
    const view = path[Math.min(step, path.length - 1)].view; // turning freezes time, so it is instant here
    runner.update(1 / 60, view);
    t += 1 / 60;
  }
  const ok = end && end.mask === world.fullMask;
  if (!ok) bad++;
  console.log(`${ok ? '✓' : '✗'} ${lvl.name.padEnd(24)} ended "${end ? end.reason : 'never'}" after ${t.toFixed(1)}s, decks ${end ? end.mask.toString(2) : '-'} of ${world.fullMask.toString(2)}`);
}
process.exit(bad ? 1 : 0);
