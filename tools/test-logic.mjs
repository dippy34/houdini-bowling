// Checks the rules in logic.js.
//  1. At the eight views the game used to have (four corners, and four looking straight down) the
//     free-camera rules agree exactly with the previous rules, which worked those views out exactly
//     (tools/reference-rules.mjs): on every level and on random stages.
//  2. At random free views an independent version of the rules agrees: it measures on screen with
//     screen coordinates instead of dot products, and walks the grid voxel by voxel to see what
//     covers a point instead of testing every block.
//  3. Turning the whole stage a quarter turn, with the camera, changes nothing.
//  4. Faces seen almost edge-on don't count: nothing lines up from low down, and no wall stands from
//     near straight above.
//  5. Hand-made cases, one per rule.
//  6. The solver's candidate views: wherever a random view makes something happen at an edge (or
//     lifts the ball) and there is room to aim for it (it still happens 1° round that view, all the
//     way round), one of the candidate views does the same thing there. Slivers narrower than that
//     may be missed; no player could aim for them anyway.
// Run: node tools/test-logic.mjs
import { World, DIRS, ALIGN, FACE, makeView, viewAlong, viewAngle, cornerView, cornerYaw, ISO_PITCH, TOP_PITCH, isTopView } from '../src/logic.js';
import { World as Ref } from './reference-rules.mjs';
import { LEVELS } from '../src/levels.js';

const PEEK = 0.12, RAISE = 0.01; // the same sample offsets as logic.js
const D = Math.PI / 180;
let seed = 12345;
// mulberry32 (a plain LCG in doubles loses precision and soon repeats itself)
const rand = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
let checked = 0, bad = 0;
const fail = (...msg) => { bad++; if (bad <= 25) console.log('✗', ...msg); };
const expect = (cond, ...msg) => { checked++; if (!cond) fail(...msg); };
const tag = (e) => (e.kind === 'bridge' ? `bridge:${e.to}` : e.kind === 'wall' ? `wall:${e.by}` : e.kind);

function randomStage(maxBlocks = 40, w = 7, h = 5) {
  const blocks = [], seen = new Set();
  const n = 5 + Math.floor(rand() * (maxBlocks - 5));
  for (let i = 0; i < n; i++) {
    const p = [Math.floor(rand() * w), Math.floor(rand() * h), Math.floor(rand() * w)];
    if (seen.has(p.join())) continue;
    seen.add(p.join());
    blocks.push(p);
  }
  if (blocks.some(([x, y, z]) => x === blocks[0][0] && z === blocks[0][2] && y === blocks[0][1] + 1)) return null;
  return { name: 'random', blocks, start: { pos: blocks[0], dir: '+x' }, view: 0 };
}
const randomView = (minPitch = 0, maxPitch = 90) => makeView((rand() * 360 - 180) * D, (minPitch + rand() * (maxPitch - minPitch)) * D);
const openEdge = (w, a, d) => { const [dx, dz] = DIRS[d]; return !w.has(a.x + dx, a.y + 1, a.z + dz) && !w.has(a.x + dx, a.y, a.z + dz); };

// ───── 1. the eight old views ─────
const oldView = (v) => makeView(cornerYaw(v & 3), v >= 4 ? TOP_PITCH : ISO_PITCH);
function compareWithReference(level, name) {
  const w = new World(level), r = new Ref(level);
  for (let v = 0; v < 8; v++) {
    const V = oldView(v);
    for (const a of w.blocks) {
      if (!w.freeTop(a.i)) continue;
      for (let d = 0; d < 4; d++) {
        for (const h of [0, 1]) {
          const x = w.liftTarget(a.i, d, h, V), y = r.liftTarget(a.i, d, h, v);
          expect(x === y, name, 'lift', { view: v, block: a.i, d, h }, 'free rules', x, 'old rules', y);
        }
        if (!openEdge(w, a, d)) continue;
        const x = tag(w.edgeLook(a.i, d, V)), y = tag(r.edgeLook(a.i, d, v));
        expect(x === y, name, 'edge', { view: v, block: a.i, d }, 'free rules', x, 'old rules', y);
      }
    }
  }
}
LEVELS.forEach((l, n) => compareWithReference(l, `level ${n + 1}`));
for (let trial = 0; trial < 300; trial++) {
  const level = randomStage();
  if (level) compareWithReference(level, `random ${trial}`);
}
const afterReference = checked;

