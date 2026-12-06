// The sun's path through one level's day, and the clock.
//
// Day progress u runs from 0 (morning) to 1 (evening). The board is seen from above with its far side at
// the top of the screen. The sun rises on the left, passes high over the far side at midday and sets on the
// right. So shadows swing from pointing right, through pointing down the screen, to pointing left, and they
// are shortest at midday.
export const DEG = Math.PI / 180;

/**
 * A level may change the sun: `from`/`to` pick part of the whole day (0 = 6:00, 1 = 18:00), `low` is the
 * sun's height above the horizon at sunrise and sunset and `high` its height at midday, in degrees.
 */
export const SUN = Object.freeze({ from: 0, to: 1, low: 24, high: 64 });

/**
 * Where the sun is at day progress u.
 * cot: shadow length per unit of height; (sx, sz): unit direction shadows point in, on the ground;
 * (lx, ly, lz): unit vector from the ground toward the sun.
 */
export function sunAt(u, sun = SUN) {
  const d = sun.from + (sun.to - sun.from) * u;
  const a = Math.PI * d;
  const elev = (sun.low + (sun.high - sun.low) * Math.sin(Math.PI * d)) * DEG;
  const ce = Math.cos(elev), se = Math.sin(elev);
  const sx = Math.cos(a), sz = Math.sin(a);
  return { u, d, elev, cot: ce / se, sx, sz, lx: -sx * ce, ly: se, lz: -sz * ce };
}

/** Minutes after midnight at day progress u. */
export const clockMinutes = (u, sun = SUN) => 360 + 720 * (sun.from + (sun.to - sun.from) * u);

/** "10:35": the clock at day progress u, to five minutes. */
export function clockLabel(u, sun = SUN) {
  const m = Math.round(clockMinutes(u, sun) / 5) * 5;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}
