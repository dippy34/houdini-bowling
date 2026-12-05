// Moves the ball through the world in real time and asks logic.js what happens at each checkpoint:
// the middle of a tile (the front half starts there), the front edge, and every time the view
// settles. Pure JS, no three.js. Time stops while the view turns, so every rule reads a settled view.
import { DIRS } from './logic.js';

export const BALL_R = 0.3;
const SPEED = 2.0;      // tiles per second
const G = 20;           // gravity, tiles/s^2
const MAX_STEPS = 60;   // tile edges before the ball gives up (it can bounce back and forth forever)
const CONTACT = 0.5 - BALL_R - 0.01; // where the ball touches a wall standing at the edge

export class BallRunner {
  /** @param emit (type, data) => void */
  constructor(world, emit) {
    this.world = world;
    this.emit = emit;
    /** Optional (checkpoint) => boolean: return true to stop the clock right after a checkpoint. */
    this.hold = null;
    this.reset();
  }

  reset() {
    this.block = this.world.start.block;
    this.dir = this.world.start.dir;
    this.phase = 'idle'; // idle | roll | drop | fall | goal | done
    this.s = 0;          // position along the direction of travel, -0.5 .. 0.5 from the tile middle
    this.half = 0;       // 0 rear half, 1 front half
    this.peeked = false;
    this.t = 0;
    this.speed = 0;
    this.steps = 0;
    this.rolled = 0;
    this.held = false;
    this.scale = 1;
    this.updatePose();
  }

  get rolling() { return this.phase === 'roll' || this.phase === 'drop' || this.phase === 'fall' || this.phase === 'goal'; }
  get grounded() { return this.phase === 'idle' || this.phase === 'roll'; }
  top(b) { return this.world.blocks[b].y + 1; }
  center(b) { const k = this.world.blocks[b]; return { x: k.x + 0.5, y: k.y + 1 + BALL_R, z: k.z + 0.5 }; }

  roll() {
    if (this.phase !== 'idle') return;
    this.phase = 'roll';
    this.speed = SPEED * 0.5;
    this.emit('roll', {});
  }

  /** The view has settled on v: a nearer platform may pick the ball up. */
  onView(v) {
    if (this.grounded) this.lift(v);
  }

  lift(v) {
    const j = this.world.liftTarget(this.block, this.dir, this.half, v);
    if (j < 0) return false;
    const from = this.block;
    this.block = j;
    this.emit('lift', { from, to: j, view: v });
    if (j === this.world.goal) this.reachGoal();
    return true;
  }

  /** Advance by dt seconds of game time; `view` is the settled camera view. */
  update(dt, view) {
    this.rolled = 0;
    let guard = 0;
    while (dt > 1e-6 && this.rolling && !this.held && guard++ < 32) dt = this.advance(dt, view);
    this.updatePose();
  }

  /** Let the clock run again after a hold. */
  release() { this.held = false; }

  advance(dt, view) {
    switch (this.phase) {
      case 'roll': {
        this.speed += (SPEED - this.speed) * (1 - Math.exp(-dt * 4));
        const v = this.speed;
        const target = this.half === 0 ? 0 : this.peeked ? 0.5 : CONTACT;
        const need = Math.max(0, (target - this.s) / v);
        if (dt < need) { this.s += v * dt; this.rolled += v * dt; return 0; }
        this.rolled += target - this.s;
        this.s = target;
        if (this.half === 0) this.atMiddle(view);
        else if (!this.peeked) this.atContact(view);
        else this.atEdge(view);
        return dt - need;
      }
      case 'drop': {
        this.t += dt;
        if (this.t < this.dropTime) return 0;
        const extra = this.t - this.dropTime;
        this.block = this.dropTo;
        this.phase = 'roll';
        this.s = 0;
        this.half = 0;
        this.emit('land', { block: this.block, height: this.dropHeight });
        this.enter(view);
        return extra;
      }
      case 'fall': {
        this.t += dt;
        if (this.t > 1.2) this.finish('fall');
        return 0;
      }
      case 'goal': {
        // roll on into the pin and come to rest just past it
        this.speed = Math.max(0.25, this.speed - this.decel * dt);
        const step = Math.min(this.speed * dt, this.goalAt - this.s);
        this.s += step;
        this.rolled += step;
        if (this.s >= this.goalAt - 1e-6) this.finish('goal');
        return 0;
      }
      default:
        return 0;
    }
  }

