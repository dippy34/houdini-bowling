// Houdini Bowling: screens, input, the roll, progress and the "show me" replay.
import { World, solve, makeView, isTopView, MIN_PITCH, TOP_PITCH, ISO_PITCH } from './logic.js';
import { solveAimable } from './aim.js';
import { LEVELS } from './levels.js';
import { BallRunner } from './ball.js';
import { Sound } from './audio.js';

const $ = (id) => document.getElementById(id);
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
  view: null,       // the view the rules read: where the camera last came to rest
  turn: null,       // an animated camera move {y0, y1, p0, p1, t, dur}: yaw and pitch, from and to
  drag: null,
  phase: 'ready',   // ready | rolling | over | solved
  tries: 0,         // rolls on this level so far
  fails: 0,
  demo: null,       // the "show me" replay
  demoResults: [],
};

let stage, angleDiff;

async function boot() {
  try {
    const render = await import('./render.js');
    ({ angleDiff } = render);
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
  game.solution = null; // worked out the first time "show me" is asked for
  stage.load(game.world);
  game.runner = new BallRunner(game.world, onBall);
  game.view = game.world.startView;
  game.turn = null;
  stage.yaw = game.view.yaw;
  stage.pitch = game.view.pitch;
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
  game.turn = null;
  // the rules read the level's own view from now on; the camera just swings back to it
  game.view = game.world.startView;
  turnTo(game.view);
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
    if (game.turn) { stage.yaw = game.turn.y1; stage.pitch = game.turn.p1; game.turn = null; settle(); }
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

/** The solution "show me" plays: every move with room to aim, so it can be copied by hand. */
function demoSolution() {
  if (!game.solution) {
    const s = solveAimable(game.world, { minAim: 2 });
    game.solution = s.solved ? s : solve(game.world);
  }
  return game.solution;
}

function queueTurns(d) {
  const path = demoSolution().path;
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

// ───── the camera ─────
// The camera is free: it turns all the way round and tilts anywhere from eye level to straight
// down. Nothing snaps: it stays wherever it is left, and the rules read exactly that view. Time
// stands still while the camera moves.

const clampPitch = (p) => Math.max(MIN_PITCH, Math.min(TOP_PITCH, p));
const holds = { left: 0, right: 0, up: 0, down: 0 }; // seconds each control has been held (0: not held)
const HOLD = { nudge: 0.03, wait: 0.22, yaw: [0.5, 2.2], pitch: [0.35, 1.4] }; // rad, s, rad/s from..to
let wasMoving = false;

const holding = () => holds.left > 0 || holds.right > 0 || holds.up > 0 || holds.down > 0;
function cameraMoving() {
  return !!game.turn || !!(game.drag && game.drag.moved) || holding();
}

const sameView = (a, b) => !!a && !!b && Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-7;

/** The camera has come to rest: from now on the rules read this view. */
function settle() {
  const v = makeView(stage.yaw, stage.pitch);
  const changed = !sameView(v, game.view);
  game.view = v;
  if (changed && game.screen === 'play') game.runner.onView(v);
}

function canMove() {
  return game.screen === 'play' && game.phase !== 'solved' && game.phase !== 'over' && !game.demo;
}

/** Animate the camera to a yaw and pitch, turning the short way round. */
function moveTo(yaw, pitch, dur) {
  game.turn = { y0: stage.yaw, y1: stage.yaw + angleDiff(yaw, stage.yaw), p0: stage.pitch, p1: clampPitch(pitch), t: 0, dur };
}

/** Animate the camera to view v (straight down, any yaw will do, so it keeps its own). */
function turnTo(v) {
  const yaw = isTopView(v) ? stage.yaw : v.yaw;
  const far = Math.abs(angleDiff(yaw, stage.yaw)) + Math.abs(v.pitch - stage.pitch);
  if (far < 1e-6) return;
  sound.whoosh();
  moveTo(yaw, v.pitch, 0.28 + far * 0.32);
}

/** Buttons and keys move the camera while held: a tap nudges it, holding it keeps it going. */
const HOLD_BUTTON = { left: 'btn-left', right: 'btn-right', up: 'btn-up', down: 'btn-down' };
function startHold(key) {
  if (!canMove() || holds[key] > 0) return;
  sound.unlock();
  if (!holding()) sound.whoosh();
  game.turn = null;
  holds[key] = 1e-6;
  $(HOLD_BUTTON[key]).classList.add('pressed');
  nudge(key, HOLD.nudge);
}
function stopHold(key) { holds[key] = 0; $(HOLD_BUTTON[key]).classList.remove('pressed'); }
function stopAllHolds() { for (const k in holds) stopHold(k); }

function nudge(key, a) {
  if (key === 'left') stage.yaw -= a;
  else if (key === 'right') stage.yaw += a;
  else if (key === 'up') stage.pitch = clampPitch(stage.pitch + a);
  else stage.pitch = clampPitch(stage.pitch - a);
}

function applyHolds(dt) {
  if (!canMove()) { stopAllHolds(); return; }
  for (const key of Object.keys(holds)) {
    if (holds[key] <= 0) continue;
    holds[key] += dt;
    const t = holds[key] - HOLD.wait;
    if (t <= 0) continue;
    const [v0, v1] = key === 'left' || key === 'right' ? HOLD.yaw : HOLD.pitch;
    nudge(key, Math.min(v1, v0 + (v1 - v0) * t) * dt);
  }
}

function bindDrag() {
  const cv = $('view');
  const per = () => Math.min(340, Math.max(220, window.innerWidth * 0.45)); // px per quarter turn
  cv.addEventListener('pointerdown', (e) => {
    if (!canMove()) return;
    sound.unlock();
    game.drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, yaw0: stage.yaw, pitch0: stage.pitch, moved: false };
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', (e) => {
    const d = game.drag;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > 4) {
      d.moved = true;
      game.turn = null; // grabbing the world mid-move takes over from the move
      Object.assign(d, { yaw0: stage.yaw, pitch0: stage.pitch, x0: e.clientX, y0: e.clientY });
      cv.classList.add('dragging');
    }
    if (!d.moved) return;
    const k = Math.PI / 2 / per(); // radians per px, the same both ways
    stage.yaw = d.yaw0 + (e.clientX - d.x0) * k;
    // dragging down pulls the near side of the world down, so the camera rises over it
    stage.pitch = clampPitch(d.pitch0 + (e.clientY - d.y0) * k);
  });
  const release = (e) => {
    const d = game.drag;
    if (!d || d.id !== e.pointerId) return;
    game.drag = null;
    cv.classList.remove('dragging');
  };
  cv.addEventListener('pointerup', release);
  cv.addEventListener('pointercancel', release);
}

/** Dim the tilt buttons at the ends of their travel: straight down, and eye level. */
let shownLimits = '';
function syncLimits() {
  const lim = `${stage.pitch >= TOP_PITCH - 1e-4}|${stage.pitch <= MIN_PITCH + 1e-4}`;
  if (lim === shownLimits) return;
  shownLimits = lim;
  const [top, bottom] = lim.split('|').map((x) => x === 'true');
  $('btn-up').classList.toggle('limit', top);
  $('btn-down').classList.toggle('limit', bottom);
  $('btn-up').setAttribute('aria-disabled', String(top));
  $('btn-down').setAttribute('aria-disabled', String(bottom));
}

// ───── the frame loop ─────
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  if (game.turn) {
    const tr = game.turn;
    tr.t += dt / tr.dur;
    const k = Math.min(1, tr.t);
    const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
    stage.yaw = tr.y0 + (tr.y1 - tr.y0) * e;
    stage.pitch = tr.p0 + (tr.p1 - tr.p0) * e;
    if (k >= 1) { stage.yaw = tr.y1; stage.pitch = tr.p1; game.turn = null; }
  }
  if (holding()) applyHolds(dt);
  // time stands still while the camera moves; when it comes to rest, the rules read the new view
  const frozen = cameraMoving();
  if (wasMoving && !frozen && game.screen === 'play') settle();
  wasMoving = frozen;
  if (game.screen === 'home' && !game.turn) {
    // the home screen spins the world slowly, from the side
    stage.yaw += dt * 0.16;
    stage.pitch += (ISO_PITCH - stage.pitch) * Math.min(1, dt * 3);
  }
  syncLimits();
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
  if (!game.turn && (Math.abs(angleDiff(stage.yaw, game.view.yaw)) > 1e-4 || Math.abs(stage.pitch - game.view.pitch) > 1e-4)) {
    moveTo(game.view.yaw, game.view.pitch, 0.45);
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
  // camera buttons move it while held; from the keyboard (Enter or Space on a button) they nudge it
  for (const [id, key] of [['btn-left', 'left'], ['btn-right', 'right'], ['btn-up', 'up'], ['btn-down', 'down']]) {
    const el = $(id);
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); startHold(key); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, () => stopHold(key));
    el.addEventListener('click', (e) => { if (e.detail === 0 && canMove()) { sound.unlock(); game.turn = null; nudge(key, HOLD.nudge * 2); wasMoving = true; } });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  window.addEventListener('blur', stopAllHolds);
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
  window.addEventListener('keyup', (e) => {
    const camKey = { arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right', arrowup: 'up', w: 'up', arrowdown: 'down', s: 'down' }[e.key.toLowerCase()];
    if (camKey) stopHold(camKey);
  });
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if ($('solved').classList.contains('open')) { if (k === 'enter') { e.preventDefault(); $('btn-next').click(); } return; }
    if (game.screen === 'levels') { if (k === 'escape') $('btn-levels-back').click(); return; }
    if (game.screen === 'home') { if (k === 'enter' || k === ' ') { e.preventDefault(); $('btn-start').click(); } return; }
    const camKey = { arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right', arrowup: 'up', w: 'up', arrowdown: 'down', s: 'down' }[k];
    if (camKey) { e.preventDefault(); if (!e.repeat) startHold(camKey); }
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
      screen: game.screen, index: game.index, phase: game.phase, tries: game.tries,
      view: game.view && { yaw: game.view.yaw, pitch: game.view.pitch }, top: !!game.view && isTopView(game.view),
      demo: !!game.demo, turning: !!game.turn, ball: game.runner && game.runner.phase, pos: game.runner && { ...game.runner.pos },
      demoResults: game.demoResults,
    };
  },
  levels: LEVELS.length,
  play: (i, force = true) => play(i, { force }),
  demo: () => startDemo(),
  /** Move the camera to a yaw and pitch (radians), the way the "show me" replay does. */
  aim: (yaw, pitch) => { if (canMove()) turnTo(makeView(yaw, pitch)); },
  get camera() { return { yaw: stage.yaw, pitch: stage.pitch, moving: cameraMoving() }; },
  roll: () => rollOrStop(),
};

boot();
