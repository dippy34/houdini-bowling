// Houdini Bowling: the rules. Pure JS, no rendering; runs in the browser and in Node.
//
// The world is a set of unit blocks on an integer grid (y is up). The camera is orthographic and
// free: it turns all the way round and tilts anywhere from eye level (pitch 0) to straight down
// (pitch 90°). A view is the unit vector from the world toward the camera. Along it, a point p and
// p + k*view land on the same spot of the screen, so platforms far apart can look connected.
//
// What you see is what you get, but only while the ball is on the ground:
//   - Solid ground holds, and a real wall bounces the ball back.
//   - Where a platform ends, a top face that looks joined to it is joined (a bridge), and a block
//     that looks like it stands at the edge is a wall (the ball bounces back). Otherwise the ball
//     drops straight down, or falls into the void.
//   - If a nearer platform covers the spot the ball sits on, the ball is on that platform (a lift).
//     This happens while the ball rolls and whenever the camera stops moving, even before a roll.
//
// "Looks joined" is measured on screen: the two edges must be less than ALIGN tile widths apart,
// and both faces must be in sight right there (nothing nearer may cover them). A face also has to
// show some depth: one seen almost edge-on (thinner on screen than ALIGN) can't be read, so from
// less than about 12° above the horizon no top counts, and near straight down no wall does. Nothing
// snaps: the rules read the view exactly where the player leaves the camera.

export const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // +x, +z, -x, -z
export const DIR_NAMES = ['+x', '+z', '-x', '-z'];
export function dirIndex(name) {
  const i = DIR_NAMES.indexOf(name);
  if (i < 0) throw new Error(`Unknown direction "${name}"`);
  return i;
}

/** The four isometric corners, (sx, 1, sz): levels start at one, and the level toolkit uses them. */
export const VIEWS = [
  { sx: 1, sz: 1 },
  { sx: -1, sz: 1 },
  { sx: -1, sz: -1 },
  { sx: 1, sz: -1 },
];
export const ISO_PITCH = Math.asin(1 / Math.sqrt(3));
export const TOP_PITCH = Math.PI / 2;
export const MIN_PITCH = 0;
/** How close two edges must be on screen, in tile widths, to look joined. */
export const ALIGN = 0.2;
const ALIGN2 = ALIGN * ALIGN;
/** How much depth a face must show on screen (per tile of its size) before it counts as seen. */
export const FACE = ALIGN;
const PEEK = 0.12; // how far past an edge the rules look to see what is there
const RAISE = 0.01; // sample points sit this far off a face, so the face itself never hides them

/** A view from the camera's yaw and pitch (radians). */
export function makeView(yaw, pitch) {
  const p = Math.max(MIN_PITCH, Math.min(TOP_PITCH, pitch));
  const c = Math.cos(p);
  return { yaw, pitch: p, x: Math.cos(yaw) * c, y: Math.sin(p), z: Math.sin(yaw) * c };
}
/** A view looking along a direction (pointing toward the camera, y >= 0). */
export function viewAlong(x, y, z, yawIfVertical = 0) {
  const l = Math.hypot(x, y, z);
  x /= l; y /= l; z /= l;
  const h = Math.hypot(x, z);
  return { yaw: h < 1e-9 ? yawIfVertical : Math.atan2(z, x), pitch: Math.atan2(y, h), x, y, z };
}
export const cornerYaw = (v) => Math.atan2(VIEWS[v].sz, VIEWS[v].sx);
export const cornerView = (v) => makeView(cornerYaw(v), ISO_PITCH);
/** The angle between two views, in radians. */
export const viewAngle = (a, b) => Math.acos(Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z)));
export const isTopView = (v) => v.y > 1 - 1e-9;

const cellKey = (x, y, z) => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);

export class World {
  /** @param {object} level  data made by levels.js: blocks, start {pos, dir}, pin, view (a corner) */
  constructor(level) {
    this.level = level;
    this.blocks = level.blocks.map(([x, y, z], i) => ({ x, y, z, i }));
    this.index = new Map();
    for (const b of this.blocks) {
      const k = cellKey(b.x, b.y, b.z);
      if (this.index.has(k)) throw new Error(`${level.name}: two blocks at ${b.x},${b.y},${b.z}`);
      this.index.set(k, b.i);
    }
    this.minY = Math.min(...this.blocks.map((b) => b.y));
    const tile = (pos, what) => {
      const i = this.at(...pos);
      if (i < 0) throw new Error(`${level.name}: the ${what} at ${pos} has no block under it`);
      if (!this.freeTop(i)) throw new Error(`${level.name}: the ${what} at ${pos} is covered`);
      return i;
    };
    this.start = { block: tile(level.start.pos, 'start'), dir: dirIndex(level.start.dir) };
    this.goal = level.pin ? tile(level.pin, 'pin') : -1;
    if (this.goal === this.start.block) throw new Error(`${level.name}: the pin is on the start tile`);
    this.startView = cornerView(level.view || 0);
  }

