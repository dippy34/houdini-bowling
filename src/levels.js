// Houdini Bowling: the levels.
//
// Each level is built with a small toolkit. The most useful tool is path(), which lays out the
// route the ball is meant to take and works out where each piece must float so that it lines up:
//
//   n                 n more tiles straight ahead
//   { gap: v, k }     a gap that view v bridges: the next platform floats k units up (k < 0: down),
//                     shifted along view v's line of sight so that it looks connected from there
//   { drop: h }       the next tile is h units straight down (the ball falls onto it)
//   { wall: h }       a real wall (h blocks tall) on the next tile; the ball bounces back
//   { vwall: v, k }   a block that, from view v, looks like it stands at the edge; the ball bounces
//   { lift: v, k }    a platform k units nearer to view v's camera, covering this tile from there;
//                     the route continues on it
//   { climb: k }      the next tile floats k (2 or more) units up in the next column: only the view
//                     from straight above, where heights don't show, joins the two
//   { rise: k }       a platform floats k (2 or more) units straight above this tile: seen from above
//                     it covers the ball, and the route continues on it
//   { jump: [a, u, s] }  the next platform starts a tiles past the next one, u units up and s to the
//                     side (s > 0: the next direction round, +x -> +z -> -x -> -z); some angle has
//                     to join them
//   { pad: [a, u, s] }   a platform a tiles ahead, u (1 or more) up and s to the side: from some angle it
//                     covers the ball's tile and picks the ball up; the route continues on it
//   { pin: true }     the pin stands on this tile
//   { at: [x,y,z] }   carry on from another tile; { dir: '+x' } faces another way (no blocks)
//   { fork: [...] }   a side route (usually a decoy), laid out with the same steps
//
// tools/check-levels.mjs solves every level and checks that each one can be solved with room to aim
// every move, that no angle gives a shortcut, that the camera has to move, that it takes the number
// of moves it says (moves), and that the view from above is needed where a level says so (needsTop).
// Levels 11 and 13-20 were picked from generated layouts that pass those checks.
import { VIEWS, DIRS, dirIndex, DIR_NAMES } from './logic.js';

const flip = (d) => DIR_NAMES[(dirIndex(d) + 2) % 4];

export function build(meta, fn) {
  const cells = new Map();
  const lvl = { ...meta, blocks: [], start: null, pin: null };
  const L = {
    block(x, y, z) { cells.set(`${x},${y},${z}`, [x, y, z]); },
    lane(x, y, z, dir, len) {
      const [dx, dz] = DIRS[dirIndex(dir)];
      for (let i = 0; i < len; i++) L.block(x + dx * i, y, z + dz * i);
    },
    box(x0, y0, z0, x1, y1, z1) {
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) L.block(x, y, z);
    },
    start(pos, dir) { L.block(...pos); lvl.start = { pos, dir }; },
    pin(pos) { L.block(...pos); lvl.pin = pos; },
    /** Lay out a route; returns the last tile and direction. */
    path(pos, dir, steps, { start = true } = {}) {
      let [x, y, z] = pos, d = dir;
      if (start) L.start(pos, dir); else L.block(x, y, z);
      for (const s of steps) {
        const [dx, dz] = DIRS[dirIndex(d)];
        const toward = (v) => (dx !== 0 ? dx === VIEWS[v].sx : dz === VIEWS[v].sz);
        if (typeof s === 'number') {
          for (let i = 0; i < s; i++) { x += dx; z += dz; L.block(x, y, z); }
        } else if ('gap' in s) {
          const { sx, sz } = VIEWS[s.gap];
          // Seen from a corner, a platform can only look connected if it climbs toward the camera
          // or sinks away from it; otherwise its side face covers the seam.
          if (!s.k || (s.k > 0) !== toward(s.gap)) {
            throw new Error(`${meta.name}: a gap heading ${d} cannot ${s.k > 0 ? 'climb' : 'sink'} in view ${s.gap}`);
          }
          x += dx + s.k * sx; y += s.k; z += dz + s.k * sz;
          L.block(x, y, z);
        } else if ('drop' in s) {
          x += dx; y -= s.drop; z += dz;
          L.block(x, y, z);
        } else if ('wall' in s) {
          for (let i = 0; i <= (s.wall === true ? 1 : s.wall); i++) L.block(x + dx, y + i, z + dz);
          d = flip(d);
        } else if ('vwall' in s) {
          // only a face turned toward the camera can pass for a wall, so the ball must head away
          if (!s.k || toward(s.vwall)) throw new Error(`${meta.name}: a ball heading ${d} cannot meet a wall in view ${s.vwall}`);
          const { sx, sz } = VIEWS[s.vwall];
          L.block(x + dx + s.k * sx, y + 1 + s.k, z + dz + s.k * sz);
          d = flip(d);
        } else if ('lift' in s) {
          const { sx, sz } = VIEWS[s.lift], k = s.k ?? 1;
          if (k <= 0) throw new Error(`${meta.name}: a lift must come toward the camera (k > 0)`);
          x += k * sx; y += k; z += k * sz;
          L.block(x, y, z);
        } else if ('jump' in s) {
          const [a, u, side] = s.jump, [px, pz] = DIRS[(dirIndex(d) + 1) % 4];
          if (!a && !u && !side) throw new Error(`${meta.name}: a jump of [0, 0, 0] is just the next tile`);
          x += dx * (1 + a) + px * side; y += u; z += dz * (1 + a) + pz * side;
          L.block(x, y, z);
        } else if ('pad' in s) {
          const [a, u, side] = s.pad, [px, pz] = DIRS[(dirIndex(d) + 1) % 4];
          if (!(u >= 1)) throw new Error(`${meta.name}: a pad must float at least 1 unit up`);
          x += dx * a + px * side; y += u; z += dz * a + pz * side;
          L.block(x, y, z);
        } else if ('climb' in s) {
          // one unit up would be a real wall; two or more is a separate platform
          if (!(s.climb >= 2)) throw new Error(`${meta.name}: a climb must go at least 2 units up`);
          x += dx; y += s.climb; z += dz;
          L.block(x, y, z);
        } else if ('rise' in s) {
          if (!(s.rise >= 2)) throw new Error(`${meta.name}: a platform 1 unit up would sit on the tile`);
          y += s.rise;
          L.block(x, y, z);
        } else if ('pin' in s) {
          L.pin([x, y, z]);
        } else if ('at' in s) {
          [x, y, z] = s.at;
          L.block(x, y, z);
        } else if ('dir' in s) {
          d = s.dir;
        } else if ('fork' in s) {
          L.path([x, y, z], d, s.fork, { start: false }); // a side route (a decoy) from this tile
        } else throw new Error('Unknown path step ' + JSON.stringify(s));
      }
      return { pos: [x, y, z], dir: d };
    },
  };
  fn(L);
  lvl.blocks = [...cells.values()];
  if (!lvl.start) throw new Error(`${meta.name}: no start`);
  if (!lvl.pin) throw new Error(`${meta.name}: no pin`);
  return lvl;
}

