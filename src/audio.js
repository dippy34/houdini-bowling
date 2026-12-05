// Every sound is synthesised with WebAudio: rumble, pin crash, magic chimes, applause.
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

  pins(count = 10) {
    const n = Math.min(14, 4 + count);
    for (let i = 0; i < n; i++) {
      const at = Math.random() * 0.28 * (i / n) + i * 0.012;
      this.burst({ at, freq: 1800 + Math.random() * 2600, q: 5 + Math.random() * 6, decay: 0.06 + Math.random() * 0.12, gain: 0.35 });
      this.tone(700 + Math.random() * 700, { type: 'triangle', at, decay: 0.07, gain: 0.12 });
    }
    this.burst({ freq: 900, q: 0.7, decay: 0.35, gain: 0.25 });
  }

  chime() {
    [880, 1108.7, 1318.5, 1760].forEach((f, i) => {
      this.tone(f, { at: i * 0.06, decay: 0.7, gain: 0.08 });
      this.tone(f * 2, { type: 'triangle', at: i * 0.06, decay: 0.4, gain: 0.025 });
    });
    this.burst({ freq: 7000, type: 'highpass', decay: 0.6, gain: 0.05 });
  }

  whoosh() { this.burst({ freq: 300, sweep: 1600, q: 1.2, decay: 0.28, gain: 0.18 }); }
  thump(h = 1) { this.tone(130, { slide: 40, decay: 0.18, gain: Math.min(0.5, 0.2 + h * 0.08) }); this.burst({ freq: 200, type: 'lowpass', decay: 0.1, gain: 0.2 }); }
  thud() { this.tone(90, { slide: 45, decay: 0.2, gain: 0.45 }); this.burst({ freq: 400, type: 'lowpass', decay: 0.15, gain: 0.35 }); }
  ding() { this.tone(1320, { type: 'triangle', decay: 0.35, gain: 0.12 }); this.tone(1980, { decay: 0.2, gain: 0.04 }); }
  pop() { this.tone(260, { slide: 900, decay: 0.09, gain: 0.25 }); this.burst({ freq: 3000, decay: 0.05, gain: 0.08 }); }
  click() { this.tone(1800, { decay: 0.03, gain: 0.05 }); }
  gutter() { this.tone(820, { slide: 180, attack: 0.02, decay: 0.9, gain: 0.08 }); }

  fanfare(big = true) {
    const notes = big ? [523.3, 659.3, 784, 1046.5] : [523.3, 659.3, 784];
    notes.forEach((f, i) => {
      this.tone(f, { type: 'sawtooth', at: i * 0.11, attack: 0.02, decay: 0.35, gain: 0.05 });
      this.tone(f, { type: 'triangle', at: i * 0.11, attack: 0.02, decay: 0.45, gain: 0.08 });
    });
    const end = notes.length * 0.11;
    for (const f of big ? [523.3, 659.3, 784, 1046.5] : [523.3, 784]) this.tone(f, { type: 'triangle', at: end, attack: 0.03, decay: 1.1, gain: 0.07 });
    if (big) this.applause();
  }

  applause() {
    for (let i = 0; i < 70; i++) {
      const at = 0.3 + Math.random() * 2.2 * Math.sqrt(Math.random());
      this.burst({ at, freq: 1200 + Math.random() * 1800, q: 1.5, decay: 0.03 + Math.random() * 0.04, gain: 0.12 * (1 - at / 3) });
    }
  }
}
