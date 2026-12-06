// Checks the rules and the solver against slow, separate implementations, on random boards:
//   1. the shade test against marching along the ray toward the sun, and against a 3D ray/box test;
//   2. the shaded intervals against dense sampling of the shade test;
//   3. the fewest-hops solver against a brute-force search on a fine time grid, and its solutions
//      replayed through the game controller;
//   4. latest departure ("can the cooler still be reached from here?") against running the solver;
//   5. the fewest sun moves against a brute-force search on a fine time grid;
//   6. the game controller: the sun stops exactly when the cube's tile would be lit, undo, paths.
// Run: node tools/test-rules.mjs
import { World } from '../src/world.js';
import { solve, latest, minSunMoves, trim } from '../src/solver.js';
import { Game } from '../src/game.js';
import { rng, generate, TIERS } from '../src/generator.js';

let checks = 0, failures = 0;
const fail = (msg) => { failures++; if (failures <= 25) console.log('  ✗ ' + msg); };
const check = (ok, msg) => { checks++; if (!ok) fail(msg()); };

function randomLevel(rand, id) {
  const w = 4 + Math.floor(rand() * 4), d = 4 + Math.floor(rand() * 5), occ = new Uint8Array(w * d);
  const blocks = [], trees = [], umbrellas = [];
  for (let k = 0; k < 2 + Math.floor(rand() * 6); k++) {
    const bw = 1 + Math.floor(rand() * 2), bd = 1 + Math.floor(rand() * 2);
    const x = Math.floor(rand() * (w - bw + 1)), z = Math.floor(rand() * (d - bd + 1));
    let free = true;
    for (let zz = z; zz < z + bd; zz++) for (let xx = x; xx < x + bw; xx++) if (occ[zz * w + xx]) free = false;
    if (!free) continue;
    for (let zz = z; zz < z + bd; zz++) for (let xx = x; xx < x + bw; xx++) occ[zz * w + xx] = 1;
    blocks.push({ x, z, w: bw, d: bd, h: 1 + Math.floor(rand() * 4) });
  }
  const freeTile = () => { for (;;) { const i = Math.floor(rand() * w * d); if (!occ[i]) return i; } };
  if (rand() < 0.6) { const i = freeTile(); occ[i] = 1; trees.push({ x: i % w, z: Math.floor(i / w) }); }
  if (rand() < 0.6) { const i = freeTile(); occ[i] = 2; umbrellas.push({ x: i % w, z: Math.floor(i / w) }); }
  let s = freeTile(); while (occ[s]) s = freeTile();
  let g = freeTile(); while (g === s || occ[g]) g = freeTile();
  const sun = { low: 18 + rand() * 14, high: 50 + rand() * 24 };
  return { id, w, d, sun, blocks, trees, umbrellas, start: [s % w, Math.floor(s / w)], goal: [g % w, Math.floor(g / w)] };
}

// --- 1. the shade test -------------------------------------------------------------------------
function marched(world, px, pz, s) {
  for (let t = 0.0005; t < 16; t += 0.0025) {
    const x = px + s.lx * t, y = s.ly * t, z = pz + s.lz * t;
    if (y > 4.5) break;
    for (const b of world.boxes) if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && y <= b.h) return true;
    for (const u of world.umbrellas) if (y >= u.y0 && y <= u.y1 && (x - u.x) ** 2 + (z - u.z) ** 2 <= u.r ** 2) return true;
    for (const tr of world.trees) if ((x - tr.x) ** 2 + (y - tr.y) ** 2 + (z - tr.z) ** 2 <= tr.r ** 2) return true;
  }
  return false;
}
function rayHitsBox(px, pz, s, b) { // classic 3D slab test, written separately from the rules' 2D sweep
  let t0 = 0, t1 = Infinity;
  for (const [o, dir, lo, hi] of [[px, s.lx, b.x0, b.x1], [0, s.ly, 0, b.h], [pz, s.lz, b.z0, b.z1]]) {
    if (Math.abs(dir) < 1e-12) { if (o < lo || o > hi) return false; continue; }
    let a = (lo - o) / dir, c = (hi - o) / dir;
    if (a > c) [a, c] = [c, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, c);
  }
  return t0 <= t1;
}
{
  const rand = rng(7);
  let boundary = 0;
  for (let n = 0; n < 60; n++) {
    const world = new World(randomLevel(rand, `shade-${n}`));
    for (let k = 0; k < 60; k++) {
      const s = world.sunAt(rand());
      const px = rand() * world.w, pz = rand() * world.d;
      const f = world.shadedPoint(px, pz, s);
      const boxes = world.boxes.some((b) => rayHitsBox(px, pz, s, b));
      const others = world.shadedPoint.call({ boxes: [], umbrellas: world.umbrellas, trees: world.trees }, px, pz, s);
      check(f === (boxes || others), () => `${world.level.id}: 3D box test disagrees at (${px.toFixed(3)}, ${pz.toFixed(3)})`);
      const m = marched(world, px, pz, s);
      if (m !== f) {
        // only a failure if the shade test gives the same answer all round the point (not on an edge)
        const near = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]
          .map(([dx, dz]) => world.shadedPoint(px + dx * 0.012, pz + dz * 0.012, s));
        if (near.every((v) => v === f)) check(false, () => `${world.level.id}: ray marching disagrees at (${px.toFixed(3)}, ${pz.toFixed(3)}), u=${s.u.toFixed(4)}`);
        else boundary++;
      } else checks++;
    }
  }
  console.log(`1. shade test: ${boundary} points on a shadow edge skipped`);
}

