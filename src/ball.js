// Moves the ball through the world in real time, asking logic.js what happens at every tile edge.
// Pure JS (no three.js). The game freezes time while the stage turns, so decisions always use a
// settled view.
import { DIRS } from './logic.js';

export const BALL_R = 0.3;
const SPEED = 2.1;        // tiles per second
const GAP_SLOW = 0.62;    // the ball eases up when it rolls toward an open edge
const G = 20;             // gravity, tiles/s^2
const MAX_STEPS = 400;

export class BallRunner {
  /** @param emit (type, data) => void */
  constructor(world, emit) {
    this.world = world;
    this.emit = emit;
    this.reset(0);
  }

  reset(mask) {
    this.block = this.world.start.block;
    this.dir = this.world.start.dir;
    this.mask = mask;
    this.phase = 'idle';
    this.s = 0;
    this.t = 0;
    this.speed = 0;
    this.steps = 0;
    this.scale = 1;
    this.visible = true;
    this.rolled = 0;
    this.pending = null;
    this.pinsAt = null;
    this.pos = this.center(this.block);
    this.surface = this.top(this.block);
  }

  top(b) { return this.world.blocks[b].y + 1; }
  center(b) { const k = this.world.blocks[b]; return { x: k.x + 0.5, y: k.y + 1 + BALL_R, z: k.z + 0.5 }; }

  throw() {
    if (this.phase !== 'idle') return;
    this.phase = 'out';
    this.s = 0;
    this.speed = SPEED * 0.55;
    this.prepareOut();
    this.emit('throw', {});
  }

  get rolling() { return this.phase !== 'idle' && this.phase !== 'done'; }

  prepareOut() {
    const b = this.world.blocks[this.block];
    const [dx, dz] = DIRS[this.dir];
    this.wallAhead = this.world.has(b.x + dx, b.y + 1, b.z + dz);
    this.floorAhead = this.world.has(b.x + dx, b.y, b.z + dz);
  }

  /** Advance by dt seconds of game time; `view` is the settled camera view. */
  update(dt, view) {
    this.rolled = 0;
    let guard = 0;
    while (dt > 1e-6 && this.rolling && guard++ < 16) dt = this.advance(dt, view);
    this.updatePose();
  }

  advance(dt, view) {
    const target = SPEED * (this.phase === 'out' && !this.floorAhead && !this.wallAhead ? GAP_SLOW : 1);
    this.speed += (target - this.speed) * (1 - Math.exp(-dt * 5));
    const v = this.speed;
    switch (this.phase) {
      case 'out': {
        const limit = this.wallAhead ? 0.5 - BALL_R - 0.01 : 0.5;
        const need = (limit - this.s) / v;
        if (dt < need) { this.s += v * dt; this.rolled += v * dt; return 0; }
        this.s = limit; this.rolled += v * need;
        this.atEdge(view);
        return dt - need;
      }
      case 'in': {
        const stop = this.pending && this.pending.events.some((e) => e.type === 'hat') ? -0.3 : 0;
        if (this.pinsAt !== null && this.s >= -0.32) this.firePins();
        const need = (stop - this.s) / v;
        if (dt < need) { this.s += v * dt; this.rolled += v * dt; if (this.pinsAt !== null && this.s >= -0.32) this.firePins(); return 0; }
        this.s = stop; this.rolled += v * need;
        this.atCenter();
        return dt - need;
      }
      case 'bounce': {
        // roll back toward the middle of the tile and stop
        this.t += dt;
        const k = Math.min(1, this.t / 0.6);
        const ease = 1 - (1 - k) ** 3;
        const prev = this.s;
        this.s = this.bounceFrom * (1 - ease) + 0.05 * ease;
        this.rolled += prev - this.s;
        if (k >= 1) this.finish('wall');
        return 0;
      }
      case 'drop': {
        this.t += dt;
        const k = Math.min(1, this.t / this.dropTime);
        if (k >= 1) {
          this.block = this.dropTo;
          this.emit('land', { block: this.block, height: this.dropHeight });
          this.enterTile(true);
          return dt - (this.t - this.dropTime);
        }
        return 0;
      }
      case 'fall': {
        this.t += dt;
        if (this.t > 1.5) this.finish('gutter');
        return 0;
      }
      case 'hatIn': {
        this.t += dt;
        if (this.t >= 0.3) {
          const from = this.block;
          this.block = this.pending.pos;
          this.phase = 'hatOut';
          this.t = 0;
          this.emit('hatOut', { from, to: this.block });
        }
        return 0;
      }
      case 'hatOut': {
        this.t += dt;
        if (this.t >= 0.36) {
          this.phase = 'out';
          this.s = 0.3;
          this.pending = null;
          this.prepareOut();
        }
        return 0;
      }
      default:
        return 0;
    }
  }

