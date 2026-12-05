// Checks the painter's-algorithm visibility in logic.js against brute-force ray casting,
// on random stages in all four views. Run: node tools/test-logic.mjs
import { World, VIEWS, FACE_TOP, FACE_X, FACE_Z } from '../src/logic.js';

let seed = 12345;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

// World-space ray cast: the line through point p along the view direction; returns the
// visible block face (index * 4 + face) or undefined.
function cast(world, v, px, py, pz) {
  const { sx, sz } = VIEWS[v];
  let best = -Infinity, hit;
  for (const b of world.blocks) {
    // points p + s*(sx, 1, sz); inside the cube for s in [lo, hi]
    let lo = -Infinity, hi = Infinity, hiAxis = -1;
    const axes = [[px, sx, b.x, FACE_X], [py, 1, b.y, FACE_TOP], [pz, sz, b.z, FACE_Z]];
    for (const [p0, dv, c, face] of axes) {
      let a = (c - p0) / dv, e = (c + 1 - p0) / dv;
      if (a > e) [a, e] = [e, a];
      if (a > lo) lo = a;
      if (e < hi) { hi = e; hiAxis = face; }
    }
    if (lo < hi && hi > best) { best = hi; hit = b.i * 4 + hiAxis; }
  }
  return hit;
}

let checked = 0, bad = 0;
for (let trial = 0; trial < 60; trial++) {
  const blocks = [], seen = new Set();
  const n = 5 + Math.floor(rand() * 40);
  for (let i = 0; i < n; i++) {
    const p = [Math.floor(rand() * 7), Math.floor(rand() * 5), Math.floor(rand() * 7)];
    if (seen.has(p.join())) continue;
    seen.add(p.join());
    blocks.push(p);
  }
  const level = { name: 't', blocks, start: { pos: blocks[0], dir: '+x' }, pins: [], view: 0 };
  // the start tile must be uncovered for the World constructor; skip stages where it is not
  if (blocks.some(([x, y, z]) => x === blocks[0][0] && z === blocks[0][2] && y === blocks[0][1] + 1)) continue;
  const world = new World(level);
  // every screen triangle: cast a ray through its centroid and compare with the map
  for (let v = 0; v < 4; v++) {
    const vis = world.visibility(v);
    const toWorld = [(X, Z) => [X, Z], (X, Z) => [-Z, X], (X, Z) => [-X, -Z], (X, Z) => [Z, -X]][v];
    for (let a = -20; a <= 20; a++) {
      for (let b = -20; b <= 20; b++) {
        for (const t of [0, 1]) {
          const [A, B] = t === 0 ? [a + 2 / 3, b + 1 / 3] : [a + 1 / 3, b + 2 / 3];
          const [wx, wz] = toWorld(A, B); // canonical point (A, 0, B) back in world space
          const hit = cast(world, v, wx, 0, wz);
          const key = ((a + 4096) * 8192 + (b + 4096)) * 2 + t;
          checked++;
          // side faces are labelled in the rotated frame (x and z swap in views 1 and 3); the rules
          // only ever ask "which block" and "top or side", so compare exactly that
          const norm = (h) => (h === undefined ? 'none' : `${h >> 2}:${(h & 3) === FACE_TOP ? 'top' : 'side'}`);
          if (norm(hit) !== norm(vis.get(key))) { bad++; if (bad < 10) console.log('mismatch', trial, v, a, b, t, hit, vis.get(key)); }
        }
      }
    }
  }
  // stronger check: every bridge reported must join tiles whose shared edge projects to the same
  // screen segment, and both tiles must be visible at the edge by ray casting.
  for (let v = 0; v < 4; v++) {
    const { sx, sz } = VIEWS[v];
    for (const br of world.bridges(v)) {
      const a = world.blocks[br.from], c = world.blocks[br.to];
      const [dx, dz] = [[1, 0], [0, 1], [-1, 0], [0, -1]][br.dir];
      // edge midpoint of a in direction d, and the matching point on c's opposite edge
      const ea = [a.x + 0.5 + dx * 0.5, a.y + 1, a.z + 0.5 + dz * 0.5];
      const ec = [c.x + 0.5 - dx * 0.5, c.y + 1, c.z + 0.5 - dz * 0.5];
      const k = ec[1] - ea[1];
      const same = Math.abs(ea[0] + k * sx - ec[0]) < 1e-9 && Math.abs(ea[2] + k * sz - ec[2]) < 1e-9;
      if (!same) { bad++; console.log('bridge edges do not coincide', trial, v, br); }
      // just inside each tile from the edge, the ray must see that tile's top
      const pa = [ea[0] - dx * 0.05, ea[1] + 1e-9, ea[2] - dz * 0.05];
      const pc = [ec[0] + dx * 0.05, ec[1] + 1e-9, ec[2] + dz * 0.05];
      if (cast(world, v, ...pa) !== a.i * 4 + FACE_TOP) { bad++; console.log('bridge start hidden', trial, v, br); }
      if (cast(world, v, ...pc) !== c.i * 4 + FACE_TOP) { bad++; console.log('bridge end hidden', trial, v, br); }
      checked++;
    }
  }
  // completeness: wherever ray casting shows two tiles meeting edge to edge on screen (no floor or
  // wall in between), logic.js must report the bridge.
  for (let v = 0; v < 4; v++) {
    const { sx, sz } = VIEWS[v];
    const found = new Set(world.bridges(v).flatMap((br) => [`${br.from}>${br.to}`, `${br.to}>${br.from}`]));
    for (const a of world.blocks) {
      if (!world.freeTop(a.i)) continue;
      [[1, 0], [0, 1], [-1, 0], [0, -1]].forEach(([dx, dz]) => {
        if (world.has(a.x + dx, a.y + 1, a.z + dz) || world.has(a.x + dx, a.y, a.z + dz)) return;
        const ea = [a.x + 0.5 + dx * 0.5, a.y + 1, a.z + 0.5 + dz * 0.5];
        const pa = [ea[0] - dx * 0.05, ea[1] + 1e-9, ea[2] - dz * 0.05];
        if (cast(world, v, ...pa) !== a.i * 4 + FACE_TOP) return;
        const pb = [ea[0] + dx * 0.05, ea[1] + 1e-9, ea[2] + dz * 0.05];
        const hit = cast(world, v, ...pb);
        if (hit === undefined || (hit & 3) !== FACE_TOP || hit >> 2 === a.i) return;
        const c = world.blocks[hit >> 2];
        // the hit tile must be the one whose cell sits right across the edge on screen
        const k = c.y - a.y;
        if (c.x - k * sx !== a.x + dx || c.z - k * sz !== a.z + dz) return;
        checked++;
        if (!found.has(`${a.i}>${c.i}`)) { bad++; console.log('missed bridge', trial, v, a, c); }
      });
    }
  }
}
console.log(`${checked} checks, ${bad} failures`);
process.exit(bad ? 1 : 0);
