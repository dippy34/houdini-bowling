// The stage: three.js scene, orthographic isometric camera, blocks, props, ball, pins and sparkles.
import * as THREE from 'three';
import { DIRS, VIEWS } from './logic.js';
import * as T from './textures.js';
import { BALL_R } from './ball.js';

const PITCH = Math.asin(1 / Math.sqrt(3)); // true isometric: the camera looks along (sx, 1, sz)
export const viewYaw = (v) => Math.atan2(VIEWS[v].sz, VIEWS[v].sx);
/** Signed smallest difference between two angles. */
export const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

const UP = new THREE.Vector3(0, 1, 0);

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 500);
    this.yaw = viewYaw(0);
    this.center = new THREE.Vector3();
    this.fit = null; // smoothed {s, cx, cy}
    this.insets = { top: 80, bottom: 130, left: 16, right: 16 };
    this.time = 0;
    this.shake = 0;

    this.scene.add(new THREE.HemisphereLight(0xffe8d0, 0x2a0710, 1.0));
    this.key = new THREE.DirectionalLight(0xfff0dc, 2.4);
    this.rim = new THREE.DirectionalLight(0xff8a7a, 0.55);
    this.scene.add(this.key, this.key.target, this.rim, this.rim.target);
    this.scene.environment = this.makeEnvironment();
    this.scene.environmentIntensity = 0.55;

    this.tex = {
      lane: T.laneTexture(), side: T.sideTexture(), start: T.startTexture(), deck: T.deckTexture(),
      bumper: T.bumperTexture(), pin: T.pinTexture(), ball: T.ballTexture(), shadow: T.shadowTexture(),
      spark: T.sparkTexture(), seam: T.seamTexture(), aim: T.aimTexture(),
    };
    this.mat = {
      top: new THREE.MeshStandardMaterial({ map: this.tex.lane, roughness: 0.42, metalness: 0.0 }),
      side: new THREE.MeshStandardMaterial({ map: this.tex.side, roughness: 0.55, metalness: 0.15 }),
      pin: new THREE.MeshStandardMaterial({ map: this.tex.pin, roughness: 0.3, metalness: 0.0 }),
      gold: new THREE.MeshStandardMaterial({ color: 0xe2b54e, roughness: 0.25, metalness: 0.9 }),
      hat: new THREE.MeshStandardMaterial({ color: 0x141015, roughness: 0.35, metalness: 0.1 }),
      band: new THREE.MeshStandardMaterial({ color: 0xb3122c, roughness: 0.5 }),
    };
    this.decal = (map, opacity = 1) => new THREE.MeshBasicMaterial({
      map, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });

    this.pinGeo = makePinGeometry();
    this.levelGroup = new THREE.Group();
    this.scene.add(this.levelGroup);
    this.makeBall();
    this.sprites = [];
    this.pins = [];
    this.seams = [[], [], [], []];
  }

  makeEnvironment() {
    // a tiny theatre for reflections: warm house lights above, dark pit below
    const env = new THREE.Scene();
    const geo = new THREE.SphereGeometry(50, 32, 16);
    const colors = [];
    const pos = geo.attributes.position;
    const top = new THREE.Color(0xffe2bf), mid = new THREE.Color(0x5c1420), low = new THREE.Color(0x070102);
    for (let i = 0; i < pos.count; i++) {
      const t = pos.getY(i) / 50;
      const c = t > 0 ? mid.clone().lerp(top, t ** 1.5) : mid.clone().lerp(low, Math.min(1, -t * 2));
      colors.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    env.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    for (const [x, y, z] of [[-20, 30, 10], [25, 28, -5], [0, 35, -25]]) {
      const box = new THREE.Mesh(new THREE.PlaneGeometry(14, 9), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
      box.material.color.multiplyScalar(4);
      box.position.set(x, y, z);
      box.lookAt(0, 0, 0);
      env.add(box);
    }
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const rt = pmrem.fromScene(env, 0.04);
    pmrem.dispose();
    return rt.texture;
  }

  makeBall() {
    const geo = new THREE.SphereGeometry(BALL_R, 48, 32);
    const mat = new THREE.MeshPhysicalMaterial({
      map: this.tex.ball, roughness: 0.22, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.08,
    });
    this.ball = new THREE.Group();
    this.ballSpin = new THREE.Mesh(geo, mat);
    this.ball.add(this.ballSpin);
    // x-ray outline where the ball is hidden behind the stage
    const ghost = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color: 0xffe2a0, transparent: true, opacity: 0.35, depthWrite: false, depthFunc: THREE.GreaterDepth,
    }));
    ghost.renderOrder = 10;
    this.ball.add(ghost);
    this.ballShadow = new THREE.Mesh(new THREE.PlaneGeometry(BALL_R * 2.6, BALL_R * 2.6), this.decal(this.tex.shadow, 0.9));
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.scene.add(this.ball, this.ballShadow);
  }

  /** Build the meshes for a world. `faces` maps deck index to the direction its head pin faces. */
  load(world, faces = []) {
    this.world = world;
    for (const c of [...this.levelGroup.children]) {
      this.levelGroup.remove(c);
      c.traverse((o) => { if (o.geometry && o.geometry !== this.pinGeo) o.geometry.dispose(); });
    }
    for (const s of this.sprites) this.scene.remove(s.sprite);
    this.sprites = [];
    this.pins = [];
    this.levelGroup.add(...buildBlocks(world, this.mat));

    // bounding box, for framing
    const box = new THREE.Box3();
    for (const b of world.blocks) box.expandByPoint(new THREE.Vector3(b.x, b.y, b.z)).expandByPoint(new THREE.Vector3(b.x + 1, b.y + 1, b.z + 1));
    box.getCenter(this.center);
    this.corners = [];
    for (const b of world.blocks) {
      for (let i = 0; i < 8; i++) this.corners.push(new THREE.Vector3(b.x + (i & 1), b.y + ((i >> 1) & 1) + (i >> 1 & 1) * 0.4, b.z + ((i >> 2) & 1)));
    }
    this.fit = null;

    const flat = (mat, b, dir = 0, size = 0.92) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
      m.rotation.set(-Math.PI / 2, 0, -Math.atan2(DIRS[dir][1], DIRS[dir][0]));
      m.position.set(b.x + 0.5, b.y + 1.002, b.z + 0.5);
      this.levelGroup.add(m);
      return m;
    };
    const tileTop = (i) => world.blocks[i];

    flat(this.decal(this.tex.start, 0.9), tileTop(world.start.block), world.start.dir, 0.86);
    {
      // aim guide: chevrons from the ball's nose toward the first tile ahead
      const b = tileTop(world.start.block), [dx, dz] = DIRS[world.start.dir];
      const mat = new THREE.MeshBasicMaterial({ map: this.tex.aim, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
      this.aim = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.26), mat);
      this.aim.rotation.set(-Math.PI / 2, 0, -Math.atan2(dz, dx));
      this.aim.position.set(b.x + 0.5 + dx * 0.82, b.y + 1.004, b.z + 0.5 + dz * 0.82);
      this.levelGroup.add(this.aim);
      this.aimOn = true;
    }

    world.decks.forEach((deck, di) => {
      const b = tileTop(deck.block);
      const face = faces[di] ?? world.start.dir;
      flat(this.decal(this.tex.deck, 0.8), b, face, 0.9);
      const [fx, fz] = DIRS[face];
      T.pinLayout(deck.count).forEach(([u, v]) => {
        // u runs along the facing direction (head pin first), v across it
        const px = b.x + 0.5 + fx * u - fz * v, pz = b.z + 0.5 + fz * u + fx * v;
        const mesh = new THREE.Mesh(this.pinGeo, this.mat.pin);
        mesh.position.set(px, b.y + 1, pz);
        mesh.rotation.y = Math.random() * Math.PI * 2;
        this.levelGroup.add(mesh);
        this.pins.push({ deck: di, mesh, home: mesh.position.clone(), vel: new THREE.Vector3(), spin: new THREE.Vector3(), live: false, rest: 0 });
      });
    });

    for (const [i, kind] of world.bumperAt) {
      const b = tileTop(i);
      flat(this.decal(this.tex.bumper, 0.95), b, 0, 0.8);
      const g = new THREE.Group();
      const len = Math.SQRT2 * 0.86;
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, len, 12), this.mat.gold);
      rail.rotation.z = Math.PI / 2;
      rail.position.y = 0.1;
      g.add(rail);
      for (const s of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.14, 10), this.mat.gold);
        post.position.set((s * len) / 2, 0.07, 0);
        g.add(post);
        const knob = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 8), this.mat.gold);
        knob.position.set((s * len) / 2, 0.15, 0);
        g.add(knob);
      }
      // 'a' lies along x = z, 'b' along x + z = 1
      g.rotation.y = kind === 'a' ? -Math.PI / 4 : Math.PI / 4;
      g.position.set(b.x + 0.5, b.y + 1, b.z + 0.5);
      this.levelGroup.add(g);
    }

    this.hatMeshes = new Map();
    for (const [i] of world.hatAt) {
      const b = tileTop(i);
      const g = makeHat(this.mat);
      g.position.set(b.x + 0.5, b.y + 1, b.z + 0.5);
      this.levelGroup.add(g);
      this.hatMeshes.set(i, g);
    }

    // glowing seams for every illusion bridge, one set per view
    this.seams = [0, 1, 2, 3].map((v) => {
      const list = [];
      for (const br of world.bridges(v)) {
        for (const [bi, d] of [[br.from, br.dir], [br.to, (br.dir + 2) % 4]]) {
          const b = world.blocks[bi];
          const [dx, dz] = DIRS[d];
          const m = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.16), new THREE.MeshBasicMaterial({
            map: this.tex.seam, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
            color: 0xffd27a, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
          }));
          m.rotation.set(-Math.PI / 2, 0, dx !== 0 ? Math.PI / 2 : 0);
          m.position.set(b.x + 0.5 + dx * 0.44, b.y + 1.003, b.z + 0.5 + dz * 0.44);
          m.userData.phase = Math.random() * 6;
          this.levelGroup.add(m);
          list.push({ mesh: m, at: m.position.clone() });
        }
      }
      return list;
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
    const dir = new THREE.Vector3(Math.cos(this.yaw) * Math.cos(PITCH), Math.sin(PITCH), Math.sin(this.yaw) * Math.cos(PITCH));
    const cam = this.camera;
    cam.position.copy(this.center).addScaledVector(dir, 120);
    cam.up.copy(UP);
    cam.lookAt(this.center);
    cam.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);

    // frame every block for the current angle, inside the area the HUD leaves free
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const p = new THREE.Vector3();
    for (const c of this.corners) {
      p.subVectors(c, this.center);
      const x = p.dot(right), y = p.dot(up);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const pad = 0.5, { top, bottom, left, right: rt } = this.insets;
    const W = this.w || 1, H = this.h || 1;
    const safeW = Math.max(80, W - left - rt), safeH = Math.max(80, H - top - bottom);
    const s = Math.max((x1 - x0 + pad * 2) / safeW, (y1 - y0 + pad * 2) / safeH, 1 / 150);
    const target = { s, cx: (x0 + x1) / 2 - ((left - rt) / 2) * s, cy: (y0 + y1) / 2 - ((bottom - top) / 2) * s };
    if (!this.fit) this.fit = { ...target };
    const k = 1 - Math.exp(-dt * 7);
    for (const key of ['s', 'cx', 'cy']) this.fit[key] += (target[key] - this.fit[key]) * k;
    const f = this.fit;
    let sx = 0, sy = 0;
    if (this.shake > 0) {
      sx = (Math.random() - 0.5) * this.shake * 0.12;
      sy = (Math.random() - 0.5) * this.shake * 0.12;
      this.shake = Math.max(0, this.shake - dt * 3);
    }
    cam.left = f.cx - (W * f.s) / 2 + sx;
    cam.right = f.cx + (W * f.s) / 2 + sx;
    cam.top = f.cy + (H * f.s) / 2 + sy;
    cam.bottom = f.cy - (H * f.s) / 2 + sy;
    cam.updateProjectionMatrix();

    // lights follow the camera so the faces always read top / left / right
    const back = dir;
    this.key.position.copy(this.center).addScaledVector(right, -6).addScaledVector(UP, 10).addScaledVector(back, 4);
    this.key.target.position.copy(this.center);
    this.rim.position.copy(this.center).addScaledVector(right, 8).addScaledVector(UP, 3).addScaledVector(back, -2);
    this.rim.target.position.copy(this.center);
  }

  /** Screen position (CSS px) of a world point, for DOM popups. */
  toScreen(v) {
    const p = v.clone().project(this.camera);
    return { x: ((p.x + 1) / 2) * this.w, y: ((1 - p.y) / 2) * this.h };
  }

  // ───────────── ball ─────────────

  /** state: {pos:{x,y,z}, move:{x,z} distance rolled this frame, scale, visible, surface (y or null)} */
  setBall(st) {
    this.ball.visible = st.visible;
    this.ball.position.set(st.pos.x, st.pos.y, st.pos.z);
    this.ball.scale.setScalar(st.scale ?? 1);
    if (st.move && (st.move.x || st.move.z)) {
      const dist = Math.hypot(st.move.x, st.move.z);
      const axis = new THREE.Vector3(st.move.z, 0, -st.move.x).normalize();
      this.ballSpin.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, dist / BALL_R));
    }
    const shadow = this.ballShadow;
    if (st.visible && st.surface != null && st.pos.y - st.surface < 3) {
      shadow.visible = true;
      shadow.position.set(st.pos.x, st.surface + 0.004, st.pos.z);
      const h = Math.max(0, st.pos.y - st.surface - BALL_R);
      shadow.material.opacity = 0.85 * Math.max(0, 1 - h / 2.5) * (st.scale ?? 1);
      shadow.scale.setScalar((1 + h * 0.3) * (st.scale ?? 1));
    } else shadow.visible = false;
  }

  // ───────────── pins ─────────────

  resetPins() {
    for (const p of this.pins) {
      p.live = false; p.rest = 0;
      p.mesh.visible = true;
      p.mesh.position.copy(p.home);
      p.mesh.quaternion.identity();
      p.mesh.rotation.y = Math.random() * Math.PI * 2;
    }
  }

  knockDeck(deck, dir) {
    const [dx, dz] = DIRS[dir];
    const fwd = new THREE.Vector3(dx, 0, dz), side = new THREE.Vector3(-dz, 0, dx);
    for (const p of this.pins) {
      if (p.deck !== deck) continue;
      const lateral = (p.mesh.position.x - p.home.x) * 0; // all start home; spread comes from offsets below
      const off = new THREE.Vector3().subVectors(p.home, this.deckCenter(deck));
      const across = off.dot(side);
      p.vel.copy(fwd).multiplyScalar(1.4 + Math.random() * 1.8)
        .addScaledVector(side, across * 5 + (Math.random() - 0.5) * 1.6 + lateral)
        .add(new THREE.Vector3(0, 1.4 + Math.random() * 1.6, 0));
      p.spin.set(dz, 0, -dx).multiplyScalar(-(8 + Math.random() * 10)).add(new THREE.Vector3((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 6));
      p.live = true;
      p.rest = 0;
      p.delay = Math.max(0, off.dot(fwd) + 0.3) * 0.12;
    }
  }

  deckCenter(deck) {
    const b = this.world.blocks[this.world.decks[deck].block];
    return new THREE.Vector3(b.x + 0.5, b.y + 1, b.z + 0.5);
  }

  /** Highest tile top under (x, z) at or below height y, or null. */
  floorAt(x, y, z) {
    const cx = Math.floor(x), cz = Math.floor(z);
    let best = null;
    for (let yy = Math.floor(y); yy >= this.world.minY - 1; yy--) {
      const i = this.world.at(cx, yy - 1, cz);
      if (i >= 0) { best = yy; break; }
    }
    return best;
  }

  updatePins(dt) {
    const q = new THREE.Quaternion();
    for (const p of this.pins) {
      if (!p.live) continue;
      if (p.delay > 0) { p.delay -= dt; continue; }
      const m = p.mesh;
      p.vel.y -= 18 * dt;
      m.position.addScaledVector(p.vel, dt);
      const w = p.spin.length();
      if (w > 1e-3) {
        q.setFromAxisAngle(p.spin.clone().divideScalar(w), w * dt);
        m.quaternion.premultiply(q);
      }
      const floor = this.floorAt(m.position.x, m.position.y + 0.3, m.position.z);
      if (floor !== null && m.position.y < floor + 0.05 && m.position.y > floor - 0.4) {
        m.position.y = floor + 0.05;
        p.vel.y = Math.abs(p.vel.y) * 0.25;
        p.vel.x *= 0.6; p.vel.z *= 0.6;
        p.spin.multiplyScalar(0.55);
        // settle onto its side
        const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(m.quaternion);
        axis.y = 0;
        if (axis.lengthSq() < 1e-4) axis.set(1, 0, 0);
        axis.normalize();
        const lying = new THREE.Quaternion().setFromUnitVectors(UP, axis);
        m.quaternion.slerp(lying, 0.35);
        p.rest += dt;
        if (p.rest > 0.8 && p.vel.lengthSq() < 0.05) p.live = false;
      }
      if (m.position.y < this.world.minY - 12) { p.live = false; m.visible = false; }
    }
  }

  // ───────────── sparkles ─────────────

  spark(pos, { count = 12, speed = 1.5, life = 0.9, size = 0.25, color = 0xffe1a0, up = 1, gravity = 1.5, spread = 0.3 } = {}) {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({ map: this.tex.spark, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      const s = new THREE.Sprite(mat);
      s.position.set(pos.x + (Math.random() - 0.5) * spread, pos.y + (Math.random() - 0.5) * spread * 0.5, pos.z + (Math.random() - 0.5) * spread);
      const a = Math.random() * Math.PI * 2, e = Math.random();
      const vel = new THREE.Vector3(Math.cos(a) * speed * e, up * (0.5 + Math.random()) * speed, Math.sin(a) * speed * e);
      const sz = size * (0.5 + Math.random());
      s.scale.setScalar(sz);
      this.scene.add(s);
      this.sprites.push({ sprite: s, vel, life, age: 0, size: sz, gravity });
    }
  }

  confetti(pos, count = 50) {
    const colors = [0xffd36a, 0xfff4dc, 0xd61f3c, 0xffffff, 0xf2a93b];
    for (let i = 0; i < count; i++) {
      this.spark(pos, { count: 1, speed: 3.2, life: 1.4 + Math.random(), size: 0.18 + Math.random() * 0.18, color: colors[i % colors.length], up: 1.6, gravity: 4, spread: 0.5 });
    }
  }

  updateSprites(dt) {
    this.sprites = this.sprites.filter((p) => {
      p.age += dt;
      if (p.age >= p.life) { this.scene.remove(p.sprite); p.sprite.material.dispose(); return false; }
      p.vel.y -= p.gravity * dt;
      p.sprite.position.addScaledVector(p.vel, dt);
      const t = p.age / p.life;
      p.sprite.material.opacity = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
      p.sprite.material.rotation += dt * 3;
      p.sprite.scale.setScalar(p.size * (1 - t * 0.5));
      return true;
    });
  }

  // ───────────── frame ─────────────

  /** How squarely the camera faces view v: 1 when snapped, 0 beyond 22.5 degrees. */
  alignment(v) {
    return Math.max(0, 1 - Math.abs(angleDiff(this.yaw, viewYaw(v))) / (Math.PI / 8));
  }

  render(dt) {
    this.time += dt;
    this.updateCamera(dt);
    this.updatePins(dt);
    this.updateSprites(dt);
    if (this.aim) {
      const target = this.aimOn ? 0.55 + 0.35 * Math.sin(this.time * 5) : 0;
      this.aim.material.opacity += (target - this.aim.material.opacity) * Math.min(1, dt * 10);
      this.aim.visible = this.aim.material.opacity > 0.02;
    }
    for (let v = 0; v < 4; v++) {
      const a = this.alignment(v) ** 2;
      for (const s of this.seams[v]) {
        s.mesh.material.opacity = a * (0.55 + 0.45 * Math.sin(this.time * 4 + s.mesh.userData.phase));
        s.mesh.visible = a > 0.01;
        if (a > 0.95 && Math.random() < dt * 1.2) this.spark(s.at, { count: 1, speed: 0.25, life: 1.1, size: 0.16, up: 0.6, gravity: 0, spread: 0.7 });
      }
    }
    this.renderer.render(this.scene, this.camera);
  }
}

// ───────────── geometry helpers ─────────────

function buildBlocks(world, mat) {
  const tops = { p: [], n: [], u: [], i: [] }, sides = { p: [], n: [], u: [], i: [] };
  const quad = (g, c, n, u, v, uvRot = false) => {
    const base = g.p.length / 3;
    const corners = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
    const uvs = uvRot ? [[0, 1], [0, 0], [1, 0], [1, 1]] : [[0, 0], [1, 0], [1, 1], [0, 1]];
    corners.forEach(([a, b], k) => {
      g.p.push(c[0] + u[0] * a + v[0] * b, c[1] + u[1] * a + v[1] * b, c[2] + u[2] * a + v[2] * b);
      g.n.push(...n);
      g.u.push(...uvs[k]);
    });
    g.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  for (const b of world.blocks) {
    const { x, y, z } = b;
    const cx = x + 0.5, cy = y + 0.5, cz = z + 0.5;
    if (!world.has(x, y + 1, z)) {
      // boards run along the lane: along z if the tile only has neighbours in z
      const alongZ = !world.has(x + 1, y, z) && !world.has(x - 1, y, z) && (world.has(x, y, z + 1) || world.has(x, y, z - 1));
      quad(tops, [cx, y + 1, cz], [0, 1, 0], [1, 0, 0], [0, 0, -1], alongZ);
    }
    if (!world.has(x + 1, y, z)) quad(sides, [x + 1, cy, cz], [1, 0, 0], [0, 0, -1], [0, 1, 0]);
    if (!world.has(x - 1, y, z)) quad(sides, [x, cy, cz], [-1, 0, 0], [0, 0, 1], [0, 1, 0]);
    if (!world.has(x, y, z + 1)) quad(sides, [cx, cy, z + 1], [0, 0, 1], [1, 0, 0], [0, 1, 0]);
    if (!world.has(x, y, z - 1)) quad(sides, [cx, cy, z], [0, 0, -1], [-1, 0, 0], [0, 1, 0]);
  }
  const mesh = (g, m) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(g.p, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.n, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.u, 2));
    geo.setIndex(g.i);
    return new THREE.Mesh(geo, m);
  };
  return [mesh(tops, mat.top), mesh(sides, mat.side)];
}

function makePinGeometry() {
  // profile of a tenpin, scaled to stand 0.42 tall on a 1x1 tile
  const prof = [
    [0, 0], [0.034, 0], [0.042, 0.03], [0.058, 0.1], [0.062, 0.14], [0.055, 0.2], [0.038, 0.26],
    [0.026, 0.3], [0.028, 0.33], [0.037, 0.37], [0.036, 0.4], [0.022, 0.415], [0, 0.42],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(prof, 18);
}

function makeHat(mat) {
  const g = new THREE.Group();
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.03, 32), mat.hat);
  brim.position.y = 0.015;
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.2, 0.42, 32, 1, true), mat.hat);
  crown.position.y = 0.24;
  crown.material = mat.hat.clone();
  crown.material.side = THREE.DoubleSide;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.205, 0.08, 32, 1, true), mat.band);
  band.position.y = 0.08;
  band.scale.setScalar(1.02);
  const inside = new THREE.Mesh(new THREE.CircleGeometry(0.21, 32), new THREE.MeshBasicMaterial({ color: 0x050204 }));
  inside.rotation.x = -Math.PI / 2;
  inside.position.y = 0.43;
  g.add(brim, crown, band, inside);
  return g;
}
