// Solves every level and reports how it plays. Fails if a level cannot be struck, or if it can be
// struck without ever turning the stage (except where a level says turning is optional).
// Run: node tools/check-levels.mjs [--verbose]
import { World, solve, minThrows, DIR_NAMES } from '../src/logic.js';
import { LEVELS } from '../src/levels.js';

const verbose = process.argv.includes('--verbose');
let failures = 0;

LEVELS.forEach((lvl, n) => {
  let world;
  try { world = new World(lvl); } catch (e) { console.log(`✗ ${n + 1}. ${lvl.name}: ${e.message}`); failures++; return; }
  const best = solve(world);
  const still = solve(world, { fixedView: lvl.view });
  const throws = minThrows(world);
  // how many times the view has to change, and the views whose bridges the solution uses
  let view = lvl.view, changes = 0;
  const views = new Set();
  for (const step of best.path) {
    if (step.view !== view) { changes++; view = step.view; }
    if (step.kind === 'bridge') views.add(step.view);
  }
  const bridgesPerView = [0, 1, 2, 3].map((v) => world.bridges(v).length).join('/');
  const ok = best.strike && (!still.strike || lvl.turnOptional);
  if (!ok) failures++;
  const status = ok ? '✓' : '✗';
  const why = !best.strike ? 'NO STRIKE POSSIBLE' : still.strike && !lvl.turnOptional ? 'strike without turning' : '';
  console.log(
    `${status} ${String(n + 1).padStart(2)}. ${lvl.name.padEnd(24)} quarter-turns ${best.rotations}, view changes ${changes}` +
    `  bridges used in views [${[...views].join(',')}]  min throws ${throws}  blocks ${world.blocks.length}` +
    `  bridges/view ${bridgesPerView}  states ${best.states} ${why}`,
  );
  if (verbose && best.strike) {
    const steps = best.path.map((s) => {
      const b = world.blocks[s.to];
      const ev = s.events.map((e) => (e.type === 'pins' ? `PINS${e.deck}` : e.type === 'turn' ? `turn${DIR_NAMES[e.to]}` : 'HAT')).join('');
      return s.kind === 'roll' ? `.${ev}` : ` ${s.kind}@v${s.view}->(${b.x},${b.y},${b.z})${ev} `;
    });
    console.log('      ' + steps.join(''));
  }
});
console.log(failures ? `${failures} level(s) need work` : `all ${LEVELS.length} levels OK`);
process.exit(failures ? 1 : 0);
