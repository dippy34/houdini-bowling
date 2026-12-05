// Solves every level and reports how it plays. Fails if a level cannot be solved, if it can be
// solved without ever turning the view (except where a level says turning is optional), or if the
// ball starts hidden under a nearer platform in the level's own view. The view from straight above
// is checked both ways: a level marked needsTop must be impossible from the corners alone, and any
// other level must not get any shorter when the player may look from above (no shortcuts).
// Run: node tools/check-levels.mjs [--verbose] [level numbers, comma separated]
import { World, solve, DIR_NAMES, isTop } from '../src/logic.js';
import { LEVELS } from '../src/levels.js';

const verbose = process.argv.includes('--verbose');
const only = process.argv.slice(2).find((a) => /^\d/.test(a))?.split(',').map(Number);
let failures = 0;

LEVELS.forEach((lvl, n) => {
  if (only && !only.includes(n + 1)) return;
  let world;
  try { world = new World(lvl); } catch (e) { console.log(`✗ ${n + 1}. ${lvl.name}: ${e.message}`); failures++; return; }
  const best = solve(world);
  const still = solve(world, { fixedView: lvl.view });
  const corners = solve(world, { views: [0, 1, 2, 3] });
  const counts = { bridge: 0, wall: 0, lift: 0, drop: 0, views: 0, top: 0 };
  for (const a of best.path) {
    if (a.type === 'view') counts.views++;
    if (a.type === 'view' && isTop(a.view)) counts.top++;
    if (a.lift >= 0) counts.lift++;
    if (a.type === 'edge' && a.kind === 'bridge') counts.bridge++;
    if (a.type === 'edge' && a.kind === 'drop') counts.drop++;
    if (a.type === 'edge' && a.kind === 'wall') counts.wall++;
  }
  // the game turns back to the start view on every reset, so the ball must not start under a platform
  const covered = world.liftTarget(world.start.block, world.start.dir, 0, lvl.view) >= 0;
  const topProblem = lvl.needsTop
    ? (corners.solved ? `solvable from the corners alone (${corners.turns} moves)` : '')
    : (best.turns < corners.turns ? `the view from above is a shortcut (${best.turns} moves instead of ${corners.turns})` : '');
  const ok = best.solved && (!still.solved || lvl.turnOptional) && !covered && !topProblem;
  if (!ok) failures++;
  const why = !best.solved ? 'NOT SOLVABLE' : still.solved && !lvl.turnOptional ? 'solvable without turning' : covered ? 'the ball starts under a platform' : topProblem;
  const ill = [0, 1, 2, 3].map((v) => world.illusions(v).length).join('/');
  console.log(
    `${ok ? '✓' : '✗'} ${String(n + 1).padStart(2)}. ${lvl.name.padEnd(20)} moves ${String(best.turns).padEnd(3)}` +
    ` turns ${counts.views} (from above ${counts.top}), bridges ${counts.bridge}, lifts ${counts.lift}, bounces ${counts.wall}, drops ${counts.drop}` +
    `  illusions ${ill} above ${world.illusions(4).length}  states ${best.states} ${why}`,
  );
  if (verbose && best.solved) {
    const tile = (i) => { const b = world.blocks[i]; return `(${b.x},${b.y},${b.z})`; };
    let dir = world.start.dir;
    const steps = best.path.map((a) => {
      const lift = a.lift >= 0 ? ` LIFT->${tile(a.lift)}` : '';
      if (a.type === 'view') return `[view ${a.view & 3}${isTop(a.view) ? ' above' : ''}${lift}]`;
      if (a.type === 'mid') return lift ? `·${lift}` : '·';
      if (a.kind === 'wall') { dir = (dir + 2) % 4; return ` ${a.virtual ? 'VWALL' : 'WALL'}->${DIR_NAMES[dir]} `; }
      if (a.kind === 'roll') return `.${lift}`;
      return ` ${a.kind.toUpperCase()}->${tile(a.to)}${lift} `;
    });
    console.log('      ' + steps.join(''));
  }
});
console.log(failures ? `${failures} level(s) need work` : `all ${only ? only.length : LEVELS.length} levels OK`);
process.exit(failures ? 1 : 0);
