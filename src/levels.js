// Houdini Bowling: the levels ("frames"), grouped into acts of ten.
//
// Each level is built with a small toolkit. The most useful tool is path(), which lays out the
// route the ball is meant to take and works out where each piece must float so it lines up:
//
//   n                 n more tiles straight ahead
//   { gap: v, k }     a gap that view v bridges: the next ledge floats k units up (k < 0: down),
//                     shifted along view v's line of sight so that it looks joined from there
//   { drop: h }       the next tile is h units straight down (the ball falls onto it)
//   { turn: dir }     a bumper on this tile that turns the ball toward dir
//   { pins: n }       n pins on this tile
//   { hat: [x,y,z] }  a top hat here; the ball pops out of its twin at [x,y,z]
//   { fork: [...] }   a side route from this tile (usually a decoy), laid out with the same steps
//
// tools/check-levels.mjs solves every level and checks that each one can be cleared with a strike.
import { VIEWS, DIRS, dirIndex, bumperKind } from './logic.js';

function build(meta, fn) {
  const cells = new Map();
  const lvl = { ...meta, blocks: [], start: null, pins: [], bumpers: [], hats: [] };
  const L = {
    block(x, y, z) { cells.set(`${x},${y},${z}`, [x, y, z]); },
    lane(x, y, z, dir, len) {
      const [dx, dz] = DIRS[dirIndex(dir)];
      for (let i = 0; i < len; i++) L.block(x + dx * i, y, z + dz * i);
      return [x + dx * (len - 1), y, z + dz * (len - 1)];
    },
    box(x0, y0, z0, x1, y1, z1) {
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) L.block(x, y, z);
    },
    start(pos, dir) { L.block(...pos); lvl.start = { pos, dir }; },
    pins(pos, count) { L.block(...pos); lvl.pins.push({ pos, count }); },
    bumper(pos, from, to) { L.block(...pos); lvl.bumpers.push({ pos, kind: bumperKind(from, to) }); },
    hat(a, b) { L.block(...a); L.block(...b); lvl.hats.push([a, b]); },
    /** Lay out a route; returns the last tile and direction. */
    path(pos, dir, steps, { start = true } = {}) {
      let [x, y, z] = pos, d = dir;
      if (start) L.start(pos, dir); else L.block(x, y, z);
      for (const s of steps) {
        const [dx, dz] = DIRS[dirIndex(d)];
        if (typeof s === 'number') {
          for (let i = 0; i < s; i++) { x += dx; z += dz; L.block(x, y, z); }
        } else if ('gap' in s) {
          const { sx, sz } = VIEWS[s.gap];
          // Seen from a corner, a ledge can only look joined if it climbs toward the camera or sinks
          // away from it; otherwise its side face covers the seam.
          const toward = dx !== 0 ? dx === sx : dz === sz;
          if (s.k === 0 || (s.k > 0) !== toward) {
            throw new Error(`${meta.name}: a gap heading ${d} cannot ${s.k > 0 ? 'climb' : 'sink'} in view ${s.gap}`);
          }
          x += dx + s.k * sx; y += s.k; z += dz + s.k * sz;
          L.block(x, y, z);
        } else if ('drop' in s) {
          x += dx; y -= s.drop; z += dz;
          L.block(x, y, z);
        } else if ('turn' in s) {
          L.bumper([x, y, z], d, s.turn);
          d = s.turn;
        } else if ('pins' in s) {
          L.pins([x, y, z], s.pins);
        } else if ('hat' in s) {
          L.hat([x, y, z], s.hat);
          [x, y, z] = s.hat;
        } else if ('fork' in s) {
          L.path([x, y, z], d, s.fork, { start: false }); // a side route (a decoy) from this tile
        } else throw new Error('Unknown path step ' + JSON.stringify(s));
      }
      return { pos: [x, y, z], dir: d };
    },
  };
  fn(L);
  lvl.blocks = [...cells.values()];
  const pinTotal = lvl.pins.reduce((s, p) => s + p.count, 0);
  if (pinTotal !== 10) throw new Error(`${meta.name}: ${pinTotal} pins (a frame has 10)`);
  return lvl;
}

export const ACTS = [
  { name: 'Act I', title: 'Smoke and Mirrors' },
  { name: 'Act II', title: 'The Escape Artist' },
];

export const LEVELS = [];
const add = (act, meta, fn) => LEVELS.push({ act, ...build(meta, fn) });

// ───────────────────────────── Act I: Smoke and Mirrors ─────────────────────────────

