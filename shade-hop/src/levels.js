// The levels: six made by hand to teach the game, then an endless run of generated towns, and one
// daily town for everybody. Generated levels are stored compactly in levels-data.js (made by
// tools/build-levels.mjs, every one checked by tools/check-levels.mjs); past the stored ones they are
// generated on the spot from the same seeds.
import { generate, TIERS } from './generator.js';
import { CAMPAIGN, DAILY, DAILY_FROM } from './levels-data.js';

export const TUTORIAL = [
  {
    id: 't1', name: 'Stay in the shade', sunOptional: true,
    tip: 'Tap a tile in the shade to hop there. Ice melts in the sun.',
    w: 5, d: 5, start: [1, 2], goal: [4, 2],
    blocks: [{ x: 0, z: 2, h: 2 }, { x: 3, z: 0, h: 1 }, { x: 1, z: 4, w: 2, h: 1 }],
  },
  {
    id: 't2', name: 'Move the sun',
    tip: 'Drag the sun across the sky. Shadows swing with it.',
    w: 5, d: 6, start: [2, 1], goal: [2, 4], sun: { from: 0.3, low: 24, high: 45 },
    blocks: [{ x: 2, z: 0, h: 3 }, { x: 0, z: 2, h: 1 }, { x: 4, z: 3, h: 2 }, { x: 0, z: 5, w: 2, h: 1 }],
  },
  {
    id: 't3', name: 'Too hot',
    tip: 'The sun stops before your cube would melt. Hop into fresh shade, then keep going.',
    w: 5, d: 5, start: [3, 0], goal: [2, 3], sun: { high: 56 },
    blocks: [{ x: 2, z: 0, h: 3 }, { x: 0, z: 3, h: 1 }, { x: 4, z: 4, h: 2 }],
  },
  {
    id: 't4', name: 'Midday',
    tip: 'Shadows are shortest at midday. Stay close to tall buildings.',
    w: 6, d: 6, start: [4, 1], goal: [0, 1],
    blocks: [{ x: 2, z: 1, w: 2, h: 3 }, { x: 5, z: 4, h: 1 }, { x: 0, z: 4, d: 2, h: 2 }, { x: 4, z: 5, h: 3 }],
  },
  {
    id: 't5', name: 'Umbrella',
    tip: 'An umbrella’s shade lands beside it when the sun is low.',
    w: 5, d: 6, start: [4, 0], goal: [3, 3],
    blocks: [{ x: 0, z: 3, h: 3 }, { x: 0, z: 0, h: 2 }, { x: 4, z: 4, h: 1 }],
    umbrellas: [{ x: 1, z: 1 }],
  },
  {
    id: 't6', name: 'Plan ahead',
    tip: 'Some shade runs out. If you get stuck, undo.',
    w: 5, d: 6, start: [3, 0], goal: [3, 5],
    blocks: [{ x: 3, z: 3, h: 3 }, { x: 0, z: 0, w: 2, h: 3 }, { x: 0, z: 4, h: 1 }],
  },
];

// --- generated levels ---------------------------------------------------------------------------
export const CAMPAIGN_SEED = 1000;
export const DAILY_SEED = 500000;

/** Difficulty of the k-th generated campaign level (k = 0 is level 7): a slow climb with breathers. */
export function campaignTier(k) {
  const n = k + TUTORIAL.length + 1; // level number
  const T = Object.fromEntries(TIERS.map((t) => [t.name, t]));
  if (n <= 18) return T.easy;
  if (n <= 40) return n % 4 === 0 ? T.easy : T.medium;
  if (n <= 80) return n % 4 === 0 ? T.medium : T.hard;
  return n % 4 === 0 ? T.hard : T.expert;
}

/** Daily difficulty by weekday, easy on Monday up to expert on Saturday. */
const WEEK = ['hard', 'easy', 'medium', 'medium', 'hard', 'hard', 'expert']; // Sunday first
export function dailyTier(date) {
  return TIERS.find((t) => t.name === WEEK[weekday(date)]);
}