  atEdge(view) {
    if (this.wallAhead) {
      this.phase = 'bounce';
      this.bounceFrom = this.s;
      this.t = 0;
      this.emit('wall', { block: this.block });
      return;
    }
    const res = this.world.decide(this.block, this.dir, view);
    const from = this.block;
    this.emit('decide', { kind: res.kind, view });
    if (res.kind === 'roll' || res.kind === 'bridge') {
      this.block = res.to;
      if (res.kind === 'bridge') this.emit('bridge', { from, to: res.to, dir: this.dir, view });
      this.enterTile(false);
    } else if (res.kind === 'drop') {
      const c = this.center(res.to);
      this.dropFrom = { ...this.pos };
      this.dropTo = res.to;
      this.dropHeight = this.dropFrom.y - c.y;
      this.dropTime = Math.max(0.22, Math.sqrt((2 * this.dropHeight) / G));
      this.phase = 'drop';
      this.t = 0;
      this.emit('drop', { from, to: res.to });
    } else {
      this.fallFrom = { ...this.pos };
      this.fallSpeed = this.speed;
      this.phase = 'fall';
      this.t = 0;
      this.emit('fall', { from });
    }
  }

  enterTile(landed) {
    this.steps++;
    this.pending = this.world.arrive(this.block, this.dir, this.mask);
    this.mask = this.pending.mask;
    const pins = this.pending.events.find((e) => e.type === 'pins');
    this.pinsAt = pins ? pins.deck : null;
    this.emit('step', { block: this.block });
    if (landed) {
      this.s = 0;
      if (this.pinsAt !== null) this.firePins();
      this.atCenter();
    } else {
      this.phase = 'in';
      this.s = -0.5;
    }
  }

  firePins() {
    const deck = this.pinsAt;
    this.pinsAt = null;
    this.emit('pins', { deck, dir: this.dir });
  }

  atCenter() {
    const res = this.pending;
    if (this.steps > MAX_STEPS) { this.finish('tired'); return; }
    for (const e of res.events) if (e.type === 'turn') this.emit('turn', { block: this.block, from: e.from, to: e.to });
    this.dir = res.dir;
    if (res.events.some((e) => e.type === 'hat')) {
      this.phase = 'hatIn';
      this.t = 0;
      this.emit('hatIn', { block: this.block });
      return;
    }
    this.pending = null;
    this.phase = 'out';
    this.s = 0;
    this.prepareOut();
  }

  finish(reason) {
    this.phase = 'done';
    this.emit('end', { reason, mask: this.mask });
  }

  updatePose() {
    const c = this.center(this.block);
    const [dx, dz] = DIRS[this.dir];
    this.scale = 1;
    this.visible = true;
    this.surface = this.top(this.block);
    switch (this.phase) {
      case 'drop': {
        const k = Math.min(1, this.t / this.dropTime);
        const to = this.center(this.dropTo);
        this.pos = {
          x: this.dropFrom.x + (to.x - this.dropFrom.x) * k,
          y: this.dropFrom.y - 0.5 * G * (k * this.dropTime) ** 2,
          z: this.dropFrom.z + (to.z - this.dropFrom.z) * k,
        };
        this.pos.y = Math.max(this.pos.y, to.y);
        this.surface = this.top(this.dropTo);
        this.rolled = 0;
        break;
      }
      case 'fall': {
        const t = this.t, h = this.fallSpeed * 0.8;
        this.pos = { x: this.fallFrom.x + dx * h * t, y: this.fallFrom.y - 0.5 * G * t * t, z: this.fallFrom.z + dz * h * t };
        this.surface = null;
        this.scale = Math.max(0.2, 1 - t * 0.3);
        this.rolled = 0;
        break;
      }
      case 'hatIn': {
        const k = Math.min(1, this.t / 0.3);
        const s = -0.3 + 0.3 * k;
        this.pos = { x: c.x + dx * s, y: c.y + Math.sin(Math.PI * k) * 0.55 + k * 0.15, z: c.z + dz * s };
        this.scale = 1 - k * k;
        break;
      }
      case 'hatOut': {
        const k = Math.min(1, this.t / 0.36);
        const s = 0.3 * k;
        this.pos = { x: c.x + dx * s, y: c.y + Math.sin(Math.PI * k) * 0.6, z: c.z + dz * s };
        this.scale = Math.min(1, 0.2 + k * 1.1);
        break;
      }
      default:
        this.pos = { x: c.x + dx * this.s, y: c.y, z: c.z + dz * this.s };
    }
    const sign = this.phase === 'bounce' ? -1 : 1;
    this.move = { x: dx * this.rolled * sign, z: dz * this.rolled * sign };
  }
}
