// Searching a level's day for the ways to the cooler.
//
// The cube may only stand on a tile while the tile's centre is in the shade. The sun only moves forward,
// and only while the cube's tile stays shaded (the sun stops rather than melt the cube); hops take no
// time. So a position is a tile plus one of its shaded intervals, and for each position all that matters
// is the earliest time the cube can be there: it can always wait, so arriving earlier is never worse.
//
// Room to aim (margin m): a hop into a tile at time t only counts if that tile is shaded from t − m to
// t + m, so a player who stops the sun a little early or late still makes it. In practice: the shaded
// intervals of the tile hopped INTO are trimmed by m at both ends (not at the very start or end of the
// day, which the sun's track stops at exactly). The tile hopped FROM keeps its whole interval, because
// the sun stops by itself, exactly, at the moment that tile would be lit.
import { intervalAt } from './world.js';

/** An interval trimmed by m at both ends, except at 0 and 1; null when nothing is left. */
export function trim(iv, m) {
  if (!m) return iv;
  const a = iv[0] <= 0 ? 0 : iv[0] + m, b = iv[1] >= 1 ? 1 : iv[1] - m;
  return a <= b ? [a, b] : null;
}

/** Interval tables for a margin: src (whole intervals), dst (trimmed, same indices), position ids. */
function tables(world, margin) {
  world._tables ??= new Map();
  let t = world._tables.get(margin);
  if (t) return t;
  const src = world.intervals();
  const dst = src.map((list) => list.map((iv) => trim(iv, margin)));
  const off = new Int32Array(world.n + 1);
  for (let i = 0; i < world.n; i++) off[i + 1] = off[i] + src[i].length;
  const total = off[world.n], tileOf = new Int32Array(total), kOf = new Int32Array(total);
  for (let i = 0; i < world.n; i++) for (let k = 0; k < src[i].length; k++) { tileOf[off[i] + k] = i; kOf[off[i] + k] = k; }
  t = { src, dst, off, total, tileOf, kOf };
  world._tables.set(margin, t);
  return t;
}

/**
 * The fewest hops from tile `from` at day progress `u` to the cooler, by breadth-first search over
 * positions with the earliest arrival time for each. Returns
 *   { solved, hops, sunMoves, actions: [{ sun: t } | { hop: tile }, …] }  (sunMoves: in this solution)
 * With full: true it searches everything reachable instead and also returns `best` (earliest arrival
 * per position, Infinity if unreachable) and `off`.
 */
export function solve(world, { from = world.start, u = 0, margin = 0, full = false } = {}) {
  const tb = tables(world, margin), { src, dst, off, total } = tb;
  const goal = world.goal;
  if (from === goal) return { solved: true, hops: 0, sunMoves: 0, actions: [] };
  const k0 = intervalAt(src[from], u);
  if (k0 < 0) return { solved: false, lit: true };
  const best = new Float64Array(total).fill(Infinity);
  const recs = [{ tile: from, k: k0, t: u, parent: -1 }];
  best[off[from] + k0] = u;
  let frontier = [0], found = null;
  for (let hops = 0; frontier.length; hops++) {
    if (!found) {
      for (const r of frontier) if (world.nb[recs[r].tile].includes(goal)) { found = finish(recs, r, goal); break; }
      if (found && !full) return found;
    }
    const next = new Map();
    for (const r of frontier) {
      const { tile: A, k, t } = recs[r];
      const end = src[A][k][1];
      for (const B of world.nb[A]) {
        if (B === goal) continue;
        const list = dst[B];
        for (let j = 0; j < list.length; j++) {
          const iv = list[j];
          if (!iv || iv[1] < t) continue;
          if (iv[0] > end) break;
          const t2 = iv[0] > t ? iv[0] : t;
          if (t2 > end || t2 > iv[1]) continue;
          const id = off[B] + j;
          if (t2 >= best[id] - 1e-12) continue;
          best[id] = t2;
          recs.push({ tile: B, k: j, t: t2, parent: r });
          next.set(id, recs.length - 1);
        }
      }
    }
    frontier = [...next.values()];
  }
  if (full) return { ...(found || { solved: false }), best, off };
  return { solved: false };
}

