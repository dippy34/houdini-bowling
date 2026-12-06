// Every sound is made on the spot with WebAudio: no files.
export class Sound {
  constructor() {
    this.ctx = null;
    this.on = true;
    this.lastTick = 0;
  }

  /** Browsers only allow audio after a tap: call from a pointer or key handler. */
  wake() {
    if (!this.on) return;
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.5;
        this.master.connect(this.ctx.destination);
        const len = this.ctx.sampleRate;
        this.noise = this.ctx.createBuffer(1, len, len);
        const data = this.noise.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch { this.ctx = null; }
  }

  tone(freq, dur, { type = 'sine', gain = 0.2, to = null, at = 0, attack = 0.005 } = {}) {
    if (!this.on || !this.ctx) return;
    const t = this.ctx.currentTime + at, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  hiss(dur, { gain = 0.15, freq = 3000, q = 1, at = 0, sweep = null } = {}) {
    if (!this.on || !this.ctx) return;
    const t = this.ctx.currentTime + at, src = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    src.buffer = this.noise;
    f.type = 'bandpass';
    f.frequency.setValueAtTime(freq, t);
    if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, t + dur);
    f.Q.value = q;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  hop(n = 0) { const f = 520 * 2 ** ((n % 5) / 12); this.tone(f, 0.12, { type: 'triangle', gain: 0.18, to: f * 1.5 }); }
  nope() { this.tone(180, 0.14, { type: 'sine', gain: 0.2, to: 120 }); }
  /** A soft clock tick while the sun moves (called often; ticks at most every 70 ms). */
  tick(u) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (now - this.lastTick < 0.07) return;
    this.lastTick = now;
    this.tone(1400 + 500 * Math.sin(Math.PI * u), 0.03, { type: 'sine', gain: 0.05 });
  }
  sizzle() { this.hiss(0.45, { gain: 0.16, freq: 5200, q: 0.8, sweep: 2500 }); this.tone(880, 0.12, { type: 'square', gain: 0.03, to: 660 }); }
  undo() { this.tone(700, 0.1, { type: 'triangle', gain: 0.14, to: 420 }); }
  click() { this.tone(900, 0.04, { type: 'sine', gain: 0.08 }); }
  win() {
    [0, 4, 7, 12, 16].forEach((s, k) => this.tone(523 * 2 ** (s / 12), 0.5, { type: 'triangle', gain: 0.16, at: k * 0.08 }));
    this.hiss(0.9, { gain: 0.06, freq: 8000, q: 2, at: 0.25 });
  }
  star(k) { this.tone(880 * 2 ** (k * 4 / 12), 0.25, { type: 'sine', gain: 0.16 }); }
}
