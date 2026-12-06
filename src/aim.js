// How precisely a player has to aim. The camera is free, so a solution is only as good as the patch
// of views round each move that do the same job: a patch a fraction of a degree wide works on paper
// but no one will find it. The "show me" replay plays a solution whose every move has room to aim
// (solveAimable), and tools/check-levels.mjs holds every level to it. Pure JS, no rendering.
import { solve, makeView, viewAngle } from './logic.js';

const D = Math.PI / 180;

/** The rules for one view, remembered as they are asked. */
export function rulesFor(world, V) {
  const lc = new Map(), dc = new Map();
  return {
    lift(b, d, h) { const k = (b * 4 + d) * 2 + h; let j = lc.get(k); if (j === undefined) { j = world.liftTarget(b, d, h, V); lc.set(k, j); } return j; },
    decide(b, d) { const k = b * 4 + d; let r = dc.get(k); if (r === undefined) { r = world.decide(b, d, V); dc.set(k, r); } return r; },
  };
}

/** One step of time with the camera still: {st, action}, {won, action} or {lost}. Same moves as solve(). */
export function step(world, R, st) {
  const { b, d, h } = st;
  if (h === 0) {
    const j = R.lift(b, d, 1);
    const nb = j >= 0 ? j : b;
    const action = { type: 'mid', lift: j };
    return nb === world.goal ? { won: true, action } : { st: { b: nb, d, h: 1 }, action };
  }
  const res = R.decide(b, d);
  if (res.kind === 'fall') return { lost: true };
  if (res.kind === 'wall') return { st: { b, d: (d + 2) % 4, h: 0 }, action: { type: 'edge', kind: 'wall', virtual: res.virtual, lift: -1 } };
  const j = res.to === world.goal ? -1 : R.lift(res.to, d, 0);
  const nb = j >= 0 ? j : res.to;
  const action = { type: 'edge', kind: res.kind, to: res.to, lift: j };
  return res.to === world.goal || nb === world.goal ? { won: true, action } : { st: { b: nb, d, h: 0 }, action };
}

/** The camera moves to W with the ball in state st: does the ball then get to state `to` (or the pin)? */
export function reaches(world, st, W, to) {
  const R = rulesFor(world, W);
  const j = R.lift(st.b, st.d, st.h);
  let cur = { b: j >= 0 ? j : st.b, d: st.d, h: st.h };
  if (cur.b === world.goal) return true;
  const seen = new Set();
  for (let n = 0; n < 400; n++) {
    if (to && cur.b === to.b && cur.d === to.d && cur.h === to.h) return true;
    const key = (cur.b * 4 + cur.d) * 2 + cur.h;
    if (seen.has(key)) return false;
    seen.add(key);
    const r = step(world, R, cur);
    if (r.won) return true;
    if (r.lost) return false;
    cur = r.st;
  }
  return false;
}

/** The state the ball is in before each action of a solve() path. */
export function statesAlong(world, path) {
  let st = { b: world.start.block, d: world.start.dir, h: 0 };
  const out = [];
  for (const a of path) {
    out.push(st);
    if (a.type === 'view') st = { b: a.lift >= 0 ? a.lift : st.b, d: st.d, h: st.h };
    else if (a.type === 'mid') st = { b: a.lift >= 0 ? a.lift : st.b, d: st.d, h: 1 };
    else if (a.kind === 'wall') st = { b: st.b, d: (st.d + 2) % 4, h: 0 };
    else st = { b: a.lift >= 0 ? a.lift : a.to, d: st.d, h: 0 };
  }
  return out;
}

function basis(V) {
  const up = Math.abs(V.y) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let e1 = [up[1] * V.z - up[2] * V.y, up[2] * V.x - up[0] * V.z, up[0] * V.y - up[1] * V.x];
  const l1 = Math.hypot(...e1);
  e1 = e1.map((c) => c / l1);
  const e2 = [V.y * e1[2] - V.z * e1[1], V.z * e1[0] - V.x * e1[2], V.x * e1[1] - V.y * e1[0]];
  return [e1, e2];
}

const GRID_R = 12, GRID_S = 0.25; // degrees: a patch up to 12° round the move, every quarter degree
const N = Math.round(GRID_R / GRID_S), SIDE = 2 * N + 1;
const RING = [];
for (let i = -SIDE; i <= SIDE; i++) for (let j = -SIDE; j <= SIDE; j++) RING.push([i, j, Math.hypot(i, j)]);
RING.sort((a, b) => a[2] - b[2]);

/**
 * The patch of views round V that do the job (the ball in state st gets to state `to`, or to the pin):
 * radius is the widest circle that fits inside the patch, in degrees (capped at 12), and extent how
 * far the patch reaches from V. Views past eye level or straight down count as the end stop itself,
 * the way the game clamps them.
 */