function finish(recs, r, goal) {
  const chain = [];
  for (let q = r; q >= 0; q = recs[q].parent) chain.push(recs[q]);
  chain.reverse();
  const actions = [];
  let t = chain[0].t, sunMoves = 0;
  for (let i = 1; i < chain.length; i++) {
    if (chain[i].t > t + 1e-12) { actions.push({ sun: chain[i].t }); t = chain[i].t; sunMoves++; }
    actions.push({ hop: chain[i].tile });
  }
  actions.push({ hop: goal });
  return { solved: true, hops: chain.length, sunMoves, actions };
}

/**
 * Latest departure: for every position, the latest time the cube can be there and still reach the
 * cooler (−Infinity: never). Positions next to the cooler can leave until their shade ends; the rest
 * follow by a Dijkstra-like pass that settles the latest times first.
 */
export function latest(world, { margin = 0 } = {}) {
  const tb = tables(world, margin), { src, dst, off, total, tileOf, kOf } = tb;
  const goal = world.goal;
  const L = new Float64Array(total).fill(-Infinity);
  const heap = new MaxHeap();
  for (const A of world.nb[goal]) {
    for (let k = 0; k < src[A].length; k++) {
      L[off[A] + k] = src[A][k][1];
      heap.push(src[A][k][1], off[A] + k);
    }
  }
  while (heap.size) {
    const [v, id] = heap.pop();
    if (v < L[id]) continue;
    const B = tileOf[id], dj = dst[B][kOf[id]];
    if (!dj) continue;
    for (const A of world.nb[B]) {
      if (A === goal) continue;
      const list = src[A];
      for (let k = 0; k < list.length; k++) {
        const t = Math.min(list[k][1], dj[1], v);
        if (t >= Math.max(list[k][0], dj[0]) && t > L[off[A] + k]) {
          L[off[A] + k] = t;
          heap.push(t, off[A] + k);
        }
      }
    }
  }
  return { L, off, tables: tb };
}

/** Can the cube, on `tile` at day progress u, still reach the cooler? */
export function alive(world, tile, u, { margin = 0, lat = null } = {}) {
  if (tile === world.goal) return true;
  const { L, off, tables: tb } = lat || latest(world, { margin });
  const k = intervalAt(tb.src[tile], u);
  return k >= 0 && u <= L[off[tile] + k] + 1e-9;
}

/**
 * The fewest separate sun moves any solution needs (Infinity: none exists). The day is cut into the
 * stretches between every moment a tile's shade starts or ends (and those moments themselves); within
 * one stretch the cube can hop freely, and one sun move carries it across as many stretches as its tile
 * stays shaded for. A 0-1 breadth-first search over (stretch, tile, moving?) counts the moves.
 */
