// Houdini Bowling: screens, input, the roll, progress and the "show me" replay.
import { World, solve, isTop, TOP } from './logic.js';
import { LEVELS } from './levels.js';
import { BallRunner } from './ball.js';
import { Sound } from './audio.js';

const $ = (id) => document.getElementById(id);
const mod4 = (n) => ((n % 4) + 4) % 4;
const sound = new Sound();

// ───── progress (this browser only; the game works without it) ─────
const SAVE_KEY = 'houdini-bowling-v2';
const progress = (() => {
  try {
    const p = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (p && p.solved && typeof p.solved === 'object') return { solved: p.solved, last: Number.isInteger(p.last) ? p.last : 0 };
  } catch { /* blocked or empty */ }
  return { solved: {}, last: 0 };
})();
const save = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(progress)); } catch { /* ignore */ } };
const solvedIn = (i) => progress.solved[LEVELS[i].id];
const isOpen = (i) => i === 0 || solvedIn(i) !== undefined || solvedIn(i - 1) !== undefined;
const firstUnsolved = () => { const i = LEVELS.findIndex((_, k) => solvedIn(k) === undefined); return i < 0 ? 0 : i; };

// ───── state ─────
const game = {
  screen: 'home',
  screenBeforeLevels: 'home',
  index: 0, level: null, world: null, runner: null, solution: null,
  view: 0,          // the settled view the rules read (0-3 corners, 4-7 the same turned to look straight down)
  turn: null,       // a running camera move {y0, y1, p0, p1, t, dur, view}: yaw and pitch from, to
  drag: null,
  phase: 'ready',   // ready | rolling | over | solved
  tries: 0,         // rolls on this level so far
  fails: 0,
  demo: null,       // the "show me" replay
  demoResults: [],
};

let stage, viewYaw, viewPitch, angleDiff, ISO_PITCH, TOP_PITCH;

async function boot() {
  try {
    const render = await import('./render.js');
    ({ viewYaw, viewPitch, angleDiff, ISO_PITCH, TOP_PITCH } = render);
    stage = new render.Stage($('view'));
  } catch (err) {
    console.error(err);
    document.querySelector('.tagline').textContent = 'This game needs WebGL, which this browser has turned off.';
    $('btn-start').disabled = true;
    return;
  }
  bindUi();
  loadLevel(Math.min(progress.last, LEVELS.length - 1));
  showScreen('home');
  requestAnimationFrame(loop);
}

// ───── levels ─────
function loadLevel(i) {
  game.index = i;
  game.level = LEVELS[i];
  game.world = new World(game.level);
  game.solution = solve(game.world);
  stage.load(game.world);
  game.runner = new BallRunner(game.world, onBall);
  game.view = game.level.view;
  game.turn = null;
  stage.yaw = viewYaw(game.view);
  stage.pitch = viewPitch(game.view);
  game.phase = 'ready';
  game.tries = 0;
  game.fails = 0;
  $('btn-hint').classList.remove('glow');
  $('lvl-no').textContent = String(i + 1);
  $('lvl-name').textContent = game.level.name;
  showTip(game.level.tip);
  updateControls();
}

/** Ball back to the start and the camera back to the level's own view. */
function resetRun({ quiet = false } = {}) {
  game.runner.reset();
  stage.resetPin();
  game.phase = 'ready';
  if (game.turn) { const tr = game.turn; stage.yaw = tr.y1; stage.pitch = tr.p1; game.view = tr.view; game.turn = null; }
  if (game.view !== game.level.view) turnTo(game.level.view);
  if (!quiet) sound.click();
  showTip(game.level.tip);
  updateControls();
}

function updateControls() {
  const rolling = game.phase === 'rolling';
  const roll = $('btn-roll');
  roll.classList.toggle('rolling', rolling || !!game.demo);
  roll.setAttribute('aria-label', game.demo ? 'Stop the replay' : rolling ? 'Stop' : 'Roll');
  roll.disabled = game.phase === 'over' || game.phase === 'solved';
}

// ───── rolling ─────
function rollOrStop() {
  if (game.screen !== 'play') return;
  sound.unlock();
  if (game.demo) { endDemo(); return; }
  if (game.phase === 'ready') {
    if (game.turn) { const tr = game.turn; stage.yaw = tr.y1; stage.pitch = tr.p1; settle(tr.view); }
    game.tries++;
    game.phase = 'rolling';
    game.runner.roll();
    hideTip();
    updateControls();
  } else if (game.phase === 'rolling') {
    resetRun();
  }
}

