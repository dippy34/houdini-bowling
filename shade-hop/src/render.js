// The stage: a little town on a board, seen from almost straight above, lit by a sun that casts real
// shadows (a shadow map). Every object that casts shade has exactly the shape the rules use, and
// everything the rules ignore (poles, trunks, roof trims, the cube) casts no shadow, so what looks
// shaded is shaded.
import * as THREE from 'three';
import { COOLER } from './world.js';
import { SKINS } from './skins.js';

const PITCH = 82 * Math.PI / 180; // camera tilt from the horizontal
const CUBE = 0.46;                // the cube's size (it stands on the tile centre; its size is only for show)
const HOP_TIME = 0.17;

const BUILDING_COLOURS = ['#fbf6ee', '#f4b59c', '#a8dcc8', '#f8da8e', '#bccbf4', '#f5c6d7', '#fbf6ee', '#e9d8c4'];
const LEAVES = ['#76c08a', '#63b17a', '#8acb86'];
const STRIPES = [['#ff8b6e', '#fff7ec'], ['#4fb7f0', '#fff7ec'], ['#ffc84a', '#fff7ec']];

const hash = (s) => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** A box with rounded edges and smooth normals. */
function roundedBox(size, radius, seg = 5) {
  const g = new THREE.BoxGeometry(size, size, size, seg, seg, seg);
  const p = g.attributes.position, n = g.attributes.normal, half = size / 2 - radius;
  const v = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    c.set(Math.max(-half, Math.min(half, v.x)), Math.max(-half, Math.min(half, v.y)), Math.max(-half, Math.min(half, v.z)));
    v.sub(c).normalize();
    n.setXYZ(i, v.x, v.y, v.z);
    v.multiplyScalar(radius).add(c);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}

