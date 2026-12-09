/* =============================================================================
   The 3D stage: one fixed WebGL canvas behind the whole page, holding the
   avatar, a studio floor with the timeline drawn on it, and a hologram at each
   career stop. main.js measures scroll; this file turns those measurements
   into where the avatar stands, what he is doing and where the camera is.

   World layout: the avatar walks along +X. The camera always sits on the +Z
   side looking straight down -Z, so "walking right" on screen is +X and his
   right-hand side faces the viewer while he walks.
   ========================================================================== */

import * as THREE from 'three';
import {
  loadAvatar, emptyPose, mixPoses, mixToHead,
  idlePose, walkPose, wavePose, lookPose, handToHeadPose, showPose,
} from './avatar.js';

const BG    = 0x060a14;     // deep navy, matches the page background
const HOLO  = 0x5cc8ff;     // holograms and the floor track
const LABEL = 0x7aa8ff;     // year labels on the floor
const RIM   = 0x4f9dff;     // cool rim light from behind
const TAU   = Math.PI * 2;

const PROFILE     = Math.PI / 2;    // facing +X: walking to screen right
const FRONT_LEFT  = -0.42;          // facing camera, turned toward copy on the left
const SHOW_YAW    = 0.38;           // facing camera, turned toward the cinema screen

/* The timeline runs newest → oldest. XR_ERA says, per stop, whether that
   role was XR work. He puts the headset on before his first step, so he
   arrives at the current role wearing it, keeps it on through the XR years,
   and takes it off as he leaves the last XR stop (2023). */
export const XR_ERA = [1, 1, 1, 0, 0, 0, 0];

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp  = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const ease  = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

/* ---------------------------------------------------------- camera frames
   A frame says where the avatar should sit on screen, not where the camera
   is: the camera position is solved per aspect ratio so he lands at screen
   fraction `sx` horizontally, at distance `d`, looking at height `ly`.      */
const FRAMES = {          // d: camera distance (larger = he looks smaller)
  hero:     { d: 6.5, h: 1.45, ly: 1.12, sx: 0.70 },
  walk:     { d: 7.6, h: 1.32, ly: 1.00, sx: 0.60 },
  dwell:    { d: 6.5, h: 1.36, ly: 1.05, sx: 0.60 },
  projects: { d: 7.0, h: 1.42, ly: 1.10, sx: 0.13 },
  contact:  { d: 6.7, h: 1.45, ly: 1.12, sx: 0.70 },
};
/* Portrait: copy sits above him and cards below, so he is framed smaller and
   higher on the timeline, and off-centre so the hologram ahead stays in view
   (at d = 10 the visible half-width is only ~1.2 m; holograms sit 1.3 m ahead). */
const PORTRAIT = {
  hero:     { d: 7.3, h: 1.70, ly: 1.70, sx: 0.50 },
  walk:     { d: 9.9, h: 1.40, ly: 0.82, sx: 0.32 },
  dwell:    { d: 9.5, h: 1.40, ly: 0.85, sx: 0.32 },
  projects: { d: 7.0, h: 1.60, ly: 2.40, sx: 0.50 },
  contact:  { d: 8.5, h: 1.90, ly: 2.25, sx: 0.50 },
};
function mixFrame(a, b, t) {
  return { d: lerp(a.d, b.d, t), h: lerp(a.h, b.h, t), ly: lerp(a.ly, b.ly, t), sx: lerp(a.sx, b.sx, t) };
}