// ───── 2. an independent version, at random views ─────
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function screenAxes(V) {
  const h = Math.hypot(V.x, V.z);
  const right = h < 1e-9 ? [-Math.sin(V.yaw), 0, Math.cos(V.yaw)] : [-V.z / h, 0, V.x / h];
  const v = [V.x, V.y, V.z];
  const up = [v[1] * right[2] - v[2] * right[1], v[2] * right[0] - v[0] * right[2], v[0] * right[1] - v[1] * right[0]];
  return [right, up];
}
/** Distance on screen between two world points, in tile widths. */
const apart = (p, q, ax) => Math.hypot(dot(p, ax[0]) - dot(q, ax[0]), dot(p, ax[1]) - dot(q, ax[1]));
/** Walk the voxels from p toward the camera; true if none is solid. */
function inSight(w, p, V) {
  const v = [V.x, V.y, V.z];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const b of w.blocks) { const c = [b.x, b.y, b.z]; for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], c[k]); hi[k] = Math.max(hi[k], c[k]); } }
  const cell = p.map(Math.floor), stepK = v.map((c) => (c > 0 ? 1 : c < 0 ? -1 : 0));
  const tMax = [0, 1, 2].map((k) => (stepK[k] === 0 ? Infinity : ((stepK[k] > 0 ? cell[k] + 1 : cell[k]) - p[k]) / v[k]));
  const tDelta = [0, 1, 2].map((k) => (stepK[k] === 0 ? Infinity : Math.abs(1 / v[k])));
  for (let n = 0; n < 1000; n++) {
    if (w.has(cell[0], cell[1], cell[2])) return false;
    let k = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : (tMax[1] < tMax[2] ? 1 : 2);
    cell[k] += stepK[k];
    tMax[k] += tDelta[k];
    if (cell.some((c, j) => c < lo[j] - 1 || c > hi[j] + 1)) return true;
  }
  return true;
}
function edgeLookAgain(w, i, d, V) {
  const a = w.blocks[i], [dx, dz] = DIRS[d], ax = screenAxes(V), v = [V.x, V.y, V.z];
  const m = [a.x + 0.5 + dx * 0.5, a.y + 1, a.z + 0.5 + dz * 0.5];
  if (V.y < FACE || !inSight(w, [m[0] - dx * PEEK, m[1] + RAISE, m[2] - dz * PEEK], V)) return 'hidden';
  let best = null;
  const consider = (kind, e) => {
    if (e[0] === m[0] && e[1] === m[1] && e[2] === m[2]) return false;
    const o = apart(m, e, ax), t = dot([e[0] - m[0], e[1] - m[1], e[2] - m[2]], v);
    if (o > ALIGN) return false;
    if (best && !(o * o < best.o * best.o - 1e-12 || (o * o <= best.o * best.o + 1e-12 && t > best.t))) return false;
    return { kind, o, t };
  };
  for (const b of w.blocks) {
    if (b.i === i || !w.freeTop(b.i)) continue;
    const e = [b.x + 0.5 - dx * 0.5, b.y + 1, b.z + 0.5 - dz * 0.5];
    const c = consider(`bridge:${b.i}`, e);
    if (c && inSight(w, [e[0] + dx * PEEK, e[1] + RAISE, e[2] + dz * PEEK], V)) best = c;
  }
  if (dx * V.x + dz * V.z <= -FACE) {
    for (const c of w.blocks) {
      if (w.has(c.x - dx, c.y, c.z - dz)) continue;
      const e = [c.x + 0.5 - dx * 0.5, c.y, c.z + 0.5 - dz * 0.5];
      const k = consider(`wall:${c.i}`, e);
      if (k && inSight(w, [e[0] - dx * RAISE, e[1] + PEEK, e[2] - dz * RAISE], V)) best = k;
    }
  }
  return best ? best.kind : 'open';
}
function liftAgain(w, i, d, half, V) {
  if (V.y < FACE) return -1;
  const a = w.blocks[i], [dx, dz] = DIRS[d], s = half ? 0.25 : -0.25, ax = screenAxes(V);
  const p = [a.x + 0.5 + dx * s, a.y + 1, a.z + 0.5 + dz * s];
  let best = -1, near = 0;
  for (const b of w.blocks) {
    if (b.y <= a.y || !w.freeTop(b.i)) continue;
    const e = [b.x - a.x, b.y - a.y, b.z - a.z], q = [p[0] + e[0], p[1] + e[1], p[2] + e[2]];
    const t = dot(e, [V.x, V.y, V.z]);
    if (t <= 0 || apart(p, q, ax) > ALIGN || t <= near) continue;
    if (!inSight(w, [q[0], q[1] + RAISE, q[2]], V)) continue;
    best = b.i;
    near = t;
  }
  return best;
}
const tally = { bridge: 0, wall: 0, hidden: 0, open: 0, lift: 0 };
for (let trial = 0; trial < 120; trial++) {
  const level = randomStage(30);
  if (!level) continue;
  const w = new World(level);
  for (let k = 0; k < 40; k++) {
    const V = randomView();
    for (const a of w.blocks) {
      if (!w.freeTop(a.i)) continue;
      for (let d = 0; d < 4; d++) {
        for (const h of [0, 1]) {
          const x = w.liftTarget(a.i, d, h, V), y = liftAgain(w, a.i, d, h, V);
          if (x >= 0) tally.lift++;
          expect(x === y, 'random view lift', trial, { yaw: V.yaw / D, pitch: V.pitch / D }, a.i, d, h, 'rules', x, 'again', y);
        }
        if (!openEdge(w, a, d)) continue;
        const x = tag(w.edgeLook(a.i, d, V)), y = edgeLookAgain(w, a.i, d, V);
        tally[x.split(':')[0]]++;
        expect(x === y, 'random view edge', trial, { yaw: V.yaw / D, pitch: V.pitch / D }, a.i, d, 'rules', x, 'again', y);
      }
    }
  }
}

