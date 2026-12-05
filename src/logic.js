// Houdini Bowling: the rules of the stage. Pure JS, no rendering; runs in the browser and in Node.
//
// The stage is a set of unit blocks on an integer grid (y is up). The camera is orthographic and
// isometric and sits in one of four corners (VIEWS). Along its line of sight (sx, 1, sz) the
// points p and p + k*(sx, 1, sz) land on the same pixel, so two ledges far apart can look joined.
//
//   Solid ground always holds. Where the lane runs out, a ledge that LOOKS joined to it from the
//   current view is joined (an "illusion bridge"). Otherwise the ball drops straight down, and
//   into the void if nothing is below.
//
// Visibility is exact: on the isometric triangle lattice every block covers six screen triangles
// (top face, +x face, +z face). Painting blocks back to front leaves the face that is really
// visible in each triangle, which is what the bridge rule reads.

export const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // +x, +z, -x, -z
export const DIR_NAMES = ['+x', '+z', '-x', '-z'];
export function dirIndex(name) {
  const i = DIR_NAMES.indexOf(name);
  if (i < 0) throw new Error(`Unknown direction "${name}"`);
  return i;
}

/** Camera corner of each view. The camera looks along -(sx, 1, sz). */
export const VIEWS = [
  { sx: 1, sz: 1 },
  { sx: -1, sz: 1 },
  { sx: -1, sz: -1 },
  { sx: 1, sz: -1 },
];
export const rotDist = (a, b) => { const d = (((b - a) % 4) + 4) % 4; return d === 3 ? 1 : d; };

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

// Bumper kinds: 'a' is the diagonal x = z (turns +x into +z), 'b' is x + z = 1 (turns +x into -z).
export function bumperTurn(kind, d) {
  const [dx, dz] = DIRS[d];
  const [nx, nz] = kind === 'a' ? [dz, dx] : [-dz, -dx];
  return DIRS.findIndex(([x, z]) => x === nx && z === nz);
}
export function bumperKind(fromDir, toDir) {
  for (const k of ['a', 'b']) if (bumperTurn(k, dirIndex(fromDir)) === dirIndex(toDir)) return k;
  throw new Error(`A bumper cannot turn ${fromDir} into ${toDir}`);
}

