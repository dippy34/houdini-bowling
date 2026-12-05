// Every sound is synthesised with WebAudio, so there are no files to load.
export class Sound {
  constructor() {
    this.ctx = null;
    this.muted = false;
    try { this.muted = localStorage.getItem('hb-muted') === '1'; } catch { /* storage may be blocked */ }
  }

  /** Browsers only start audio from a user gesture. */
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.7;
      const comp = this.ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 2;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      // brown noise for the rolling rumble
      this.brown = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const b = this.brown.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; b[i] = last * 3.5; }
    } catch { this.ctx = null; }
  }

  setMuted(m) {
    this.muted = m;
    try { localStorage.setItem('hb-muted', m ? '1' : '0'); } catch { /* ignore */ }
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.7, this.ctx.currentTime, 0.05);
  }

  get ready() { return !!this.ctx && !this.muted; }

  env(node, t0, attack, peak, decay) {
    node.gain.setValueAtTime(0.0001, t0);
    node.gain.exponentialRampToValueAtTime(peak, t0 + attack);
    node.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
  }

  tone(freq, { type = 'sine', at = 0, attack = 0.005, decay = 0.3, gain = 0.2, slide = null } = {}) {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime + at;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + attack + decay);
    this.env(g, t, attack, gain, decay);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + attack + decay + 0.05);
  }

  burst({ at = 0, freq = 2000, q = 1, decay = 0.1, gain = 0.3, type = 'bandpass', sweep = null } = {}) {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime + at;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, t + decay);
    const g = c.createGain();
    this.env(g, t, 0.004, gain, decay);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + decay + 0.1);
  }

  /** Continuous rumble while the ball rolls; level 0..1. */
  roll(level) {
    if (!this.ctx) return;
    if (!this.rollNode) {
      const c = this.ctx;
      const src = c.createBufferSource();
      src.buffer = this.brown; src.loop = true;
      const f = c.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = 320;
      const g = c.createGain(); g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master);
      src.start();
      this.rollNode = { src, f, g };
    }
    const t = this.ctx.currentTime;
    this.rollNode.g.gain.setTargetAtTime(this.muted ? 0 : level * 0.55, t, 0.06);
    this.rollNode.f.frequency.setTargetAtTime(180 + level * 260, t, 0.1);
  }

  /** One pin knocked over: a hollow wooden clack and a short rattle. */
  pin() {
    this.burst({ freq: 2600, q: 6, decay: 0.07, gain: 0.32 });
    this.tone(780, { type: 'triangle', decay: 0.08, gain: 0.14 });
    for (let i = 1; i < 5; i++) this.burst({ at: 0.05 + i * 0.045 + Math.random() * 0.02, freq: 1800 + Math.random() * 1600, q: 7, decay: 0.05, gain: 0.16 / i });
  }

  /** The ball crosses a gap that only looks closed. */
  bridge() {
    this.tone(1318.5, { decay: 0.35, gain: 0.06 });
    this.tone(1975.5, { at: 0.04, decay: 0.3, gain: 0.035 });
  }

  /** A nearer platform picks the ball up. */
  lift() {
    this.tone(523.3, { slide: 1046.5, attack: 0.01, decay: 0.16, gain: 0.08 });
    this.tone(1568, { at: 0.08, decay: 0.25, gain: 0.04 });
  }

  whoosh() { this.burst({ freq: 400, sweep: 1400, q: 1.0, decay: 0.22, gain: 0.07 }); }
  thump(h = 1) { this.tone(140, { slide: 45, decay: 0.16, gain: Math.min(0.4, 0.16 + h * 0.06) }); this.burst({ freq: 220, type: 'lowpass', decay: 0.08, gain: 0.15 }); }
  thud() { this.tone(110, { slide: 60, decay: 0.14, gain: 0.32 }); this.burst({ freq: 700, q: 2, decay: 0.06, gain: 0.18 }); }
  click() { this.tone(1600, { decay: 0.025, gain: 0.04 }); }
  fall() { this.tone(660, { slide: 140, attack: 0.02, decay: 0.7, gain: 0.07 }); }

  /** Solved: a soft rising chord. */
  win() {
    [523.3, 659.3, 784, 1046.5].forEach((f, i) => {
      this.tone(f, { type: 'triangle', at: 0.12 + i * 0.08, attack: 0.01, decay: 0.9, gain: 0.06 });
      this.tone(f * 2, { at: 0.12 + i * 0.08, decay: 0.5, gain: 0.015 });
    });
  }
}
