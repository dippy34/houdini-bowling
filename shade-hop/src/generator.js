// Makes levels from a seed: a random little town, a start in the morning shade and a cooler somewhere
// the cube can only reach by riding the shadows through the day. Every level it returns has passed the
// solver: solvable with room to aim, needs the sun moved several times, and has the hop count and dead
// ends its difficulty asks for. The same seed always gives the same level.
import { World } from './world.js';
import { analyze } from './solver.js';

export const MARGIN = 0.015; // room to aim: every hop of the checked solution works ±1.5% of the day (±11 min)

export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SHAPES = [[1, 1, 46], [2, 1, 18], [1, 2, 18], [2, 2, 8], [3, 1, 5], [1, 3, 5]];
const HEIGHTS = [[1, 20], [2, 34], [3, 30], [4, 16]];

function weighted(rand, table) {
  let total = 0;
  for (const row of table) total += row[row.length - 1];
  let r = rand() * total;
  for (const row of table) { r -= row[row.length - 1]; if (r < 0) return row; }
  return table[table.length - 1];
}
const between = (rand, [a, b]) => a + Math.floor(rand() * (b - a + 1));

/**
 * What a generated level must be like. hops/sunMoves/dead are inclusive ranges for the fewest hops
 * (with room to aim), the fewest sun moves, and the number of dead-end positions a player can reach.
 */
export const TIERS = [
  { name: 'easy', w: 5, d: 6, blocks: [3, 5], umbrellas: [0, 0], trees: [0, 0], hops: [4, 8], sunMoves: [2, 3], dead: [0, 99], dist: 3 },
  { name: 'medium', w: 6, d: 7, blocks: [4, 7], umbrellas: [0, 1], trees: [0, 1], hops: [6, 11], sunMoves: [2, 4], dead: [1, 99], dist: 4 },
  { name: 'hard', w: 6, d: 8, blocks: [5, 8], umbrellas: [0, 2], trees: [0, 2], hops: [8, 14], sunMoves: [3, 5], dead: [2, 99], dist: 4 },
  { name: 'expert', w: 7, d: 9, blocks: [6, 10], umbrellas: [0, 2], trees: [0, 2], hops: [9, 18], sunMoves: [3, 6], dead: [3, 99], dist: 5 },
];

/** A random town for a tier, without start or cooler. */
function layout(rand, tier) {
  const { w, d } = tier, occ = new Uint8Array(w * d);
  const blocks = [], umbrellas = [], trees = [];
  const want = between(rand, tier.blocks);
  for (let tries = 0; blocks.length < want && tries < 300; tries++) {
    const [bw, bd] = weighted(rand, SHAPES);
    const x = Math.floor(rand() * (w - bw + 1)), z = Math.floor(rand() * (d - bd + 1));
    let free = true;
    for (let zz = z; zz < z + bd && free; zz++) for (let xx = x; xx < x + bw; xx++) if (occ[zz * w + xx]) { free = false; break; }
    if (!free) continue;
    for (let zz = z; zz < z + bd; zz++) for (let xx = x; xx < x + bw; xx++) occ[zz * w + xx] = 1;
    blocks.push({ x, z, w: bw, d: bd, h: weighted(rand, HEIGHTS)[0] });
  }
  const freeTile = () => {
    for (let tries = 0; tries < 100; tries++) {
      const i = Math.floor(rand() * w * d);
      if (!occ[i]) return i;
    }
    return -1;
  };
  for (let k = between(rand, tier.trees); k > 0; k--) {
    const i = freeTile();
    if (i < 0) break;
    occ[i] = 1;
    trees.push({ x: i % w, z: Math.floor(i / w) });
  }
  for (let k = between(rand, tier.umbrellas); k > 0; k--) {
    const i = freeTile();
    if (i < 0) break;
    occ[i] = 2; // walkable, but keep the start and cooler out from under it
    umbrellas.push({ x: i % w, z: Math.floor(i / w) });
  }
  const sun = { low: 20 + Math.round(rand() * 10), high: 56 + Math.round(rand() * 14) };
  return { w, d, blocks, umbrellas, trees, sun, occ };
}

/** Are all open tiles joined up? (A board split in two would only waste space.) */
function connected(L) {
  const { w, d, occ } = L, n = w * d, seen = new Uint8Array(n);
  let first = -1, open = 0;
  for (let i = 0; i < n; i++) if (occ[i] !== 1) { open++; if (first < 0) first = i; }
  if (first < 0) return false;
  const q = [first];
  seen[first] = 1;
  for (let k = 0; k < q.length; k++) {
    const i = q[k], x = i % w, z = (i - x) / w;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const X = x + dx, Z = z + dz, j = Z * w + X;
      if (X < 0 || Z < 0 || X >= w || Z >= d || seen[j] || occ[j] === 1) continue;
      seen[j] = 1;
      q.push(j);
    }
  }
  return q.length === open && open >= n * 0.5;
}

/** Does a level's analysis fit a tier? */
export function fits(a, tier) {
  return a.solved && !a.frozen
    && a.hops >= tier.hops[0] && a.hops <= tier.hops[1]
    && a.sunMoves >= tier.sunMoves[0] && a.sunMoves <= tier.sunMoves[1]
    && a.dead >= tier.dead[0] && a.dead <= tier.dead[1]
    && a.exactHops >= a.hops - 2;
}

/**
 * How interesting a level that fits looks: more dead ends a player can walk into, more sun moves and
 * hops are better; clutter is worse.
 */
export function score(a, level) {
  const things = level.blocks.length + (level.trees?.length || 0) + (level.umbrellas?.length || 0);
  return (4 * a.dead) / Math.max(1, a.reachable) + 1.5 * a.sunMoves + 0.3 * a.hops - 0.25 * things;
}

/**
 * A level for `tier` from `seed`. Tries layouts and start/cooler pairs until `pick` of them fit, and
 * returns the most interesting: { level, analysis, tries }.
 */
export function generate(seed, tier, { id = `g${seed}`, maxTries = 6000, pick = 1 } = {}) {
  const rand = rng(seed * 2654435761 + 12345);
  let tries = 0, best = null, fitted = 0;
  while (tries < maxTries) {
    const L = layout(rand, tier);
    if (!connected(L)) continue;
    const open = [];
    for (let i = 0; i < L.w * L.d; i++) if (L.occ[i] === 0) open.push(i);
    // a few start/cooler pairs per layout
    for (let pair = 0; pair < 6 && tries < maxTries; pair++) {
      tries++;
      const s = open[Math.floor(rand() * open.length)], g = open[Math.floor(rand() * open.length)];
      const sx = s % L.w, sz = Math.floor(s / L.w), gx = g % L.w, gz = Math.floor(g / L.w);
      if (Math.abs(sx - gx) + Math.abs(sz - gz) < tier.dist) continue;
      const level = {
        id, w: L.w, d: L.d, sun: L.sun, start: [sx, sz], goal: [gx, gz],
        blocks: L.blocks, umbrellas: L.umbrellas, trees: L.trees,
      };
      const world = new World(level);
      if (!world.intervals()[world.start].length || world.intervals()[world.start][0][0] > 0) continue;
      const a = analyze(world, { margin: MARGIN });
      if (!fits(a, tier)) continue;
      const sc = score(a, level);
      if (!best || sc > best.score) best = { level, analysis: a, tries, score: sc };
      if (++fitted >= pick) return { ...best, tries };
    }
  }
  return best && { ...best, tries };
}
