// Houdini Bowling: the rules. Pure JS, no rendering; runs in the browser and in Node.
//
// The world is a set of unit blocks on an integer grid (y is up). The camera is orthographic. It
// sits in one of four corners (views 0-3, an isometric view along (sx, 1, sz)), or it is tilted up
// to look straight down (views 4-7; v & 3 is the corner the picture is turned toward). Along the line
// of sight, p and p + k*(sx, 1, sz) (or p + k*(0, 1, 0) from above) land on the same pixel, so
// platforms far apart can look connected.
//
// What you see is what you get, but only while the ball is on the ground:
//   - Solid ground holds, and a real wall bounces the ball back.
//   - Where a platform ends, a top face that looks joined to it is joined (a bridge), and a block
//     that looks like it stands at the edge is a wall (the ball bounces back). Otherwise the ball
//     drops straight down, or falls into the void.
//   - If a nearer platform covers the spot the ball sits on, the ball is on that platform (a lift).
//     This happens while the ball rolls and when the view changes, even before the ball is rolled.
//
// Visibility is exact. In a corner view, on the isometric triangle lattice every block covers six
// screen triangles (top face, +x face, +z face); painting blocks back to front leaves the face that
// is really visible in each triangle. From straight above, each column shows the top of its highest
// block and side faces are edge-on, so there are no fake walls up there, only bridges and lifts.

export const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // +x, +z, -x, -z
export const DIR_NAMES = ['+x', '+z', '-x', '-z'];
export function dirIndex(name) {
  const i = DIR_NAMES.indexOf(name);
  if (i < 0) throw new Error(`Unknown direction "${name}"`);
  return i;
}

/** Camera corner of each view (v & 3). In a corner view the camera looks along -(sx, 1, sz). */
export const VIEWS = [
  { sx: 1, sz: 1 },
  { sx: -1, sz: 1 },
  { sx: -1, sz: -1 },
  { sx: 1, sz: -1 },
];
export const VIEW_COUNT = 8;
/** Views 4-7 look straight down. */
export const TOP = 4;
export const isTop = (v) => v >= TOP;
export const rotDist = (a, b) => { const d = (((b - a) % 4) + 4) % 4; return d === 3 ? 1 : d; };
/** Moves from view a to view b: quarter turns left/right plus tilts up/down. */
export const viewDist = (a, b) => rotDist(a & 3, b & 3) + Math.abs((a >> 2) - (b >> 2));

// Rotate a cell (or a direction) so that view v becomes the canonical view (1, 1, 1).
function canonCell(v, x, y, z) {
  switch (v & 3) {
    case 0: return [x, y, z];
    case 1: return [z, y, -x - 1];
    case 2: return [-x - 1, y, -z - 1];
    default: return [-z - 1, y, x];
  }
}
function canonDir(v, dx, dz) {
  switch (v & 3) {
    case 0: return [dx, dz];
    case 1: return [dz, -dx];
    case 2: return [-dx, -dz];
    default: return [-dz, dx];
  }
}

export const FACE_TOP = 0, FACE_X = 1, FACE_Z = 2;
// Triangle L(a,b) = {(a,b),(a+1,b),(a+1,b+1)} is t=0, U(a,b) = {(a,b),(a,b+1),(a+1,b+1)} is t=1,
// in lattice coordinates (a, b) = (x - y, z - y) of the canonical view.
const tri = (a, b, t) => ((a + 4096) * 8192 + (b + 4096)) * 2 + t;
const cellKey = (x, y, z) => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);
const colKey = (x, z) => (x + 512) * 1024 + (z + 512);