function onBall(type, data) {
  switch (type) {
    case 'lift': sound.lift(); break;
    case 'bridge': sound.bridge(); break;
    case 'wall': sound.thud(); break;
    case 'land': sound.thump(data.height); break;
    case 'fall': sound.fall(); break;
    case 'goal':
      stage.knockPin(data.dir);
      sound.pin();
      break;
    case 'end': endRun(data.reason); break;
    default:
  }
}

function endRun(reason) {
  sound.roll(0);
  if (game.demo) { if (reason === 'goal') sound.win(); finishDemo(reason === 'goal'); return; }
  if (reason === 'goal') {
    game.phase = 'solved';
    sound.win();
    const best = solvedIn(game.index);
    if (best === undefined || game.tries < best) progress.solved[game.level.id] = game.tries;
    progress.last = Math.min(LEVELS.length - 1, game.index + 1);
    save();
    updateControls();
    setTimeout(openSolved, 900);
    return;
  }
  game.phase = 'over';
  game.fails++;
  updateControls();
  toast(reason === 'tired' ? 'Round and round. Try another angle.' : 'Off the edge. Try another angle.');
  if (game.fails >= 3) $('btn-hint').classList.add('glow');
  setTimeout(() => { if (game.phase === 'over') resetRun({ quiet: true }); }, 900);
}

// ───── "show me": the game plays its own solution ─────
function startDemo() {
  if (game.screen !== 'play' || game.demo || game.phase === 'solved' || game.phase === 'over') return;
  sound.unlock();
  resetRun({ quiet: true });
  game.demo = { idx: 0, queue: [], wait: 0.5, rolling: false, queued: false, done: false };
  game.runner.hold = demoHold;
  $('btn-hint').classList.remove('glow');
  document.body.classList.add('demo');
  showTip('Watch closely.');
  updateControls();
}

/** Called by the ball at each checkpoint: pause there if the solution turns the view next. */
function demoHold() {
  const d = game.demo;
  if (!d) return false;
  d.idx++; // the step the ball has just taken
  queueTurns(d);
  return d.queue.length > 0;
}

function queueTurns(d) {
  const path = game.solution.path;
  while (path[d.idx] && path[d.idx].type === 'view') d.queue.push(path[d.idx++].view);
}

function driveDemo(dt) {
  const d = game.demo, r = game.runner;
  if (game.turn || d.done) return;
  if (d.wait > 0) { d.wait -= dt; return; }
  if (!d.rolling) {
    if (!d.queued) { queueTurns(d); d.queued = true; }
    if (d.queue.length) { turnTo(d.queue.shift()); d.wait = 0.3; return; }
    d.rolling = true;
    game.phase = 'rolling';
    r.roll();
    hideTip();
    return;
  }
  if (r.held) {
    if (d.queue.length) { turnTo(d.queue.shift()); d.wait = 0.3; return; }
    r.release();
  }
}

function finishDemo(solved) {
  game.demoResults.push({ index: game.index, solved });
  game.demo.done = true;
  setTimeout(() => {
    if (!game.demo || !game.demo.done) return;
    endDemo();
    toast(solved ? 'Your turn.' : 'Hmm, that should have worked.');
  }, 1300);
}

function endDemo() {
  if (!game.demo) return;
  game.demo = null;
  game.runner.hold = null;
  game.runner.release();
  document.body.classList.remove('demo');
  resetRun({ quiet: true });
}

// ───── turning and tilting ─────
// The camera rests at one of eight views: four corners, each of which can tilt up to look straight
// down. Moving between them is animated; time stands still until the camera settles.

/** The view the camera is at, or headed for. */
const pendingView = () => (game.turn ? game.turn.view : game.view);

/** The view has stopped moving: from now on the rules read view v. */
function settle(v) {
  game.turn = null;
  const changed = v !== game.view;
  game.view = v;
  if (changed && game.screen === 'play') game.runner.onView(v);
}

function canTurn() {
  return game.screen === 'play' && game.phase !== 'solved' && game.phase !== 'over' && !game.drag;
}

/** Animate the camera to view v; the yaw ends at y1 (an angle, so the camera keeps its direction). */
function moveTo(v, y1, dur) {
  game.turn = { y0: stage.yaw, y1, p0: stage.pitch, p1: viewPitch(v), t: 0, dur, view: v };
}

/** Where the yaw is headed: the running move's end, or the settled view's yaw nearest the camera. */
const yawBase = () => (game.turn ? game.turn.y1 : stage.yaw + angleDiff(viewYaw(game.view), stage.yaw));

