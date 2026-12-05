// The stage: an orthographic camera at one of four corners, or tilted up to look straight down;
// flat three-tone blocks, the ball and the pin. Everything is drawn with a few tiny shaders so the
// look stays flat and exact: an illusion only works if a far tile and a near tile are the same
// colour on screen.
import * as THREE from 'three';
import { DIRS, VIEWS, isTop } from './logic.js';
import { BALL_R } from './ball.js';

export const ISO_PITCH = Math.asin(1 / Math.sqrt(3)); // true isometric: the camera looks along -(sx, 1, sz)
export const TOP_PITCH = Math.PI / 2;                  // straight down
export const viewYaw = (v) => Math.atan2(VIEWS[v & 3].sz, VIEWS[v & 3].sx);
export const viewPitch = (v) => (isTop(v) ? TOP_PITCH : ISO_PITCH);
/** Signed smallest difference between two angles. */
export const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

const UP = new THREE.Vector3(0, 1, 0);
const PIN_SCALE = 2.0;

// colours are used as they are (sRGB): the shaders write them straight to the screen
const hex = (h) => new THREE.Vector3(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
export const PALETTE = {
  top: '#fbfaf8', left: '#d5cfc5', right: '#aba395',
  ball: '#ef5b45', ballShade: '#b9402f', hole: '#7a281e',
  pin: '#fbfaf8', pinShade: '#c9c3b9', band: '#ef5b45',
};

const BLOCK_VERT = /* glsl */`
  varying vec3 vN;
  varying vec2 vUv;
  void main() {
    vN = normalize(mat3(modelMatrix) * normal);
    vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
  }`;
const BLOCK_FRAG = /* glsl */`
  uniform vec3 uRight, uTop, uLeft, uRightTone;
  uniform float uLine;
  varying vec3 vN;
  varying vec2 vUv;
  void main() {
    vec3 n = normalize(vN);
    vec3 c = mix(uLeft, uRightTone, smoothstep(-0.72, 0.72, dot(n, uRight)));
    c = mix(c, uTop, step(0.5, n.y));
    // a hairline round every face, so tiles can be counted
    vec2 d = min(vUv, 1.0 - vUv) / max(fwidth(vUv), vec2(1e-5));
    c *= 1.0 - uLine * (1.0 - smoothstep(0.4, 1.4, min(d.x, d.y)));
    gl_FragColor = vec4(c, 1.0);
  }`;
const ROUND_VERT = /* glsl */`
  varying vec3 vN;
  varying vec3 vO;
  void main() {
    vO = position;
    vN = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
  }`;
const ROUND_FRAG = /* glsl */`
  uniform vec3 uLight, uEye, uBase, uShade, uMark;
  uniform float uKind, uOpacity, uGloss;
  varying vec3 vN;
  varying vec3 vO;
  float spot(vec3 o, vec3 h, float r) {
    float a = acos(clamp(dot(o, normalize(h)), -1.0, 1.0));
    float w = fwidth(a) * 1.2 + 1e-4;
    return 1.0 - smoothstep(r - w, r + w, a);
  }
  float band(float y, float a, float b) {
    float w = fwidth(y) + 1e-5;
    return smoothstep(a - w, a + w, y) * (1.0 - smoothstep(b - w, b + w, y));
  }
  void main() {
    vec3 n = normalize(vN);
    float l = dot(n, uLight) * 0.5 + 0.5;
    vec3 c = mix(uShade, uBase, smoothstep(0.15, 0.85, l));
    float m = 0.0;
    if (uKind < 0.5) {
      vec3 o = normalize(vO); // three finger holes, so the roll can be seen
      m = max(spot(o, vec3(-0.25, 0.85, 0.46), 0.19), max(spot(o, vec3(0.25, 0.85, 0.46), 0.19), spot(o, vec3(0.0, 0.5, 0.87), 0.22)));
    } else {
      // two bands round the neck and a cap on the head, so the pin still shows from straight above
      m = max(max(band(vO.y, 0.292, 0.318), band(vO.y, 0.335, 0.350)), band(vO.y, 0.404, 1.0));
    }
    c = mix(c, uMark, m);
    c += pow(max(dot(n, normalize(uLight + uEye)), 0.0), 48.0) * uGloss;
    gl_FragColor = vec4(c, uOpacity);
  }`;

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 500);
    this.yaw = viewYaw(0);
    this.pitch = ISO_PITCH;
    this.center = new THREE.Vector3();
    this.corners = [];
    this.fit = null; // smoothed framing {s, cx, cy}
    this.insets = { top: 80, bottom: 130, left: 16, right: 16 };
    this.time = 0;
    this.effects = [];

    const P = Object.fromEntries(Object.entries(PALETTE).map(([k, v]) => [k, hex(v)]));
    this.blockMat = new THREE.ShaderMaterial({
      vertexShader: BLOCK_VERT, fragmentShader: BLOCK_FRAG,
      uniforms: { uRight: { value: new THREE.Vector3(1, 0, 0) }, uTop: { value: P.top }, uLeft: { value: P.left }, uRightTone: { value: P.right }, uLine: { value: 0.055 } },
    });
    this.light = new THREE.Vector3(0, 1, 0);
    this.eye = new THREE.Vector3(0, 1, 0);
    const round = (base, shade, mark, kind, gloss) => new THREE.ShaderMaterial({
      vertexShader: ROUND_VERT, fragmentShader: ROUND_FRAG, transparent: kind === 0,
      uniforms: {
        uLight: { value: this.light }, uEye: { value: this.eye }, uBase: { value: base }, uShade: { value: shade },
        uMark: { value: mark }, uKind: { value: kind }, uOpacity: { value: 1 }, uGloss: { value: gloss },
      },
    });
    this.ballMat = round(P.ball, P.ballShade, P.hole, 0, 0.3);
    this.pinMat = round(P.pin, P.pinShade, P.band, 1, 0.15);

    this.shadowTex = makeShadowTexture();
    this.pinGeo = makePinGeometry();
    this.levelGroup = new THREE.Group();
    this.scene.add(this.levelGroup);
    this.makeBall();
  }

  makeBall() {
    const geo = new THREE.SphereGeometry(BALL_R, 48, 32);
    this.ball = new THREE.Group();
    this.ballSpin = new THREE.Mesh(geo, this.ballMat);
    this.ballSpin.renderOrder = 2;
    this.ball.add(this.ballSpin);
    // a faint outline where the ball is hidden behind a block (slightly larger, so it never shows on the ball itself)
    const ghost = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color: PALETTE.ball, transparent: true, opacity: 0.28, depthWrite: false, depthFunc: THREE.GreaterDepth,
    }));
    ghost.scale.setScalar(1.03);
    ghost.renderOrder = 10;
    this.ball.add(ghost);
    this.ballShadow = new THREE.Mesh(new THREE.PlaneGeometry(BALL_R * 2.4, BALL_R * 2.4), new THREE.MeshBasicMaterial({
      map: this.shadowTex, transparent: true, depthWrite: false, opacity: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }));
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.scene.add(this.ball, this.ballShadow);
  }

  /** Build the meshes for a world. */
  load(world) {
    this.world = world;
    for (const c of [...this.levelGroup.children]) {
      this.levelGroup.remove(c);
      c.traverse((o) => { if (o.geometry && o.geometry !== this.pinGeo) o.geometry.dispose(); });
    }
    for (const e of this.effects) this.scene.remove(e.mesh);
    this.effects = [];
    this.levelGroup.add(buildBlocks(world, this.blockMat));

    const box = new THREE.Box3();
    this.corners = [];
    for (const b of world.blocks) {
      for (let i = 0; i < 8; i++) this.corners.push(new THREE.Vector3(b.x + (i & 1), b.y + ((i >> 1) & 1), b.z + ((i >> 2) & 1)));
    }
    for (const c of this.corners) box.expandByPoint(c);
    box.getCenter(this.center);
    this.fit = null;

    // a small arrow on the start tile: which way the ball will roll
    const s = world.blocks[world.start.block];
    const [dx, dz] = DIRS[world.start.dir];
    const shape = new THREE.Shape();
    shape.moveTo(-0.09, 0.15); shape.lineTo(0.08, 0); shape.lineTo(-0.09, -0.15);
    shape.lineTo(-0.04, -0.15); shape.lineTo(0.03, 0); shape.lineTo(-0.04, 0.15);
    this.arrow = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({
      color: PALETTE.ball, transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    }));
    this.arrow.rotation.set(-Math.PI / 2, 0, Math.atan2(-dz, dx));
    this.arrow.position.set(s.x + 0.5 + dx * 0.36, s.y + 1.002, s.z + 0.5 + dz * 0.36);
    this.levelGroup.add(this.arrow);
    this.arrowOn = true;

    // the pin, on a pivot at its foot so it can tip over
    const g = world.blocks[world.goal];
    this.pinPivot = new THREE.Group();
    this.pin = new THREE.Mesh(this.pinGeo, this.pinMat);
    this.pin.scale.setScalar(PIN_SCALE);
    this.pinPivot.add(this.pin);
    this.levelGroup.add(this.pinPivot);
    this.pinHome = new THREE.Vector3(g.x + 0.5, g.y + 1, g.z + 0.5);
    this.corners.push(this.pinHome.clone().add(new THREE.Vector3(0, 0.42 * PIN_SCALE, 0)));
    this.resetPin();
  }

  resetPin() {
    this.pinFall = null;
    this.pinPivot.position.copy(this.pinHome);
    this.pinPivot.quaternion.identity();
    this.pin.position.set(0, 0, 0);
  }

  /** The ball has reached the pin, rolling in direction `dir`. */
  knockPin(dir) {
    const [dx, dz] = DIRS[dir];
    const foot = 0.06 * PIN_SCALE;
    this.pinPivot.position.copy(this.pinHome).add(new THREE.Vector3(dx * foot, 0, dz * foot));
    this.pin.position.set(-dx * foot, 0, -dz * foot);
    this.pinFall = { t: 0, axis: new THREE.Vector3(dz, 0, -dx), dir: new THREE.Vector3(dx, 0, dz) };
    this.ring(this.pinHome);
  }

  updatePin(dt) {
    const f = this.pinFall;
    if (!f) return;
    f.t += dt;
    // tips over with gravity, bounces once, settles on its side
    const T = 0.42;
    let a;
    if (f.t < T) a = (Math.PI / 2) * (f.t / T) ** 2;
    else { const u = f.t - T; a = Math.PI / 2 - Math.max(0, Math.sin(u * 14) * 0.18 * Math.exp(-u * 7)); }
    this.pinPivot.quaternion.setFromAxisAngle(f.axis, a);
    const slide = Math.min(0.12, f.t * 0.25);
    const foot = 0.06 * PIN_SCALE;
    this.pinPivot.position.copy(this.pinHome).addScaledVector(f.dir, foot + slide);
  }

  /** An expanding ring on a tile top. */
  ring(at, delay = 0) {
    for (let k = 0; k < 2; k++) {
      const mesh = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.39, 64), new THREE.MeshBasicMaterial({
        color: PALETTE.ball, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      }));
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(at.x, at.y + 0.004, at.z);
      this.scene.add(mesh);
      this.effects.push({ mesh, t: -delay - k * 0.22, life: 1.0 });
    }
  }

  updateEffects(dt) {
    this.effects = this.effects.filter((e) => {
      e.t += dt;
      if (e.t >= e.life) { this.scene.remove(e.mesh); e.mesh.geometry.dispose(); e.mesh.material.dispose(); return false; }
      const k = Math.max(0, e.t) / e.life;
      e.mesh.visible = e.t > 0;
      e.mesh.scale.setScalar(1 + k * 1.6);
      e.mesh.material.opacity = 0.75 * (1 - k) ** 1.5;
      return true;
    });
  }

  // ───────────── camera ─────────────

  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.w = w; this.h = h;
  }

  updateCamera(dt) {
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const dir = new THREE.Vector3(cy * cp, sp, sy * cp);
    const cam = this.camera;
    cam.position.copy(this.center).addScaledVector(dir, 120);
    // screen-up is the world's up leaned away from the camera, so it stays defined looking straight down
    cam.up.set(-cy * sp, cp, -sy * sp);
    cam.lookAt(this.center);
    cam.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);

    // frame every block for the current angle, inside the area the interface leaves free
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const p = new THREE.Vector3();
    for (const c of this.corners) {
      p.subVectors(c, this.center);
      const x = p.dot(right), y = p.dot(up);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (!this.corners.length) { x0 = y0 = -1; x1 = y1 = 1; }
    const pad = 0.6, { top, bottom, left, right: rt } = this.insets;
    const W = this.w || 1, H = this.h || 1;
    const safeW = Math.max(80, W - left - rt), safeH = Math.max(80, H - top - bottom);
    const s = Math.max((x1 - x0 + pad * 2) / safeW, (y1 - y0 + pad * 2) / safeH, 1 / 110);
    const target = { s, cx: (x0 + x1) / 2 - ((left - rt) / 2) * s, cy: (y0 + y1) / 2 - ((bottom - top) / 2) * s };
    if (!this.fit) this.fit = { ...target };
    const k = 1 - Math.exp(-dt * 6);
    for (const key of ['s', 'cx', 'cy']) this.fit[key] += (target[key] - this.fit[key]) * k;
    const f = this.fit;
    cam.left = f.cx - (W * f.s) / 2;
    cam.right = f.cx + (W * f.s) / 2;
    cam.top = f.cy + (H * f.s) / 2;
    cam.bottom = f.cy - (H * f.s) / 2;
    cam.updateProjectionMatrix();

    // the light follows the camera, so faces always read light top, mid left, dark right
    const back = new THREE.Vector3(Math.cos(this.yaw), 0, Math.sin(this.yaw));
    this.blockMat.uniforms.uRight.value.copy(right).setY(0).normalize();
    this.light.copy(right).multiplyScalar(-0.5).addScaledVector(UP, 0.75).addScaledVector(back, 0.45).normalize();
    this.eye.copy(dir);
  }

  /** Screen position (CSS px) of a world point. */
  toScreen(v) {
    const p = new THREE.Vector3(v.x, v.y, v.z).project(this.camera);
    return { x: ((p.x + 1) / 2) * this.w, y: ((1 - p.y) / 2) * this.h };
  }

  // ───────────── ball ─────────────

  /** st: {pos:{x,y,z}, move:{x,z} distance rolled this frame, scale, surface: y of the tile below or null} */
  setBall(st) {
    this.ball.position.set(st.pos.x, st.pos.y, st.pos.z);
    const sc = st.scale ?? 1;
    this.ball.scale.setScalar(sc);
    this.ballMat.uniforms.uOpacity.value = Math.min(1, sc * 1.6 - 0.6);
    if (st.move && (st.move.x || st.move.z)) {
      const dist = Math.hypot(st.move.x, st.move.z);
      const axis = new THREE.Vector3(st.move.z, 0, -st.move.x).normalize();
      this.ballSpin.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, dist / BALL_R));
    }
    const sh = this.ballShadow;
    if (st.surface != null && st.pos.y - st.surface < 3) {
      sh.visible = true;
      sh.position.set(st.pos.x, st.surface + 0.003, st.pos.z);
      const h = Math.max(0, st.pos.y - st.surface - BALL_R);
      sh.material.opacity = 0.5 * Math.max(0, 1 - h / 2.5) * sc;
      sh.scale.setScalar((1 + h * 0.3) * sc);
    } else sh.visible = false;
  }

  // ───────────── frame ─────────────

  render(dt) {
    this.time += dt;
    this.updateCamera(dt);
    this.updatePin(dt);
    this.updateEffects(dt);
    if (this.arrow) {
      const target = this.arrowOn ? 0.55 + 0.3 * Math.sin(this.time * 4) : 0;
      this.arrow.material.opacity += (target - this.arrow.material.opacity) * Math.min(1, dt * 10);
      this.arrow.visible = this.arrow.material.opacity > 0.02;
    }
    this.renderer.render(this.scene, this.camera);
  }
}