/** The cube's face, drawn on its top. */
function faceTexture(mood) {
  return canvasTexture(128, 128, (g) => {
    g.lineCap = 'round';
    g.lineJoin = 'round';
    const ink = '#22324f';
    if (mood === 'joy') {
      g.strokeStyle = ink; g.lineWidth = 7;
      for (const x of [42, 86]) { g.beginPath(); g.arc(x, 62, 10, Math.PI * 1.1, Math.PI * 1.9); g.stroke(); }
    } else {
      for (const x of [42, 86]) {
        g.fillStyle = ink; g.beginPath(); g.ellipse(x, 58, 9, mood === 'hot' ? 12 : 11, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#fff'; g.beginPath(); g.arc(x + 3, 54, 3.4, 0, Math.PI * 2); g.fill();
      }
      if (mood === 'hot') {
        g.strokeStyle = ink; g.lineWidth = 5;
        g.beginPath(); g.moveTo(30, 40); g.lineTo(50, 44); g.moveTo(98, 40); g.lineTo(78, 44); g.stroke();
      }
    }
    g.fillStyle = 'rgba(255,120,140,0.45)';
    for (const x of [26, 102]) { g.beginPath(); g.ellipse(x, 76, 9, 6, 0, 0, Math.PI * 2); g.fill(); }
    g.strokeStyle = ink; g.lineWidth = 6;
    g.beginPath();
    if (mood === 'hot') { g.moveTo(52, 88); g.quadraticCurveTo(58, 82, 64, 88); g.quadraticCurveTo(70, 94, 76, 88); }
    else if (mood === 'joy') { g.moveTo(50, 80); g.quadraticCurveTo(64, 98, 78, 80); }
    else { g.moveTo(54, 82); g.quadraticCurveTo(64, 92, 74, 82); }
    g.stroke();
  });
}

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 300);
    const dir = new THREE.Vector3(0, Math.sin(PITCH), Math.cos(PITCH));
    this.camera.position.copy(dir).multiplyScalar(80);
    this.camera.up.set(0, Math.cos(PITCH), -Math.sin(PITCH));
    this.camera.lookAt(0, 0, 0);
    // skylight fills the shade with a cool blue; the sun is warm, and strong enough that a lit top face
    // looks the same at every hour (its strength is divided by the sun's height)
    this.hemi = new THREE.HemisphereLight(0x95b4ff, 0xf3d6a2, Math.PI * 0.7);
    this.light = new THREE.DirectionalLight(0xffefb8, Math.PI);
    this.light.castShadow = true;
    this.light.shadow.mapSize.set(2048, 2048);
    this.light.shadow.bias = -0.0003;
    this.light.shadow.normalBias = 0.015;
    this.scene.add(this.hemi, this.light, this.light.target);
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.faces = { happy: faceTexture('happy'), hot: faceTexture('hot'), joy: faceTexture('joy') };
    this.anims = [];
    this.particles = [];
    this.raycaster = new THREE.Raycaster();
    this.clock = 0;
    this.region = { x: 0, y: 0, w: 1, h: 1 };
    this.skin = SKINS[0];
  }

  /** Build the scene for a World. */
  load(world, skin = this.skin) {
    this.clear();
    this.world = world;
    this.skin = skin;
    const { w, d } = world, L = world.level;
    const ox = -w / 2, oz = -d / 2;
    this.ox = ox; this.oz = oz;
    const at = (x, z) => new THREE.Vector3(x + ox, 0, z + oz);
    const seed = hash(L.id || 'x');

    // the board: a slab with tiles painted on top
    const B = 0.18, P = 96;
    const top = canvasTexture(Math.round((w + 2 * B) * P), Math.round((d + 2 * B) * P), (g, cw, ch) => {
      g.fillStyle = '#e7cb94'; g.fillRect(0, 0, cw, ch);
      for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
        g.fillStyle = (x + z) % 2 ? '#f6e3b8' : '#f2dcaa';
        roundRect(g, (x + B) * P + 3, (z + B) * P + 3, P - 6, P - 6, 12);
        g.fill();
      }
    });
    const slabMat = new THREE.MeshLambertMaterial({ color: '#d9b77c' });
    const topMat = new THREE.MeshLambertMaterial({ map: top });
    const slab = new THREE.Mesh(new THREE.BoxGeometry(w + 2 * B, 0.6, d + 2 * B), [slabMat, slabMat, topMat, slabMat, slabMat, slabMat]);
    slab.position.set(0, -0.3, 0);
    slab.receiveShadow = true;
    this.group.add(slab);
    this.ground = slab;
    this.pickables = [slab];

    // buildings
    L.blocks.forEach((b, k) => {
      const bw = b.w || 1, bd = b.d || 1;
      const colour = BUILDING_COLOURS[(seed + k * 3) % BUILDING_COLOURS.length];
      const mat = new THREE.MeshLambertMaterial({ color: colour });
      const box = new THREE.Mesh(new THREE.BoxGeometry(bw, b.h, bd), mat);
      box.position.copy(at(b.x + bw / 2, b.z + bd / 2)).setY(b.h / 2);
      box.castShadow = box.receiveShadow = true;
      // a roof trim: drawn only (it casts no shade, so the rules can ignore it)
      const trimCol = new THREE.Color(colour).offsetHSL(0, -0.05, 0.035);
      const trim = new THREE.Mesh(new THREE.BoxGeometry(bw - 0.16, 0.04, bd - 0.16), new THREE.MeshLambertMaterial({ color: trimCol }));
      trim.position.set(0, b.h / 2 + 0.02, 0);
      trim.receiveShadow = true;
      box.add(trim);
      if ((seed >> k) % 3 === 0 && bw * bd >= 1) {
        const vent = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.14), new THREE.MeshLambertMaterial({ color: '#d7dbe2' }));
        vent.position.set((bw / 2 - 0.25) * ((k % 2) ? 1 : -1), b.h / 2 + 0.06, -(bd / 2 - 0.25));
        vent.receiveShadow = true;
        box.add(vent);
      }
      this.group.add(box);
      this.pickables.push(box);
    });

    // trees: a trunk (no shade) and a ball of leaves (the shade)
    world.trees.forEach((t, k) => {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, t.y - 0.2, 8), new THREE.MeshLambertMaterial({ color: '#a97c55' }));
      trunk.position.set(t.x + ox, (t.y - 0.2) / 2, t.z + oz);
      const leaves = new THREE.Mesh(new THREE.SphereGeometry(t.r, 32, 20), new THREE.MeshLambertMaterial({ color: LEAVES[(seed + k) % LEAVES.length] }));
      leaves.position.set(t.x + ox, t.y, t.z + oz);
      leaves.castShadow = leaves.receiveShadow = true;
      this.group.add(trunk, leaves);
    });

    // umbrellas: a pole (no shade) and a thin disc (the shade), see-through so the ground shows
    this.canopies = world.umbrellas.map((u, k) => {
      const [c1, c2] = STRIPES[(seed + k) % STRIPES.length];
      const tex = canvasTexture(256, 256, (g) => {
        for (let s = 0; s < 8; s++) {
          g.fillStyle = s % 2 ? c2 : c1;
          g.beginPath(); g.moveTo(128, 128); g.arc(128, 128, 128, (s * Math.PI) / 4, ((s + 1) * Math.PI) / 4); g.fill();
        }
        g.fillStyle = c1; g.beginPath(); g.arc(128, 128, 12, 0, Math.PI * 2); g.fill();
      });
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, u.y0, 6), new THREE.MeshLambertMaterial({ color: '#8b8f99' }));
      pole.position.set(u.x + ox, u.y0 / 2, u.z + oz);
      const side = new THREE.MeshLambertMaterial({ color: c1, transparent: true, opacity: 0.7 });
      const capTop = new THREE.MeshLambertMaterial({ map: tex, transparent: true, opacity: 0.7 });
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(u.r, u.r, u.y1 - u.y0, 48), [side, capTop, side]);
      disc.position.set(u.x + ox, (u.y0 + u.y1) / 2, u.z + oz);
      disc.castShadow = true;
      this.group.add(pole, disc);
      return { disc, mats: [side, capTop], x: u.x - 0.5, z: u.z - 0.5 };
    });

    // the cooler: exactly the box the rules use, with a lid that opens at the end
    const [gx, gz] = world.xz(world.goal);
    const cw = 1 - 2 * COOLER.inset, lidH = 0.12, bodyH = COOLER.h - lidH;
    const cooler = new THREE.Group();
    cooler.position.copy(at(gx + 0.5, gz + 0.5));
    const body = new THREE.Mesh(new THREE.BoxGeometry(cw, bodyH, cw), new THREE.MeshLambertMaterial({ color: '#ffffff' }));
    body.position.y = bodyH / 2;
    body.castShadow = body.receiveShadow = true;
    const band = new THREE.Mesh(new THREE.BoxGeometry(cw + 0.004, 0.05, cw + 0.004), new THREE.MeshLambertMaterial({ color: '#2f7bf5' }));
    band.position.y = bodyH * 0.45;
    const flake = canvasTexture(128, 128, (g) => {
      g.fillStyle = '#2f7bf5'; g.fillRect(0, 0, 128, 128);
      g.strokeStyle = '#ffffff'; g.lineWidth = 9; g.lineCap = 'round';
      for (let k = 0; k < 3; k++) {
        const a = (k * Math.PI) / 3;
        g.beginPath(); g.moveTo(64 - 40 * Math.cos(a), 64 - 40 * Math.sin(a)); g.lineTo(64 + 40 * Math.cos(a), 64 + 40 * Math.sin(a)); g.stroke();
      }
    });
    const lidMat = new THREE.MeshLambertMaterial({ color: '#2f7bf5' });
    const lid = new THREE.Mesh(new THREE.BoxGeometry(cw, lidH, cw), [lidMat, lidMat, new THREE.MeshLambertMaterial({ map: flake }), lidMat, lidMat, lidMat]);
    lid.position.set(0, lidH / 2, cw / 2);
    lid.castShadow = lid.receiveShadow = true;
    const hinge = new THREE.Group();
    hinge.position.set(0, bodyH, -cw / 2);
    hinge.add(lid);
    cooler.add(body, band, hinge);
    this.group.add(cooler);
    this.cooler = { group: cooler, hinge };
    this.pickables.push(body);

    // marks on the tiles the cube can reach right now
    const dotGeo = new THREE.CircleGeometry(0.085, 20).rotateX(-Math.PI / 2);
    this.dots = new THREE.InstancedMesh(dotGeo, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, depthWrite: false }), w * d);
    this.dots.count = 0;
    this.dots.renderOrder = 2;
    this.group.add(this.dots);
    const ringGeo = new THREE.RingGeometry(0.36, 0.43, 40).rotateX(-Math.PI / 2);
    this.flash = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#ff7a59', transparent: true, opacity: 0, depthWrite: false }));
    this.flash.renderOrder = 3;
    this.group.add(this.flash);
    this.hintMark = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false }));
    this.hintMark.renderOrder = 3;
    this.group.add(this.hintMark);

    this.makeCube();
    this.placeCube(world.start);
    this.frame();
  }

  makeCube() {
    const s = this.skin, col = new THREE.Color(s.colour);
    const cube = new THREE.Group();
    const geo = s.shape === 'ball' ? new THREE.SphereGeometry(CUBE * 0.56, 32, 20) : roundedBox(CUBE, 0.1, 5);
    const mat = new THREE.MeshLambertMaterial({ color: col, emissive: col.clone().multiplyScalar(0.28), transparent: true, opacity: 0.95 });
    const body = new THREE.Mesh(geo, mat);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(CUBE * 0.82, CUBE * 0.82).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: this.faces.happy, transparent: true, depthWrite: false }));
    face.position.y = (s.shape === 'ball' ? CUBE * 0.56 : CUBE / 2) + 0.004;
    face.renderOrder = 4;
    const shine = new THREE.Mesh(new THREE.PlaneGeometry(CUBE * 0.16, CUBE * 0.5).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, depthWrite: false }));
    shine.position.set(-CUBE * 0.32, face.position.y + 0.001, 0);
    if (s.shape === 'ball') shine.visible = false;
    body.add(face, shine);
    cube.add(body);
    const blob = new THREE.Mesh(new THREE.CircleGeometry(CUBE * 0.62, 28).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#1d2b4a', transparent: true, opacity: 0.16, depthWrite: false }));
    blob.position.y = 0.006;
    this.group.add(cube, blob);
    this.cube = { group: cube, body, face, blob, mood: 'happy', base: s.shape === 'ball' ? CUBE * 0.56 : CUBE / 2, hop: null, queue: [] };
  }

  setSkin(skin) {
    if (!this.world) { this.skin = skin; return; }
    const tile = this.cube.tile;
    this.group.remove(this.cube.group, this.cube.blob);
    this.skin = skin;
    this.makeCube();
    this.placeCube(tile);
  }

  tilePos(i) {
    const [x, z] = this.world.xz(i);
    return new THREE.Vector3(x + 0.5 + this.ox, 0, z + 0.5 + this.oz);
  }

  placeCube(i) {
    const c = this.cube;
    c.queue.length = 0;
    c.hop = null;
    c.tile = i;
    c.group.visible = c.blob.visible = true;
    c.group.scale.setScalar(1);
    const p = this.tilePos(i);
    c.group.position.set(p.x, c.base, p.z);
    c.blob.position.set(p.x, 0.006, p.z);
    this.cooler.hinge.rotation.x = 0;
    this.updateCanopies();
  }

  /** Queue hops along a path of tiles. */
  hopAlong(path) { for (const i of path) this.cube.queue.push(i); }
  get busy() { return !!(this.cube && (this.cube.hop || this.cube.queue.length)) || this.anims.length > 0; }

  setMood(m) {
    if (!this.cube || this.cube.mood === m) return;
    this.cube.mood = m;
    this.cube.face.material.map = this.faces[m];
  }

  /** Point the sun for day progress u. */
  setSun(u) {
    const s = this.world.sunAt(u), L = this.light;
    L.position.set(s.lx * 40, s.ly * 40, s.lz * 40);
    L.target.position.set(0, 0, 0);
    L.intensity = (Math.PI * 0.8) / Math.max(s.ly, 0.2);
    const R = Math.hypot(this.world.w, this.world.d) / 2 + 2;
    const cam = L.shadow.camera;
    cam.left = -R; cam.right = R; cam.top = R; cam.bottom = -R; cam.near = 1; cam.far = 90;
    cam.updateProjectionMatrix();
    this.sunState = s;
  }

  setDots(tiles) {
    const m = new THREE.Matrix4();
    let k = 0;
    for (const i of tiles) {
      const p = this.tilePos(i);
      m.makeTranslation(p.x, 0.012, p.z);
      this.dots.setMatrixAt(k++, m);
    }
    this.dots.count = k;
    this.dots.instanceMatrix.needsUpdate = true;
  }

  /** A brief ring on a tile: 'no' (can't go there) or 'hint'. */
  ping(i, kind = 'no') {
    const mark = kind === 'hint' ? this.hintMark : this.flash;
    const p = this.tilePos(i);
    mark.position.set(p.x, 0.014, p.z);
    mark.userData.t = 0;
    mark.userData.dur = kind === 'hint' ? 2.4 : 0.5;
  }

  updateCanopies() {
    const c = this.cube;
    for (const u of this.canopies || []) {
      const [x, z] = this.world.xz(c.tile);
      const under = Math.abs(x - u.x) < 0.01 && Math.abs(z - u.z) < 0.01;
      for (const m of u.mats) m.opacity = under ? 0.35 : 0.7;
    }
  }

  /** Little drops of melt when the sun has stopped at the edge of the cube's shade. */
  sweat() {
    const c = this.cube;
    for (let k = 0; k < 4; k++) {
      const drop = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), new THREE.MeshBasicMaterial({ color: '#7fd0ff', transparent: true }));
      const a = Math.random() * Math.PI * 2;
      drop.position.copy(c.group.position).add(new THREE.Vector3(Math.cos(a) * 0.2, 0.15, Math.sin(a) * 0.2));
      this.group.add(drop);
      this.particles.push({ mesh: drop, v: new THREE.Vector3(Math.cos(a) * 0.9, 1.4, Math.sin(a) * 0.9), life: 0.6, age: 0, g: 6 });
    }
  }

  /** The cube jumps into the cooler; resolves when done. */
  celebrate() {
    return new Promise((resolve) => {
      const c = this.cube, hinge = this.cooler.hinge;
      const start = c.group.position.clone(), end = this.tilePos(this.world.goal).setY(0.2);
      this.setMood('joy');
      this.anims.push({ t: 0, dur: 0.9, step: (t) => {
        hinge.rotation.x = -1.9 * Math.min(1, t / 0.25) * (t < 0.75 ? 1 : 1 - (t - 0.75) / 0.25);
        const k = Math.max(0, Math.min(1, (t - 0.18) / 0.5));
        c.group.position.lerpVectors(start, end, ease(k));
        c.group.position.y += Math.sin(k * Math.PI) * 0.55;
        c.group.scale.setScalar(1 - 0.6 * k);
        c.blob.position.set(c.group.position.x, 0.006, c.group.position.z);
        if (k >= 1) c.group.visible = c.blob.visible = false;
      }, done: () => {
        for (let k = 0; k < 18; k++) {
          const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.05), new THREE.MeshBasicMaterial({ color: k % 3 ? '#ffffff' : '#9fdcff', transparent: true }));
          s.position.copy(end).setY(0.5);
          const a = (k / 18) * Math.PI * 2;
          this.group.add(s);
          this.particles.push({ mesh: s, v: new THREE.Vector3(Math.cos(a) * 1.3, 2 + Math.random(), Math.sin(a) * 1.3), life: 0.9, age: 0, g: 4, spin: true });
        }
        resolve();
      } });
    });
  }

  clear() {
    for (const o of [...this.group.children]) {
      this.group.remove(o);
      o.traverse?.((m) => {
        m.geometry?.dispose();
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        for (const mt of mats) { if (mt.map && !Object.values(this.faces).includes(mt.map)) mt.map.dispose(); mt.dispose(); }
      });
    }
    this.anims = [];
    this.particles = [];
    this.world = null;
  }

  /** The part of the canvas (CSS pixels) the board should fill. */
  setRegion(x, y, w, h) { this.region = { x, y, w, h }; this.frame(); }

  frame() {
    const canvas = this.canvas, W = canvas.clientWidth || 1, H = canvas.clientHeight || 1;
    this.renderer.setSize(W, H, false);
    if (!this.world) return;
    const { w, d } = this.world;
    const maxH = Math.max(1, ...this.world.level.blocks.map((b) => b.h), 1.7);
    this.camera.updateMatrixWorld();
    const inv = this.camera.matrixWorldInverse;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const v = new THREE.Vector3();
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const y of [-0.6, maxH]) {
      v.set(sx * (w / 2 + 0.18), y, sz * (d / 2 + 0.18)).applyMatrix4(inv);
      x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
    }
    const r = this.region, pad = 10;
    const s = Math.min((r.w - 2 * pad) / (x1 - x0), (r.h - 2 * pad) / (y1 - y0));
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    // centre of the region, in camera units relative to the canvas centre
    const ox = (r.x + r.w / 2 - W / 2) / s, oy = -(r.y + r.h / 2 - H / 2) / s;
    const cam = this.camera;
    cam.left = cx - ox - W / 2 / s; cam.right = cx - ox + W / 2 / s;
    cam.top = cy - oy + H / 2 / s; cam.bottom = cy - oy - H / 2 / s;
    cam.updateProjectionMatrix();
    this.scale = s;
  }

  /** The tile under a point on the canvas (CSS pixels), or −1. */
  pick(px, py) {
    if (!this.world) return -1;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((px - rect.left) / rect.width) * 2 - 1, -((py - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = this.raycaster.intersectObjects(this.pickables, false)[0];
    if (!hit || hit.object !== this.ground) {
      // a tap on the cooler counts as the cooler's tile
      if (hit && hit.object.parent === this.cooler.group) return this.world.goal;
      return -1;
    }
    const x = Math.floor(hit.point.x - this.ox), z = Math.floor(hit.point.z - this.oz);
    return this.world.index(x, z);
  }

  /** Where a tile's centre is on screen (CSS pixels). */
  screenOf(i, y = 0) {
    const p = this.tilePos(i).setY(y).project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
  }

  update(dt) {
    this.clock += dt;
    const c = this.cube;
    if (c && this.world) {
      if (!c.hop && c.queue.length) {
        const to = c.queue.shift();
        c.hop = { from: c.group.position.clone().setY(c.base), to: this.tilePos(to).setY(c.base), t: 0, tile: to };
        this.onHopStart?.(to);
      }
      if (c.hop) {
        const h = c.hop;
        h.t += dt / HOP_TIME;
        const t = Math.min(1, h.t);
        c.group.position.lerpVectors(h.from, h.to, t);
        c.group.position.y = c.base + Math.sin(t * Math.PI) * 0.32;
        const sq = Math.sin(t * Math.PI * 2) * 0.12;
        c.body.scale.set(1 - sq * 0.5, 1 + sq, 1 - sq * 0.5);
        if (t >= 1) {
          c.tile = h.tile;
          c.hop = null;
          c.body.scale.set(1, 1, 1);
          this.updateCanopies();
          this.onHopEnd?.(h.tile);
        }
      } else if (c.group.visible && !this.anims.length) {
        c.group.position.y = c.base + Math.sin(this.clock * 3.2) * 0.012;
        const b = 1 + Math.sin(this.clock * 3.2 + 1) * 0.015;
        c.body.scale.set(1 + (b - 1) * 0.5, b, 1 + (b - 1) * 0.5);
      }
      c.blob.position.set(c.group.position.x, 0.006, c.group.position.z);
      const lift = Math.max(0, c.group.position.y - c.base);
      c.blob.material.opacity = 0.16 * (1 - Math.min(1, lift * 1.6));
    }
    for (const a of [...this.anims]) {
      a.t += dt;
      a.step(Math.min(1, a.t / a.dur));
      if (a.t >= a.dur) { this.anims.splice(this.anims.indexOf(a), 1); a.done?.(); }
    }
    for (const p of [...this.particles]) {
      p.age += dt;
      p.v.y -= p.g * dt;
      p.mesh.position.addScaledVector(p.v, dt);
      if (p.spin) p.mesh.rotation.y += dt * 6;
      p.mesh.material.opacity = Math.max(0, 1 - p.age / p.life);
      if (p.age >= p.life) { this.group.remove(p.mesh); p.mesh.geometry.dispose(); p.mesh.material.dispose(); this.particles.splice(this.particles.indexOf(p), 1); }
    }
    for (const mark of [this.flash, this.hintMark]) {
      if (!mark || mark.userData.t === undefined) continue;
      mark.userData.t += dt;
      const k = mark.userData.t / mark.userData.dur;
      mark.material.opacity = k >= 1 ? 0 : mark === this.hintMark ? 0.95 * (0.6 + 0.4 * Math.sin(mark.userData.t * 8)) * (1 - k ** 4) : 0.9 * (1 - k);
      mark.scale.setScalar(mark === this.flash ? 1 + k * 0.3 : 1);
      if (k >= 1) mark.userData.t = undefined;
    }
  }

  render() { this.renderer.render(this.scene, this.camera); }
}
