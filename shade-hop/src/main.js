// The game: screens, controls (tap to hop, drag to move the sun), hints, stars, the daily town and
// saved progress. The rules live in game.js; this file only asks them.
import { World } from './world.js';
import { Game } from './game.js';
import { solve } from './solver.js';
import { levelAt, dailyLevel, today, dailyNumber, weekday, TUTORIAL } from './levels.js';
import { clockLabel } from './sun.js';
import { Sound } from './audio.js';
import { platform } from './platform.js';
import { SKINS, skinById } from './skins.js';

const $ = (id) => document.getElementById(id);
const body = document.body;
const sound = new Sound();
const HINTS_PER_DAY = 3;
const PAR_MARGIN = 0.015;
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// --- saved progress (this browser only) -------------------------------------------------------------
const SAVE_KEY = 'shade-hop-v1';
const save = (() => {
  const base = { stars: {}, best: {}, next: 0, hints: { day: '', left: HINTS_PER_DAY }, daily: {}, streak: { last: '', count: 0 }, skin: 'ice', sound: true, seen: {} };
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    if (s && typeof s === 'object') return { ...base, ...s, hints: { ...base.hints, ...s.hints }, streak: { ...base.streak, ...s.streak }, seen: { ...s.seen } };
  } catch { /* storage may be missing */ }
  return base;
})();
const persist = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch { /* fine */ } };
const totalStars = () => Object.values(save.stars).reduce((a, b) => a + b, 0);
function hintsLeft() {
  if (save.hints.day !== today()) { save.hints = { day: today(), left: HINTS_PER_DAY }; persist(); }
  return save.hints.left;
}

// --- state ------------------------------------------------------------------------------------------
let stage = null;
let screen = 'home';
let mode = 'campaign', index = 0, level = null, world = null, game = null, par = 0;
let hintsUsed = 0, hintSun = null /* { sun, lo, hi, hop } */, stoppedShown = false, held = -1, replaying = false, keySun = null, replayToken = null;

function setScreen(s) {
  screen = s;
  body.className = `screen-${s}`;
  requestAnimationFrame(layout);
}

// --- layout -----------------------------------------------------------------------------------------
let barSpace = 90; // height under the board taken by the move buttons (measured while they show)
function layout() {
  if (!stage) return;
  const W = window.innerWidth, H = window.innerHeight;
  let top, bottom;
  if (screen === 'home') {
    top = document.querySelector('.brand').getBoundingClientRect().bottom + 6;
    bottom = document.querySelector('.home-actions').getBoundingClientRect().top - 6;
  } else {
    top = $('sunband').getBoundingClientRect().bottom + 4;
    const tip = $('tip'), bar = $('bar');
    if (bar.getClientRects().length) barSpace = H - bar.getBoundingClientRect().top;
    bottom = (screen === 'play' && !tip.hidden ? tip.getBoundingClientRect().top : H - barSpace) - 4;
  }
  if (bottom - top < 140) { top = Math.max(0, top - 40); bottom = Math.min(H, bottom + 40); }
  stage.setRegion(0, top, W, Math.max(100, bottom - top));
  drawArc();
}
window.addEventListener('resize', () => requestAnimationFrame(layout));

// --- the sky and the sun's track ---------------------------------------------------------------------
const SKY = [
  [0, '#ffc9a3', '#fff0e0'], [0.22, '#ffe2b6', '#fff7ea'], [0.5, '#a8dcff', '#eef8ff'], [0.78, '#ffdca6', '#fff4e2'], [1, '#ffa985', '#ffe3d0'],
];
const mix = (a, b, t) => {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16)), pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `rgb(${pa.map((v, k) => Math.round(v + (pb[k] - v) * t)).join(',')})`;
};
function paintSky(d) {
  let k = 0;
  while (k < SKY.length - 2 && d > SKY[k + 1][0]) k++;
  const [d0, a0, b0] = SKY[k], [d1, a1, b1] = SKY[k + 1], t = Math.min(1, Math.max(0, (d - d0) / (d1 - d0)));
  body.style.setProperty('--sky1', mix(a0, a1, t));
  body.style.setProperty('--sky2', mix(b0, b1, t));
}