/** Quarter turns left (-1) or right (+1). Presses during a turn add up. */
function turn(delta, dur = 0.32) {
  sound.whoosh();
  const cur = pendingView();
  moveTo((cur & TOP) | mod4(cur + delta), yawBase() + (delta * Math.PI) / 2, dur);
}

/** Tilt up to look straight down, or back down to the corner. */
function tilt(up, dur = 0.34) {
  const cur = pendingView();
  const v = up ? cur | TOP : cur & 3;
  if (v === cur) return;
  sound.whoosh();
  moveTo(v, yawBase(), dur);
}

function userTurn(delta) {
  if (!canTurn() || game.demo) return;
  sound.unlock();
  turn(delta);
}

function userTilt(up) {
  if (!canTurn() || game.demo) return;
  sound.unlock();
  tilt(up);
}

/** Move straight to view v: turning and tilting at once, never stopping on the way. */
function turnTo(v) {
  const cur = pendingView();
  if (v === cur) return;
  const d = mod4(v - cur);
  const q = d === 3 ? -1 : d; // quarter turns, the short way
  const moves = Math.abs(q) + ((v & TOP) !== (cur & TOP) ? 1 : 0);
  sound.whoosh();
  moveTo(v, yawBase() + (q * Math.PI) / 2, 0.3 + 0.17 * (moves - 1));
}

/** Pitch while dragging: up to straight down, and a little give below the corner view. */
function dragPitch(p) {
  if (p >= TOP_PITCH) return TOP_PITCH;
  if (p >= ISO_PITCH) return p;
  return ISO_PITCH - 0.2 * (1 - Math.exp(-(ISO_PITCH - p) / 0.2));
}

function bindDrag() {
  const cv = $('view');
  const per = () => Math.min(280, Math.max(160, window.innerWidth * 0.32)); // px per quarter turn
  cv.addEventListener('pointerdown', (e) => {
    if (!canTurn() || game.demo) return;
    sound.unlock();
    game.drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, yaw0: stage.yaw, pitch0: stage.pitch, moved: false, lx: e.clientX, ly: e.clientY, lt: performance.now(), vx: 0, vy: 0 };
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', (e) => {
    const d = game.drag;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > 6) {
      d.moved = true;
      // grabbing the world mid-move takes over from the move (the view has not settled yet)
      game.turn = null;
      Object.assign(d, { yaw0: stage.yaw, pitch0: stage.pitch, x0: e.clientX, y0: e.clientY });
      cv.classList.add('dragging');
    }
    if (!d.moved) return;
    const now = performance.now();
    const ddt = Math.max(1, now - d.lt);
    const k = Math.PI / 2 / per(); // radians per px, the same both ways
    d.vx = d.vx * 0.6 + ((e.clientX - d.lx) / ddt) * 1000 * k * 0.4; // rad/s
    d.vy = d.vy * 0.6 + ((e.clientY - d.ly) / ddt) * 1000 * k * 0.4;
    d.lx = e.clientX; d.ly = e.clientY; d.lt = now;
    stage.yaw = d.yaw0 + (e.clientX - d.x0) * k;
    // dragging down pulls the near side of the world down, so the camera rises over it
    stage.pitch = dragPitch(d.pitch0 + (e.clientY - d.y0) * k);
  });
  const release = (e) => {
    const d = game.drag;
    if (!d || d.id !== e.pointerId) return;
    game.drag = null;
    cv.classList.remove('dragging');
    if (!d.moved) return;
    // snap to the nearest view, nudged by the flick
    const aimYaw = stage.yaw + Math.max(-0.9, Math.min(0.9, d.vx * 0.12));
    const aimPitch = stage.pitch + Math.max(-0.5, Math.min(0.5, d.vy * 0.12));
    let corner = 0, bestD = Infinity;
    for (let v = 0; v < 4; v++) { const dd = Math.abs(angleDiff(aimYaw, viewYaw(v))); if (dd < bestD) { bestD = dd; corner = v; } }
    const v = corner | (aimPitch > (ISO_PITCH + TOP_PITCH) / 2 ? TOP : 0);
    if (v !== game.view) sound.whoosh();
    moveTo(v, stage.yaw + angleDiff(viewYaw(v), stage.yaw), 0.24);
  };
  cv.addEventListener('pointerup', release);
  cv.addEventListener('pointercancel', release);
}

/** The tilt buttons show where the camera is: only the way it can still go is enabled. */
let shownTop = null;
function syncTilt() {
  const top = isTop(pendingView());
  if (top === shownTop) return;
  shownTop = top;
  $('btn-up').disabled = top;
  $('btn-down').disabled = !top;
}