  atMiddle(view) {
    this.half = 1;
    this.peeked = false;
    this.lift(view);
    if (this.phase === 'roll') this.checkpoint('mid');
  }

  // A wall standing at the edge stops the ball as it touches it; anything else waits for the edge.
  atContact(view) {
    this.peeked = true;
    const res = this.world.decide(this.block, this.dir, view);
    if (res.kind === 'wall') this.bounce(res);
  }

  atEdge(view) {
    const res = this.world.decide(this.block, this.dir, view);
    if (res.kind === 'wall') { this.bounce(res); return; }
    const from = this.block;
    if (res.kind === 'roll' || res.kind === 'bridge') {
      this.block = res.to;
      this.s = -0.5;
      this.half = 0;
      if (res.kind === 'bridge') this.emit('bridge', { from, to: res.to, dir: this.dir, view });
      this.enter(view);
    } else if (res.kind === 'drop') {
      const c = this.center(res.to);
      this.dropFrom = { ...this.pos };
      this.dropTo = res.to;
      this.dropHeight = this.dropFrom.y - c.y;
      this.dropTime = Math.max(0.2, Math.sqrt((2 * this.dropHeight) / G));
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

  bounce(res) {
    this.dir = (this.dir + 2) % 4;
    this.s = -this.s;
    this.half = 0;
    this.peeked = false;
    this.speed *= 0.9;
    this.steps++;
    this.emit('wall', { block: this.block, virtual: res.virtual, by: res.by });
    if (this.steps > MAX_STEPS) { this.finish('tired'); return; }
    this.checkpoint('edge');
  }

  // the ball has just arrived on a tile (rear half)
  enter(view) {
    this.steps++;
    this.emit('step', { block: this.block });
    if (this.block === this.world.goal) { this.reachGoal(); return; }
    this.lift(view);
    if (this.phase !== 'roll') return;
    if (this.steps > MAX_STEPS) { this.finish('tired'); return; }
    this.checkpoint('edge');
  }

  checkpoint(type) {
    this.lastCheckpoint = type;
    if (this.hold && this.hold(type)) this.held = true;
  }

  reachGoal() {
    this.phase = 'goal';
    this.half = this.s > 0 ? 1 : 0;
    this.goalAt = Math.min(0.42, Math.max(0.12, this.s + 0.12));
    this.speed = Math.max(this.speed, 0.9);
    this.decel = (this.speed * this.speed) / (2 * (this.goalAt - this.s));
    this.emit('goal', { block: this.block, dir: this.dir });
  }

  finish(reason) {
    this.phase = 'done';
    this.emit('end', { reason });
  }

  updatePose() {
    const c = this.center(this.block);
    const [dx, dz] = DIRS[this.dir];
    this.scale = 1;
    this.surface = this.top(this.block);
    switch (this.phase) {
      case 'drop': {
        const k = Math.min(1, this.t / this.dropTime);
        const to = this.center(this.dropTo);
        this.pos = {
          x: this.dropFrom.x + (to.x - this.dropFrom.x) * k,
          y: Math.max(to.y, this.dropFrom.y - 0.5 * G * (k * this.dropTime) ** 2),
          z: this.dropFrom.z + (to.z - this.dropFrom.z) * k,
        };
        this.surface = this.top(this.dropTo);
        this.rolled = 0;
        break;
      }
      case 'fall': {
        const t = this.t, h = this.fallSpeed * 0.8;
        this.pos = { x: this.fallFrom.x + dx * h * t, y: this.fallFrom.y - 0.5 * G * t * t, z: this.fallFrom.z + dz * h * t };
        this.surface = null;
        this.scale = Math.max(0.2, 1 - t * 0.35);
        this.rolled = 0;
        break;
      }
      default:
        this.pos = { x: c.x + dx * this.s, y: c.y, z: c.z + dz * this.s };
    }
    this.move = { x: dx * this.rolled, z: dz * this.rolled };
  }
}