/* -------------------------------------------------------------- holograms */
function makeHolo(kind, color = HOLO) {
  const group = new THREE.Group();
  const mat = new THREE.LineBasicMaterial({
    color, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const ptMat = new THREE.PointsMaterial({
    color, size: 0.035, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const edges = (geo, thr = 20) => new THREE.LineSegments(new THREE.EdgesGeometry(geo, thr), mat);
  const put = (o, x = 0, y = 0, z = 0) => { o.position.set(x, y, z); group.add(o); return o; };

  switch (kind) {
    case 'books':                                   // teaching
      for (let i = 0; i < 3; i++) {
        const b = put(edges(new THREE.BoxGeometry(0.58 - i * 0.05, 0.1, 0.4)), 0, -0.16 + i * 0.12, 0);
        b.rotation.y = (i - 1) * 0.16;
      }
      break;
    case 'browser':                                 // web development
      put(edges(new THREE.BoxGeometry(0.92, 0.62, 0.02)));
      put(edges(new THREE.BoxGeometry(0.92, 0.001, 0.02)), 0, 0.22, 0);
      for (let i = 0; i < 3; i++) put(edges(new THREE.CircleGeometry(0.022, 10)), -0.4 + i * 0.06, 0.265, 0.012);
      [0.6, 0.42, 0.52, 0.3].forEach((w, i) =>
        put(edges(new THREE.BoxGeometry(w, 0.035, 0.01)), -0.42 + w / 2, 0.1 - i * 0.09, 0.012));
      break;
    case 'db':                                      // full-stack / data
      for (let i = 0; i < 3; i++) put(edges(new THREE.CylinderGeometry(0.28, 0.28, 0.13, 40), 30), 0, -0.2 + i * 0.19, 0);
      break;
    case 'neural': {                                // M.Sc. in AI
      const geo = new THREE.IcosahedronGeometry(0.36, 1);
      put(edges(geo, 1));
      put(new THREE.Points(geo, ptMat));
      break;
    }
    case 'cube': {                                  // XR engineering
      put(edges(new THREE.BoxGeometry(0.5, 0.5, 0.5)));
      const inner = put(edges(new THREE.BoxGeometry(0.26, 0.26, 0.26)));
      inner.rotation.set(0.6, 0.6, 0);
      inner.userData.spin = 1.6;
      break;
    }
    case 'ct': {                                    // CT-scanner digital twin
      const ring = put(edges(new THREE.TorusGeometry(0.4, 0.075, 6, 40), 25));
      ring.rotation.y = Math.PI / 2;
      put(edges(new THREE.BoxGeometry(0.95, 0.05, 0.24)), 0, -0.2, 0);
      put(edges(new THREE.BoxGeometry(0.06, 0.38, 0.12)), 0.38, -0.42, 0);
      break;
    }
    case 'orbit': {                                 // research
      put(edges(new THREE.IcosahedronGeometry(0.13, 1), 1));
      [[0, 0], [1.05, 0.4], [-1.05, 0.8]].forEach(([rx, rz]) => {
        const r = put(edges(new THREE.TorusGeometry(0.36, 0.002, 3, 64), 60));
        r.rotation.set(rx + Math.PI / 2, 0, rz);
      });
      break;
    }
  }
  return { group, mat, ptMat };
}
// one per stop, newest first: research, CT twin, XR, AI master's, data, web, teaching
const HOLO_KINDS = ['orbit', 'ct', 'cube', 'neural', 'db', 'browser', 'books'];

/* ---------------------------------------------------------- floor labels */
function yearLabel(text, color = LABEL) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 160;
  const g = c.getContext('2d');
  g.font = '600 120px "JetBrains Mono", ui-monospace, Consolas, monospace';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#fff';
  g.fillText(text, 256, 84);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshBasicMaterial({
    map: tex, color, transparent: true, opacity: 0.3,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 0.39), mat);
  m.rotation.x = -Math.PI / 2;
  return m;
}

/* ================================================================= stage */
export async function createStage({ canvas, years, tones = [], reduceMotion, onProgress, mobile }) {
  // on dense screens MSAA costs a lot and buys little
  const dprMax = Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 1.75);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: dprMax < 1.5, powerPreference: 'high-performance' });
  renderer.setPixelRatio(dprMax);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(BG, 1);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(BG, 10.5, 21);   // starts beyond the farthest camera distance
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 60);

  // studio lighting: warm key that follows him, blue rim from behind, low fill
  scene.add(new THREE.HemisphereLight(0xa8c0e8, 0x0a0f1c, 0.55));
  const key = new THREE.SpotLight(0xffe2c4, 44, 16, 0.5, 0.8, 1.6);
  key.castShadow = true;
  key.shadow.mapSize.set(mobile ? 512 : 1024, mobile ? 512 : 1024);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(RIM, 2.6);
  scene.add(rim, rim.target);
  const fill = new THREE.DirectionalLight(0xbfd6ff, 0.35);
  scene.add(fill, fill.target);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 60),
    new THREE.MeshStandardMaterial({ color: 0x0b1222, roughness: 0.92, metalness: 0 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // --- the avatar
  const av = await loadAvatar('assets/models/avatar.glb', onProgress);
  av.meshes.forEach((m) => { m.castShadow = true; });
  scene.add(av.root);
  const headset = av.meshes.filter((m) => /glasses/.test(m.name));

  // --- timeline layout, derived from the gait so every stop lands on the
  //     same foot: stop k sits at (h + 1 + 2k) gait cycles, phase π.
  const S = av.stride;
  const h = av.gait[av.gait.length >> 1] / S;
  const stopCycles = years.map((_, k) => h + 1 + 2 * k);
  const endCycles = h + 1 + 2 * (years.length - 1) + 2;
  const X_END = endCycles * S;

  // floor track: a glowing line with ticks under his feet — he walks the timeline
  const trackMat = new THREE.MeshBasicMaterial({ color: HOLO, transparent: true, opacity: 0.28,
    blending: THREE.AdditiveBlending, depthWrite: false });
  const track = new THREE.Mesh(new THREE.PlaneGeometry(X_END + 6, 0.012), trackMat);
  track.rotation.x = -Math.PI / 2;
  track.position.set((X_END + 6) / 2 - 3, 0.003, 0);
  scene.add(track);
  const tickGeo = new THREE.PlaneGeometry(0.01, 0.07);
  for (let x = -2; x <= X_END + 2; x += 0.5) {
    const t = new THREE.Mesh(tickGeo, trackMat);
    t.rotation.x = -Math.PI / 2;
    t.position.set(x, 0.003, 0);
    scene.add(t);
  }

  // per-stop year label on the floor and a hologram hovering ahead of him
  const labels = [], holos = [];
  years.forEach((y, k) => {
    const x = stopCycles[k] * S;
    const lab = yearLabel(String(y), tones[k] ?? LABEL);
    lab.position.set(x, 0.004, 0.55);
    scene.add(lab);
    labels.push(lab);
    const hg = makeHolo(HOLO_KINDS[k % HOLO_KINDS.length], tones[k] ?? HOLO);
    hg.group.position.set(x + 1.3, 1.32, -0.35);
    hg.baseY = 1.32;
    scene.add(hg.group);
    holos.push(hg);
  });

  // reusable pose buffers: nothing below allocates per frame
  const P = { a: emptyPose(), b: emptyPose(), c: emptyPose(), d: emptyPose(), e: emptyPose(), mix: emptyPose() };

  let waveStart = -1e9;
  function wave(t) { waveStart = t; }

  const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
  const tintCol = new THREE.Color(), tmpCol = new THREE.Color();
  let first = true;

  // Compile every shader up front. Holograms and the headset start hidden, so
  // otherwise each would compile the first time it appears, freezing a frame
  // in the middle of the walk.
  holos.forEach((H) => { H.group.visible = true; });
  headset.forEach((m) => { m.visible = true; });
  camera.position.set(0, 1.4, 6); camera.lookAt(0, 1, 0);
  renderer.compile(scene, camera);
  holos.forEach((H) => { H.group.visible = false; });

  let cw = 1, ch = 1;
  function resize(w, hgt) {
    cw = w; ch = hgt;
    renderer.setSize(w, hgt, false);
    camera.aspect = w / hgt;
    camera.updateProjectionMatrix();
  }

  // If frames keep coming in slow, render fewer pixels rather than stutter.
  let dpr = dprMax, frameAvg = 1 / 60, slowFor = 0, age = 0;
  function adapt(dt) {
    age += dt;
    if (age < 3 || !(dt > 0)) return;                 // ignore start-up hitches
    frameAvg += (dt - frameAvg) * 0.05;
    slowFor = frameAvg > 1 / 45 ? slowFor + dt : 0;
    if (slowFor > 1.5 && dpr > 0.75) {
      dpr = Math.max(0.75, dpr - 0.25);
      renderer.setPixelRatio(dpr);
      renderer.setSize(cw, ch, false);
      slowFor = 0; frameAvg = 1 / 60;
    }
  }

  function placeCamera(ax, f, dt, snap) {
    const half = f.d * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
    const cx = ax - (f.sx - 0.5) * 2 * half;
    const tx = cx, ty = f.h, tz = f.d;
    const k = snap || first ? 1 : 1 - Math.exp(-dt / 0.12);
    camPos.x += (tx - camPos.x) * k; camPos.y += (ty - camPos.y) * k; camPos.z += (tz - camPos.z) * k;
    camLook.x += (cx - camLook.x) * k; camLook.y += (f.ly - camLook.y) * k; camLook.z += (0 - camLook.z) * k;
    camera.position.copy(camPos);
    camera.lookAt(camLook);
    first = false;
  }

  /**
   * Advance the stage one frame.
   * in: { heroExit, tl, prEnter, ctEnter, tint, portrait, t, dt, snap }
   *   tint: colour (hex) of the stop / project / section he is in; the rim light eases to it
   *   tl: { cycles, walkW, dwell, from, dwellT, prep }  (from main.js's schedule)
   */
  function frame(input) {
    const { heroExit, tl, prEnter, ctEnter, tint, portrait, t, dt, snap } = input;
    const FR = portrait ? PORTRAIT : FRAMES;
    let ax, yaw, pose, headsetK, f, phi = 0, walkK = 0;

    if (ctEnter > 0) {
      // ------------------------------------------------------------ contact
      ax = X_END;
      yaw = FRONT_LEFT;
      headsetK = 0;                                   // headset off to say hello
      pose = wavePose(t, t - waveStart, P.mix);
      f = FR.contact;
    } else if (prEnter > 0) {
      // ----------------------------------------------------------- projects
      // If the scroll outran him he is still walking to the end of the road:
      // carry on from where he really is (never jump to the end), and only
      // turn to present once he has arrived.
      const c = tl.cycles;
      ax = c * S;
      phi = av.phaseAt(ax);
      const e = ease(clamp(prEnter));
      const k = e * smooth(endCycles - 0.4, endCycles - 0.02, c);
      yaw = lerp(PROFILE, SHOW_YAW, k);
      // the walk ended in the pre-XR years, headset off: he puts it back on
      // (hand to head) as he turns to present the projects
      const g = smooth(0.12, 0.4, k) * (1 - smooth(0.55, 0.85, k));
      headsetK = smooth(0.36, 0.46, k);
      // start from exactly the pose the walk ended on, so the handoff can't pop
      idlePose(t, P.a); showPose(t, P.b); handToHeadPose(t, P.c);
      const still = mixToHead(mixPoses([[P.a, 1 - k], [P.b, k]], P.d), P.c, g, P.e);
      const ww = walkK = clamp(tl.walkW);
      pose = ww <= 0 ? still : mixPoses([[walkPose(phi, P.d), ww], [still, 1 - ww]], P.mix);
      f = mixFrame(FR.walk, FR.projects, e);
    } else {
      // ------------------------------------------------- hero + the timeline
      const c = tl.cycles;
      ax = c * S;
      const intro = 1 - ease(clamp(heroExit));          // 1 in the hero, 0 once it has gone
      yaw = lerp(PROFILE, FRONT_LEFT, intro);

      // Headset: he arrives at each stop already dressed for it, and changes
      // (hand to head) at the end of a stop when the next one is a different
      // era, so he never walks into a stop wearing the wrong thing.
      const era = (k) => (k < 0 ? 0 : XR_ERA[Math.min(k, XR_ERA.length - 1)] || 0);
      const leaving = (k) => era(k + 1 < XR_ERA.length ? k + 1 : k);
      let still;
      if (tl.prep >= 0) {
        // the start of the road: put the headset on, then set off
        const p = tl.prep;
        const g = smooth(0.12, 0.38, p) * (1 - smooth(0.5, 0.75, p));
        wavePose(t, t - waveStart, P.a); handToHeadPose(t, P.b);
        still = mixToHead(P.a, P.b, g, P.c);
        headsetK = era(0) * smooth(0.34, 0.42, p);
      } else if (tl.dwell >= 0) {
        const d = tl.dwell, a = era(d), b = leaving(d);
        lookPose(t, 1, P.a);
        if (a !== b) {
          // late in the stop, before stepping off: hand to the headset
          const g = smooth(0.38, 0.52, tl.dwellT) * (1 - smooth(0.6, 0.72, tl.dwellT));
          handToHeadPose(t, P.b);
          still = mixToHead(P.a, P.b, g, P.c);
          headsetK = lerp(a, b, smooth(0.5, 0.56, tl.dwellT));
        } else {
          still = P.a;
          headsetK = a;
        }
      } else {
        still = wavePose(t, t - waveStart, P.c);
        // walking: dressed for the stop ahead
        const k = tl.from ?? -1;
        headsetK = k < 0 ? era(0) : leaving(k);
      }
      phi = av.phaseAt(c * S);
      const walking = walkPose(phi, P.d);
      const ww = walkK = clamp(tl.walkW);
      pose = ww >= 1 ? walking : ww <= 0 ? still : mixPoses([[walking, ww], [still, 1 - ww]], P.mix);

      // camera: hero framing → walking framing, pushing in at each stop
      const near = tl.dwell >= 0 ? Math.sin(Math.PI * clamp(tl.dwellT)) : 0;
      const walkF = mixFrame(FR.walk, FR.dwell, near);
      f = mixFrame(walkF, FR.hero, intro);
    }

    // --- apply avatar
    av.root.position.set(ax, 0, 0);
    av.root.rotation.y = yaw;
    av.apply(pose);
    av.ground(phi, walkK);
    const show = headsetK > 0.01;
    for (const m of headset) {
      m.visible = show;
      m.scale.setScalar(0.85 + 0.15 * headsetK);
    }

    // --- lights follow him
    key.position.set(ax + 1.4, 4.4, 2.9);
    key.target.position.set(ax, 0.9, 0);
    rim.position.set(ax - 3, 2.6, -3.2); rim.target.position.set(ax, 1, 0);
    fill.position.set(ax - 1.5, 1.2, 4); fill.target.position.set(ax, 1, 0);
    if (tint != null) {
      tintCol.setHex(RIM).lerp(tmpCol.setHex(tint), 0.55);   // half the tone: warm tones would muddy the floor
      rim.color.lerp(tintCol, snap ? 1 : 1 - Math.exp(-dt / 0.6));
    }

    // --- holograms fade in as he approaches their stop
    for (let k = 0; k < holos.length; k++) {
      const dist = Math.abs(ax - stopCycles[k] * S);       // distance to this hologram's stop
      const a = (1 - smooth(0.6, 1.3, dist)) * (1 - smooth(0, 0.25, prEnter)) * (ctEnter > 0 ? 0 : 1);
      const H = holos[k];
      H.mat.opacity = 0.75 * a;
      H.ptMat.opacity = 0.9 * a;
      H.group.visible = a > 0.005;
      if (H.group.visible) {
        const tt = reduceMotion ? 0 : t;
        H.group.position.y = H.baseY + Math.sin(tt * 1.3 + k) * 0.04;
        H.group.rotation.y = tt * 0.35 + k;
        H.group.children.forEach((o) => { if (o.userData.spin) o.rotation.x = tt * o.userData.spin; });
      }
      labels[k].material.opacity = 0.16 + 0.5 * (1 - smooth(0.4, 2.4, dist));
    }

    placeCamera(ax, f, dt, snap);
    renderer.render(scene, camera);
    if (!snap) adapt(dt);
  }

  // facts for the boot log, read from the model itself
  let verts = 0;
  av.meshes.forEach((m) => { verts += m.geometry.attributes.position.count; });
  const joints = Object.keys(av.bones).length;

  return {
    frame, resize, wave,
    layout: { h, S, stopCycles, endCycles },
    stats: { verts, joints, stride: S },
  };
}