add(0, {
  id: 'opening-act', name: 'Opening Act', view: 0, turnOptional: true,
  tip: 'Tap Throw to bowl.',
  after: 'Those were two separate lanes. Turn the stage next time and see.',
}, (L) => {
  L.path([0, 0, 0], '+x', [3, { gap: 0, k: 3 }, 3, { pins: 10 }]);
});

add(0, {
  id: 'now-you-see-it', name: 'Now You See It', view: 3,
  tip: 'The lane is broken. Drag the stage (or use the turn buttons) until the pieces look joined. If they look joined, they are.',
}, (L) => {
  L.path([0, 0, 0], '+x', [3, { gap: 0, k: 2 }, 3, { pins: 10 }]);
});

add(0, {
  id: 'levitation', name: 'Levitation', view: 3,
  tip: 'A ledge higher up counts too, as long as it looks joined.',
}, (L) => {
  L.path([0, 0, 0], '+x', [2, { gap: 0, k: 2 }, 2, { gap: 0, k: 2 }, 1, { pins: 10 }]);
});

add(0, {
  id: 'misdirection', name: 'Misdirection', view: 2,
  tip: 'Two gaps, two angles. You can turn the stage while the ball rolls: time stops while it turns.',
}, (L) => {
  L.path([0, 0, 0], '+x', [2, { gap: 0, k: 2 }, 2, { gap: 1, k: -1 }, 2, { pins: 10 }]);
});

add(0, {
  id: 'trapdoor', name: 'Trapdoor', view: 1,
  tip: 'When nothing looks joined, the ball drops straight down. Sometimes that is the trick.',
}, (L) => {
  L.path([0, 2, 0], '+x', [2, { fork: [{ gap: 1, k: -1 }, 1] }, { drop: 2 }, 2, { gap: 3, k: 2 }, 2, { pins: 10 }]);
});

add(0, {
  id: 'card-trick', name: 'Card Trick', view: 0,
  tip: 'Gold bumpers turn the ball.',
}, (L) => {
  L.path([0, 0, 0], '+x', [3, { turn: '+z' }, 2, { gap: 1, k: 1 }, 2, { turn: '+x' }, 2, { pins: 10 }]);
});

add(0, {
  id: 'split-decision', name: 'Split Decision', view: 0,
  tip: 'Ten pins, two tables. Clear both with one ball for a strike.',
}, (L) => {
  L.path([0, 0, 0], '+x', [
    2, { fork: [{ gap: 2, k: -1 }, 3] },
    { gap: 3, k: 1 }, 1, { pins: 6 }, 1, { turn: '-z' }, 1, { gap: 2, k: 1 }, 1, { pins: 4 },
  ]);
});

add(0, {
  id: 'hat-trick', name: 'Hat Trick', view: 2,
  tip: 'Roll into one top hat, pop out of the other.',
}, (L) => {
  L.path([0, 0, 0], '+x', [2, { hat: [2, 2, 4] }, 1, { gap: 1, k: -1 }, 2, { pins: 10 }]);
});

add(0, {
  id: 'sawing-in-half', name: 'Sawing in Half', view: 1,
  tip: 'Quick hands. Turn, turn back, turn again.',
}, (L) => {
  L.path([0, 0, 0], '+x', [1, { gap: 0, k: 1 }, 1, { gap: 3, k: 1 }, 1, { gap: 0, k: 1 }, 1, { gap: 3, k: 1 }, 1, { pins: 10 }]);
});

add(0, {
  id: 'grand-illusion', name: 'Grand Illusion', view: 2,
  tip: 'Everything you have learned, in one throw.',
}, (L) => {
  L.path([0, 0, 0], '+x', [
    1, { pins: 3 }, 1, { gap: 0, k: 2 }, 1, { turn: '-z' }, 1, { pins: 3 }, 1,
    { drop: 2 }, { hat: [3, 3, -3] }, 1, { gap: 3, k: 1 }, 1, { pins: 4 },
  ]);
});

// ───────────────────────────── Act II: The Escape Artist ─────────────────────────────

add(1, {
  id: 'walking-through-a-wall', name: 'Walking Through a Wall', view: 0,
  tip: 'A lane that runs into a wall stops the ball dead. Find the one that slips past it.',
}, (L) => {
  L.path([0, 0, 0], '+x', [2, { fork: [{ gap: 0, k: 1 }] }, { gap: 1, k: -1 }, 3, { pins: 10 }]);
  L.box(5, 1, -1, 5, 2, 1); // the wall the decoy ledge runs into
});

