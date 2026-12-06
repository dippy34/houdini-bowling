// Solves every level the way a person could play it, and reports how it plays. The camera is free,
// so a solution only counts if a person can aim it: every camera move needs a patch of views round
// it that do the same job (src/aim.js). A level fails if:
//   - it can't be solved with every move comfortably aimable (a patch at least ±2° wide);
//   - it can be solved in fewer moves when moves only need ±1° (a shortcut someone could find);
//   - a brute-force search of every view on a 2° grid finds a one-move solution in a level meant to
//     take more (this doesn't rely on the solver's choice of views at all);
//   - it can be solved without moving the camera (unless the level says moving is optional);
//   - the ball starts out of sight, or under a platform, in the level's own view;
//   - the level says how many moves it takes (moves) and it takes a different number;
//   - the level says it needs the view from above (needsTop) and is just as quick without ever looking
//     from within 15° of straight down.
// Run: node tools/check-levels.mjs [--verbose] [level numbers, comma separated]
import { World, solve, DIR_NAMES } from '../src/logic.js';
import { LEVELS } from '../src/levels.js';
import { solveAimable, oneMoveGrid } from '../src/aim.js';

const D = Math.PI / 180;
const verbose = process.argv.includes('--verbose');
const only = process.argv.slice(2).find((a) => /^\d/.test(a))?.split(',').map(Number);
const COMFY = 2, AIMABLE = 1, TOP = 75 * D;
let failures = 0;

LEVELS.forEach((lvl, n) => {
  if (only && !only.includes(n + 1)) return;
  const name = `${String(n + 1).padStart(2)}. ${lvl.name.padEnd(18)}`;
  let world;
  try { world = new World(lvl); } catch (e) { console.log(`✗ ${name} ${e.message}`); failures++; return; }
  const t0 = performance.now();
  const problems = [];
  const s = world.blocks[world.start.block];
  if (!world.clear(s.x + 0.5, s.y + 1.01, s.z + 0.5, world.startView)) problems.push('the ball starts out of sight');
  if (world.liftTarget(world.start.block, world.start.dir, 0, world.startView) >= 0) problems.push('the ball starts under a platform');
  const still = solve(world, { fixed: true }).solved;
  if (still && !lvl.turnOptional) problems.push('solvable without moving the camera');
  if (!still && lvl.turnOptional) problems.push('marked turnOptional but needs the camera');
  const comfy = solveAimable(world, { minAim: COMFY });
  let real = null, raw = null;
  if (!comfy.solved) problems.push(`no solution with every move aimable within ±${COMFY}°`);
  else {
    raw = solve(world);
    real = raw.moves >= comfy.moves ? raw : solveAimable(world, { minAim: AIMABLE });
    if (real.solved && real.moves < comfy.moves) problems.push(`a shortcut: ${real.moves} moves instead of ${comfy.moves}, aims ±${real.aims.map((a) => a.toFixed(1)).join('/')}°`);
    if (comfy.moves >= 2) {
      const grid = oneMoveGrid(world, 2);
      if (grid.length) problems.push(`one move is enough from ${grid.length} grid views, e.g. yaw ${grid[0].yaw}° pitch ${grid[0].pitch}°`);
    }
    if (lvl.moves !== undefined && comfy.moves !== lvl.moves) problems.push(`takes ${comfy.moves} moves, the level says ${lvl.moves}`);
    if (lvl.needsTop) {
      const usesTop = comfy.path.some((a) => a.type === 'view' && a.view.pitch > TOP);
      const without = solveAimable(world, { minAim: AIMABLE, skip: (b, d, h, V) => V.pitch > TOP });
      if (!usesTop) problems.push('marked needsTop but the solution never looks from above');
      if (without.solved && without.moves <= comfy.moves) problems.push(`marked needsTop but solvable in ${without.moves} moves without looking from above`);
    }
  }
  const counts = { bridge: 0, wall: 0, lift: 0, drop: 0, top: 0 };
  for (const a of comfy.path || []) {
    if (a.type === 'view' && a.view.pitch > TOP) counts.top++;
    if (a.lift >= 0) counts.lift++;
    if (a.type === 'edge' && a.kind === 'bridge') counts.bridge++;
    if (a.type === 'edge' && a.kind === 'drop') counts.drop++;
    if (a.type === 'edge' && a.kind === 'wall' && a.virtual) counts.wall++;
  }
  if (problems.length) failures++;
  const ms = performance.now() - t0;
  const tiny = raw && raw.moves < comfy.moves ? ` (${raw.moves} with aim under ±${AIMABLE}°)` : '';
  console.log(`${problems.length ? '✗' : '✓'} ${name} ${comfy.solved ? `moves ${comfy.moves}${tiny}, aim ±${comfy.aims.map((a) => a.toFixed(1)).join('/')}°` : 'unsolved'}` +
    `  bridges ${counts.bridge}, fake walls ${counts.wall}, lifts ${counts.lift}, drops ${counts.drop}, from above ${counts.top}  ${ms.toFixed(0)}ms` +
    (problems.length ? '\n    ' + problems.join('\n    ') : ''));
  if (verbose && comfy.solved) {
    const tile = (i) => { const b = world.blocks[i]; return `(${b.x},${b.y},${b.z})`; };
    let dir = world.start.dir;
    const steps = comfy.path.map((a) => {
      const lift = a.lift >= 0 ? ` LIFT->${tile(a.lift)}` : '';
      if (a.type === 'view') return `[yaw ${(a.view.yaw / D).toFixed(0)}° pitch ${(a.view.pitch / D).toFixed(0)}°${lift}]`;
      if (a.type === 'mid') return lift ? `·${lift}` : '·';
      if (a.kind === 'wall') { dir = (dir + 2) % 4; return ` ${a.virtual ? 'FAKE WALL' : 'WALL'}->${DIR_NAMES[dir]} `; }
      if (a.kind === 'roll') return `.${lift}`;
      return ` ${a.kind.toUpperCase()}->${tile(a.to)}${lift} `;
    });
    console.log('      ' + steps.join(''));
  }
});
console.log(failures ? `${failures} level(s) need work` : `all ${only ? only.length : LEVELS.length} levels OK`);
process.exit(failures ? 1 : 0);