// ───── 3. a quarter turn of everything changes nothing ─────
for (let trial = 0; trial < 60; trial++) {
  const level = randomStage(30);
  if (!level) continue;
  const turned = { ...level, blocks: level.blocks.map(([x, y, z]) => [-z - 1, y, x]), start: { pos: [-level.blocks[0][2] - 1, level.blocks[0][1], level.blocks[0][0]], dir: '+z' } };
  const w = new World(level), t = new World(turned);
  for (let k = 0; k < 20; k++) {
    const V = randomView();
    const U = makeView(V.yaw + Math.PI / 2, V.pitch);
    for (const a of w.blocks) {
      if (!w.freeTop(a.i)) continue;
      for (let d = 0; d < 4; d++) {
        const e = (d + 1) % 4;
        expect(tag(w.decide(a.i, d, V)) === tag(t.decide(a.i, e, U)) && w.decide(a.i, d, V).to === t.decide(a.i, e, U).to,
          'quarter turn decide', trial, a.i, d, tag(w.decide(a.i, d, V)), tag(t.decide(a.i, e, U)));
        for (const h of [0, 1]) expect(w.liftTarget(a.i, d, h, V) === t.liftTarget(a.i, e, h, U), 'quarter turn lift', trial, a.i, d, h);
      }
    }
  }
}

// ───── 4. faces seen nearly edge-on ─────
const lowest = Math.asin(FACE) / D;
for (let trial = 0; trial < 60; trial++) {
  const level = randomStage(30);
  if (!level) continue;
  const w = new World(level);
  for (let k = 0; k < 10; k++) {
    const low = w.illusions(randomView(0, lowest - 0.01));
    expect(low.length === 0, 'something lines up from below', lowest.toFixed(1), '°:', low[0]);
    const high = w.illusions(randomView(Math.acos(FACE) / D + 0.01, 90)).filter((e) => e.kind === 'wall');
    expect(high.length === 0, 'a wall stands seen from nearly straight above:', high[0]);
  }
}