export class World {
  /** @param {object} level  data made by levels.js: blocks, start, pins, bumpers, hats, view */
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
    const used = new Set();
    const tile = (pos, what) => {
      const i = this.at(...pos);
      if (i < 0) throw new Error(`${level.name}: ${what} at ${pos} has no block under it`);
      if (!this.freeTop(i)) throw new Error(`${level.name}: ${what} at ${pos} is covered`);
      if (used.has(i)) throw new Error(`${level.name}: two things on the tile at ${pos}`);
      used.add(i);
      return i;
    };
    this.start = { block: tile(level.start.pos, 'start'), dir: dirIndex(level.start.dir) };
    this.decks = level.pins.map((p) => ({ block: tile(p.pos, 'pins'), count: p.count, face: p.face ?? level.start.dir }));
    this.deckAt = new Map(this.decks.map((d, i) => [d.block, i]));
    this.bumperAt = new Map((level.bumpers || []).map((b) => [tile(b.pos, 'bumper'), b.kind]));
    this.hatAt = new Map();
    this.hats = level.hats || [];
    for (const [a, b] of this.hats) {
      const ia = tile(a, 'hat'), ib = tile(b, 'hat');
      this.hatAt.set(ia, ib);
      this.hatAt.set(ib, ia);
    }
    this.totalPins = this.decks.reduce((s, d) => s + d.count, 0);
    this.fullMask = (1 << this.decks.length) - 1;
    this._vis = [];
  }

  at(x, y, z) { const i = this.index.get(cellKey(x, y, z)); return i === undefined ? -1 : i; }
  has(x, y, z) { return this.index.has(cellKey(x, y, z)); }
  freeTop(i) { const b = this.blocks[i]; return !this.has(b.x, b.y + 1, b.z); }

  /** Map from screen triangle to the visible face, as (block index * 4 + face), for view v. */
  visibility(v) {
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

  /** The block that looks joined to block i's edge in direction d from view v, or -1. */
  bridgeTarget(i, d, v) {
    const b = this.blocks[i];
    const [x, y, z] = canonCell(v, b.x, b.y, b.z);
    const [dx, dz] = canonDir(v, ...DIRS[d]);
    const a0 = x - y - 1, b0 = z - y - 1; // the top face's lattice cell
    let cur, next;
    if (dx === 1) { cur = tri(a0, b0, 0); next = tri(a0 + 1, b0, 1); }
    else if (dx === -1) { cur = tri(a0, b0, 1); next = tri(a0 - 1, b0, 0); }
    else if (dz === 1) { cur = tri(a0, b0, 1); next = tri(a0, b0 + 1, 0); }
    else { cur = tri(a0, b0, 0); next = tri(a0, b0 - 1, 1); }
    const vis = this.visibility(v);
    const c = vis.get(cur), n = vis.get(next);
    if (c === undefined || n === undefined) return -1;
    if (c !== i * 4 + FACE_TOP) return -1; // our own edge must be in sight
    if ((n & 3) !== FACE_TOP || n >> 2 === i) return -1;
    return n >> 2;
  }

  /**
   * What happens when the ball, on block i moving in direction d, reaches the tile edge
   * while the camera is in view v.
   * @returns {{kind:'roll'|'bridge'|'drop', to:number} | {kind:'wall'|'fall'}}
   */
  decide(i, d, v) {
    const b = this.blocks[i];
    const [dx, dz] = DIRS[d];
    const nx = b.x + dx, nz = b.z + dz;
    if (this.has(nx, b.y + 1, nz)) return { kind: 'wall' };
    const floor = this.at(nx, b.y, nz);
    if (floor >= 0) return { kind: 'roll', to: floor };
    const t = this.bridgeTarget(i, d, v);
    if (t >= 0) return { kind: 'bridge', to: t };
    for (let y = b.y - 1; y >= this.minY; y--) {
      const below = this.at(nx, y, nz);
      if (below >= 0) return { kind: 'drop', to: below };
    }
    return { kind: 'fall' };
  }

  /**
   * The ball reaches the middle of block i moving in direction d; mask holds the pin decks
   * already knocked down. Applies pins, bumpers and top hats.
   */
  arrive(i, d, mask) {
    const events = [];
    let pos = i, dir = d, m = mask;
    const deck = this.deckAt.get(i);
    if (deck !== undefined && !(m & (1 << deck))) { m |= 1 << deck; events.push({ type: 'pins', deck }); }
    const kind = this.bumperAt.get(i);
    if (kind) { dir = bumperTurn(kind, d); events.push({ type: 'turn', from: d, to: dir }); }
    const partner = this.hatAt.get(i);
    if (partner !== undefined) { pos = partner; events.push({ type: 'hat', from: i, to: partner }); }
    return { pos, dir, mask: m, events };
  }

  /** Every illusion bridge that exists in view v, once per joined pair. */
  bridges(v) {
    const out = [], seen = new Set();
    for (const b of this.blocks) {
      if (!this.freeTop(b.i)) continue;
      for (let d = 0; d < 4; d++) {
        const [dx, dz] = DIRS[d];
        if (this.has(b.x + dx, b.y + 1, b.z + dz) || this.has(b.x + dx, b.y, b.z + dz)) continue;
        const t = this.bridgeTarget(b.i, d, v);
        if (t < 0) continue;
        const k = b.i < t ? `${b.i}:${t}` : `${t}:${b.i}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ from: b.i, to: t, dir: d });
      }
    }
    return out;
  }
}

/**
 * Search every way one throw can go, turning the stage at any tile edge (the game freezes time
 * while the stage turns). Cost is the number of quarter turns.
 * @returns {{strike:boolean, rotations:number, path:Array, masks:Map<number,number>, states:number}}
 */
export function solve(world, { fixedView = null, startView = world.level.view } = {}) {
  const full = world.fullMask, M = full + 1;
  const enc = (b, d, v, m) => ((b * 4 + d) * 4 + v) * M + m;
  const dist = new Map(), parent = new Map(), masks = new Map();
  const buckets = [];
  const push = (s, c) => { (buckets[c] ||= []).push(s); };
  const s0 = enc(world.start.block, world.start.dir, startView, 0);
  dist.set(s0, 0);
  push(s0, 0);
  let goal = -1;
  for (let c = 0; c < buckets.length && goal < 0; c++) {
    const q = buckets[c];
    if (!q) continue;
    for (let qi = 0; qi < q.length; qi++) {
      const s = q[qi];
      if (dist.get(s) !== c) continue;
      const m = s % M, rest = (s - m) / M, v = rest % 4, d = ((rest - v) / 4) % 4, b = (rest - v - d * 4) / 16;
      if (!masks.has(m) || masks.get(m) > c) masks.set(m, c);
      if (m === full) { goal = s; break; }
      for (let nv = 0; nv < 4; nv++) {
        if (fixedView !== null && nv !== fixedView) continue;
        const res = world.decide(b, d, nv);
        if (res.kind === 'wall' || res.kind === 'fall') continue;
        const arr = world.arrive(res.to, d, m);
        const ns = enc(arr.pos, arr.dir, nv, arr.mask);
        const nc = c + rotDist(v, nv);
        if (!dist.has(ns) || dist.get(ns) > nc) {
          dist.set(ns, nc);
          parent.set(ns, { prev: s, view: nv, kind: res.kind, to: res.to, dir: d, events: arr.events });
          push(ns, nc);
        }
      }
    }
  }
  const path = [];
  for (let s = goal; s >= 0 && parent.has(s); s = parent.get(s).prev) path.unshift(parent.get(s));
  return { strike: goal >= 0, rotations: goal >= 0 ? dist.get(goal) : Infinity, path, masks, states: dist.size };
}

/** Fewest throws that clear every deck (1 = strike, 2 = spare), or Infinity. */
export function minThrows(world) {
  const { masks } = solve(world);
  const list = [...masks.keys()];
  if (masks.has(world.fullMask)) return 1;
  for (const a of list) for (const b of list) if ((a | b) === world.fullMask) return 2;
  let reach = new Set([0]);
  for (let n = 1; n <= world.decks.length; n++) {
    const next = new Set();
    for (const r of reach) for (const m of list) next.add(r | m);
    if (next.has(world.fullMask)) return n;
    reach = next;
  }
  return Infinity;
}
