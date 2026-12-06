// One play of a level: where the cube is, what time it is, and the moves made, with undo.
// No rendering, so the checks can drive it exactly as the screen does.
//
//   hop(tile)      onto a neighbouring tile that is in the shade now (the cooler can always be entered)
//   beginSun() / setSun(u) / endSun()   one drag of the sun. The sun only moves forward and stops by
//                  itself at the moment the cube's tile would be lit.
//   undo(), restart()
import { intervalAt } from './world.js';
import { solve, latest, alive } from './solver.js';

export const HINT_MARGIN = 0.015;

export class Game {
  constructor(world) {
    this.world = world;
    this.iv = world.intervals();
    this.restart();
  }

  restart() {
    this.tile = this.world.start;
    this.u = 0;
    this.hops = 0;
    this.sunMoves = 0;
    this.won = false;
    this.log = [];
    this.history = [];
    this.drag = null;
  }

  state() { return { tile: this.tile, u: this.u, hops: this.hops, sunMoves: this.sunMoves, won: this.won, log: this.log.length }; }
  load(s) { Object.assign(this, { tile: s.tile, u: s.u, hops: s.hops, sunMoves: s.sunMoves, won: s.won }); this.log.length = s.log; }

  /** Is `tile` in the shade at day progress u? The cooler always counts as safe. */
  shaded(tile, u = this.u) { return tile === this.world.goal || intervalAt(this.iv[tile], u) >= 0; }

  /** How far the sun can go before the cube's tile is lit. */
  limit() {
    const k = intervalAt(this.iv[this.tile], this.u);
    return k < 0 ? this.u : Math.max(this.u, this.iv[this.tile][k][1]);
  }

  /** The cube's tile's shaded intervals (for drawing on the sun's track). */
  tileShade(tile = this.tile) { return this.iv[tile] || []; }

  canHop(to) { return !this.won && !this.drag && this.world.nb[this.tile].includes(to) && this.shaded(to); }

  hop(to) {
    if (!this.canHop(to)) return false;
    this.history.push(this.state());
    this.tile = to;
    this.hops++;
    this.log.push({ hop: to });
    if (to === this.world.goal) this.won = true;
    return true;
  }

  beginSun() {
    if (this.won || this.drag) return false;
    this.drag = this.state();
    return true;
  }

  /** Move the sun toward `target` (during a drag). Returns the new time and whether the sun had to stop. */
  setSun(target) {
    const lim = this.limit();
    const u = Math.min(Math.max(target, this.u), lim, 1);
    this.u = u;
    return { u, stopped: target > lim + 1e-9 && lim < 1, limit: lim };
  }

  endSun() {
    const d = this.drag;
    if (!d) return false;
    this.drag = null;
    if (this.u <= d.u + 1e-9) { this.u = d.u; return false; }
    this.history.push(d);
    this.sunMoves++;
    this.log.push({ sun: this.u });
    return true;
  }

  undo() {
    if (this.drag) this.endSun();
    const s = this.history.pop();
    if (!s) return false;
    this.load(s);
    return true;
  }

  /** Apply a logged action (for replays and saved games). */
  apply(a) {
    if ('hop' in a) return this.hop(a.hop);
    this.beginSun();
    this.setSun(a.sun);
    return this.endSun();
  }

  /**
   * The tiles the cube would hop through to reach `target` right now, without moving the sun
   * (shortest path over tiles in the shade; the cooler only as the last step), or null.
   */
  pathTo(target) {
    if (this.won || target === this.tile) return null;
    const w = this.world, prev = new Int32Array(w.n).fill(-1);
    prev[this.tile] = this.tile;
    const queue = [this.tile];
    for (let q = 0; q < queue.length; q++) {
      const a = queue[q];
      if (a === w.goal) continue;
      for (const b of w.nb[a]) {
        if (prev[b] >= 0 || !this.shaded(b)) continue;
        prev[b] = a;
        if (b === target) {
          const path = [b];
          for (let c = a; c !== this.tile; c = prev[c]) path.push(c);
          return path.reverse();
        }
        queue.push(b);
      }
    }
    return null;
  }

  /** Tiles the cube can reach right now without moving the sun (not counting the cooler). */
  reachable() {
    const w = this.world, seen = new Uint8Array(w.n), out = [];
    seen[this.tile] = 1;
    const queue = [this.tile];
    for (let q = 0; q < queue.length; q++) {
      for (const b of w.nb[queue[q]]) {
        if (seen[b] || b === w.goal || !this.shaded(b)) continue;
        seen[b] = 1;
        out.push(b);
        queue.push(b);
      }
    }
    return out;
  }

  /** Can the cooler still be reached from here? */
  alive() {
    this._lat ??= latest(this.world, { margin: 0 });
    return alive(this.world, this.tile, this.u, { lat: this._lat });
  }

  /**
   * The next move toward the cooler, or null if the cooler can't be reached from here:
   *   { hop: tile }
   *   { sun: t, lo, hi, hop }  move the sun to about t; anywhere in [lo, hi] works and then allows the
   *                            hop to `hop` with the cooler still reachable. t sits a little past the
   *                            earliest time that works, so a drag a bit short or long still works.
   * Prefers a solution with room to aim.
   */
  hint() {
    if (this.won) return null;
    for (const margin of [HINT_MARGIN, 0.005, 0]) {
      const s = solve(this.world, { from: this.tile, u: this.u, margin });
      if (!s.solved) continue;
      const a = s.actions[0];
      if (!('sun' in a)) return { ...a, plan: s };
      const hop = s.actions[1].hop, t0 = a.sun;
      const lo = Math.max(this.u, t0 - margin);
      let hi = Math.min(this.limit(), 1);
      if (hop !== this.world.goal) {
        // stay inside the next tile's shade (with room to aim), and early enough to still finish from it
        const { L, off, tables } = latest(this.world, { margin });
        const k = intervalAt(tables.src[hop], t0), d = k >= 0 && tables.dst[hop][k];
        if (d) hi = Math.min(hi, d[1], L[off[hop] + k]);
      }
      hi = Math.max(hi, t0);
      const t = Math.max(lo, Math.min(t0 + 0.02, (lo + hi) / 2));
      return { sun: t, lo, hi, hop, plan: s };
    }
    return null;
  }
}
