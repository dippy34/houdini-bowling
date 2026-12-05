// Checks the rules in logic.js against brute-force ray casting, on random stages in all four corner
// views and the four views from straight above: which face is visible in every screen triangle,
// what the ball sees at every open edge (a bridge, a virtual wall, or nothing), and which platform
// picks the ball up. Run: node tools/test-logic.mjs
import { World, VIEWS, FACE_TOP, FACE_X, FACE_Z, viewDist, isTop } from '../src/logic.js';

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
const tally = { bridge: 0, wall: 0, hidden: 0, lift: 0, topBridge: 0, topHidden: 0, topLift: 0 };

// moves between views: quarter turns plus tilts
for (const [a, b, want] of [[0, 0, 0], [0, 1, 1], [0, 2, 2], [0, 3, 1], [0, 4, 1], [0, 5, 2], [0, 6, 3], [1, 7, 3], [4, 6, 2], [7, 4, 1], [6, 2, 1]]) {
  checked++;
  if (viewDist(a, b) !== want || viewDist(b, a) !== want) { bad++; console.log('viewDist', a, b, viewDist(a, b), 'want', want); }
}
for (let v = 0; v < 8; v++) { checked++; if (isTop(v) !== v >= 4) { bad++; console.log('isTop', v); } }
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
  const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const top = (i) => i * 4 + FACE_TOP;
  for (let v = 0; v < 4; v++) {
    const { sx, sz } = VIEWS[v];
    const ill = world.illusions(v);
    const bridges = new Set(ill.filter((e) => e.kind === 'bridge').map((e) => `${e.from}>${e.dir}>${e.to}`));
    const walls = new Set(ill.filter((e) => e.kind === 'wall').map((e) => `${e.from}>${e.dir}>${e.by}`));

    // every reported bridge joins two tiles whose shared edge is the same segment on screen
    for (const br of ill.filter((e) => e.kind === 'bridge')) {
      const a = world.blocks[br.from], c = world.blocks[br.to];
      const [dx, dz] = dirs[br.dir];
      const ea = [a.x + 0.5 + dx * 0.5, a.y + 1, a.z + 0.5 + dz * 0.5];
      const ec = [c.x + 0.5 - dx * 0.5, c.y + 1, c.z + 0.5 - dz * 0.5];
      const k = ec[1] - ea[1];
      checked++;
      if (Math.abs(ea[0] + k * sx - ec[0]) > 1e-9 || Math.abs(ea[2] + k * sz - ec[2]) > 1e-9) { bad++; console.log('bridge edges do not coincide', trial, v, br); }
    }

    // at every open edge, ray casting just inside and just across the edge decides what the
    // ball should see; logic.js must report exactly that
    for (const a of world.blocks) {
      if (!world.freeTop(a.i)) continue;
      dirs.forEach(([dx, dz], d) => {
        if (world.has(a.x + dx, a.y + 1, a.z + dz) || world.has(a.x + dx, a.y, a.z + dz)) return;
        const ea = [a.x + 0.5 + dx * 0.5, a.y + 1 + 1e-9, a.z + 0.5 + dz * 0.5];
        const inside = cast(world, v, ea[0] - dx * 0.05, ea[1], ea[2] - dz * 0.05);
        const across = cast(world, v, ea[0] + dx * 0.05, ea[1], ea[2] + dz * 0.05);
        let want = 'open';
        if (inside !== top(a.i)) want = 'hidden';
        else if (across !== undefined && across >> 2 !== a.i) {
          const away = dx !== 0 ? dx === -sx : dz === -sz;
          // the face the ray meets: its axis in world terms (cast reports the axis of the exit face)
          const axis = across & 3;
          if (axis === FACE_TOP) want = `bridge:${across >> 2}`;
          else if (away && axis === (dx !== 0 ? FACE_X : FACE_Z)) want = `wall:${across >> 2}`;
        }
        const look = world.edgeLook(a.i, d, v);
        const got = look.kind === 'bridge' ? `bridge:${look.to}` : look.kind === 'wall' ? `wall:${look.by}` : look.kind;
        checked++;
        if (want.startsWith('bridge')) tally.bridge++; else if (want.startsWith('wall')) tally.wall++; else if (want === 'hidden') tally.hidden++;
        if (got !== want) { bad++; if (bad < 20) console.log('edge', trial, v, a, d, 'want', want, 'got', got); }
        if (look.kind === 'bridge' && !bridges.has(`${a.i}>${d}>${look.to}`)) { bad++; console.log('bridge missing from illusions()', trial, v, a, d); }
        if (look.kind === 'wall' && !walls.has(`${a.i}>${d}>${look.by}`)) { bad++; console.log('wall missing from illusions()', trial, v, a, d); }
      });
    }

    // lifts: the platform whose top covers the half of the tile under the ball, if it is not the ball's own
    for (const a of world.blocks) {
      if (!world.freeTop(a.i)) continue;
      dirs.forEach(([dx, dz], d) => {
        for (const half of [0, 1]) {
          const sgn = half ? 1 : -1;
          const hit = cast(world, v, a.x + 0.5 + sgn * 0.25 * dx, a.y + 1 + 1e-9, a.z + 0.5 + sgn * 0.25 * dz);
          const want = hit !== undefined && (hit & 3) === FACE_TOP && hit >> 2 !== a.i ? hit >> 2 : -1;
          const got = world.liftTarget(a.i, d, half, v);
          checked++;
          if (want >= 0) tally.lift++;
          if (got !== want) { bad++; if (bad < 20) console.log('lift', trial, v, a, d, half, 'want', want, 'got', got); }
          if (got >= 0) {
            const c = world.blocks[got], k = c.y - a.y; // a lift always comes toward the camera, along the line of sight
            if (!(k > 0 && c.x - a.x === k * sx && c.z - a.z === k * sz)) { bad++; console.log('lift not on the line of sight', trial, v, a, c); }
          }
        }
      });
    }
  }

  // straight down: a ray along -y meets the top of the highest block in its column, whatever the yaw
  const castDown = (px, pz) => {
    let best = -Infinity, hit;
    for (const b of world.blocks) {
      if (px > b.x && px < b.x + 1 && pz > b.z && pz < b.z + 1 && b.y > best) { best = b.y; hit = b.i * 4 + FACE_TOP; }
    }
    return hit;
  };
  for (let v = 4; v < 8; v++) {
    const ill = world.illusions(v);
    const bridges = new Set(ill.filter((e) => e.kind === 'bridge').map((e) => `${e.from}>${e.dir}>${e.to}`));
    checked++;
    if (ill.some((e) => e.kind === 'wall')) { bad++; console.log('a fake wall seen from straight above', trial, v); }
    for (const a of world.blocks) {
      if (!world.freeTop(a.i)) continue;
      dirs.forEach(([dx, dz], d) => {
        for (const half of [0, 1]) {
          const sgn = half ? 1 : -1;
          const hit = castDown(a.x + 0.5 + sgn * 0.25 * dx, a.z + 0.5 + sgn * 0.25 * dz);
          const want = hit !== undefined && hit >> 2 !== a.i ? hit >> 2 : -1;
          const got = world.liftTarget(a.i, d, half, v);
          checked++;
          if (want >= 0) tally.topLift++;
          if (got !== want) { bad++; if (bad < 20) console.log('lift from above', trial, v, a, d, half, 'want', want, 'got', got); }
        }
        if (world.has(a.x + dx, a.y + 1, a.z + dz) || world.has(a.x + dx, a.y, a.z + dz)) return;
        const ex = a.x + 0.5 + dx * 0.5, ez = a.z + 0.5 + dz * 0.5;
        const inside = castDown(ex - dx * 0.05, ez - dz * 0.05);
        const across = castDown(ex + dx * 0.05, ez + dz * 0.05);
        const want = inside !== top(a.i) ? 'hidden' : across !== undefined ? `bridge:${across >> 2}` : 'open';
        const look = world.edgeLook(a.i, d, v);
        const got = look.kind === 'bridge' ? `bridge:${look.to}` : look.kind === 'wall' ? `wall:${look.by}` : look.kind;
        checked++;
        if (want.startsWith('bridge')) tally.topBridge++; else if (want === 'hidden') tally.topHidden++;
        if (got !== want) { bad++; if (bad < 20) console.log('edge from above', trial, v, a, d, 'want', want, 'got', got); }
        if (look.kind === 'bridge' && !bridges.has(`${a.i}>${d}>${look.to}`)) { bad++; console.log('bridge from above missing from illusions()', trial, v, a, d); }
      });
    }
  }
}
console.log(`${checked} checks (corner views: edges seen as bridges ${tally.bridge}, walls ${tally.wall}, hidden ${tally.hidden}; lifts ${tally.lift}.` +
  ` From above: bridges ${tally.topBridge}, hidden ${tally.topHidden}, lifts ${tally.topLift}), ${bad} failures`);
process.exit(bad ? 1 : 0);