export function aimPatch(world, st, V, to) {
  const [e1, e2] = basis(V);
  const ok = new Uint8Array(SIDE * SIDE);
  for (let i = 0; i < SIDE; i++) {
    for (let j = 0; j < SIDE; j++) {
      const a = Math.tan((i - N) * GRID_S * D), b = Math.tan((j - N) * GRID_S * D);
      const x = V.x + a * e1[0] + b * e2[0], y = V.y + a * e1[1] + b * e2[1], z = V.z + a * e1[2] + b * e2[2];
      const h = Math.hypot(x, z);
      ok[i * SIDE + j] = reaches(world, st, makeView(h < 1e-9 ? V.yaw : Math.atan2(z, x), Math.atan2(y, h)), to) ? 1 : 0;
    }
  }
  let seed = -1;
  for (const [di, dj] of RING) {
    const i = N + di, j = N + dj;
    if (i >= 0 && j >= 0 && i < SIDE && j < SIDE && ok[i * SIDE + j]) { seed = i * SIDE + j; break; }
  }
  if (seed < 0) return { radius: 0, extent: 0 };
  const patch = new Uint8Array(SIDE * SIDE), q = [seed];
  patch[seed] = 1;
  let extent = 0;
  while (q.length) {
    const c = q.pop(), i = Math.floor(c / SIDE), j = c % SIDE;
    extent = Math.max(extent, Math.hypot(i - N, j - N));
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= SIDE || nj >= SIDE) continue;
      const k = ni * SIDE + nj;
      if (ok[k] && !patch[k]) { patch[k] = 1; q.push(k); }
    }
  }
  let best = 0;
  for (let c = 0; c < patch.length; c++) {
    if (!patch[c]) continue;
    const i = Math.floor(c / SIDE), j = c % SIDE;
    let r = N;
    for (const [di, dj, dd] of RING) {
      if (dd >= r) break;
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= SIDE || nj >= SIDE) continue;
      if (!ok[ni * SIDE + nj]) { r = dd; break; }
    }
    if (r > best) best = r;
  }
  return { radius: best * GRID_S, extent: extent * GRID_S };
}

/** The aim radius (degrees) of every camera move on a solve() path. */
export function aims(world, path) {
  const sts = statesAlong(world, path);
  const out = [];
  for (let i = 0; i < path.length; i++) {
    if (path[i].type !== 'view') continue;
    let k = i + 1;
    while (k < path.length && path[k].type !== 'view') k++;
    out.push(aimPatch(world, sts[i], path[i].view, k < path.length ? sts[k] : null).radius);
  }
  return out;
}

/**
 * The fewest camera moves a person can really pull off: solve(), then set aside any move whose patch
 * is narrower than minAim degrees (round that state) and solve again, until every move has room.
 * `skip(b, d, h, view)` can rule out more moves (the level checks rule out the view from above).
 */
export function solveAimable(world, { minAim = 1, maxRounds = 80, skip: extra = null } = {}) {
  const banned = [];
  const skip = (b, d, h, V) => (extra && extra(b, d, h, V)) || banned.some((x) => x.b === b && x.d === d && x.h === h && viewAngle(V, x.V) <= x.r);
  let res = null;
  for (let round = 0; round < maxRounds; round++) {
    res = solve(world, { skip: banned.length || extra ? skip : null });
    if (!res.solved) return { ...res, aims: [], setAside: banned.length };
    const sts = statesAlong(world, res.path);
    const radii = [];
    let bad = null;
    for (let i = 0; i < res.path.length && !bad; i++) {
      if (res.path[i].type !== 'view') continue;
      let k = i + 1;
      while (k < res.path.length && res.path[k].type !== 'view') k++;
      const p = aimPatch(world, sts[i], res.path[i].view, k < res.path.length ? sts[k] : null);
      if (p.radius < minAim) bad = { ...sts[i], V: res.path[i].view, r: (Math.max(p.extent, 1) + 0.5) * D };
      radii.push(p.radius);
    }
    if (!bad) return { ...res, aims: radii, setAside: banned.length };
    banned.push(bad);
  }
  return { ...res, solved: false, aims: [], setAside: banned.length, gaveUp: true };
}

/** Every checkpoint the ball passes while the camera stays where the level starts it. */
export function stillRoll(world) {
  const R = rulesFor(world, world.startView);
  let st = { b: world.start.block, d: world.start.dir, h: 0 };
  const out = [];
  const seen = new Set();
  for (let n = 0; n < 400; n++) {
    const key = (st.b * 4 + st.d) * 2 + st.h;
    if (seen.has(key)) break;
    seen.add(key);
    out.push(st);
    const r = step(world, R, st);
    if (r.won || r.lost) break;
    st = r.st;
  }
  return out;
}

/**
 * A brute-force look for one-move solutions, independent of the solver's guesses: every view on a
 * grid (stepDeg apart, eye level to straight down), set once at any checkpoint of the unmoved roll.
 * Returns the views that win, each with the checkpoint it is set at.
 */
export function oneMoveGrid(world, stepDeg = 2) {
  const cps = stillRoll(world);
  const wins = [];
  for (let p = 0; p <= 90 + 1e-9; p += stepDeg) {
    const yaws = p >= 90 - 1e-9 ? [0] : Array.from({ length: Math.round(360 / stepDeg) }, (_, k) => -180 + k * stepDeg);
    for (const y of yaws) {
      const V = makeView(y * D, p * D);
      for (let k = 0; k < cps.length; k++) {
        if (reaches(world, cps[k], V, null)) { wins.push({ yaw: y, pitch: p, at: k }); break; }
      }
    }
  }
  return wins;
}