// --- 2. intervals ---------------------------------------------------------------------------------
{
  const rand = rng(11);
  let grazes = 0;
  for (let n = 0; n < 40; n++) {
    const world = new World(randomLevel(rand, `iv-${n}`));
    const iv = world.intervals();
    for (let i = 0; i < world.n; i++) {
      if (world.blocked[i] || i === world.goal) continue;
      for (let k = 0; k < iv[i].length; k++) {
        const [a, b] = iv[i][k];
        check(a <= b && (k === 0 || a > iv[i][k - 1][1]), () => `${world.level.id}: tile ${i} intervals out of order`);
      }
      const M = 12000;
      for (let q = 0; q <= M; q++) {
        const u = q / M;
        const inIv = iv[i].some(([a, b]) => a - 1e-7 <= u && u <= b + 1e-7);
        const real = world.shadedTile(i, world.sunAt(u));
        if (inIv === real) { checks++; continue; }
        const nearEdge = iv[i].some(([a, b]) => Math.abs(u - a) < 2e-7 || Math.abs(u - b) < 2e-7);
        if (nearEdge) continue;
        // a sliver of shade shorter than the sampling step can be missed: allowed, but only if tiny
        let lo = q, hi = q;
        while (lo > 0 && world.shadedTile(i, world.sunAt((lo - 1) / M)) === real) lo--;
        while (hi < M && world.shadedTile(i, world.sunAt((hi + 1) / M)) === real) hi++;
        const width = (hi - lo + 1) / M;
        if (real && width < 2.5 / 1440) { grazes++; q = hi; continue; }
        check(false, () => `${world.level.id}: tile ${i} at u=${u.toFixed(5)}: intervals say ${inIv}, the shade test says ${real}`);
        q = hi;
      }
    }
  }
  console.log(`2. intervals: ${grazes} slivers of shade under 2.5/1440 of a day missed by sampling (allowed)`);
}