// ───── 5. hand-made cases ─────
{
  // a gap that lines up from the corner view: A = (0,0,0),(1,0,0); B two units up, shifted along the view
  const w = new World({ name: 'gap', blocks: [[0, 0, 0], [1, 0, 0], [4, 2, 2], [5, 2, 2]], start: { pos: [0, 0, 0], dir: '+x' }, view: 1 });
  const V = cornerView(0);
  expect(tag(w.edgeLook(1, 0, V)) === 'bridge:2', 'corner view bridges the gap', tag(w.edgeLook(1, 0, V)));
  const len = Math.hypot(2, 2, 2); // seam to B's back edge
  const off = makeView(V.yaw + (1.3 * ALIGN) / len / Math.cos(V.pitch), V.pitch);
  expect(tag(w.edgeLook(1, 0, off)) === 'open', 'turned past the tolerance, the gap is open again', tag(w.edgeLook(1, 0, off)));
  const near = makeView(V.yaw + (0.7 * ALIGN) / len / Math.cos(V.pitch), V.pitch);
  expect(tag(w.edgeLook(1, 0, near)) === 'bridge:2', 'within the tolerance it still bridges', tag(w.edgeLook(1, 0, near)));
  expect(w.decide(1, 0, V).kind === 'bridge' && w.decide(1, 0, cornerView(1)).kind === 'fall', 'decide: bridge, or fall');
  // a block in the line of sight covers B: no bridge
  const blocked = new World({ name: 'gap', blocks: [[0, 0, 0], [1, 0, 0], [4, 2, 2], [5, 2, 2], [4, 3, 3]], start: { pos: [0, 0, 0], dir: '+x' }, view: 1 });
  expect(tag(blocked.edgeLook(1, 0, V)) !== 'bridge:2', 'a nearer block covers the far side of the seam', tag(blocked.edgeLook(1, 0, V)));
}
{
  // a gap straight ahead at the same height: looking along the row from eye level hides it, but a
  // top seen nearly edge-on doesn't count, so it never bridges
  const w = new World({ name: 'row', blocks: [[0, 0, 0], [1, 0, 0], [4, 0, 0], [5, 0, 0]], start: { pos: [0, 0, 0], dir: '+x' }, view: 0 });
  for (let p = 0; p <= 90; p += 0.5) {
    for (const yaw of [Math.PI, 0]) expect(w.edgeLook(1, 0, makeView(yaw, p * D)).kind !== 'bridge', 'a gap along the row bridged at pitch', p);
  }
}
{
  // a platform that passes in front of the ball picks it up; not if its own top is covered
  const lvl = (extra) => ({ name: 'lift', blocks: [[0, 0, 0], [1, 0, 0], [1, 1, 1], ...extra], start: { pos: [0, 0, 0], dir: '+x' }, view: 1 });
  const V = cornerView(0);
  expect(new World(lvl([])).liftTarget(0, 0, 0, V) === 2, 'the nearer platform lifts the ball');
  expect(new World(lvl([[1, 2, 1]])).liftTarget(0, 0, 0, V) === -1, 'a covered platform does not');
  expect(new World(lvl([])).liftTarget(0, 0, 0, cornerView(2)) === -1, 'seen from the other side it is behind: no lift');
  expect(new World(lvl([])).liftTarget(0, 0, 0, makeView(cornerYaw(0), 8 * D)) === -1, 'from low down tops do not count');
}
{
  // a block that looks like it stands at the edge is a wall, but only while the ball heads away
  const w = new World({ name: 'vwall', blocks: [[2, 0, 0], [1, 0, 0], [0, 0, 0], [-3, -1, -2]], start: { pos: [2, 0, 0], dir: '-x' }, view: 1 });
  expect(tag(w.edgeLook(2, 2, cornerView(0))) === 'wall:3', 'virtual wall from the corner view', tag(w.edgeLook(2, 2, cornerView(0))));
  expect(w.decide(2, 2, cornerView(0)).kind === 'wall' && w.decide(2, 2, cornerView(0)).virtual, 'decide says virtual wall');
  expect(w.edgeLook(2, 2, cornerView(1)).kind !== 'wall', 'no wall from a view the ball heads toward');
}
{
  // from straight above, heights don't show: a platform three floors up joins the next column
  const w = new World({ name: 'climb', blocks: [[0, 0, 0], [1, 0, 0], [2, 3, 0], [3, 3, 0]], start: { pos: [0, 0, 0], dir: '+x' }, view: 0 });
  const top = makeView(0.3, TOP_PITCH);
  expect(isTopView(top), 'pitch 90° is the view from straight above');
  expect(tag(w.edgeLook(1, 0, top)) === 'bridge:2', 'joined from above', tag(w.edgeLook(1, 0, top)));
  expect(tag(w.edgeLook(1, 0, makeView(0.3, 88 * D))) === 'bridge:2', 'still joined two degrees off', tag(w.edgeLook(1, 0, makeView(0.3, 88 * D))));
  expect(tag(w.edgeLook(1, 0, cornerView(0))) === 'open', 'not from the corner');
}
{
  // views: round trips and the pitch range
  for (let k = 0; k < 200; k++) {
    const V = randomView(), U = viewAlong(V.x, V.y, V.z, V.yaw);
    expect(viewAngle(V, U) < 1e-7 && Math.abs(Math.hypot(V.x, V.y, V.z) - 1) < 1e-12, 'viewAlong(makeView()) round trip', V, U);
  }
  expect(makeView(0, -0.5).pitch === 0 && makeView(0, 2).pitch === TOP_PITCH, 'pitch is clamped from eye level to straight down');
}