export class World {
  /** @param {object} level  data made by levels.js: blocks, start {pos, dir}, pin, view */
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
    this._vis = [];
  }

  at(x, y, z) { const i = this.index.get(cellKey(x, y, z)); return i === undefined ? -1 : i; }
  has(x, y, z) { return this.index.has(cellKey(x, y, z)); }
  freeTop(i) { const b = this.blocks[i]; return !this.has(b.x, b.y + 1, b.z); }

  /** The highest block in column (x, z), or -1: all that a camera looking straight down sees there. */
  topAt(x, z) {
    if (!this._tops) {
      this._tops = new Map();
      for (const b of this.blocks) {
        const k = colKey(b.x, b.z), j = this._tops.get(k);
        if (j === undefined || this.blocks[j].y < b.y) this._tops.set(k, b.i);
      }
    }
    const j = this._tops.get(colKey(x, z));
    return j === undefined ? -1 : j;
  }

  /** Map from screen triangle to the visible face, as (block index * 4 + face), for corner view v. */
  visibility(v) {
    v &= 3;
    if (this._vis[v]) return this._vis[v];
    const items = this.blocks.map((b) => {
      const [x, y, z] = canonCell(v, b.x, b.y, b.z);
      return { i: b.i, c: x - y, d: z - y, s: x + y + z };
    });
    items.sort((p, q) => p.s - q.s); // back to front; equal sums never overlap on screen
    const map = new Map();
    for (const { i, c, d } of items) {
      const top = i * 4 + FACE_TOP, fx = i * 4 + FACE_X, fz = i * 4 + FACE_Z;
      map.set(tri(c - 1, d - 1, 0), top);
      map.set(tri(c - 1, d - 1, 1), top);
      map.set(tri(c, d - 1, 1), fx);
      map.set(tri(c, d, 0), fx);
      map.set(tri(c - 1, d, 0), fz);
      map.set(tri(c, d, 1), fz);
    }
    return (this._vis[v] = map);
  }

  /**
   * The screen triangles that matter for a ball on block i moving in direction d in view v: the
   * rear and front halves of the top face (split at the middle of the tile), and the triangle just
   * past the front edge.
   */
  tris(i, d, v) {
    const b = this.blocks[i];
    const [x, y, z] = canonCell(v, b.x, b.y, b.z);
    const [dx, dz] = canonDir(v, ...DIRS[d]);
    const a0 = x - y - 1, b0 = z - y - 1; // the top face's lattice cell
    const f = dx === 1 || dz === -1 ? 0 : 1;
    let next;
    if (dx === 1) next = tri(a0 + 1, b0, 1);
    else if (dx === -1) next = tri(a0 - 1, b0, 0);
    else if (dz === 1) next = tri(a0, b0 + 1, 0);
    else next = tri(a0, b0 - 1, 1);
    // moving away from the camera, a face standing past the edge faces the ball like a wall
    const away = dx === -1 || dz === -1;
    return { rear: tri(a0, b0, 1 - f), front: tri(a0, b0, f), next, away, wallFace: dx !== 0 ? FACE_X : FACE_Z };
  }

  /**
   * The ball sits on block i, in the rear (half = 0) or front (half = 1) of the tile. If a nearer
   * top face covers that spot in view v, returns that block (the ball is now on it); otherwise -1.
   */
  liftTarget(i, d, half, v) {
    if (isTop(v)) {
      // from above, a block anywhere over the ball's column hides it, so the ball is on the highest one
      const b = this.blocks[i], j = this.topAt(b.x, b.z);
      return j === i ? -1 : j;
    }
    const t = this.tris(i, d, v);
    const o = this.visibility(v).get(half ? t.front : t.rear);
    if (o === undefined || (o & 3) !== FACE_TOP) return -1;
    const j = o >> 2;
    return j === i ? -1 : j;
  }

  /** What the camera shows just past the front edge of block i (moving in d) in view v. */
  edgeLook(i, d, v) {
    if (isTop(v)) {
      // from above, heights vanish: the next column looks like floor if anything at all is in it
      const b = this.blocks[i];
      if (this.topAt(b.x, b.z) !== i) return { kind: 'hidden' };
      const [dx, dz] = DIRS[d];
      const j = this.topAt(b.x + dx, b.z + dz);
      return j < 0 ? { kind: 'open' } : { kind: 'bridge', to: j };
    }
    const t = this.tris(i, d, v);
    const vis = this.visibility(v);
    if (vis.get(t.front) !== i * 4 + FACE_TOP) return { kind: 'hidden' }; // our own edge must be in sight
    const n = vis.get(t.next);
    if (n === undefined) return { kind: 'open' };
    const j = n >> 2, face = n & 3;
    if (j === i) return { kind: 'open' };
    if (face === FACE_TOP) return { kind: 'bridge', to: j };
    if (t.away && face === t.wallFace) return { kind: 'wall', virtual: true, by: j };
    return { kind: 'open' };
  }

  /**
   * What happens when the ball, on block i moving in direction d, reaches the front edge of its
   * tile while the camera is in view v.
   * @returns {{kind:'roll'|'bridge'|'drop', to:number} | {kind:'wall', virtual:boolean, by?:number} | {kind:'fall'}}
   */
  decide(i, d, v) {
    const b = this.blocks[i];
    const [dx, dz] = DIRS[d];
    const nx = b.x + dx, nz = b.z + dz;
    if (this.has(nx, b.y + 1, nz)) return { kind: 'wall', virtual: false, by: this.at(nx, b.y + 1, nz) };
    const floor = this.at(nx, b.y, nz);
    if (floor >= 0) return { kind: 'roll', to: floor };
    const look = this.edgeLook(i, d, v);
    if (look.kind === 'bridge' || look.kind === 'wall') return look;
    for (let y = b.y - 1; y >= this.minY; y--) {
      const below = this.at(nx, y, nz);
      if (below >= 0) return { kind: 'drop', to: below };
    }
    return { kind: 'fall' };
  }

  /** Every illusion that exists in view v: bridges, virtual walls and lifts (for drawing and tests). */
  illusions(v) {
    const out = [];
    for (const b of this.blocks) {
      if (!this.freeTop(b.i)) continue;
      for (let d = 0; d < 4; d++) {
        const [dx, dz] = DIRS[d];
        if (!this.has(b.x + dx, b.y + 1, b.z + dz) && !this.has(b.x + dx, b.y, b.z + dz)) {
          const look = this.edgeLook(b.i, d, v);
          if (look.kind === 'bridge') out.push({ kind: 'bridge', from: b.i, to: look.to, dir: d });
          if (look.kind === 'wall') out.push({ kind: 'wall', from: b.i, by: look.by, dir: d });
        }
      }
      const j = this.liftTarget(b.i, 0, 0, v), k = this.liftTarget(b.i, 0, 1, v);
      if (j >= 0) out.push({ kind: 'lift', from: b.i, to: j });
      if (k >= 0 && k !== j) out.push({ kind: 'lift', from: b.i, to: k });
    }
    return out;
  }
}

