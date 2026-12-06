// Prints a level as text at a few times of day, with its analysis and solution. For designing levels.
// Run: node tools/show.mjs <level index | daily:YYYY-MM-DD | gen:<tier>:<seed>> [times…]
import { World } from '../src/world.js';
import { analyze } from '../src/solver.js';
import { clockLabel } from '../src/sun.js';

export function draw(world, u, cube = world.start) {
  const s = world.sunAt(u), rows = [];
  const iv = world.intervals();
  for (let z = 0; z < world.d; z++) {
    let row = '';
    for (let x = 0; x < world.w; x++) {
      const i = z * world.w + x;
      const box = world.level.blocks.find((b) => x >= b.x && x < b.x + (b.w || 1) && z >= b.z && z < b.z + (b.d || 1));
      const shade = iv[i].some(([a, b]) => a <= u && u <= b);
      let c;
      if (box) c = String(box.h);
      else if ((world.level.trees || []).some((t) => t.x === x && t.z === z)) c = 'T';
      else if (i === world.goal) c = 'G';
      else if (i === cube) c = shade ? 'C' : 'c';
      else if ((world.level.umbrellas || []).some((t) => t.x === x && t.z === z)) c = shade ? 'U' : 'u';
      else c = shade ? ':' : '.';
      row += c + ' ';
    }
    rows.push(row);
  }
  return `${clockLabel(u, world.sun)} (u=${u.toFixed(3)}, sun ${(s.elev * 180 / Math.PI).toFixed(0)}°)\n` + rows.join('\n');
}

export function describe(world, a) {
  const lines = [`hops ${a.hops} (perfect aim ${a.exactHops}), sun moves ${a.sunMoves}, frozen ${a.frozen}, dead ${a.dead}/${a.reachable}`];
  const steps = a.actions.map((x) => ('sun' in x ? `sun→${clockLabel(x.sun, world.sun)}` : `(${world.xz(x.hop).join(',')})`));
  lines.push(steps.join(' '));
  return lines.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = process.argv[2] || '0';
  let level;
  if (arg.startsWith('gen:')) {
    const { generate, TIERS } = await import('../src/generator.js');
    const [, tier, seed] = arg.split(':');
    const r = generate(+seed, TIERS.find((t) => t.name === tier) || TIERS[+tier]);
    if (!r) { console.log('no level'); process.exit(1); }
    level = r.level;
    console.log(`found after ${r.tries} tries`);
  } else {
    const { levelAt, dailyLevel } = await import('../src/levels.js');
    level = arg.startsWith('daily:') ? dailyLevel(arg.slice(6)) : levelAt(+arg);
  }
  const world = new World(level);
  const a = analyze(world);
  console.log(JSON.stringify(level));
  console.log(describe(world, a));
  const times = process.argv.slice(3).map(Number);
  for (const u of times.length ? times : [0, 0.25, 0.5, 0.75, 1]) console.log('\n' + draw(world, u));
}
