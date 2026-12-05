// Houdini Bowling: screens, input, the throw cycle, progress and the "show me" autoplay.
import { World, solve, DIRS } from './logic.js';
import { LEVELS, ACTS } from './levels.js';
import { BallRunner } from './ball.js';
import { Sound } from './audio.js';

const $ = (id) => document.getElementById(id);
const mod4 = (n) => ((n % 4) + 4) % 4;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const sound = new Sound();

// ───── progress (one viewer's browser only; the game works without it) ─────
const SAVE_KEY = 'houdini-bowling-v1';
const progress = (() => {
  try {
    const p = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (p && typeof p.best === 'object' && Number.isInteger(p.unlocked)) return p;
  } catch { /* blocked or empty */ }
  return { best: {}, unlocked: 1 };
})();
const save = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(progress)); } catch { /* ignore */ } };
const starsFor = (balls) => (balls === 1 ? 3 : balls === 2 ? 2 : balls ? 1 : 0);
const markFor = (balls) => (balls === 1 ? 'X' : balls === 2 ? '/' : balls ? String(balls) : '');

// ───── state ─────
const game = {
  index: 0, level: null, world: null, runner: null, solution: null,
  view: 0,          // the settled view the rules use
  turn: null,       // running stage turn {from, to, t, dur, view}
  drag: null,
  throws: 0, mask: 0,
  phase: 'aim',     // aim | roll | between | won
  demo: null,       // autoplay state while "show me" runs
  misses: 0,
  screen: 'title',
  demoResults: [],
};

let stage, viewYaw, angleDiff;

async function boot() {
  try {
    const render = await import('./render.js');
    viewYaw = render.viewYaw;
    angleDiff = render.angleDiff;
    stage = new render.Stage($('view'));
  } catch (err) {
    console.error(err);
    document.querySelector('.howto').textContent = 'This act needs WebGL, which this browser has turned off.';
    $('btn-play').disabled = true;
    return;
  }
  bindUi();
  onResize();
  const next = Math.min(progress.unlocked - 1, LEVELS.length - 1);
  loadLevel(Math.max(0, next));
  showScreen('title');
  requestAnimationFrame(loop);
}

// ───── levels ─────
function loadLevel(i) {
  game.index = i;
  game.level = LEVELS[i];
  game.world = new World(game.level);
  game.solution = solve(game.world);
  // the head pin of each deck faces the way the ball arrives on the winning route
  const faces = [];
  for (const step of game.solution.path) {
    for (const e of step.events) if (e.type === 'pins') faces[e.deck] = step.dir;
  }
  stage.load(game.world, faces);
  game.runner = new BallRunner(game.world, onBall);
  game.view = game.level.view;
  game.turn = null;
  stage.yaw = viewYaw(game.view);
  game.throws = 0;
  game.mask = 0;
  game.misses = 0;
  game.phase = 'aim';
  $('btn-hint').classList.remove('glow');
  updateHud();
  showTip(game.level.tip);
}

function restartLevel() {
  if (game.demo) return;
  stage.resetPins();
  game.runner.reset(0);
  game.throws = 0;
  game.mask = 0;
  game.phase = 'aim';
  if (game.turn) { stage.yaw = game.turn.to; game.turn = null; }
  setView(game.level.view, true);
  updateHud();
  showTip(game.level.tip);
  sound.click();
}

function pinsDown(mask) {
  return game.world.decks.reduce((s, d, i) => s + (mask & (1 << i) ? d.count : 0), 0);
}

function updateHud() {
  const lvl = game.level;
  $('frame-no').textContent = `${ACTS[lvl.act].name} · Frame ${(game.index % 10) + 1}`;
  $('frame-name').textContent = lvl.name;
  $('pins-down').textContent = pinsDown(game.mask | (game.runner?.rolling ? game.runner.mask : 0));
  $('pins-total').textContent = game.world.totalPins;
  $('ball-no').textContent = String(game.throws + (game.phase === 'aim' ? 1 : 0));
  const t = $('btn-throw');
  const rolling = game.phase === 'roll';
  t.textContent = rolling ? 'Stop ball' : 'Throw';
  t.classList.toggle('rolling', rolling);
}

// ───── the throw ─────
function throwBall() {
  if (game.screen !== 'play' || game.demo && !game.demo.driving) return;
  if (game.phase === 'aim') {
    sound.unlock();
    game.throws++;
    game.phase = 'roll';
    game.runner.throw();
    hideTip();
    updateHud();
  } else if (game.phase === 'roll' && !game.demo) {
    game.runner.finish('stopped');
  }
}