export const LEVELS = [];
const add = (meta, fn) => LEVELS.push(build(meta, fn));

add({
  id: 'first-roll', name: 'First roll', view: 0, moves: 0, turnOptional: true,
  tip: 'Tap play to roll the ball to the pin.',
  after: 'Those were two separate platforms. From here they only looked connected.',
}, (L) => {
  L.path([0, 0, 0], '+x', [3, { gap: 0, k: 2 }, 2, { pin: true }]);
});

add({
  id: 'turn', name: 'Turn', view: 1, moves: 1,
  tip: 'Drag to turn the world. When the path looks connected, it is connected.',
}, (L) => {
  L.path([0, 0, 0], '+x', [2, { gap: 0, k: 2 }, 2, { pin: true }]);
});

add({
  id: 'down', name: 'Down', view: 0, moves: 1,
  tip: 'A lower platform works too, as long as it looks connected.',
}, (L) => {
  L.path([0, 2, 0], '+x', [2, { gap: 1, k: -2 }, 2, { pin: true }]);
});

add({
  id: 'mid-roll', name: 'Mid-roll', view: 3, moves: 2,
  tip: 'You can turn while the ball rolls. Time waits while you turn.',
}, (L) => {
  L.path([0, 0, 0], '+x', [2, { gap: 0, k: 1 }, 1, { gap: 1, k: -1 }, 2, { pin: true }]);
});

add({
  id: 'drop', name: 'Drop', view: 0, moves: 1,
  tip: 'When nothing looks connected, the ball drops straight down.',
}, (L) => {
  // the view the second gap needs would send the ball onto a dead end at the first one
  L.path([0, 2, 0], '+x', [2, { fork: [{ gap: 3, k: 1 }, 1] }, { drop: 2 }, 2, { gap: 3, k: 1 }, 2, { pin: true }]);
});

add({
  id: 'bounce', name: 'Bounce', view: 1, moves: 1,
  tip: 'Walls bounce the ball back.',
}, (L) => {
  L.path([2, 0, 0], '+x', [2, { wall: 1 }, 4, { gap: 0, k: -1 }, 1, { pin: true }]);
});

add({
  id: 'fake-wall', name: 'Fake wall', view: 1, moves: 2,
  tip: 'A block that looks like it stands in the way is in the way.',
}, (L) => {
  L.path([2, 0, 0], '-x', [2, { vwall: 0, k: -2 }, 2, { gap: 1, k: -1 }, 1, { pin: true }]);
});