  at(x, y, z) { const i = this.index.get(cellKey(x, y, z)); return i === undefined ? -1 : i; }
  has(x, y, z) { return this.index.has(cellKey(x, y, z)); }
  freeTop(i) { const b = this.blocks[i]; return !this.has(b.x, b.y + 1, b.z); }

  /** True if no block stands between point (px, py, pz) and the camera of view V. */
  clear(px, py, pz, V) {
    const o = [px, py, pz], dv = [V.x, V.y, V.z];
    outer: for (const b of this.blocks) {
      let lo = 1e-7, hi = Infinity;
      const m = [b.x, b.y, b.z];
      for (let k = 0; k < 3; k++) {
        if (Math.abs(dv[k]) < 1e-12) {
          if (o[k] <= m[k] || o[k] >= m[k] + 1) continue outer; // parallel to this slab and outside it
          continue;
        }
        let t1 = (m[k] - o[k]) / dv[k], t2 = (m[k] + 1 - o[k]) / dv[k];
        if (t1 > t2) [t1, t2] = [t2, t1];
        if (t1 > lo) lo = t1;
        if (t2 < hi) hi = t2;
        if (lo >= hi - 1e-9) continue outer;
      }
      return false;
    }
    return true;
  }

  /**
   * The ball sits on block i, in the rear (half = 0) or front (half = 1) of the tile, moving in d.
   * If a nearer platform's top covers that spot in view V (the same spot of its own top lines up
   * with it on screen, and nothing covers that), returns that block: the ball is on it now.
   * Otherwise -1.
   */
  liftTarget(i, d, half, V) {
    if (V.y < FACE) return -1; // tops seen nearly edge-on can't be read
    const a = this.blocks[i];
    const [dx, dz] = DIRS[d];
    const s = half ? 0.25 : -0.25;
    const px = a.x + 0.5 + dx * s, py = a.y + 1, pz = a.z + 0.5 + dz * s;
    let best = -1, near = 0;
    for (const b of this.blocks) {
      if (b.y <= a.y || !this.freeTop(b.i)) continue;
      const ex = b.x - a.x, ey = b.y - a.y, ez = b.z - a.z;
      const t = ex * V.x + ey * V.y + ez * V.z; // how much nearer the camera b is
      if (t <= 0 || ex * ex + ey * ey + ez * ez - t * t > ALIGN2) continue;
      if (t <= near || !this.clear(px + ex, py + ey + RAISE, pz + ez, V)) continue;
      near = t;
      best = b.i;
    }
    return best;
  }

  /** What the camera shows just past the front edge of block i (moving in d) in view V. */
  edgeLook(i, d, V) {
    const a = this.blocks[i];
    const [dx, dz] = DIRS[d];
    const mx = a.x + 0.5 + dx * 0.5, my = a.y + 1, mz = a.z + 0.5 + dz * 0.5; // middle of the edge
    // our own edge must be in sight, on a top that shows enough depth to be read
    if (V.y < FACE || !this.clear(mx - dx * PEEK, my + RAISE, mz - dz * PEEK, V)) return { kind: 'hidden' };
    let best = null;
    const offset = (ex, ey, ez) => {
      const t = ex * V.x + ey * V.y + ez * V.z;
      return { t, off: ex * ex + ey * ey + ez * ez - t * t };
    };
    const better = (off, t) => !best || off < best.off - 1e-12 || (off <= best.off + 1e-12 && t > best.t);
    // a top face whose back edge lines up with this edge, in sight just past it: a bridge
    for (const b of this.blocks) {
      if (b.i === i || !this.freeTop(b.i)) continue;
      const ex = b.x + 0.5 - dx * 0.5 - mx, ey = b.y + 1 - my, ez = b.z + 0.5 - dz * 0.5 - mz;
      if (ex === 0 && ey === 0 && ez === 0) continue; // the tile right next to this one: real floor
      const { t, off } = offset(ex, ey, ez);
      if (off > ALIGN2 || !better(off, t)) continue;
      if (!this.clear(mx + ex + dx * PEEK, my + ey + RAISE, mz + ez + dz * PEEK, V)) continue;
      best = { kind: 'bridge', to: b.i, off, t };
    }
    // moving away from the camera, a face turned toward the ball can stand at the edge: a wall
    // (only if that face is turned far enough toward the camera to be seen)
    if (dx * V.x + dz * V.z <= -FACE) {
      for (const c of this.blocks) {
        if (this.has(c.x - dx, c.y, c.z - dz)) continue; // that face is inside a row of blocks
        const ex = c.x + 0.5 - dx * 0.5 - mx, ey = c.y - my, ez = c.z + 0.5 - dz * 0.5 - mz;
        if (ex === 0 && ey === 0 && ez === 0) continue; // a real wall
        const { t, off } = offset(ex, ey, ez);
        if (off > ALIGN2 || !better(off, t)) continue;
        if (!this.clear(mx + ex - dx * RAISE, my + ey + PEEK, mz + ez - dz * RAISE, V)) continue;
        best = { kind: 'wall', by: c.i, off, t };
      }
    }
    if (!best) return { kind: 'open' };
    return best.kind === 'bridge' ? { kind: 'bridge', to: best.to } : { kind: 'wall', virtual: true, by: best.by };
  }