/** Geometry of the sun's track in the band (CSS px). d is the fraction of the whole day 0..1. */
function arcGeom() {
  const band = $('sunband'), W = band.clientWidth, H = band.clientHeight;
  const rx = Math.min(W / 2 - 34, 330), ry = Math.max(30, H - 40), cx = W / 2, cy = H - 12;
  return { W, H, rx, ry, cx, cy, at: (d) => { const a = Math.PI * (1 - d); return [cx + rx * Math.cos(a), cy - ry * Math.sin(a)]; } };
}
const dayOf = (u) => world.sun.from + (world.sun.to - world.sun.from) * u;
const uOf = (d) => (d - world.sun.from) / (world.sun.to - world.sun.from);

function arcPath(g, d0, d1) {
  if (d1 - d0 < 1e-4) return '';
  const steps = Math.max(2, Math.ceil((d1 - d0) * 64));
  let p = '';
  for (let k = 0; k <= steps; k++) { const [x, y] = g.at(d0 + ((d1 - d0) * k) / steps); p += `${k ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`; }
  return p;
}

function drawArc() {
  if (!world || !game) return;
  const g = arcGeom(), svg = $('arc');
  const from = world.sun.from, to = world.sun.to, d = dayOf(game.u), lim = dayOf(game.limit());
  const parts = [];
  parts.push(`<path d="${arcPath(g, 0, 1)}" fill="none" stroke="rgba(34,50,79,.16)" stroke-width="2" stroke-dasharray="2 7" stroke-linecap="round"/>`);
  parts.push(`<path d="${arcPath(g, from, to)}" fill="none" stroke="rgba(255,255,255,.8)" stroke-width="7" stroke-linecap="round"/>`);
  parts.push(`<path d="${arcPath(g, from, d)}" fill="none" stroke="#ffc23d" stroke-width="7" stroke-linecap="round"/>`);
  if (!game.won && screen !== 'home') {
    // how long the cube's tile stays in the shade: blue, with a coral stop where it ends
    parts.push(`<path d="${arcPath(g, d, lim)}" fill="none" stroke="#5d82d6" stroke-width="7" stroke-linecap="round" opacity=".85"/>`);
    if (game.limit() < 1) { const [x, y] = g.at(lim); parts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5.5" fill="#ff7a59" stroke="#fff" stroke-width="2"/>`); }
    if (held >= 0 && held !== game.tile) {
      for (const [a, b] of game.tileShade(held)) {
        const s = Math.max(dayOf(a), d), e = dayOf(b);
        if (e > s) parts.push(`<path d="${arcPath(g, s, e)}" fill="none" stroke="#2f7bf5" stroke-width="3" stroke-linecap="round" transform="translate(0,-9)"/>`);
      }
    }
    if (hintSun) {
      parts.push(`<path d="${arcPath(g, dayOf(hintSun.lo), dayOf(hintSun.hi))}" fill="none" stroke="#f29b16" stroke-width="13" stroke-linecap="round" opacity=".38"/>`);
      const [x, y] = g.at(dayOf(hintSun.sun));
      parts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="15" fill="none" stroke="#f29b16" stroke-width="2.5" stroke-dasharray="4 4"/>`);
    }
  }
  svg.innerHTML = parts.join('');
  const [sx, sy] = g.at(d);
  $('sun').style.left = `${sx}px`;
  $('sun').style.top = `${sy}px`;
  const clock = $('clock');
  clock.textContent = clockLabel(game.u, world.sun);
  // the time sits just inside the track, beside the sun
  const vx = g.cx - sx, vy = g.cy - sy, len = Math.hypot(vx, vy) || 1;
  clock.style.left = `${Math.min(g.W - 32, Math.max(32, sx + (vx / len) * 54))}px`;
  clock.style.top = `${Math.min(g.H - 12, Math.max(12, sy + (vy / len) * 38))}px`;
}

/** Day fraction under a pointer, measured round the track's centre. */
function pointerDay(e) {
  const g = arcGeom(), r = $('sunband').getBoundingClientRect();
  const nx = (e.clientX - r.left - g.cx) / g.rx, ny = (g.cy - (e.clientY - r.top)) / g.ry;
  return 1 - Math.atan2(Math.max(ny, 0.05), nx) / Math.PI;
}

// --- toasts -------------------------------------------------------------------------------------------
let toastTimer = 0;
function toast(text, ms = 2400) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  if (ms > 0) toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
const hideToast = () => { clearTimeout(toastTimer); $('toast').classList.remove('show'); };
function once(key, text) { if (save.seen[key]) return; save.seen[key] = 1; persist(); toast(text, 3600); }

// --- playing ------------------------------------------------------------------------------------------
function startLevel(lvl, m, idx = 0, log = null) {
  mode = m; index = idx; level = lvl;
  world = new World(lvl);
  game = new Game(world);
  const best = solve(world, { margin: PAR_MARGIN });
  par = best.solved ? best.hops : solve(world).hops;
  hintsUsed = 0; hintSun = null; stoppedShown = false; held = -1; replaying = false; replayToken = null;
  stage.load(world, skinById(save.skin));
  if (log) { for (const a of log) game.apply(a); stage.placeCube(game.tile); }
  $('lvl-no').textContent = m === 'daily' ? `${DAY_NAMES[weekday(lvl.daily)]} · ${lvl.tier}` : `Level ${lvl.number}`;
  $('lvl-name').textContent = lvl.name;
  $('par').textContent = `par ${par}`;
  const tip = $('tip');
  tip.hidden = !lvl.tip;
  tip.textContent = lvl.tip || '';
  updateHintBadge();
  hideToast();
  setScreen('play');
  refresh();
  platform.gameplayStart();
}

function updateHintBadge() {
  const b = $('hint-count'), free = level && level.id.startsWith('t');
  b.textContent = free ? 'free' : String(hintsLeft());
  b.classList.toggle('free', !!free);
}

function refresh() {
  if (!game) return;
  stage.setSun(game.u);
  paintSky(dayOf(game.u));
  stage.setDots(game.won ? [] : game.reachable());
  $('hops').textContent = game.hops;
  $('hops-label').textContent = game.hops === 1 ? 'hop' : 'hops';
  $('btn-undo').disabled = !game.history.length;
  const atStop = !game.won && game.limit() < 1 && game.u >= game.limit() - 1e-9;
  stage.setMood(game.won ? 'joy' : atStop ? 'hot' : 'happy');
  drawArc();
  if (!game.won && atStop && !game.alive()) toast('No way to the cooler from here. Undo, or start over.', 0);
}

function afterAction() {
  hintSun = null;
  hideToast();
  refresh();
}

function tapTile(tile) {
  if (!game || game.won || stage.busy || replaying) return;
  if (tile < 0) return;
  if (tile === game.tile) { stage.ping(tile, 'no'); return; }
  const path = game.pathTo(tile);
  if (!path) {
    stage.ping(tile, 'no');
    sound.nope();
    if (world.blocked[tile]) return;
    if (!game.shaded(tile)) once('lit', 'That tile is in the sun. Hop only onto shade.');
    else toast('No shady way there right now.');
    return;
  }
  for (const t of path) game.hop(t);
  stage.hopAlong(path);
  afterAction();
}

let hopCount = 0;
function onHopStart() { sound.hop(hopCount++); try { navigator.vibrate?.(8); } catch { /* fine */ } }
function onHopEnd(tile) {
  if (stage.busy) return;
  if (game.won && tile === world.goal && !replaying) win();
  refresh();
}

/** Move the sun during a drag; handles the stop at the edge of the cube's shade. */
function sunTo(target) {
  const before = game.u;
  const r = game.setSun(target);
  if (r.u !== before) sound.tick(dayOf(r.u));
  if (r.stopped && !stoppedShown) {
    stoppedShown = true;
    sound.sizzle();
    stage.sweat();
    const s = $('sun');
    s.classList.remove('stopped'); void s.offsetWidth; s.classList.add('stopped');
    once('stop', 'The sun stops before your cube would melt. Hop into fresh shade.');
    try { navigator.vibrate?.(18); } catch { /* fine */ }
  } else if (!r.stopped) stoppedShown = false;
  refresh();
}

function beginSunDrag() {
  if (!game || game.won || stage.busy || replaying) return false;
  if (!game.beginSun()) return false;
  hideToast();
  stoppedShown = false;
  return true;
}
function endSunDrag() {
  if (!game.drag) return;
  const moved = game.endSun();
  $('sun').classList.remove('stopped');
  if (hintSun && game.u >= hintSun.lo - 1e-9 && game.u <= hintSun.hi + 1e-9) {
    stage.ping(hintSun.hop, 'hint');
    hintSun = null;
  }
  if (moved) once('moved', 'Shadows follow the sun. Find a shady way to the cooler.');
  refresh();
}

// pointer input on the board: a tap hops, a sideways drag moves the sun, a long press shows a tile's shade times
const canvas = $('view');
let ptr = null;
canvas.addEventListener('pointerdown', (e) => {
  sound.wake();
  if (screen !== 'play' || ptr) return;
  ptr = { id: e.pointerId, x: e.clientX, y: e.clientY, mode: 'tap', u0: game.u };
  canvas.setPointerCapture?.(e.pointerId);
  ptr.timer = setTimeout(() => {
    if (!ptr || ptr.mode !== 'tap') return;
    const t = stage.pick(ptr.x, ptr.y);
    if (t >= 0 && !world.blocked[t] && t !== world.goal) { held = t; ptr.mode = 'hold'; drawArc(); once('hold', 'The blue marks on the sun’s track show when this tile is in the shade.'); }
  }, 380);
});
canvas.addEventListener('pointermove', (e) => {
  if (!ptr || e.pointerId !== ptr.id) return;
  const dx = e.clientX - ptr.x, dy = e.clientY - ptr.y;
  if (ptr.mode === 'tap' && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
    clearTimeout(ptr.timer);
    if (beginSunDrag()) { ptr.mode = 'sun'; ptr.x0 = e.clientX; ptr.u0 = game.u; } else ptr.mode = 'none';
  } else if (ptr.mode === 'tap' && Math.hypot(dx, dy) > 14) { clearTimeout(ptr.timer); ptr.mode = 'none'; }
  if (ptr.mode === 'sun') {
    const g = arcGeom(), span = world.sun.to - world.sun.from;
    sunTo(ptr.u0 + (e.clientX - ptr.x0) / (Math.PI * g.rx) / span);
  }
});
const endPtr = (e) => {
  if (!ptr || e.pointerId !== ptr.id) return;
  clearTimeout(ptr.timer);
  if (ptr.mode === 'tap' && e.type === 'pointerup') tapTile(stage.pick(e.clientX, e.clientY));
  if (ptr.mode === 'sun') endSunDrag();
  if (ptr.mode === 'hold') { held = -1; drawArc(); }
  ptr = null;
};
canvas.addEventListener('pointerup', endPtr);
canvas.addEventListener('pointercancel', endPtr);

// pointer input on the sun's track: drag the sun along it
const band = $('sunband');
let bandPtr = null;
band.addEventListener('pointerdown', (e) => {
  sound.wake();
  if (screen !== 'play' || bandPtr) return;
  e.preventDefault();
  if (!beginSunDrag()) return;
  bandPtr = { id: e.pointerId, d0: pointerDay(e), u0: game.u };
  band.setPointerCapture?.(e.pointerId);
});
band.addEventListener('pointermove', (e) => {
  if (!bandPtr || e.pointerId !== bandPtr.id) return;
  sunTo(bandPtr.u0 + (pointerDay(e) - bandPtr.d0) / (world.sun.to - world.sun.from));
});
const endBand = (e) => { if (!bandPtr || e.pointerId !== bandPtr.id) return; bandPtr = null; endSunDrag(); };
band.addEventListener('pointerup', endBand);
band.addEventListener('pointercancel', endBand);

// keyboard: arrows hop, hold space to move the sun
const DIRS = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1], d: [1, 0], a: [-1, 0], s: [0, 1], w: [0, -1] };
window.addEventListener('keydown', (e) => {
  sound.wake();
  if (screen !== 'play' || !game || replaying) { if (e.key === 'Escape' && screen !== 'home') goHome(); return; }
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (DIRS[k]) {
    e.preventDefault();
    if (stage.busy || game.won || game.drag) return;
    const [x, z] = world.xz(game.tile), t = world.index(x + DIRS[k][0], z + DIRS[k][1]);
    if (t >= 0 && game.canHop(t)) { game.hop(t); stage.hopAlong([t]); afterAction(); }
    else if (t >= 0) { stage.ping(t, 'no'); sound.nope(); }
  } else if ((k === ' ' || k === 'e') && !e.repeat) {
    e.preventDefault();
    if (beginSunDrag()) keySun = { speed: 0.04, held: 0 };
  } else if (k === 'z' || k === 'Backspace' || k === 'u') { e.preventDefault(); undo(); }
  else if (k === 'r') restart();
  else if (k === 'h') hint();
  else if (k === 'Escape') goHome();
});
window.addEventListener('keyup', (e) => {
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if ((k === ' ' || k === 'e') && keySun) { keySun = null; endSunDrag(); }
});

function undo() {
  if (!game || stage.busy || replaying || game.won) return;
  if (game.undo()) { sound.undo(); stage.placeCube(game.tile); afterAction(); }
}
function restart() {
  if (!game || replaying) return;
  if (game.won) { startLevel(level, mode, index); return; }
  game.restart();
  stage.placeCube(game.tile);
  sound.undo();
  afterAction();
}

async function hint() {
  if (!game || game.won || stage.busy || replaying) return;
  const free = level.id.startsWith('t');
  const h = game.hint();
  if (!h) { toast('No way to the cooler from here. Undo, or start over.', 0); return; }
  if (!free) {
    if (hintsLeft() <= 0) {
      if (platform.rewardedAvailable() && await platform.rewarded()) save.hints.left++;
      else { toast(`No hints left today. You get ${HINTS_PER_DAY} more tomorrow.`); return; }
    }
    save.hints.left--;
    persist();
    updateHintBadge();
  }
  hintsUsed++;
  if ('sun' in h) {
    hintSun = h;
    stage.ping(h.hop, 'hint');
    toast(`Drag the sun to about ${clockLabel(h.sun, world.sun)}, then hop to the ringed tile.`, 3600);
  } else {
    stage.ping(h.hop, 'hint');
    toast(h.hop === world.goal ? 'Hop into the cooler.' : 'Hop to the marked tile.', 2600);
  }
  drawArc();
}

$('btn-undo').addEventListener('click', undo);
$('btn-restart').addEventListener('click', restart);
$('btn-hint').addEventListener('click', hint);
$('btn-menu').addEventListener('click', () => { sound.click(); goHome(); });

// --- solved ---------------------------------------------------------------------------------------------
const starsFor = (hops) => (hops <= par ? 3 : hops <= par + Math.max(2, Math.round(par * 0.25)) ? 2 : 1);
const STAR = '<svg viewBox="0 0 24 24"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4L2.8 9.5l6.4-.8z"/></svg>';
let lastWin = null;

async function win() {
  platform.gameplayStop();
  const stars = starsFor(game.hops);
  const id = level.id, prevBest = save.best[id];
  save.stars[id] = Math.max(save.stars[id] || 0, stars);
  save.best[id] = Math.min(prevBest ?? Infinity, game.hops);
  if (mode === 'campaign' && index >= save.next) save.next = index + 1;
  let extra = '';
  if (mode === 'daily') {
    const date = level.daily, y = new Date(Date.UTC(...date.split('-').map((v, i) => +v - (i === 1 ? 1 : 0))) - 86400000).toISOString().slice(0, 10);
    if (!save.daily[date]) {
      save.streak = { last: date, count: save.streak.last === y ? save.streak.count + 1 : save.streak.last === date ? save.streak.count : 1 };
    }
    const prev = save.daily[date];
    if (!prev || game.hops < prev.hops) save.daily[date] = { hops: game.hops, stars, sun: game.sunMoves, hints: hintsUsed };
    extra = `${save.streak.count}-day streak`;
  } else {
    extra = prevBest === undefined ? '' : game.hops < prevBest ? 'New best!' : `Best: ${save.best[id]} hops`;
  }
  persist();
  lastWin = { stars, hops: game.hops, log: [...game.log], extra };
  sound.win();
  platform.happy();
  await stage.celebrate();
  showWin();
  platform.levelDone({ mode, number: level.number, stars });
}

function showWin() {
  const { stars, hops, extra } = lastWin;
  $('win-title').textContent = stars === 3 ? 'Chilled!' : stars === 2 ? 'Cool!' : 'Made it!';
  $('stars').innerHTML = [0, 1, 2].map((k) => `<span class="${k < stars ? 'got' : ''}" style="animation-delay:${0.12 + k * 0.14}s">${STAR}</span>`).join('');
  [0, 1, 2].slice(0, stars).forEach((k) => setTimeout(() => sound.star(k), 140 + k * 140));
  $('win-line').textContent = `${hops} ${hops === 1 ? 'hop' : 'hops'} · par ${par}`;
  $('win-extra').textContent = extra;
  $('btn-next').textContent = mode === 'daily' ? 'Done' : 'Next level';
  $('btn-share').hidden = mode !== 'daily';
  $('btn-share').textContent = 'Copy result';
  setScreen('win');
  $('btn-next').focus({ preventScroll: true });
}

$('btn-next').addEventListener('click', () => {
  sound.click();
  if (mode === 'daily') goHome();
  else startLevel(levelAt(index + 1), 'campaign', index + 1);
});
$('btn-win-home').addEventListener('click', () => { sound.click(); goHome(); });
$('btn-share').addEventListener('click', async () => {
  const r = save.daily[level.daily] || { hops: lastWin.hops, stars: lastWin.stars, sun: game.sunMoves, hints: hintsUsed };
  const text = [
    `Shade Hop · Daily #${level.number} · ${'★'.repeat(r.stars)}${'☆'.repeat(3 - r.stars)}`,
    `${r.hops} hops (par ${par}) · ${r.sun} sun ${r.sun === 1 ? 'move' : 'moves'}${r.hints ? ` · ${r.hints} ${r.hints === 1 ? 'hint' : 'hints'}` : ''}`,
    `${save.streak.count}-day streak`,
  ].join('\n');
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch { /* refused */ }
  $('btn-share').textContent = ok ? 'Copied!' : 'Copy not allowed here';
  if (!ok) $('win-extra').textContent = text.replace(/\n/g, ' · ');
});

// replay the day as a time-lapse
$('btn-replay').addEventListener('click', async () => {
  sound.click();
  if (!lastWin || replaying) return;
  const token = {}, g = game, log = lastWin.log;
  const live = () => replayToken === token;
  replayToken = token;
  replaying = true;
  setScreen('play');
  g.restart();
  stage.placeCube(g.tile);
  refresh();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const settle = () => new Promise((res) => { const check = () => (stage.busy && live() ? requestAnimationFrame(check) : res()); requestAnimationFrame(check); });
  await wait(300);
  for (const a of log) {
    if (!live()) return;
    if ('sun' in a) {
      const u0 = g.u, u1 = a.sun, dur = 300 + 900 * (u1 - u0), t0 = performance.now();
      g.beginSun();
      await new Promise((res) => {
        const step = () => {
          if (!live()) { res(); return; }
          const k = Math.min(1, (performance.now() - t0) / dur);
          g.setSun(u0 + (u1 - u0) * k);
          refresh();
          if (k < 1) requestAnimationFrame(step); else res();
        };
        requestAnimationFrame(step);
      });
      if (!live()) return;
      g.setSun(u1);
      g.endSun();
    } else {
      g.hop(a.hop);
      stage.hopAlong([a.hop]);
      await settle();
    }
    if (!live()) return;
    refresh();
    await wait(120);
  }
  if (!live()) return;
  if (g.won) await stage.celebrate();
  if (!live()) return;
  replaying = false;
  replayToken = null;
  showWin();
});

// --- home, level select, cubes ----------------------------------------------------------------------
let attract = null;
function goHome() {
  replaying = false;
  replayToken = null;
  if (game?.drag) game.endSun();
  platform.gameplayStop();
  hideToast();
  index = Math.min(save.next, 9999);
  const next = levelAt(index);
  $('play-sub').textContent = `Level ${next.number} · ${next.name}`;
  const d = today(), done = save.daily[d];
  $('daily-title').textContent = `Daily town #${dailyNumber(d)}`;
  $('daily-sub').textContent = done
    ? `Solved in ${done.hops} hops ${'★'.repeat(done.stars)} · ${save.streak.count}-day streak`
    : `${DAY_NAMES[weekday(d)]}'s town, the same for everyone`;
  // the next level's town, with the sun slowly sweeping, behind the menu
  world = new World(next);
  game = new Game(world);
  level = next;
  stage.load(world, skinById(save.skin));
  stage.setDots([]);
  attract = { t: 0 };
  setScreen('home');
}
$('btn-play').addEventListener('click', () => { sound.wake(); sound.click(); attract = null; startLevel(levelAt(save.next), 'campaign', save.next); });
$('btn-daily').addEventListener('click', () => {
  sound.wake(); sound.click(); attract = null;
  const d = today();
  startLevel(dailyLevel(d), 'daily', 0);
});

function showLevels() {
  const n = Math.max(save.next + 6, 12), cells = [];
  for (let i = 0; i < n; i++) {
    const open = i <= save.next, id = i < TUTORIAL.length ? TUTORIAL[i].id : `c${i - TUTORIAL.length}`, st = save.stars[id] || 0;
    cells.push(`<button class="lv${i === save.next ? ' next' : ''}${open ? '' : ' locked'}" data-i="${i}" ${open ? '' : 'disabled'} aria-label="Level ${i + 1}${st ? `, ${st} stars` : ''}">${i + 1}<small>${'★'.repeat(st)}</small></button>`);
  }
  $('grid').innerHTML = cells.join('');
  $('star-total').textContent = `${totalStars()} ★`;
  setScreen('levels');
  const cur = $('grid').querySelector('.next');
  cur?.scrollIntoView({ block: 'center' });
}
$('grid').addEventListener('click', (e) => {
  const b = e.target.closest('.lv');
  if (!b || b.disabled) return;
  sound.click();
  attract = null;
  const i = +b.dataset.i;
  startLevel(levelAt(i), 'campaign', i);
});
$('btn-levels').addEventListener('click', () => { sound.wake(); sound.click(); showLevels(); });
$('btn-levels-back').addEventListener('click', () => { sound.click(); goHome(); });

const FACE = '<svg viewBox="0 0 44 44"><circle cx="15" cy="20" r="3.2" fill="#22324f"/><circle cx="29" cy="20" r="3.2" fill="#22324f"/><path d="M18 27q4 4 8 0" fill="none" stroke="#22324f" stroke-width="2.4" stroke-linecap="round"/></svg>';
function showSkins() {
  const stars = totalStars();
  $('skin-grid').innerHTML = SKINS.map((s) => {
    const open = stars >= s.stars;
    return `<button class="skin${save.skin === s.id ? ' on' : ''}${open ? '' : ' locked'}" data-id="${s.id}" ${open ? '' : 'disabled'}>
      <span class="swatch${s.shape === 'ball' ? ' ball' : ''}" style="background:${s.colour}">${FACE}</span>
      ${s.name}<small>${open ? (save.skin === s.id ? 'Chosen' : 'Tap to use') : `${s.stars} ★ to unlock`}</small></button>`;
  }).join('');
  $('star-total-2').textContent = `${stars} ★`;
  setScreen('skins');
}
$('skin-grid').addEventListener('click', (e) => {
  const b = e.target.closest('.skin');
  if (!b || b.disabled) return;
  sound.click();
  save.skin = b.dataset.id;
  persist();
  stage.setSkin(skinById(save.skin));
  showSkins();
});
$('btn-skins').addEventListener('click', () => { sound.wake(); sound.click(); showSkins(); });
$('btn-skins-back').addEventListener('click', () => { sound.click(); goHome(); });

function setSound(on) {
  sound.on = on;
  save.sound = on;
  persist();
  $('btn-sound').setAttribute('aria-pressed', String(on));
  $('btn-sound').setAttribute('aria-label', on ? 'Sound on' : 'Sound off');
}
$('btn-sound').addEventListener('click', () => { setSound(!sound.on); sound.wake(); sound.click(); });

// --- the loop ---------------------------------------------------------------------------------------------
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (stage) {
    if (attract && screen === 'home' && world) {
      attract.t += dt;
      const u = 0.5 - 0.5 * Math.cos(attract.t * 0.18);
      stage.setSun(u);
      paintSky(dayOf(u));
    }
    if (keySun && game?.drag) {
      keySun.held += dt;
      keySun.speed = Math.min(0.16, 0.04 + keySun.held * 0.08);
      sunTo(game.u + keySun.speed * dt);
    }
    stage.update(dt);
    stage.render();
  }
  requestAnimationFrame(loop);
}