add(1, {
  id: 'milk-can', name: 'The Milk Can', view: 1,
  tip: 'Dropped into the can, the only way out is up. Not every ledge leads out.',
}, (L) => {
  L.path([0, 3, 0], '+x', [
    1, { drop: 3 }, 1, { fork: [{ gap: 3, k: 1 }, 2] }, { gap: 0, k: 2 }, 1, { gap: 3, k: 1 }, 1, { pins: 10 },
  ]);
  L.lane(2, 1, -1, '+x', 2); // the can's walls
  L.lane(2, 1, 1, '+x', 2);
  L.box(1, 0, 0, 1, 2, 0);
});

add(1, {
  id: 'metamorphosis', name: 'Metamorphosis', view: 2,
  tip: 'The top hat sends the ball round again. Ten pins need both laps.',
}, (L) => {
  L.path([0, 0, 0], '+x', [
    2, { fork: [{ gap: 3, k: 1 }, 2, { pins: 6 }] }, { gap: 0, k: 1 }, 1, { pins: 4 }, 1, { hat: [-1, 0, 0] },
  ]);
});

add(1, {
  id: 'straitjacket', name: 'Straitjacket', view: 2,
  tip: 'Every bumper changes which corner you need. Think one turn ahead.',
}, (L) => {
  L.path([0, 0, 0], '+x', [
    1, { turn: '+z' }, 1, { fork: [{ gap: 3, k: -1 }, 2] }, { gap: 1, k: 1 }, { turn: '+x' }, 1,
    { gap: 3, k: 1 }, { turn: '+z' }, 1, { gap: 0, k: 1 }, 1, { pins: 10 },
  ]);
});

add(1, {
  id: 'vanishing-elephant', name: 'The Vanishing Elephant', view: 0,
  tip: 'Some routes hide behind the scenery. Turn the stage to find them.',
}, (L) => {
  L.path([0, 2, 0], '+x', [1, { gap: 2, k: -2 }, 3, { gap: 0, k: 1 }, 1, { pins: 10 }]);
  L.box(3, 0, 3, 6, 2, 4); // the elephant
});

add(1, {
  id: 'buried-alive', name: 'Buried Alive', view: 0,
  tip: 'Four pins at the bottom, six back at the top.',
}, (L) => {
  L.path([0, 5, 0], '+x', [
    1, { drop: 2 }, 1, { gap: 1, k: -2 }, 1, { pins: 4 }, 1, { gap: 0, k: 2 }, 1, { turn: '-z' }, 1, { gap: 3, k: 2 }, 1, { pins: 6 },
  ]);
});

add(1, {
  id: 'water-torture-cell', name: 'Water Torture Cell', view: 3,
  tip: 'Down, down, and back up for air. Turning too early is as bad as too late.',
}, (L) => {
  L.path([0, 4, 0], '+x', [1, { gap: 1, k: -2 }, 1, { fork: [{ gap: 0, k: 2 }, 1] }, { gap: 2, k: -1 }, 1, { gap: 0, k: 3 }, 1, { pins: 10 }]);
});

add(1, {
  id: 'spirit-cabinet', name: 'Spirit Cabinet', view: 3,
  tip: 'Two pairs of hats. Watch where each one sends the ball.',
}, (L) => {
  L.path([0, 0, 0], '+x', [
    1, { hat: [6, 2, -2] }, 1, { gap: 1, k: -1 }, { turn: '-z' }, 1, { pins: 5 }, 1, { hat: [0, 3, 4] }, 1,
    { gap: 3, k: 1 }, 1, { pins: 5 },
  ]);
});

add(1, {
  id: 'needle-trick', name: 'The Needle Trick', view: 2,
  tip: 'A spiral of needles. Keep turning the same way.',
}, (L) => {
  L.path([0, 0, 0], '+x', [
    1, { gap: 0, k: 1 }, { turn: '+z' }, { gap: 1, k: 1 }, { turn: '-x' }, { gap: 2, k: 1 }, { turn: '-z' },
    { gap: 3, k: 1 }, { turn: '+x' }, { gap: 0, k: 1 }, 1, { pins: 10 },
  ]);
});

add(1, {
  id: 'great-escape', name: 'The Great Escape', view: 1,
  tip: 'The final escape: three decks, one ball, and every trap from tonight.',
}, (L) => {
  L.path([0, 0, 0], '+x', [
    1, { pins: 3 }, 1, { fork: [{ gap: 3, k: 1 }, 1] }, { gap: 0, k: 1 }, { turn: '+z' }, { gap: 1, k: 1 }, 1, { pins: 3 }, 1,
    { fork: [{ gap: 2, k: -1 }, 1] }, { drop: 2 }, { turn: '-x' }, 1, { gap: 2, k: 1 }, { hat: [4, 4, -3] }, 1,
    { fork: [{ gap: 2, k: 1 }, 1] }, { gap: 1, k: 1 }, 1, { pins: 4 },
  ]);
});

export default LEVELS;