  /**
   * What happens when the ball, on block i moving in direction d, reaches the front edge of its
   * tile while the camera is at view V.
   * @returns {{kind:'roll'|'bridge'|'drop', to:number} | {kind:'wall', virtual:boolean, by?:number} | {kind:'fall'}}
   */
  decide(i, d, V) {
    const b = this.blocks[i];
    const [dx, dz] = DIRS[d];
    const nx = b.x + dx, nz = b.z + dz;
    if (this.has(nx, b.y + 1, nz)) return { kind: 'wall', virtual: false, by: this.at(nx, b.y + 1, nz) };
    const floor = this.at(nx, b.y, nz);
    if (floor >= 0) return { kind: 'roll', to: floor };
    const look = this.edgeLook(i, d, V);
    if (look.kind === 'bridge' || look.kind === 'wall') return look;
    for (let y = b.y - 1; y >= this.minY; y--) {
      const below = this.at(nx, y, nz);
      if (below >= 0) return { kind: 'drop', to: below };
    }
    return { kind: 'fall' };
  }

  /** Every illusion that exists in view V: bridges, virtual walls and lifts (for tests). */
  illusions(V) {
    const out = [];
    for (const b of this.blocks) {
      if (!this.freeTop(b.i)) continue;
      for (let d = 0; d < 4; d++) {
        const [dx, dz] = DIRS[d];
        if (!this.has(b.x + dx, b.y + 1, b.z + dz) && !this.has(b.x + dx, b.y, b.z + dz)) {
          const look = this.edgeLook(b.i, d, V);
          if (look.kind === 'bridge') out.push({ kind: 'bridge', from: b.i, to: look.to, dir: d });
          if (look.kind === 'wall') out.push({ kind: 'wall', from: b.i, by: look.by, dir: d });
        }
      }
      const j = this.liftTarget(b.i, 0, 0, V), k = this.liftTarget(b.i, 0, 1, V);
      if (j >= 0) out.push({ kind: 'lift', from: b.i, to: j });
      if (k >= 0 && k !== j) out.push({ kind: 'lift', from: b.i, to: k });
    }
    return out;
  }