// --- start ------------------------------------------------------------------------------------------------
function snapshot() {
  return { screen, mode, index, date: level?.daily || null, log: game && screen !== 'home' ? game.log : null };
}

async function start(data = {}) {
  setSound(save.sound !== false);
  try {
    const { Stage } = await import('./render.js');
    stage = new Stage(canvas);
  } catch (err) {
    document.querySelector('.pitch').textContent = 'This browser can’t show the 3D town (WebGL is off or missing).';
    console.error(err);
    return;
  }
  stage.onHopStart = onHopStart;
  stage.onHopEnd = onHopEnd;
  await platform.init();
  window.claude?.hot?.snapshot?.(snapshot);
  requestAnimationFrame(loop);
  if (data && (data.screen === 'play' || data.screen === 'win') && data.log) {
    if (data.mode === 'daily' && data.date) startLevel(dailyLevel(data.date), 'daily', 0, data.log);
    else startLevel(levelAt(data.index || 0), 'campaign', data.index || 0, data.log);
    if (game.won) {
      lastWin = { stars: starsFor(game.hops), hops: game.hops, log: [...game.log], extra: '' };
      stage.cube.group.visible = stage.cube.blob.visible = false;
      showWin();
    }
  } else goHome();
  // a hook for automated checks
  window.__shade = { get game() { return game; }, get world() { return world; }, get stage() { return stage; }, get screen() { return screen; }, startLevel, levelAt, dailyLevel, today, save };
}

if (window.claude?.hot?.ready) window.claude.hot.ready(start);
else start(window.claude?.hot?.data ?? {});