// --- brute force on a time grid -------------------------------------------------------------------
const G = 3000;
function gridTables(world, margin) {
  const src = world.intervals();
  const inside = (list, u) => list.some((iv) => iv && iv[0] <= u && u <= iv[1]);
  const S = [], D = [];
  for (let i = 0; i < world.n; i++) {
    const s = new Uint8Array(G + 1), d = new Uint8Array(G + 1);
    const dst = src[i].map((iv) => trim(iv, margin));
    for (let q = 0; q <= G; q++) { s[q] = inside(src[i], q / G); d[q] = inside(dst, q / G); }
    // waiting from q to q+1 needs the whole stretch shaded: both ends in the same interval
    const stay = new Uint8Array(G);
    for (let q = 0; q < G; q++) stay[q] = src[i].some(([a, b]) => a <= q / G && (q + 1) / G <= b);
    S.push({ s, d, stay });
  }
  return S;
}
/** Fewest hops on the grid: 0-1 BFS, waiting one step costs 0, a hop costs 1. */
function bruteHops(world, T, startQ = 0) {
  const n = world.n, dist = new Int32Array(n * (G + 1)).fill(1e9);
  const st = world.start * (G + 1) + startQ;
  if (!T[world.start].s[startQ]) return Infinity;
  dist[st] = 0;
  let cur = [st], cost = 0;
  while (cur.length) {
    const nxt = [];
    for (let k = 0; k < cur.length; k++) {
      const v = cur[k];
      if (dist[v] !== cost) continue;
      const A = Math.floor(v / (G + 1)), q = v % (G + 1);
      if (world.nb[A].includes(world.goal)) return cost + 1;
      if (q < G && T[A].stay[q] && dist[v + 1] > cost) { dist[v + 1] = cost; cur.push(v + 1); }
      for (const B of world.nb[A]) {
        if (B === world.goal || !T[B].d[q]) continue;
        const u = B * (G + 1) + q;
        if (dist[u] > cost + 1) { dist[u] = cost + 1; nxt.push(u); }
      }
    }
    cur = nxt; cost++;
  }
  return Infinity;
}
/** Fewest sun moves on the grid: (tile, step, moving) 0-1 BFS. */
function bruteMoves(world, T) {
  const n = world.n, N = n * (G + 1), dist = new Int32Array(N * 2).fill(1e9);
  if (!T[world.start].s[0]) return Infinity;
  const id = (A, q, m) => ((A * (G + 1) + q) << 1) | m;
  let cur = [id(world.start, 0, 0)], cost = 0;
  dist[cur[0]] = 0;
  while (cur.length) {
    const nxt = [];
    for (let k = 0; k < cur.length; k++) {
      const v = cur[k];
      if (dist[v] !== cost) continue;
      const m = v & 1, rest = v >> 1, A = Math.floor(rest / (G + 1)), q = rest % (G + 1);
      const z = (t) => { if (dist[t] > cost) { dist[t] = cost; cur.push(t); } };
      if (m === 0) {
        if (world.nb[A].includes(world.goal)) return cost;
        for (const B of world.nb[A]) if (B !== world.goal && T[B].d[q]) z(id(B, q, 0));
        if (q < G && T[A].stay[q]) { const t = id(A, q + 1, 1); if (dist[t] > cost + 1) { dist[t] = cost + 1; nxt.push(t); } }
      } else {
        z(id(A, q, 0));
        if (q < G && T[A].stay[q]) z(id(A, q + 1, 1));
      }
    }
    cur = nxt; cost++;
  }
  return Infinity;
}