// ───── the frame loop ─────
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  let frozen = !!(game.drag && game.drag.moved);
  if (game.turn) {
    frozen = true;
    const tr = game.turn;
    tr.t += dt / tr.dur;
    const k = Math.min(1, tr.t);
    const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
    stage.yaw = tr.y0 + (tr.y1 - tr.y0) * e;
    stage.pitch = tr.p0 + (tr.p1 - tr.p0) * e;
    if (k >= 1) { stage.yaw = tr.y1; stage.pitch = tr.p1; settle(tr.view); }
  }
  if (game.screen === 'home' && !game.turn) {
    // the home screen spins the world slowly, from the side
    stage.yaw += dt * 0.16;
    stage.pitch += (ISO_PITCH - stage.pitch) * Math.min(1, dt * 3);
  }
  syncTilt();
  const r = game.runner;
  if (r) {
    if (game.demo && game.screen === 'play') driveDemo(dt);
    // time stands still while the world turns
    if (!frozen && r.rolling && game.screen === 'play') r.update(dt, game.view);
    stage.setBall({ pos: r.pos, move: frozen ? null : r.move, scale: r.scale, surface: r.surface });
    const rollingNow = !frozen && r.phase === 'roll' && !r.held && game.screen === 'play';
    sound.roll(rollingNow ? Math.min(1, r.speed / 2) * 0.6 : 0);
  }
  stage.arrowOn = game.phase === 'ready' && game.screen === 'play';
  stage.render(dt);
  requestAnimationFrame(loop);
}

// ───── screens ─────
function showScreen(name) {
  game.screen = name;
  document.body.classList.remove('screen-home', 'screen-levels', 'screen-play');
  document.body.classList.add(`screen-${name}`);
  if (name === 'levels') renderGrid();
  closeSolved();
  requestAnimationFrame(onResize);
}

function play(i, { force = false } = {}) {
  if (!isOpen(i) && !force) return;
  if (game.demo) endDemo();
  closeSolved();
  if (i !== game.index || game.phase === 'solved') loadLevel(i);
  else if (game.phase !== 'ready') resetRun({ quiet: true });
  // the home screen spins the world slowly; swing back to the view the rules are reading
  if (!game.turn && (Math.abs(angleDiff(stage.yaw, viewYaw(game.view))) > 1e-4 || Math.abs(stage.pitch - viewPitch(game.view)) > 1e-4)) {
    moveTo(game.view, stage.yaw + angleDiff(viewYaw(game.view), stage.yaw), 0.45);
  }
  progress.last = i;
  save();
  showScreen('play');
}

function renderGrid() {
  const cur = game.index;
  let solved = 0;
  $('grid').innerHTML = LEVELS.map((lvl, i) => {
    const done = solvedIn(i) !== undefined;
    if (done) solved++;
    const open = isOpen(i);
    const label = `Level ${i + 1}, ${lvl.name}${!open ? ', locked' : done ? ', solved' : ''}`;
    return `<button class="lvl${done ? ' done' : ''}${i === cur ? ' current' : ''}" data-i="${i}" ${open ? '' : 'disabled'} aria-label="${escapeHtml(label)}">` +
      `<span class="dot">${i + 1}</span><span class="name">${escapeHtml(lvl.name)}</span></button>`;
  }).join('');
  $('solved-count').textContent = `${solved} / ${LEVELS.length}`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showTip(text) {
  const tip = $('tip');
  tip.textContent = text || '';
  tip.classList.toggle('hidden', !text);
  requestAnimationFrame(onResize);
}
function hideTip() { $('tip').classList.add('hidden'); }

let toastTimer = 0;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1700);
}

function openSolved() {
  if (game.phase !== 'solved' || game.screen !== 'play') return;
  const t = game.tries;
  $('solved-tries').textContent = t <= 1 ? 'First try' : `In ${t} tries`;
  const lastLevel = game.index === LEVELS.length - 1;
  $('solved-note').textContent = lastLevel ? 'That was the last level. Thanks for playing.' : game.level.after || '';
  $('btn-next').textContent = lastLevel ? 'All levels' : 'Next';
  $('solved').classList.add('open');
  $('btn-next').focus({ preventScroll: true });
}
function closeSolved() { $('solved').classList.remove('open'); }