function onBall(type, data) {
  const w = game.world, r = game.runner;
  const at = (b) => { const k = w.blocks[b]; return { x: k.x + 0.5, y: k.y + 1.1, z: k.z + 0.5 }; };
  switch (type) {
    case 'decide':
      if (game.demo) game.demo.step++;
      break;
    case 'bridge': {
      sound.chime();
      const k = w.blocks[data.from], [dx, dz] = DIRS[data.dir];
      stage.spark({ x: k.x + 0.5 + dx * 0.5, y: k.y + 1.05, z: k.z + 0.5 + dz * 0.5 }, { count: 16, speed: 1.2, size: 0.3 });
      break;
    }
    case 'pins': {
      stage.knockDeck(data.deck, data.dir);
      sound.pins(w.decks[data.deck].count);
      stage.spark(at(w.decks[data.deck].block), { count: 10, speed: 1.6, size: 0.22, color: 0xffffff });
      const all = game.mask | r.mask;
      updateHud();
      if (all === w.fullMask) celebrate();
      break;
    }
    case 'turn':
      sound.ding();
      stage.spark(at(data.block), { count: 6, speed: 0.9, size: 0.2 });
      break;
    case 'hatIn':
      sound.pop();
      stage.spark(at(data.block), { count: 14, speed: 1.3, size: 0.26, color: 0xfff1c9 });
      break;
    case 'hatOut':
      sound.pop();
      stage.spark(at(data.to), { count: 18, speed: 1.6, size: 0.28, color: 0xfff1c9 });
      break;
    case 'land':
      sound.thump(data.height);
      if (!reduceMotion) stage.shake = Math.min(1, 0.25 + data.height * 0.12);
      break;
    case 'wall':
      sound.thud();
      if (!reduceMotion) stage.shake = 0.6;
      break;
    case 'fall':
      sound.gutter();
      break;
    case 'end':
      endThrow(data.reason);
      break;
    default:
  }
}

function celebrate() {
  const balls = game.throws;
  const big = balls === 1;
  const deck = game.world.decks[game.world.decks.length - 1];
  const b = game.world.blocks[deck.block];
  stage.confetti({ x: b.x + 0.5, y: b.y + 1.3, z: b.z + 0.5 }, big ? 70 : 40);
  sound.fanfare(big);
  if (game.demo) popup('Ta-da!', 'That is the trick.');
  else popup(big ? 'Strike!' : balls === 2 ? 'Spare!' : 'Cleared!', big ? '' : balls === 2 ? 'All ten with two balls' : `All ten in ${balls} balls`);
}

function endThrow(reason) {
  const r = game.runner;
  game.mask |= r.mask;
  sound.roll(0);
  const cleared = game.mask === game.world.fullMask;
  if (game.demo) { finishDemo(cleared); return; }
  if (cleared) {
    game.phase = 'won';
    updateHud();
    const prev = progress.best[game.level.id];
    if (!prev || game.throws < prev) progress.best[game.level.id] = game.throws;
    progress.unlocked = Math.max(progress.unlocked, Math.min(LEVELS.length, game.index + 2));
    save();
    setTimeout(openResult, 1200);
    return;
  }
  game.phase = 'between';
  game.misses++;
  if (reason === 'gutter') popup('Gutter ball', pinsDown(game.mask) ? `${pinsDown(game.mask)} down, keep going` : 'Turn the stage and try again', true);
  else if (reason === 'wall') popup('Thud', 'A wall is a wall, even on this stage', true);
  else if (reason === 'tired') popup('Round and round', 'The ball ran out of steam', true);
  if (game.misses >= 2) $('btn-hint').classList.add('glow');
  updateHud();
  setTimeout(() => {
    if (game.phase !== 'between') return;
    r.reset(game.mask);
    stage.spark({ x: r.pos.x, y: r.pos.y, z: r.pos.z }, { count: 14, speed: 1, size: 0.26 });
    sound.pop();
    game.phase = 'aim';
    updateHud();
  }, reason === 'stopped' ? 250 : 1100);
}

// ───── "show me the trick": the game plays its own solution ─────
function startDemo() {
  if (game.screen !== 'play' || game.demo || game.phase === 'roll') return;
  sound.unlock();
  stage.resetPins();
  game.mask = 0;
  game.runner.reset(0);
  game.phase = 'aim';
  game.demo = { step: 0, driving: true, wait: 0.8 };
  document.body.classList.add('demo');
  showTip('Watch closely: this is how the trick is done.');
  updateHud();
}