const FIRST = ['Lemon', 'Mint', 'Peach', 'Pebble', 'Willow', 'Breezy', 'Sandy', 'Honey', 'Clover', 'Maple', 'Coral', 'Olive',
  'Saffron', 'Juniper', 'Cedar', 'Marigold', 'Poppy', 'Daisy', 'Fig', 'Plum', 'Apricot', 'Basil', 'Melon', 'Cherry', 'Orchard',
  'Lantern', 'Pigeon', 'Cobble', 'Mango', 'Thistle', 'Sorrel', 'Quince'];
const SECOND = ['Lane', 'Row', 'Court', 'Square', 'Corner', 'Yard', 'Street', 'Place', 'Walk', 'Alley', 'Terrace', 'Market',
  'Plaza', 'Close', 'Mews', 'Gardens', 'Steps', 'Hill'];
function placeName(seed) {
  const h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  return `${FIRST[h % FIRST.length]} ${SECOND[(h >>> 8) % SECOND.length]}`;
}

/** Compact level text: "w,d,low,high,sx,sz,gx,gz|blocks xzwdh…|trees xz…|umbrellas xz…". */
export function encode(L) {
  const head = [L.w, L.d, L.sun.low, L.sun.high, ...L.start, ...L.goal].join(',');
  const blocks = L.blocks.map((b) => `${b.x}${b.z}${b.w || 1}${b.d || 1}${b.h}`).join('');
  const pairs = (list) => (list || []).map((t) => `${t.x}${t.z}`).join('');
  return `${head}|${blocks}|${pairs(L.trees)}|${pairs(L.umbrellas)}`;
}
export function decode(text, extra = {}) {
  const [head, b, t, u] = text.split('|');
  const [w, d, low, high, sx, sz, gx, gz] = head.split(',').map(Number);
  const blocks = [], trees = [], umbrellas = [];
  for (let i = 0; i + 4 < b.length; i += 5) blocks.push({ x: +b[i], z: +b[i + 1], w: +b[i + 2], d: +b[i + 3], h: +b[i + 4] });
  for (let i = 0; i + 1 < t.length; i += 2) trees.push({ x: +t[i], z: +t[i + 1] });
  for (let i = 0; i + 1 < u.length; i += 2) umbrellas.push({ x: +u[i], z: +u[i + 1] });
  return { w, d, sun: { low, high }, start: [sx, sz], goal: [gx, gz], blocks, trees, umbrellas, ...extra };
}

/** Past the stored levels, make one on the spot (the same seed always gives the same level). */
function makeLevel(seed, tier, id) {
  for (let s = seed; ; s += 1000003) {
    const r = generate(s, tier, { id });
    if (r) return r.level;
  }
}

/** The campaign level at a 0-based index (endless). */
export function levelAt(index) {
  if (index < TUTORIAL.length) return { ...TUTORIAL[index], number: index + 1 };
  const k = index - TUTORIAL.length, seed = CAMPAIGN_SEED + k, tier = campaignTier(k);
  const extra = { id: `c${k}`, name: placeName(seed), number: index + 1, tier: tier.name };
  if (k < CAMPAIGN.length) return decode(CAMPAIGN[k], extra);
  return { ...makeLevel(seed, tier, extra.id), ...extra };
}

// --- the daily town -------------------------------------------------------------------------------
const dayMs = 86400000;
const utc = (date) => { const [y, m, d] = date.split('-').map(Number); return Date.UTC(y, m - 1, d); };
export const weekday = (date) => new Date(utc(date)).getUTCDay();
/** Daily number: 1 on the first day. */
export const dailyNumber = (date) => Math.round((utc(date) - utc(DAILY_FROM)) / dayMs) + 1;
/** Today's local date as YYYY-MM-DD. */
export function today(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function dailyLevel(date) {
  const n = dailyNumber(date), tier = dailyTier(date);
  const extra = { id: `d${date}`, name: `Daily #${n}`, number: n, tier: tier.name, daily: date };
  if (n >= 1 && n <= DAILY.length) return decode(DAILY[n - 1], extra);
  return { ...makeLevel(DAILY_SEED + n, tier, extra.id), ...extra };
}