add({
  id: 'pick-up', name: 'Pick-up', view: 1, moves: 1,
  tip: 'A platform that passes in front of the ball picks it up.',
}, (L) => {
  L.path([0, 0, 0], '+x', [1, { fork: [1] }, { lift: 0, k: 2 }, 3, { pin: true }]);
});

add({
  id: 'before-you-roll', name: 'Before you roll', view: 0, moves: 1,
  tip: 'Turning the world can move the ball, even before it rolls.',
}, (L) => {
  L.path([0, 0, 0], '+x', [{ lift: 3, k: 1 }, 3, { pin: true }]);
});

add({
  id: 'from-above', name: 'From above', view: 1, moves: 1,
  tip: 'Drag up or down to tilt. From straight above, heights don\'t show.',
  after: 'Those two platforms were three floors apart.',
}, (L) => {
  L.path([0, 0, 0], '+x', [2, { climb: 3 }, 2, { pin: true }]);
});

add({
  id: 'overhead-2', name: 'Overhead', view: 3, needsTop: true, moves: 2,
  tip: 'From straight above, a platform overhead covers the ball and picks it up.',
}, (L) => {
  L.path([0, 0, 0], '+x', [2, { jump: [1, 0, 0] }, 2, 0, { wall: 1 }, 1, { fork: [{ jump: [0, 2, 0] }, 1] }, { jump: [2, 0, -2] }, 1, { pin: true }]);
});

add({
  id: 'up-and-back', name: 'Up and back', view: 1, moves: 2,
  tip: 'Some paths only work on the way back.',
}, (L) => {
  L.path([0, 0, 0], '+x', [2, { gap: 0, k: 1 }, 1, { wall: 1 }, 1, { gap: 3, k: -1 }, 2, { pin: true }]);
});

add({
  id: 'hold-the-wall-2', name: 'Hold the wall', view: 3, moves: 2,
  tip: 'Keep the wall up until the ball has bounced off it.',
}, (L) => {
  L.path([0, 0, 0], '+x', [1, { vwall: 1, k: -1 }, 2, { rise: 2 }, 1, { drop: 2 }, 1, { pin: true }]);
});

add({
  id: 'down-and-up', name: 'Down and up', view: 2, moves: 2,
}, (L) => {
  L.path([0, 0, 0], '+x', [2, { fork: [{ jump: [1, -1, -2] }, 0] }, { jump: [1, -2, -2] }, 1, { pad: [-1, 2, 2] }, 1, { pin: true }]);
});

add({
  id: 'stairs-2', name: 'Stairs', view: 3, moves: 3,
  tip: 'Up one, then all the way down.',
}, (L) => {
  L.path([0, 0, 0], '+x', [1, { pad: [1, 1, 0] }, 2, { jump: [1, -2, 0] }, 1, { jump: [0, -3, -1] }, 1, { pin: true }]);
});

add({
  id: 'roof-garden', name: 'Roof garden', view: 3, moves: 3,
}, (L) => {
  L.path([0, 0, 0], '+x', [1, { vwall: 2, k: -1 }, 1, { jump: [1, -2, 2] }, 1, { rise: 2 }, 1, { pin: true }]);
});

add({
  id: 'elevator-2', name: 'Elevator', view: 0, moves: 3,
}, (L) => {
  L.path([0, 0, 0], '+x', [1, { pad: [-1, 1, -2] }, 1, { vwall: 2, k: 1 }, 2, { drop: 3 }, 2, { rise: 2 }, { fork: [{ jump: [0, 1, 2] }, 0] }, 1, { pin: true }]);
});

add({
  id: 'switchback-2', name: 'Switchback', view: 0, moves: 3,
}, (L) => {
  L.path([0, 0, 0], '+x', [2, { jump: [1, 2, 0] }, 1, 0, { wall: 1 }, 1, { jump: [0, -2, -1] }, 1, { vwall: 3, k: -2 }, 3, { pin: true }]);
});

add({
  id: 'hopscotch', name: 'Hopscotch', view: 3, moves: 3,
}, (L) => {
  L.path([0, 0, 0], '+x', [1, { jump: [0, -1, -1] }, 1, { jump: [0, 1, 0] }, 1, { jump: [0, -1, -2] }, 2, { pin: true }]);
});

add({
  id: 'rooftops-2', name: 'Rooftops', view: 0, moves: 4,
}, (L) => {
  L.path([0, 0, 0], '+x', [1, { jump: [2, -2, -1] }, 1, { vwall: 2, k: 2 }, 3, { climb: 2 }, 1, { jump: [1, -2, 1] }, 1, { pin: true }]);
});

export default LEVELS;