// ───────────── geometry helpers ─────────────

/** One mesh for all blocks; faces between touching blocks are left out. */
function buildBlocks(world, mat) {
  const p = [], n = [], u = [], idx = [];
  const quad = (c, nn, a, b) => {
    const base = p.length / 3;
    [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].forEach(([s, t]) => {
      p.push(c[0] + a[0] * s + b[0] * t, c[1] + a[1] * s + b[1] * t, c[2] + a[2] * s + b[2] * t);
      n.push(...nn);
      u.push(s + 0.5, t + 0.5);
    });
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  for (const { x, y, z } of world.blocks) {
    const cx = x + 0.5, cy = y + 0.5, cz = z + 0.5;
    if (!world.has(x, y + 1, z)) quad([cx, y + 1, cz], [0, 1, 0], [1, 0, 0], [0, 0, -1]);
    if (!world.has(x + 1, y, z)) quad([x + 1, cy, cz], [1, 0, 0], [0, 0, -1], [0, 1, 0]);
    if (!world.has(x - 1, y, z)) quad([x, cy, cz], [-1, 0, 0], [0, 0, 1], [0, 1, 0]);
    if (!world.has(x, y, z + 1)) quad([cx, cy, z + 1], [0, 0, 1], [1, 0, 0], [0, 1, 0]);
    if (!world.has(x, y, z - 1)) quad([cx, cy, z], [0, 0, -1], [-1, 0, 0], [0, 1, 0]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
  geo.setIndex(idx);
  return new THREE.Mesh(geo, mat);
}

function makePinGeometry() {
  // profile of a tenpin, 0.42 tall before scaling
  const prof = [
    [0, 0], [0.034, 0], [0.042, 0.03], [0.058, 0.1], [0.062, 0.14], [0.055, 0.2], [0.038, 0.26],
    [0.026, 0.3], [0.028, 0.33], [0.037, 0.37], [0.036, 0.4], [0.022, 0.415], [0, 0.42],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(prof, 28);
}

function makeShadowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(40,30,20,0.9)');
  grad.addColorStop(0.5, 'rgba(40,30,20,0.45)');
  grad.addColorStop(1, 'rgba(40,30,20,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