// ───── 6. the solver's candidate views cover what random views can do ─────
let covered = 0, missed = 0, slivers = 0;
/** Does `ok` hold all the way round V, r degrees off (and halfway)? */
const roomRound = (V, r, ok) => {
  for (const rr of [r / 2, r]) {
    for (let q = 0; q < 16; q++) {
      const a = (q * Math.PI) / 8;
      if (!ok(makeView(V.yaw + (rr * D * Math.cos(a)) / Math.max(0.05, Math.cos(V.pitch)), V.pitch + rr * D * Math.sin(a)))) return false;
    }
  }
  return true;
};
for (let trial = 0; trial < 80; trial++) {
  const level = randomStage(25);
  if (!level) continue;
  const w = new World(level);
  const cand = w.candidates();
  for (let k = 0; k < 25; k++) {
    const V = randomView();
    for (const a of w.blocks) {
      if (!w.freeTop(a.i)) continue;
      for (let d = 0; d < 4; d++) {
        if (openEdge(w, a, d)) {
          const want = tag(w.edgeLook(a.i, d, V));
          if (want.startsWith('bridge') || want.startsWith('wall')) {
            const ok = (U) => tag(w.edgeLook(a.i, d, U)) === want;
            const list = cand.edge.get(a.i * 4 + d) || [];
            if (list.some((j) => ok(cand.views[j]))) covered++;
            else if (roomRound(V, 1, ok)) { missed++; fail('no candidate view makes', want, 'at edge', a.i, d, 'though', { yaw: V.yaw / D, pitch: V.pitch / D }, 'does, with room'); } else slivers++;
          }
        }
        for (const h of [0, 1]) {
          const want = w.liftTarget(a.i, d, h, V);
          if (want < 0) continue;
          const ok = (U) => w.liftTarget(a.i, d, h, U) === want;
          const list = cand.lift.get(a.i) || [];
          if (list.some((j) => ok(cand.views[j]))) covered++;
          else if (roomRound(V, 1, ok)) { missed++; fail('no candidate view lifts the ball from', a.i, 'to', want, 'though', { yaw: V.yaw / D, pitch: V.pitch / D }, 'does, with room'); } else slivers++;
        }
      }
    }
  }
}
checked += covered + missed;

console.log(`${checked} checks (${afterReference} against the old rules at the eight old views), ${bad} failed`);
console.log(`random views: ${tally.bridge} bridges, ${tally.wall} walls, ${tally.lift} lifts, ${tally.hidden} hidden edges, ${tally.open} open edges`);
console.log(`candidate views cover ${covered} things random views did; ${missed} with room to aim missed; ${slivers} slivers under 1° not covered`);
process.exit(bad ? 1 : 0);