function driveDemo(dt) {
  const d = game.demo, r = game.runner;
  if (game.turn) return;
  const need = game.solution.path[d.step]?.view;
  if (game.phase === 'aim') {
    d.wait -= dt;
    if (d.wait > 0) return;
    if (need !== undefined && need !== game.view) { turnTo(need); return; }
    game.throws++;
    game.phase = 'roll';
    r.throw();
    updateHud();
    return;
  }
  if (r.rolling && need !== undefined && need !== game.view) turnTo(need);
}

function finishDemo(cleared) {
  game.demoResults.push({ index: game.index, cleared });
  setTimeout(() => {
    document.body.classList.remove('demo');
    game.demo = null;
    stage.resetPins();
    game.mask = 0;
    game.throws = 0;
    game.runner.reset(0);
    game.phase = 'aim';
    setView(game.level.view, false);
    showTip('Your turn.');
    updateHud();
  }, 1500);
}

// ───── turning the stage ─────
function setView(v, instant) {
  if (instant) { game.view = v; stage.yaw = viewYaw(v); return; }
  turnTo(v);
}

function turn(delta) {
  if (game.screen !== 'play' || game.phase === 'won' || (game.demo && !game.demo.driving)) return;
  sound.unlock();
  sound.whoosh();
  if (game.turn) {
    game.turn.view = mod4(game.turn.view + delta);
    game.turn.to += (delta * Math.PI) / 2;
    game.turn.from = stage.yaw;
    game.turn.t = 0;
  } else {
    game.turn = { from: stage.yaw, to: stage.yaw + angleDiff(viewYaw(mod4(game.view + delta)), stage.yaw), t: 0, dur: 0.34, view: mod4(game.view + delta) };
  }
}

function turnTo(v) {
  const d = mod4(v - game.view);
  if (d === 0) return;
  turn(d === 3 ? -1 : 1);
  if (d === 2) turn(1);
}

function bindDrag() {
  const cv = $('view');
  const per = () => Math.min(280, Math.max(160, window.innerWidth * 0.32)); // px per quarter turn
  cv.addEventListener('pointerdown', (e) => {
    if (game.screen !== 'play' || game.phase === 'won' || game.demo) return;
    sound.unlock();
    game.drag = { id: e.pointerId, x0: e.clientX, yaw0: stage.yaw, moved: false, lx: e.clientX, lt: performance.now(), vel: 0 };
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', (e) => {
    const d = game.drag;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x0;
    if (!d.moved && Math.abs(dx) > 6) {
      d.moved = true;
      if (game.turn) { d.yaw0 = stage.yaw; d.x0 = e.clientX; game.view = game.turn.view; game.turn = null; }
      cv.classList.add('dragging');
    }
    if (!d.moved) return;
    const now = performance.now();
    const ddx = e.clientX - d.lx, ddt = Math.max(1, now - d.lt);
    d.vel = d.vel * 0.6 + ((ddx / ddt) * 1000 / per()) * (Math.PI / 2) * 0.4; // rad/s
    d.lx = e.clientX; d.lt = now;
    stage.yaw = d.yaw0 + ((e.clientX - d.x0) / per()) * (Math.PI / 2);
  });
  const release = (e) => {
    const d = game.drag;
    if (!d || d.id !== e.pointerId) return;
    game.drag = null;
    cv.classList.remove('dragging');
    if (!d.moved) return;
    // snap to the nearest corner, nudged by the flick
    const aim = stage.yaw + Math.max(-0.9, Math.min(0.9, d.vel * 0.12));
    let best = 0, bestD = Infinity;
    for (let v = 0; v < 4; v++) { const dd = Math.abs(angleDiff(aim, viewYaw(v))); if (dd < bestD) { bestD = dd; best = v; } }
    const to = stage.yaw + angleDiff(viewYaw(best), stage.yaw);
    if (best !== game.view) sound.whoosh();
    game.turn = { from: stage.yaw, to, t: 0, dur: 0.22, view: best };
  };
  cv.addEventListener('pointerup', release);
  cv.addEventListener('pointercancel', release);
}