  /**
   * The views worth trying, for the solver. An illusion needs two things to line up, so for every
   * edge and every other face there is one direction to look along (with the camera above the
   * horizon); the same goes for a platform above the ball. Things stay lined up a little way round
   * that direction, so a few views on a ring round it are tried too (and, if it is too low, the
   * lowest view that still reads tops): sometimes only part of that patch works, because something
   * covers the rest. On top of those come a few views where little or nothing lines up. Every view
   * returned is checked to do what it was made for.
   *  views:   the list (a view off the exact line carries off: true)
   *  generic: indices of the views that can be tried anywhere
   *  edge:    (block * 4 + dir) -> indices of the views that make something happen at that edge
   *  lift:    block -> indices of the views in which a nearer platform picks the ball up from it
   */
  candidates() {
    if (this._cand) return this._cand;
    const views = [], index = new Map();
    const add = (V) => {
      const k = `${Math.round(V.x * 1e9)},${Math.round(V.y * 1e9)},${Math.round(V.z * 1e9)}`;
      let j = index.get(k);
      if (j === undefined) { j = views.length; views.push(V); index.set(k, j); }
      return j;
    };
    const lowest = Math.asin(FACE) + 1e-4;
    // a line of sight, the views on a ring round it (where the two ends stay within ALIGN), and the
    // lowest readable view at the same heading if the line itself is too low
    const around = (V, len) => {
      const out = [V];
      const r = Math.min(0.2, (0.7 * ALIGN) / Math.max(len, 1e-9));
      const ux = Math.abs(V.y) < 0.9 ? 0 : 1, uy = 1 - ux;
      let ax = uy * V.z, ay = -ux * V.z, az = ux * V.y - uy * V.x; // up x V
      const al = Math.hypot(ax, ay, az); ax /= al; ay /= al; az /= al;
      const bx = V.y * az - V.z * ay, by = V.z * ax - V.x * az, bz = V.x * ay - V.y * ax;
      for (let k = 0; k < 6; k++) {
        const c = Math.cos((k * Math.PI) / 3) * Math.tan(r), s = Math.sin((k * Math.PI) / 3) * Math.tan(r);
        const x = V.x + c * ax + s * bx, y = V.y + c * ay + s * by, z = V.z + c * az + s * bz;
        if (y > 0) out.push({ ...viewAlong(x, y, z, V.yaw), off: true });
      }
      if (V.pitch < lowest) out.push({ ...makeView(V.yaw, lowest), off: true });
      return out;
    };
    const generic = [add(this.startView)];
    for (let v = 0; v < 4; v++) generic.push(add(cornerView(v)), add(makeView(cornerYaw(v), TOP_PITCH)));
    for (let k = 0; k < 12; k++) for (const p of [0.3, 0.75, 1.2]) generic.push(add(makeView(0.21 + (k * Math.PI) / 6, p)));
    const edge = new Map(), lift = new Map();
    // views along a line between two points (and round it), with the camera above the horizon
    const along = (ex, ey, ez) => {
      const len = Math.hypot(ex, ey, ez);
      if (ey > 1e-9) return around(viewAlong(ex, ey, ez), len);
      if (ey < -1e-9) return around(viewAlong(-ex, -ey, -ez), len);
      return ex * ex + ez * ez > 1e-12 ? [...around(viewAlong(ex, 0, ez), len), ...around(viewAlong(-ex, 0, -ez), len)] : [];
    };
    for (const a of this.blocks) {
      if (!this.freeTop(a.i)) continue;
      const ls = new Set();
      for (const b of this.blocks) {
        if (b.y <= a.y || !this.freeTop(b.i)) continue;
        for (const V of along(b.x - a.x, b.y - a.y, b.z - a.z)) {
          for (let d = 0; d < 4; d++) {
            if (this.liftTarget(a.i, d, 0, V) >= 0 || this.liftTarget(a.i, d, 1, V) >= 0) { ls.add(add(V)); break; }
          }
        }
      }
      lift.set(a.i, [...ls]);
      for (let d = 0; d < 4; d++) {
        const [dx, dz] = DIRS[d];
        if (this.has(a.x + dx, a.y + 1, a.z + dz) || this.has(a.x + dx, a.y, a.z + dz)) continue;
        const mx = a.x + 0.5 + dx * 0.5, my = a.y + 1, mz = a.z + 0.5 + dz * 0.5;
        const es = new Set();
        const tryView = (V) => { const k = this.edgeLook(a.i, d, V).kind; if (k === 'bridge' || k === 'wall') es.add(add(V)); };
        for (const b of this.blocks) {
          if (b.i === a.i || !this.freeTop(b.i)) continue;
          for (const V of along(b.x + 0.5 - dx * 0.5 - mx, b.y + 1 - my, b.z + 0.5 - dz * 0.5 - mz)) tryView(V);
        }
        for (const c of this.blocks) {
          if (this.has(c.x - dx, c.y, c.z - dz)) continue;
          for (const V of along(c.x + 0.5 - dx * 0.5 - mx, c.y - my, c.z + 0.5 - dz * 0.5 - mz)) tryView(V);
        }
        edge.set(a.i * 4 + d, [...es]);
      }
    }
    return (this._cand = { views, generic, edge, lift });
  }
}

/**
 * Searches every way one roll can go. The player may move the camera at any moment (time stands
 * still while it moves); a view only matters through what it does at the next checkpoint, so the
 * search moves the camera at checkpoints: when the ball is in the rear half of a tile, in the front
 * half, or at rest before the roll. It tries the views that make something happen there, and a
 * few where nothing does (World.candidates). Cost: fewest camera moves, then the least turning.
 *
 * State: block, direction, half (0 rear, 1 front), view.
 * Actions on the returned path: {type:'view', view, lift} moves the camera (lift: block or -1),
 * {type:'mid', lift} rolls into the front half, {type:'edge', kind, to, lift} crosses the edge.
 * Options: fixed (never move the camera), startView, skip(b, d, h, view): true to leave out moving
 * the camera to that view when the ball is in that state (the level checks use it to set aside
 * moves that need impossibly precise aim).
 */