/**
 * Searches every way one roll can go. The player may turn the view at any moment (time stands still
 * while the view turns); a turn only matters through what it does to the next checkpoint, so the
 * search turns at checkpoints: when the ball is in the rear half of a tile, in the front half, or
 * at rest before the roll. Cost is the number of moves: quarter turns and tilts.
 *
 * State: block, direction, half (0 rear, 1 front), view (0-7).
 * Actions on the returned path: {type:'view', view, lift} turns the view (lift: block or -1),
 * {type:'mid', lift} rolls into the front half, {type:'edge', kind, to, lift} crosses the edge.
 * Options: `views` limits the views the player may use (fixedView: just one), startView.
 */
export function solve(world, { fixedView = null, views = null, startView = world.level.view } = {}) {
  const allowed = views ? new Set(views) : fixedView !== null ? new Set([fixedView]) : null;
  const enc = (b, d, h, v) => ((b * 4 + d) * 2 + h) * 8 + v;
  const dec = (s) => ({ v: s & 7, h: (s >> 3) & 1, d: (s >> 4) & 3, b: s >> 6 });
  const WON = -1; // one terminal state: the ball has reached the pin
  const dist = new Map(), parent = new Map();
  const buckets = [];
  const push = (s, c) => { (buckets[c] ||= []).push(s); };
  const relax = (s, ns, nc, action) => {
    if (dist.has(ns) && dist.get(ns) <= nc) return;
    dist.set(ns, nc);
    parent.set(ns, { prev: s, action });
    push(ns, nc);
  };
  const s0 = enc(world.start.block, world.start.dir, 0, startView);
  dist.set(s0, 0);
  push(s0, 0);
  let goal = null;
  for (let c = 0; c < buckets.length && goal === null; c++) {
    const q = buckets[c];
    if (!q) continue;
    for (let qi = 0; qi < q.length; qi++) {
      const s = q[qi];
      if (dist.get(s) !== c) continue;
      if (s === WON) { goal = s; break; }
      const { b, d, h, v } = dec(s);
      // turn or tilt the view (costs moves); a nearer platform may pick the ball up
      for (let nv = 0; nv < VIEW_COUNT; nv++) {
        if (nv === v || (allowed && !allowed.has(nv))) continue;
        const j = world.liftTarget(b, d, h, nv);
        const nb = j >= 0 ? j : b;
        relax(s, nb === world.goal ? WON : enc(nb, d, h, nv), c + viewDist(v, nv), { type: 'view', view: nv, lift: j });
      }
      // let time run to the next checkpoint (free)
      if (h === 0) {
        const j = world.liftTarget(b, d, 1, v);
        const nb = j >= 0 ? j : b;
        relax(s, nb === world.goal ? WON : enc(nb, d, 1, v), c, { type: 'mid', lift: j });
        continue;
      }
      const res = world.decide(b, d, v);
      if (res.kind === 'fall') continue;
      if (res.kind === 'wall') {
        relax(s, enc(b, (d + 2) % 4, 0, v), c, { type: 'edge', kind: 'wall', virtual: res.virtual, lift: -1 });
        continue;
      }
      const j = res.to === world.goal ? -1 : world.liftTarget(res.to, d, 0, v);
      const nb = j >= 0 ? j : res.to;
      relax(s, res.to === world.goal || nb === world.goal ? WON : enc(nb, d, 0, v), c, { type: 'edge', kind: res.kind, to: res.to, lift: j });
    }
  }
  const path = [];
  for (let s = goal; s !== null && parent.has(s); s = parent.get(s).prev) path.unshift(parent.get(s).action);
  return { solved: goal !== null, turns: goal !== null ? dist.get(goal) : Infinity, path, states: dist.size };
}