// --- 3, 4, 5. the solver ------------------------------------------------------------------------------
{
  const rand = rng(23);
  let solvedLevels = 0, gridMissed = 0, gridMovesMissed = 0;
  // random boards (mostly unsolvable) and generated levels (solvable, harder)
  const levels = Array.from({ length: 160 }, (_, n) => randomLevel(rand, `solve-${n}`));
  for (const tier of TIERS) for (let seed = 1; seed <= 4; seed++) levels.push(generate(900 + seed, tier).level);
  for (const level of levels) {
    const world = new World(level);
    if (!world.intervals()[world.start].length || world.intervals()[world.start][0][0] > 0) continue;
    for (const margin of [0, 0.015]) {
      const sol = solve(world, { margin });
      const T = gridTables(world, margin);
      const bh = bruteHops(world, T);
      if (sol.solved) {
        check(bh >= sol.hops, () => `${world.level.id} m=${margin}: brute force found ${bh} hops, solver ${sol.hops}`);
        if (bh > sol.hops) gridMissed++; else checks++;
        // replay the solution through the game controller (exact rules, no margin)
        const game = new Game(world);
        let ok = true;
        for (const a of sol.actions) {
          if ('hop' in a) ok = ok && game.hop(a.hop);
          else { game.beginSun(); const r = game.setSun(a.sun); ok = ok && !r.stopped && Math.abs(r.u - a.sun) < 1e-9; game.endSun(); }
        }
        check(ok && game.won && game.hops === sol.hops, () => `${world.level.id} m=${margin}: the solution does not replay (ok ${ok}, won ${game.won})`);
        // with room to aim, every planned hop must also work a margin early or late
        if (margin > 0) {
          let t = 0, tile = world.start;
          for (const a of sol.actions) {
            if ('sun' in a) { t = a.sun; continue; }
            if (a.hop === world.goal) break;
            for (const dt of [-margin * 0.98, margin * 0.98]) {
              const tt = Math.min(Math.max(t + dt, 0), 1);
              const g2 = new Game(world);
              check(g2.shaded(a.hop, tt) || tt < 0, () => `${world.level.id}: hop into ${a.hop} at ${t} doesn't have room to aim (${tt})`);
            }
            tile = a.hop;
          }
        }
        if (margin === 0) solvedLevels++;
      } else {
        check(bh === Infinity, () => `${world.level.id} m=${margin}: brute force solved it in ${bh}, the solver found nothing`);
      }
      // 5. fewest sun moves
      const mm = minSunMoves(world, { margin }), bm = bruteMoves(world, T);
      check(sol.solved === (mm < Infinity), () => `${world.level.id} m=${margin}: minSunMoves ${mm} but solved ${sol.solved}`);
      if (mm < Infinity) {
        check(bm >= mm, () => `${world.level.id} m=${margin}: brute force needs ${bm} sun moves, minSunMoves says ${mm}`);
        if (bm > mm) gridMovesMissed++;
        check(mm <= sol.sunMoves, () => `${world.level.id}: fewest sun moves ${mm} is more than a solution's ${sol.sunMoves}`);
      } else check(bm === Infinity, () => `${world.level.id} m=${margin}: brute force moves ${bm}, minSunMoves none`);
    }
    // 4. latest departure, against the solver run from each reachable position
    const full = solve(world, { margin: 0, full: true });
    const { L, off } = latest(world, { margin: 0 });
    const src = world.intervals();
    for (let i = 0; i < world.n; i++) {
      for (let k = 0; k < src[i].length; k++) {
        const e = full.best[off[i] + k];
        if (e === Infinity) continue;
        for (const u of [e, (e + src[i][k][1]) / 2, src[i][k][1]]) {
          const fromHere = solve(world, { from: i, u });
          const al = u <= L[off[i] + k] + 1e-9;
          check(fromHere.solved === al, () => `${world.level.id}: tile ${i} at ${u.toFixed(4)}: latest says ${al}, the solver says ${fromHere.solved}`);
        }
      }
    }
  }
  console.log(`3-5. solver: ${solvedLevels} solvable boards; the time grid missed a narrow window ${gridMissed} times (hops) and ${gridMovesMissed} times (sun moves)`);
}

// --- 6. the game controller -----------------------------------------------------------------------
{
  const rand = rng(31);
  for (let n = 0; n < 80; n++) {
    const world = new World(randomLevel(rand, `game-${n}`));
    const iv = world.intervals();
    if (!iv[world.start].length || iv[world.start][0][0] > 0) continue;
    const game = new Game(world);
    // the sun stops exactly where the cube's tile is lit
    game.beginSun();
    const r = game.setSun(1);
    game.endSun();
    const end = iv[world.start][0][1];
    check(Math.abs(r.u - end) < 1e-12, () => `${world.level.id}: sun stopped at ${r.u}, shade ends ${end}`);
    check(game.shaded(world.start), () => `${world.level.id}: cube lit at the stop`);
    if (end < 1) check(!world.shadedTile(world.start, world.sunAt(end + 2e-6)), () => `${world.level.id}: still shaded just after the stop`);
    // dragging backwards does nothing, undo returns to the start
    game.beginSun(); game.setSun(0); const moved = game.endSun();
    check(!moved && game.u === r.u, () => `${world.level.id}: the sun went back`);
    if (r.u > 0) { game.undo(); check(game.u === 0 && game.sunMoves === 0, () => `${world.level.id}: undo didn't restore the morning`); }
    // paths only use shaded tiles, and hops refuse lit ones
    for (let t = 0; t < world.n; t++) {
      const p = game.pathTo(t);
      if (!p) continue;
      check(p.every((x, k) => k === p.length - 1 ? game.shaded(x) : (game.shaded(x) && x !== world.goal)), () => `${world.level.id}: path through a lit tile`);
    }
    for (const b of world.nb[game.tile]) check(game.canHop(b) === game.shaded(b), () => `${world.level.id}: canHop disagrees with shade`);
  }
}

console.log(`${checks} checks, ${failures} failed`);
process.exit(failures ? 1 : 0);