function onResize() {
  if (!stage) return;
  stage.resize();
  const H = window.innerHeight;
  if (game.screen === 'home') {
    const top = document.querySelector('.tagline').getBoundingClientRect().bottom + 12;
    const bottom = H - document.querySelector('.home-actions').getBoundingClientRect().top + 12;
    stage.insets = { top, bottom, left: 24, right: 24 };
    return;
  }
  const hud = $('hud').getBoundingClientRect();
  const tip = $('tip');
  let top = hud.bottom + 8;
  if (tip.textContent && !tip.classList.contains('hidden')) top = tip.getBoundingClientRect().bottom + 10;
  const ctr = $('controls').getBoundingClientRect();
  stage.insets = { top, bottom: H - ctr.top + 10, left: 16, right: 16 };
}

function press(id) {
  const b = $(id);
  b.classList.add('pressed');
  setTimeout(() => b.classList.remove('pressed'), 120);
}

function bindUi() {
  bindDrag();
  const tap = (id, fn) => $(id).addEventListener('click', () => { sound.unlock(); fn(); });
  tap('btn-start', () => { sound.click(); play(isOpen(game.index) ? game.index : firstUnsolved()); });
  tap('btn-home-levels', () => { sound.click(); game.screenBeforeLevels = 'home'; showScreen('levels'); });
  tap('btn-levels-back', () => showScreen(game.screenBeforeLevels));
  tap('btn-menu', () => { sound.click(); if (game.demo) endDemo(); game.screenBeforeLevels = 'play'; showScreen('levels'); });
  $('grid').addEventListener('click', (e) => {
    const b = e.target.closest('.lvl');
    if (!b || b.disabled) return;
    sound.unlock();
    sound.click();
    play(Number(b.dataset.i));
  });
  tap('btn-roll', rollOrStop);
  tap('btn-left', () => userTurn(-1));
  tap('btn-right', () => userTurn(1));
  tap('btn-up', () => userTilt(true));
  tap('btn-down', () => userTilt(false));
  tap('btn-reset', () => { if (!game.demo && game.phase !== 'solved') resetRun(); });
  tap('btn-hint', startDemo);
  const snd = $('btn-sound');
  const syncSound = () => { snd.setAttribute('aria-pressed', String(!sound.muted)); snd.setAttribute('aria-label', sound.muted ? 'Sound off' : 'Sound on'); };
  syncSound();
  tap('btn-sound', () => { sound.setMuted(!sound.muted); syncSound(); });
  tap('btn-next', () => {
    if (game.index === LEVELS.length - 1) { game.screenBeforeLevels = 'home'; showScreen('levels'); return; }
    play(game.index + 1);
  });
  tap('btn-replay', () => { closeSolved(); loadLevel(game.index); });
  tap('btn-solved-levels', () => { game.screenBeforeLevels = 'home'; showScreen('levels'); });
  window.addEventListener('resize', onResize);
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if ($('solved').classList.contains('open')) { if (k === 'enter') { e.preventDefault(); $('btn-next').click(); } return; }
    if (game.screen === 'levels') { if (k === 'escape') $('btn-levels-back').click(); return; }
    if (game.screen === 'home') { if (k === 'enter' || k === ' ') { e.preventDefault(); $('btn-start').click(); } return; }
    if (k === 'arrowleft' || k === 'a') { e.preventDefault(); userTurn(-1); press('btn-left'); }
    else if (k === 'arrowright' || k === 'd') { e.preventDefault(); userTurn(1); press('btn-right'); }
    else if (k === 'arrowup' || k === 'w') { e.preventDefault(); userTilt(true); press('btn-up'); }
    else if (k === 'arrowdown' || k === 's') { e.preventDefault(); userTilt(false); press('btn-down'); }
    else if (k === ' ' || (k === 'enter' && e.target.tagName !== 'BUTTON')) { e.preventDefault(); rollOrStop(); press('btn-roll'); }
    else if (k === 'r') $('btn-reset').click();
    else if (k === 'h') startDemo();
    else if (k === 'escape') $('btn-menu').click();
  });
}

// a small handle for automated browser checks
window.__hb = {
  get state() {
    return {
      screen: game.screen, index: game.index, phase: game.phase, view: game.view, top: isTop(game.view), tries: game.tries,
      demo: !!game.demo, turning: !!game.turn, ball: game.runner && game.runner.phase, demoResults: game.demoResults,
    };
  },
  levels: LEVELS.length,
  play: (i, force = true) => play(i, { force }),
  demo: () => startDemo(),
  turn: (d) => userTurn(d),
  tilt: (up) => userTilt(up),
  get camera() { return { yaw: stage.yaw, pitch: stage.pitch }; },
  roll: () => rollOrStop(),
};

boot();