// ───── the frame loop ─────
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  let frozen = !!(game.drag && game.drag.moved);
  if (game.turn) {
    frozen = true;
    const tr = game.turn;
    tr.t += dt / tr.dur;
    const k = Math.min(1, tr.t);
    const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
    stage.yaw = tr.from + (tr.to - tr.from) * e;
    if (k >= 1) { stage.yaw = tr.to; game.view = tr.view; game.turn = null; }
  }
  const r = game.runner;
  if (r) {
    if (game.demo && game.screen === 'play') driveDemo(dt);
    if (!frozen && !game.turn && r.rolling) r.update(dt, game.view);
    stage.setBall({ pos: r.pos, move: frozen ? null : r.move, scale: r.scale, visible: r.visible, surface: r.surface });
    const rollingNow = r.rolling && !frozen && (r.phase === 'out' || r.phase === 'in');
    sound.roll(rollingNow ? Math.min(1, r.speed / 2.1) : 0);
  }
  document.body.classList.toggle('frozen', frozen && !!r?.rolling);
  stage.aimOn = game.phase === 'aim' && game.screen === 'play';
  stage.render(dt);
  requestAnimationFrame(loop);
}

// ───── screens and HUD ─────
function showScreen(name) {
  game.screen = name;
  document.body.classList.toggle('on-title', name === 'title');
  document.body.classList.toggle('on-levels', name === 'levels');
  if (name === 'play') document.body.classList.add('playing');
  if (name === 'title') document.body.classList.remove('playing');
  if (name === 'levels') renderPlaybill();
  onResize();
}

function play(i) {
  closeResult();
  const wasPlaying = document.body.classList.contains('playing');
  if (wasPlaying && i !== game.index) {
    // close the curtains, change the set, open again
    document.body.classList.remove('playing');
    game.screen = 'between-sets';
    setTimeout(() => { loadLevel(i); showScreen('play'); }, reduceMotion ? 0 : 650);
    return;
  }
  if (i !== game.index || game.phase === 'won') loadLevel(i);
  showScreen('play');
}