export function minSunMoves(world, { margin = 0 } = {}) {
  const { src, dst } = tables(world, margin);
  const n = world.n, goal = world.goal, start = world.start;
  const ev = [0, 1];
  for (let i = 0; i < n; i++) {
    for (const iv of src[i]) ev.push(iv[0], iv[1]);
    for (const iv of dst[i]) if (iv) ev.push(iv[0], iv[1]);
  }
  ev.sort((a, b) => a - b);
  const E = [];
  for (const t of ev) if (!E.length || t > E[E.length - 1]) E.push(t);
  const reps = [];
  for (let e = 0; e < E.length; e++) { reps.push(E[e]); if (e + 1 < E.length) reps.push((E[e] + E[e + 1]) / 2); }
  const W = reps.length;
  const S = new Uint8Array(W * n), D = new Uint8Array(W * n);
  const mark = (arr, i, iv) => {
    let w = lowerBound(reps, iv[0]);
    for (; w < W && reps[w] <= iv[1]; w++) arr[w * n + i] = 1;
  };
  for (let i = 0; i < n; i++) {
    for (const iv of src[i]) mark(S, i, iv);
    for (const iv of dst[i]) if (iv) mark(D, i, iv);
  }
  if (!S[start]) return Infinity;
  const NS = W * n * 2, dist = new Int32Array(NS).fill(0x3fffffff);
  const id = (w, i, m) => ((w * n + i) << 1) | m;
  let cur = [id(0, start, 0)], cost = 0;
  dist[cur[0]] = 0;
  while (cur.length) {
    const nxt = [];
    for (let q = 0; q < cur.length; q++) {
      const s = cur[q];
      if (dist[s] !== cost) continue;
      const m = s & 1, wi = s >> 1, w = Math.floor(wi / n), A = wi - w * n;
      const push0 = (t) => { if (dist[t] > cost) { dist[t] = cost; cur.push(t); } };
      if (m === 0) {
        if (world.nb[A].includes(goal)) return cost;
        for (const B of world.nb[A]) if (B !== goal && D[w * n + B]) push0(id(w, B, 0));
        if (w + 1 < W && S[(w + 1) * n + A]) {
          const t = id(w + 1, A, 1);
          if (dist[t] > cost + 1) { dist[t] = cost + 1; nxt.push(t); }
        }
      } else {
        push0(id(w, A, 0));
        if (w + 1 < W && S[(w + 1) * n + A]) push0(id(w + 1, A, 1));
      }
    }
    cur = nxt;
    cost++;
  }
  return Infinity;
}

function lowerBound(arr, x) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < x) lo = mid + 1; else hi = mid; }
  return lo;
}

/**
 * Everything the level checks and the generator need to know about a level.
 *   solved/hops/actions: the fewest-hop solution with room to aim (margin)
 *   exactHops: the fewest hops with perfect aim (a player might find this one)
 *   sunMoves: the fewest sun moves with room to aim; frozen: solvable without moving the sun at all
 *   reachable/dead: positions a player can reach, and how many of those are dead ends (perfect aim)
 */
export function analyze(world, { margin = 0.015 } = {}) {
  const robust = solve(world, { margin });
  const exact = solve(world, { margin: 0, full: true });
  const out = {
    solved: robust.solved, hops: robust.hops ?? Infinity, actions: robust.actions || [],
    exactHops: exact.solved ? exact.hops : Infinity,
    sunMoves: robust.solved ? minSunMoves(world, { margin }) : Infinity,
    frozen: minSunMoves(world, { margin: 0 }) === 0,
    reachable: 0, dead: 0,
  };
  if (exact.best) {
    const { L } = latest(world, { margin: 0 });
    for (let id = 0; id < exact.best.length; id++) {
      if (exact.best[id] === Infinity) continue;
      out.reachable++;
      if (exact.best[id] > L[id] + 1e-9) out.dead++;
    }
  }
  return out;
}

class MaxHeap {
  constructor() { this.v = []; this.k = []; }
  get size() { return this.v.length; }
  push(val, key) {
    const v = this.v, k = this.k;
    let i = v.length;
    v.push(val); k.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (v[p] >= v[i]) break;
      [v[p], v[i]] = [v[i], v[p]]; [k[p], k[i]] = [k[i], k[p]];
      i = p;
    }
  }
  pop() {
    const v = this.v, k = this.k, top = [v[0], k[0]];
    const lv = v.pop(), lk = k.pop();
    if (v.length) {
      v[0] = lv; k[0] = lk;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < v.length && v[l] > v[m]) m = l;
        if (r < v.length && v[r] > v[m]) m = r;
        if (m === i) break;
        [v[m], v[i]] = [v[i], v[m]]; [k[m], k[i]] = [k[i], k[m]];
        i = m;
      }
    }
    return top;
  }
}
