// A level's board and what is in the shade, with no rendering.
//
// The board is w tiles wide (x, left to right) and d tiles deep (z, from the far side at the top of the
// screen to the near side). Tile (x, z) covers [x, x+1] × [z, z+1]; tile index i = z·w + x.
//
// The cube stands on a tile's centre, so a tile is in the shade exactly when the line from its centre
// toward the sun hits something: that is what a shadow map draws, so the rule and the picture agree.
// Things that cast shade:
//   blocks    boxes on the ground, any footprint, height h. The cube can't enter them.
//   umbrellas a thin disc high on a pole. The cube can stand under one, but its shade lands to the side
//             of it unless the sun is high.
//   trees     a ball of leaves on a trunk. The cube can't enter the tree's tile.
//   the cooler (goal), a small box on the goal tile.
// Poles and trunks are thin and cast no shade, in the rules and in the picture.
import { SUN, sunAt } from './sun.js';

export const COOLER = { inset: 0.2, h: 0.45 };
export const UMBRELLA = { r: 0.62, h: 1.3, t: 0.08 };
export const TREE = { r: 0.6, h: 1.55 };
export const SAMPLES = 1440;
const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export class World {
  constructor(level) {
    this.level = level;
    const w = this.w = level.w, d = this.d = level.d;
    this.n = w * d;
    this.sun = { ...SUN, ...(level.sun || {}) };
    this.blocked = new Uint8Array(this.n);
    this.boxes = [];
    for (const b of level.blocks || []) {
      const bw = b.w || 1, bd = b.d || 1;
      this.boxes.push({ x0: b.x, z0: b.z, x1: b.x + bw, z1: b.z + bd, h: b.h });
      for (let z = b.z; z < b.z + bd; z++) for (let x = b.x; x < b.x + bw; x++) this.blocked[z * w + x] = 1;
    }
    this.trees = (level.trees || []).map((t) => {
      this.blocked[t.z * w + t.x] = 1;
      return { x: t.x + 0.5, z: t.z + 0.5, y: t.h ?? TREE.h, r: t.r ?? TREE.r };
    });
    this.umbrellas = (level.umbrellas || []).map((u) => {
      const y0 = u.h ?? UMBRELLA.h;
      return { x: u.x + 0.5, z: u.z + 0.5, y0, y1: y0 + UMBRELLA.t, r: u.r ?? UMBRELLA.r };
    });
    const [gx, gz] = level.goal, [sx, sz] = level.start;
    this.goal = gz * w + gx;
    this.start = sz * w + sx;
    if (this.blocked[this.goal] || this.blocked[this.start]) throw new Error(`${level.id}: start or cooler on a blocked tile`);
    this.boxes.push({ x0: gx + COOLER.inset, z0: gz + COOLER.inset, x1: gx + 1 - COOLER.inset, z1: gz + 1 - COOLER.inset, h: COOLER.h, cooler: true });
    this.nb = Array.from({ length: this.n }, (_, i) => {
      const x = i % w, z = (i - x) / w, out = [];
      for (const [dx, dz] of STEPS) {
        const X = x + dx, Z = z + dz;
        if (X >= 0 && Z >= 0 && X < w && Z < d && !this.blocked[Z * w + X]) out.push(Z * w + X);
      }
      return out;
    });
    this._iv = null;
  }

  xz(i) { const x = i % this.w; return [x, (i - x) / this.w]; }
  index(x, z) { return x >= 0 && z >= 0 && x < this.w && z < this.d ? z * this.w + x : -1; }
  sunAt(u) { return sunAt(u, this.sun); }

  /** Is the ground point (px, pz) in the shade for sun s (from sunAt)? */
  shadedPoint(px, pz, s) {
    const c = s.cot;
    for (const b of this.boxes) {
      // the shadow of a box is its footprint swept along the shadow vector v: p is in it when
      // p − t·v is inside the footprint for some t in [0, 1]
      const vx = b.h * c * s.sx, vz = b.h * c * s.sz;
      let lo = 0, hi = 1;
      if (vx > 1e-12 || vx < -1e-12) {
        let t1 = (px - b.x1) / vx, t2 = (px - b.x0) / vx;
        if (t1 > t2) { const q = t1; t1 = t2; t2 = q; }
        if (t1 > lo) lo = t1;
        if (t2 < hi) hi = t2;
      } else if (px < b.x0 || px > b.x1) continue;
      if (lo > hi) continue;
      if (vz > 1e-12 || vz < -1e-12) {
        let t1 = (pz - b.z1) / vz, t2 = (pz - b.z0) / vz;
        if (t1 > t2) { const q = t1; t1 = t2; t2 = q; }
        if (t1 > lo) lo = t1;
        if (t2 < hi) hi = t2;
      } else if (pz < b.z0 || pz > b.z1) continue;
      if (lo <= hi) return true;
    }
    for (const u of this.umbrellas) {
      // a disc of radius r at every height from y0 to y1: its shadow is the disc moved by y·cot along
      // the shadow direction, so the whole shadow is a "stadium" round the segment between the two ends
      const ax = u.x + u.y0 * c * s.sx, az = u.z + u.y0 * c * s.sz;
      const bx = u.x + u.y1 * c * s.sx, bz = u.z + u.y1 * c * s.sz;
      if (segDist2(px, pz, ax, az, bx, bz) <= u.r * u.r) return true;
    }
    for (const t of this.trees) {
      // does the ray from p toward the sun pass through the ball of leaves?
      const wx = t.x - px, wy = t.y, wz = t.z - pz;
      const tc = wx * s.lx + wy * s.ly + wz * s.lz;
      if (tc <= 0) continue;
      if (wx * wx + wy * wy + wz * wz - tc * tc <= t.r * t.r) return true;
    }
    return false;
  }

  shadedTile(i, s) { const [x, z] = this.xz(i); return this.shadedPoint(x + 0.5, z + 0.5, s); }

  /**
   * For every tile the cube can stand on, the closed intervals of day progress during which its centre is
   * in the shade, in order: [[a, b], …]. (The cooler's tile and blocked tiles get none: the cooler can be
   * entered at any time.) Found by sampling the day finely and narrowing every change by bisection.
   */
  intervals() {
    if (this._iv) return this._iv;
    const N = SAMPLES, suns = [];
    for (let k = 0; k <= N; k++) suns.push(sunAt(k / N, this.sun));
    const iv = new Array(this.n);
    for (let i = 0; i < this.n; i++) {
      iv[i] = [];
      if (this.blocked[i] || i === this.goal) continue;
      const [x, z] = this.xz(i), px = x + 0.5, pz = z + 0.5;
      let prev = this.shadedPoint(px, pz, suns[0]), start = 0;
      for (let k = 1; k <= N; k++) {
        const cur = this.shadedPoint(px, pz, suns[k]);
        if (cur === prev) continue;
        let lo = (k - 1) / N, hi = k / N;
        for (let it = 0; it < 34; it++) {
          const mid = (lo + hi) / 2;
          if (this.shadedPoint(px, pz, sunAt(mid, this.sun)) === prev) lo = mid; else hi = mid;
        }
        if (cur) start = hi; else iv[i].push([start, lo]);
        prev = cur;
      }
      if (prev) iv[i].push([start, 1]);
    }
    return (this._iv = iv);
  }
}

function segDist2(px, pz, ax, az, bx, bz) {
  const ex = bx - ax, ez = bz - az, L = ex * ex + ez * ez;
  let t = L > 0 ? ((px - ax) * ex + (pz - az) * ez) / L : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = px - ax - t * ex, dz = pz - az - t * ez;
  return dx * dx + dz * dz;
}

/** Index of the interval of `list` containing u (closed, with a hair of tolerance), or −1. */
export function intervalAt(list, u, eps = 1e-9) {
  for (let k = 0; k < list.length; k++) if (list[k][0] - eps <= u && u <= list[k][1] + eps) return k;
  return -1;
}
