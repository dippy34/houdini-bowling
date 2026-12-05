// Procedural textures, painted on canvases at load time: no image files.
import * as THREE from 'three';

function canvas(w, h, paint) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  paint(c.getContext('2d'), w, h);
  return c;
}
function tex(c, { repeat = false, color = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
// small deterministic noise so every load looks the same
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

/** Maple lane boards, running along u, with a dark inlay border. */
export function laneTexture() {
  return tex(canvas(256, 256, (g, w, h) => {
    const r = rng(7);
    const boards = 6, bh = h / boards;
    for (let i = 0; i < boards; i++) {
      const tone = 0.92 + r() * 0.12;
      g.fillStyle = `rgb(${226 * tone | 0},${178 * tone | 0},${118 * tone | 0})`;
      g.fillRect(0, i * bh, w, bh);
      // grain
      g.strokeStyle = 'rgba(120,64,24,0.16)';
      g.lineWidth = 1;
      for (let k = 0; k < 7; k++) {
        const y0 = i * bh + r() * bh, amp = 1 + r() * 2.5, f = 0.01 + r() * 0.03, ph = r() * 6;
        g.beginPath();
        for (let x = 0; x <= w; x += 8) g.lineTo(x, y0 + Math.sin(x * f + ph) * amp);
        g.stroke();
      }
      g.fillStyle = 'rgba(90,40,14,0.35)';
      g.fillRect(0, i * bh, w, 1.5);
    }
    // varnish sheen
    const sheen = g.createLinearGradient(0, 0, w, h);
    sheen.addColorStop(0, 'rgba(255,240,210,0.22)');
    sheen.addColorStop(0.5, 'rgba(255,240,210,0)');
    sheen.addColorStop(1, 'rgba(80,30,10,0.12)');
    g.fillStyle = sheen;
    g.fillRect(0, 0, w, h);
    // inlay border: dark wood, then a gold hairline
    g.strokeStyle = '#4a1f0e';
    g.lineWidth = 10;
    g.strokeRect(5, 5, w - 10, h - 10);
    g.strokeStyle = 'rgba(240,200,110,0.85)';
    g.lineWidth = 2;
    g.strokeRect(11, 11, w - 22, h - 22);
  }));
}

/** Sides of the stage boxes: a gold rim on top of crimson lacquer. */
export function sideTexture() {
  return tex(canvas(128, 128, (g, w, h) => {
    const body = g.createLinearGradient(0, 0, 0, h);
    body.addColorStop(0, '#7d1424');
    body.addColorStop(1, '#3a0811');
    g.fillStyle = body;
    g.fillRect(0, 0, w, h);
    // faint vertical sheen like brushed lacquer
    const r = rng(3);
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(255,190,190,${0.015 + r() * 0.03})`;
      g.fillRect(r() * w, 0, 1 + r() * 2, h);
    }
    // gold rim
    const rim = g.createLinearGradient(0, 0, 0, 16);
    rim.addColorStop(0, '#f6dc8c');
    rim.addColorStop(0.6, '#c99a3b');
    rim.addColorStop(1, '#7a5216');
    g.fillStyle = rim;
    g.fillRect(0, 0, w, 14);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(0, 14, w, 2);
    // thin bottom trim
    g.fillStyle = 'rgba(214,170,80,0.55)';
    g.fillRect(0, h - 4, w, 2);
    // edge darkening so neighbouring faces read apart
    const edge = g.createLinearGradient(0, 0, w, 0);
    edge.addColorStop(0, 'rgba(0,0,0,0.28)');
    edge.addColorStop(0.08, 'rgba(0,0,0,0)');
    edge.addColorStop(0.92, 'rgba(0,0,0,0)');
    edge.addColorStop(1, 'rgba(0,0,0,0.28)');
    g.fillStyle = edge;
    g.fillRect(0, 14, w, h - 14);
  }));
}

/** Approach arrows for the start tile; arrows point toward +u. */
export function startTexture() {
  return tex(canvas(256, 256, (g, w, h) => {
    g.fillStyle = 'rgba(70,20,8,0.9)';
    g.fillRect(36, 28, 6, h - 56); // foul line
    g.fillStyle = 'rgba(255,244,220,0.95)';
    for (let i = 0; i < 3; i++) {
      const x = 80 + i * 52;
      g.beginPath();
      g.moveTo(x, h / 2 - 34); g.lineTo(x + 34, h / 2); g.lineTo(x, h / 2 + 34); g.lineTo(x + 12, h / 2);
      g.closePath();
      g.globalAlpha = 0.45 + i * 0.25;
      g.fill();
    }
    g.globalAlpha = 1;
  }));
}

/** Aim guide: a row of glowing chevrons pointing toward +u, fading out ahead. */
export function aimTexture() {
  return tex(canvas(256, 64, (g, w, h) => {
    for (let i = 0; i < 4; i++) {
      const x = 18 + i * 58;
      g.fillStyle = `rgba(255, 226, 150, ${0.95 - i * 0.2})`;
      g.beginPath();
      g.moveTo(x, 10); g.lineTo(x + 26, h / 2); g.lineTo(x, h - 10); g.lineTo(x + 9, h / 2);
      g.closePath();
      g.fill();
    }
  }));
}

/** Pin spots, a triangle of dots, head spot toward -u. */
export function deckTexture() {
  return tex(canvas(256, 256, (g, w, h) => {
    g.fillStyle = 'rgba(90,30,10,0.55)';
    for (const [px, pz] of pinLayout(10)) {
      g.beginPath();
      g.arc(w / 2 + px * w, h / 2 + pz * h, 7, 0, Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = 'rgba(90,30,10,0.4)';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(w * 0.16, h * 0.5); g.lineTo(w * 0.8, h * 0.16); g.lineTo(w * 0.8, h * 0.84); g.closePath();
    g.stroke();
  }));
}

/** Playing-card pip painted under a bumper. */
export function bumperTexture() {
  return tex(canvas(256, 256, (g, w, h) => {
    g.fillStyle = 'rgba(255,248,236,0.9)';
    g.beginPath();
    g.roundRect(52, 52, 152, 152, 18);
    g.fill();
    g.strokeStyle = 'rgba(160,20,40,0.9)';
    g.lineWidth = 5;
    g.beginPath();
    g.roundRect(62, 62, 132, 132, 12);
    g.stroke();
    g.fillStyle = '#a3142a';
    g.save();
    g.translate(128, 128);
    g.beginPath(); // diamond pip
    g.moveTo(0, -38); g.lineTo(28, 0); g.lineTo(0, 38); g.lineTo(-28, 0); g.closePath();
    g.fill();
    g.restore();
  }));
}

/**
 * Pin positions inside a tile, as fractions of the tile, for n pins in the usual triangle
 * (head pin toward -u). Rows fill head first.
 */
export function pinLayout(n) {
  const rows = n <= 1 ? [1] : n <= 3 ? [1, 2] : n === 4 ? [1, 2, 1] : n <= 6 ? [1, 2, 3] : [1, 2, 3, 4];
  const out = [];
  let left = n;
  const gap = 0.19;
  rows.forEach((count, r) => {
    const c = Math.min(count, left);
    for (let i = 0; i < c; i++) out.push([-0.27 + r * gap * 0.866, (i - (c - 1) / 2) * gap]);
    left -= c;
  });
  // centre the pack in the tile
  const minU = Math.min(...out.map((p) => p[0])), maxU = Math.max(...out.map((p) => p[0]));
  const mid = (minU + maxU) / 2;
  return out.map(([u, v]) => [u - mid, v]);
}

/** White pin with two red neck stripes; v runs base (0) to crown (1). */
export function pinTexture() {
  return tex(canvas(8, 128, (g, w, h) => {
    g.fillStyle = '#fbf7ef';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#c4172f';
    // canvas y = 0 is v = 1 (crown)
    g.fillRect(0, h * 0.27, w, h * 0.045);
    g.fillRect(0, h * 0.345, w, h * 0.045);
  }));
}

/** Bowling ball: deep garnet marble with gold veins and three finger holes. */
export function ballTexture() {
  return tex(canvas(512, 256, (g, w, h) => {
    const base = g.createLinearGradient(0, 0, 0, h);
    base.addColorStop(0, '#5a0a2a');
    base.addColorStop(0.5, '#8a1238');
    base.addColorStop(1, '#3a0620');
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);
    const r = rng(11);
    for (let i = 0; i < 26; i++) {
      g.strokeStyle = i % 4 === 0 ? 'rgba(240,196,96,0.55)' : `rgba(${200 + r() * 55 | 0},${60 + r() * 60 | 0},${120 + r() * 60 | 0},0.25)`;
      g.lineWidth = 1 + r() * (i % 4 === 0 ? 2 : 6);
      g.beginPath();
      let x = r() * w, y = r() * h;
      g.moveTo(x, y);
      for (let k = 0; k < 6; k++) {
        const nx = x + (r() - 0.3) * 140, ny = y + (r() - 0.5) * 80;
        g.quadraticCurveTo(x + (r() - 0.5) * 120, y + (r() - 0.5) * 120, nx, ny);
        x = nx; y = ny;
      }
      g.stroke();
    }
    // three finger holes near the "top" of the ball (v ~ 0.8)
    for (const [hx, hy, hr] of [[w * 0.25, h * 0.42, 15], [w * 0.29, h * 0.31, 12], [w * 0.21, h * 0.31, 12]]) {
      const hole = g.createRadialGradient(hx, hy, 1, hx, hy, hr);
      hole.addColorStop(0, '#050102');
      hole.addColorStop(0.75, '#1a0309');
      hole.addColorStop(1, 'rgba(255,220,200,0.5)');
      g.fillStyle = hole;
      g.beginPath();
      g.ellipse(hx, hy, hr * 0.75, hr, 0, 0, Math.PI * 2);
      g.fill();
    }
  }));
}

/** Soft round shadow. */
export function shadowTexture() {
  return tex(canvas(64, 64, (g, w, h) => {
    const grad = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    grad.addColorStop(0, 'rgba(20,4,4,0.6)');
    grad.addColorStop(1, 'rgba(20,4,4,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  }), { color: false });
}

/** Four-point sparkle for magic effects. */
export function sparkTexture() {
  return tex(canvas(64, 64, (g, w, h) => {
    const cx = w / 2, cy = h / 2;
    const glow = g.createRadialGradient(cx, cy, 0, cx, cy, w / 2);
    glow.addColorStop(0, 'rgba(255,250,220,1)');
    glow.addColorStop(0.25, 'rgba(255,214,120,0.6)');
    glow.addColorStop(1, 'rgba(255,180,60,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,240,1)';
    g.beginPath();
    g.moveTo(cx, 2); g.quadraticCurveTo(cx, cy, w - 2, cy); g.quadraticCurveTo(cx, cy, cx, h - 2);
    g.quadraticCurveTo(cx, cy, 2, cy); g.quadraticCurveTo(cx, cy, cx, 2);
    g.fill();
  }));
}

/** A soft glowing strip used for the seams of illusion bridges. */
export function seamTexture() {
  return tex(canvas(64, 16, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(255,220,130,0)');
    grad.addColorStop(0.5, 'rgba(255,240,190,1)');
    grad.addColorStop(1, 'rgba(255,220,130,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  }));
}