export function solve(world, { fixed = false, startView = world.startView, skip = null } = {}) {
  const cand = world.candidates();
  const views = [startView, ...cand.views];
  const shift = (list) => list.map((j) => j + 1);
  const generic = shift(cand.generic);
  const edgeViews = new Map([...cand.edge].map(([k, l]) => [k, shift(l)]));
  const liftViews = new Map([...cand.lift].map(([k, l]) => [k, shift(l)]));
  const nV = views.length;
  const enc = (b, d, h, v) => ((b * 4 + d) * 2 + h) * nV + v;
  const dec = (s) => { const v = s % nV, r = (s - v) / nV; return { v, h: r & 1, d: (r >> 1) & 3, b: r >> 3 }; };
  const liftCache = new Map(), decideCache = new Map();
  const lift = (b, d, h, v) => {
    const k = enc(b, d, h, v);
    let j = liftCache.get(k);
    if (j === undefined) { j = world.liftTarget(b, d, h, views[v]); liftCache.set(k, j); }
    return j;
  };
  const decide = (b, d, v) => {
    const k = enc(b, d, 0, v);
    let r = decideCache.get(k);
    if (r === undefined) { r = world.decide(b, d, views[v]); decideCache.set(k, r); }
    return r;
  };
  const MOVE = 100000; // one camera move outweighs any amount of turning (in hundredths of a degree)
  const OFF = 500;     // a view off the exact line of sight counts as 5° more turning: prefer the middle
  const angleCost = (a, b) => Math.round((viewAngle(views[a], views[b]) * 18000) / Math.PI) + (views[b].off ? OFF : 0);

  const WON = -1;
  const dist = new Map(), parent = new Map();
  const heap = [];
  const push = (c, s) => {
    heap.push([c, s]);
    for (let i = heap.length - 1; i > 0;) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  const relax = (s, ns, nc, action) => {
    if (dist.has(ns) && dist.get(ns) <= nc) return;
    dist.set(ns, nc);
    parent.set(ns, { prev: s, action });
    push(nc, ns);
  };
  const s0 = enc(world.start.block, world.start.dir, 0, 0);
  dist.set(s0, 0);
  push(0, s0);
  let goal = null;
  while (heap.length) {
    const [c, s] = pop();
    if (dist.get(s) !== c) continue;
    if (s === WON) { goal = s; break; }
    const { b, d, h, v } = dec(s);
    if (!fixed) {
      // move the camera; a nearer platform may pick the ball up
      const tried = new Set([v]);
      const options = [generic, liftViews.get(b) || []];
      if (h === 1) options.push(edgeViews.get(b * 4 + d) || []);
      for (const list of options) {
        for (const nv of list) {
          if (tried.has(nv)) continue;
          tried.add(nv);
          if (skip && skip(b, d, h, views[nv])) continue;
          const j = lift(b, d, h, nv);
          const nb = j >= 0 ? j : b;
          relax(s, nb === world.goal ? WON : enc(nb, d, h, nv), c + MOVE + angleCost(v, nv), { type: 'view', view: views[nv], lift: j });
        }
      }
    }
    // let time run to the next checkpoint (free)
    if (h === 0) {
      const j = lift(b, d, 1, v);
      const nb = j >= 0 ? j : b;
      relax(s, nb === world.goal ? WON : enc(nb, d, 1, v), c, { type: 'mid', lift: j });
      continue;
    }
    const res = decide(b, d, v);
    if (res.kind === 'fall') continue;
    if (res.kind === 'wall') {
      relax(s, enc(b, (d + 2) % 4, 0, v), c, { type: 'edge', kind: 'wall', virtual: res.virtual, lift: -1 });
      continue;
    }
    const j = res.to === world.goal ? -1 : lift(res.to, d, 0, v);
    const nb = j >= 0 ? j : res.to;
    relax(s, res.to === world.goal || nb === world.goal ? WON : enc(nb, d, 0, v), c, { type: 'edge', kind: res.kind, to: res.to, lift: j });
  }
  const path = [];
  for (let s = goal; s !== null && parent.has(s); s = parent.get(s).prev) path.unshift(parent.get(s).action);
  const cost = goal !== null ? dist.get(goal) : Infinity;
  return {
    solved: goal !== null,
    moves: goal !== null ? Math.floor(cost / MOVE) : Infinity,
    degrees: goal !== null ? (cost % MOVE) / 100 : Infinity,
    path,
    states: dist.size,
  };
}