function renderPlaybill() {
  let stars = 0;
  const acts = ACTS.map((act, a) => {
    const cells = LEVELS.map((lvl, i) => ({ lvl, i })).filter(({ lvl }) => lvl.act === a).map(({ lvl, i }) => {
      const best = progress.best[lvl.id];
      const s = starsFor(best);
      stars += s;
      const locked = i >= progress.unlocked;
      const mark = locked
        ? '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>'
        : escapeHtml(markFor(best));
      const starHtml = locked ? '' : '★'.repeat(s) + `<span style="opacity:.25">${'★'.repeat(3 - s)}</span>`;
      return `<button class="frame${i === game.index ? ' current' : ''}" data-i="${i}" ${locked ? 'disabled' : ''}
        aria-label="Frame ${(i % 10) + 1}, ${escapeHtml(lvl.name)}${locked ? ', locked' : best ? `, best ${best} ball${best > 1 ? 's' : ''}` : ''}">
        <span class="no">${(i % 10) + 1}</span><span class="nm">${escapeHtml(lvl.name)}</span>
        <span class="st">${starHtml}</span><span class="mk">${mark}</span></button>`;
    }).join('');
    return `<section class="act"><h3>${escapeHtml(act.name)}<span>${escapeHtml(act.title)}</span></h3><div class="frames">${cells}</div></section>`;
  }).join('');
  $('acts').innerHTML = acts;
  $('star-total').textContent = `${stars} of ${LEVELS.length * 3} stars`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showTip(text) {
  const tip = $('tip');
  tip.textContent = text || '';
  tip.classList.remove('hidden');
  onResize();
}
function hideTip() { $('tip').classList.add('hidden'); setTimeout(onResize, 50); }

let popTimer = 0;
function popup(text, sub = '', soft = false) {
  const el = $('popup');
  el.classList.remove('show', 'soft');
  void el.offsetWidth; // restart the animation
  el.textContent = text;
  if (sub) { const s = document.createElement('small'); s.textContent = sub; el.appendChild(s); }
  el.classList.toggle('soft', soft);
  el.classList.add('show');
  clearTimeout(popTimer);
  popTimer = setTimeout(() => el.classList.remove('show'), 1800);
}

function openResult() {
  const balls = game.throws;
  const s = starsFor(balls);
  $('result-mark').textContent = balls === 1 ? 'Strike!' : balls === 2 ? 'Spare!' : 'Cleared';
  $('result-stars').innerHTML = '★'.repeat(s) + `<span class="off">${'★'.repeat(3 - s)}</span>`;
  $('result-stars').setAttribute('aria-label', `${s} of 3 stars`);
  const notes = [];
  if (balls > 2) notes.push(`All ten pins in ${balls} balls. Knock them all down with the first ball for three stars.`);
  else if (balls === 2) notes.push('A strike, all ten with the first ball, earns the third star.');
  if (game.level.after) notes.push(game.level.after);
  const last = game.index === LEVELS.length - 1;
  if (last) notes.push('That was the final frame. Take a bow.');
  $('result-note').textContent = notes.join(' ');
  $('btn-next').textContent = last ? 'Curtain call' : 'Next frame';
  $('result').classList.add('open');
  $('btn-next').focus({ preventScroll: true });
}
function closeResult() { $('result').classList.remove('open'); }

function onResize() {
  if (!stage) return;
  stage.resize();
  const hud = $('hud').getBoundingClientRect();
  const tip = $('tip');
  const ctr = $('controls').getBoundingClientRect();
  const cw = parseFloat(getComputedStyle(document.querySelector('.curtain.left')).width) || 0;
  const curtain = Math.min(cw, parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--cw')) || 24);
  let top = hud.bottom + 6;
  if (tip.textContent && !tip.classList.contains('hidden')) top = tip.getBoundingClientRect().bottom + 8;
  stage.insets = { top, bottom: window.innerHeight - ctr.top + 6, left: curtain + 8, right: curtain + 8 };
}

function bindUi() {
  bindDrag();
  $('btn-play').addEventListener('click', () => { sound.unlock(); sound.click(); play(game.index); });
  $('btn-frames').addEventListener('click', () => { sound.unlock(); showScreen('levels'); });
  $('btn-menu').addEventListener('click', () => { sound.click(); showScreen('levels'); });
  $('btn-levels-close').addEventListener('click', () => showScreen(document.body.classList.contains('playing') ? 'play' : 'title'));
  $('acts').addEventListener('click', (e) => {
    const b = e.target.closest('.frame');
    if (!b || b.disabled) return;
    sound.unlock();
    sound.click();
    play(Number(b.dataset.i));
  });
  $('btn-throw').addEventListener('click', throwBall);
  $('btn-left').addEventListener('click', () => turn(-1));
  $('btn-right').addEventListener('click', () => turn(1));
  $('btn-restart').addEventListener('click', restartLevel);
  $('btn-hint').addEventListener('click', startDemo);
  const snd = $('btn-sound');
  const syncSound = () => { snd.setAttribute('aria-pressed', String(!sound.muted)); snd.setAttribute('aria-label', sound.muted ? 'Sound off' : 'Sound on'); };
  syncSound();
  snd.addEventListener('click', () => { sound.unlock(); sound.setMuted(!sound.muted); syncSound(); });
  $('btn-next').addEventListener('click', () => {
    if (game.index === LEVELS.length - 1) { closeResult(); showScreen('levels'); return; }
    play(game.index + 1);
  });
  $('btn-again').addEventListener('click', () => { closeResult(); loadLevel(game.index); });
  $('btn-result-frames').addEventListener('click', () => { closeResult(); showScreen('levels'); });
  window.addEventListener('resize', onResize);
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if ($('result').classList.contains('open')) { if (e.key === 'Enter') $('btn-next').click(); return; }
    if (game.screen !== 'play') { if (e.key === 'Escape' && game.screen === 'levels') $('btn-levels-close').click(); return; }
    const k = e.key.toLowerCase();
    if (k === 'arrowleft' || k === 'a') { e.preventDefault(); turn(-1); press('btn-left'); }
    else if (k === 'arrowright' || k === 'd') { e.preventDefault(); turn(1); press('btn-right'); }
    else if (k === ' ' || k === 'enter') { if (e.target.tagName !== 'BUTTON' || k === ' ') { e.preventDefault(); throwBall(); } }
    else if (k === 'r') restartLevel();
    else if (k === 'h') startDemo();
    else if (k === 'escape') showScreen('levels');
  });
}

function press(id) {
  const b = $(id);
  b.classList.add('pressed');
  setTimeout(() => b.classList.remove('pressed'), 120);
}

// a small handle for automated browser checks (Playwright)
window.__hb = {
  get state() {
    return { screen: game.screen, index: game.index, phase: game.phase, view: game.view, throws: game.throws, mask: game.mask, demo: !!game.demo, turning: !!game.turn, demoResults: game.demoResults };
  },
  levels: LEVELS.length,
  play: (i) => play(i),
  demo: () => startDemo(),
  turn: (d) => turn(d),
  throwBall: () => throwBall(),
};

boot();
