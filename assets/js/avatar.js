/* =============================================================================
   Rigged avatar with procedural animation — no animation clips required.

   Every pose below is written as rotations in the CHARACTER'S OWN space,
   relative to the T-pose it was exported in: the character faces +Z and its
   left side is +X. Each angle is converted into a bone's local frame through
   that bone's parent rest orientation, so "LeftArm z -73" means "lower the left
   arm 73° about the forward axis" regardless of how the rig's bone axes were
   rolled in Blender. Angles are degrees; rotations apply Z (abduct) first,
   then X (flex: negative swings a limb forward), then Y (twist).

   The walk is distance-driven, not time-driven: Avatar.phaseAt(metres) maps
   distance travelled to gait phase through a table built from the walk's own
   kinematics, so whichever foot is planted is locked to the floor exactly.
   ========================================================================== */

import * as THREE from 'three';
import { GLTFLoader }     from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
/** Smooth periodic bump centred on phase c with half-width w (radians). */
const bell = (x, c, w) => { const d = wrap(x - c) / w; return Math.exp(-d * d); };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const _v = new THREE.Vector3();

/** Circular Gaussian blur of a periodic signal; sigma in samples. */
function blurLoop(src, sigma) {
  const N = src.length, R = Math.ceil(sigma * 3), out = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let s = 0, ws = 0;
    for (let k = -R; k <= R; k++) {
      const w = Math.exp(-(k * k) / (2 * sigma * sigma));
      s += w * src[(i + k + N) % N]; ws += w;
    }
    out[i] = s / ws;
  }
  return out;
}


const FINGERS = ['Index', 'Middle', 'Ring', 'Pinky'];

/* --------------------------------------------------------------- pose data */
export function emptyPose() { return { b: Object.create(null), h: [0, 0, 0] }; }

function add(p, name, x = 0, y = 0, z = 0, k = 1) {
  const a = p.b[name] || (p.b[name] = [0, 0, 0]);
  a[0] += x * k; a[1] += y * k; a[2] += z * k;
}

/** Move one bone's angles a fraction w of the way to (x, y, z). */
function toward(p, name, x, y, z, w) {
  const a = p.b[name] || (p.b[name] = [0, 0, 0]);
  a[0] += (x - a[0]) * w; a[1] += (y - a[1]) * w; a[2] += (z - a[2]) * w;
}

/** Zero a pose in place. Buffers are reused every frame, and every pose
 *  function accumulates with add(), so each base pose must start from here. */
function reset(p) {
  for (const k in p.b) { const a = p.b[k]; a[0] = a[1] = a[2] = 0; }
  p.h[0] = p.h[1] = p.h[2] = 0;
  return p;
}

/** Weighted sum of poses: [[pose, weight], ...]. Weights should sum to 1. */
export function mixPoses(list, out = emptyPose()) {
  reset(out);
  for (const [p, w] of list) {
    if (w <= 0) continue;
    for (const n in p.b) add(out, n, p.b[n][0], p.b[n][1], p.b[n][2], w);
    out.h[0] += p.h[0] * w; out.h[1] += p.h[1] * w; out.h[2] += p.h[2] * w;
  }
  return out;
}

/** Blend from pose `a` into the hand-to-head pose `b` by `g`, elbow first:
 *  the forearm folds early and the upper arm lifts it after, so the hand rises
 *  in front of the body instead of reaching out stiffly (and on the way down
 *  the arm lowers first, then the forearm unfolds). */
const HEAD_LEAD = { RightForeArm: [0, 0.55], RightHand: [0, 0.65], RightArm: [0.12, 1] };
export function mixToHead(a, b, g, out = emptyPose()) {
  reset(out);
  const w = (n) => { const r = HEAD_LEAD[n]; return r ? smooth(r[0], r[1], g) : g; };
  for (const n in a.b) { const k = 1 - w(n); if (k > 0) add(out, n, a.b[n][0], a.b[n][1], a.b[n][2], k); }
  for (const n in b.b) { const k = w(n); if (k > 0) add(out, n, b.b[n][0], b.b[n][1], b.b[n][2], k); }
  for (let i = 0; i < 3; i++) out.h[i] = a.h[i] * (1 - g) + b.h[i] * g;
  return out;
}

/* ------------------------------------------------------------- body parts */
function hands(p, curl = 1) {
  // relaxed, slightly cupped fingers: a flat T-pose hand reads as robotic
  for (const [s, sg] of [['Left', -1], ['Right', 1]]) {
    FINGERS.forEach((f, fi) => {
      const spread = (fi - 1.5) * 1.2;                 // fan the fingers a touch
      add(p, `${s}Hand${f}1`, 0, sg * spread, sg * (14 + fi * 3) * curl);
      add(p, `${s}Hand${f}2`, 0, 0,           sg * (20 + fi * 3) * curl);
      add(p, `${s}Hand${f}3`, 0, 0,           sg * (12 + fi * 2) * curl);
    });
    add(p, `${s}HandThumb1`, 0, sg * -12 * curl, sg * 8 * curl);
    add(p, `${s}HandThumb2`, 0, 0, sg * 10 * curl);
    add(p, `${s}HandThumb3`, 0, 0, sg * 8 * curl);
  }
}

/** Neutral standing pose: arms down, palms in, weight even.
 *  `free` names an arm ('Left' | 'Right') to leave out, for gestures. */
function stand(p, free = null) {
  for (const [s, sg] of [['Left', -1], ['Right', 1]]) {
    // clavicles drop a little once the arms come down from the T-pose
    add(p, `${s}Shoulder`, 0, 0, sg * 5);
    if (s === free) continue;
    add(p, `${s}Arm`,     -6, 0, sg * 77);
    add(p, `${s}ForeArm`,  0, sg * 15, 0);
    add(p, `${s}Hand`,     0, 0, sg * 6);
  }
  add(p, 'LeftUpLeg', 0, 0, 2.2);  add(p, 'RightUpLeg', 0, 0, -2.2);
  add(p, 'LeftFoot', 0, 0, -2.2);  add(p, 'RightFoot', 0, 0, 2.2);
  hands(p, 1);
  return p;
}

/* ---------------------------------------------------------------- idle */
export function idlePose(t, p = emptyPose(), free = null) {
  reset(p);
  stand(p, free);
  const breathe = Math.sin(t * TAU / 4.2);
  const sway    = Math.sin(t * TAU / 7.3);
  const look    = Math.sin(t * TAU / 9.7);
  add(p, 'Spine1', 0.7 * breathe);  add(p, 'Spine2', 0.9 * breathe);
  add(p, 'LeftShoulder', 0, 0, -0.6 * breathe); add(p, 'RightShoulder', 0, 0, 0.6 * breathe);
  // weight shifts slowly from foot to foot; the spine counters it
  add(p, 'Hips', 0, 0, 1.3 * sway);
  add(p, 'Spine', 0, 0, -0.8 * sway); add(p, 'Spine1', 0, 0, -0.5 * sway);
  add(p, 'LeftUpLeg', 0, 0, -1.3 * sway); add(p, 'RightUpLeg', 0, 0, -1.3 * sway);
  p.h[0] += -0.009 * sway;
  add(p, 'Head', 1.2 * Math.sin(t * TAU / 6.1), 4 * look, 0.8 * look);
  add(p, 'LeftArm',  0, 0, -1.2 * breathe); add(p, 'RightArm', 0, 0, 1.2 * breathe);
  return p;
}

/* ---------------------------------------------------------------- walk
   phi: gait phase in radians. The left heel strikes at phi = π/2; one cycle
   (2π) is two steps. Phase ph maps to the clinical gait cycle (heel strike =
   0 %) as ph = 90° + 3.6°·%.

   The thigh and knee curves follow standard human gait data: the thigh swings
   forward fast and pushes back slowly (a second harmonic gives that shape),
   and the knee stays bent through late swing. With simpler symmetric curves
   the stepping foot reached the floor long before its heel strike while still
   swinging forward, and the legs had to snap through that part of the stride. */
export const GAIT = {
  mean: 5, thigh: 19.74, lead: 0.042, h2: 4.49, h2ph: 0.749, // thigh vs vertical, fitted
                                              // (mean: a touch above the data's 4.4°, for floor clearance)
  kSwing: 58, kC: -0.19, kWl: 1.0, kWr: 1.0,  // swing knee bend: peak at 72 % of the cycle
  kLate: 0, kLateC: 0.55, kLateW: 0.35,       // optional extra bend in late swing
  // foot pitch to the floor: toes up into the heel strike, flat through
  // mid-stance, heel rising from 40 % to toe-off at 60 % (which keeps the
  // body high enough for the other leg to swing through)
  hs: 15, hsWl: 0.6, hsWr: 0.3,
  po: 50, poC: -0.82, poWl: 0.8, poWr: 0.73,
};
/** Bump with different widths before and after its centre. */
const bell2 = (x, c, wl, wr) => { const d = wrap(x - c), w = d < 0 ? wl : wr; return Math.exp(-(d / w) * (d / w)); };
function thighAngle(ph) {
  return GAIT.mean + GAIT.thigh * Math.sin(ph + GAIT.lead) + GAIT.h2 * Math.sin(2 * ph + GAIT.h2ph);
}
/* The rig's rest pose already bends the knee 5°, so -1 here is a 4° knee:
   any more and the planted leg is too short to let the other swing through. */
function kneeFlex(ph) {
  return -1
    + GAIT.kSwing * bell2(ph, GAIT.kC, GAIT.kWl, GAIT.kWr)  // swing: clear the floor
    + GAIT.kLate * bell(ph, GAIT.kLateC, GAIT.kLateW)
    + 13 * bell(ph, Math.PI / 2 + 0.62, 0.45);             // stance: absorb the heel strike
}
function footPitch(ph, thigh, knee) {
  // desired foot pitch to the floor (toes-up positive) across the cycle
  const want = GAIT.hs * bell2(ph, Math.PI / 2, GAIT.hsWl, GAIT.hsWr)   // heel strike, toes up
             - GAIT.po * bell2(ph, GAIT.poC, GAIT.poWl, GAIT.poWr);      // heel rise and toe-off
  // ankle = what's left after the leg's own pitch (thigh fwd lifts toes,
  // knee flex drops them). Dorsiflexion is a negative X rotation.
  return -(want - thigh + knee);
}

export function walkPose(phi, p = emptyPose()) {
  reset(p);
  stand(p);
  const ARM = 17, sp = Math.sin(phi), cp = Math.cos(phi);
  for (const [s, off, sg] of [['Left', 0, 1], ['Right', Math.PI, -1]]) {
    const ph = phi + off;
    const thigh = thighAngle(ph);
    const knee  = kneeFlex(ph);
    // the legs undo the pelvis's tilt, twist and roll (below), so those read
    // as hip motion instead of swinging the planted foot around
    add(p, `${s}UpLeg`, -thigh - 3, 5 * sp, 2 * cp);
    add(p, `${s}Leg`, knee);
    add(p, `${s}Foot`, footPitch(ph, thigh, knee));
    // arms swing against the same-side leg; elbows bend more going forward
    // (a smooth curve: a max() here put a tick in the elbow twice a stride)
    const swing = -ARM * Math.sin(ph);
    add(p, `${s}Arm`, -swing, 0, sg * 4);
    add(p, `${s}ForeArm`, 0, -sg * (14 - 6 * Math.sin(ph)));
  }
  const s = Math.sin(phi), c = Math.cos(phi);
  add(p, 'Hips', 3, -5 * s, -2 * c);           // forward tilt, yaw, drop on swing side
  add(p, 'Spine', 1, 2.5 * s, 1.2 * c);         // chest counter-rotates the pelvis
  add(p, 'Spine1', 1, 3 * s, 1.0 * c);
  add(p, 'Spine2', 0, 3 * s, 0.6 * c);
  add(p, 'Neck', -1.5, -2.5 * s, -1 * c);       // head stays level and forward
  add(p, 'Head', -1, -2 * s, -0.8 * c);
  p.h[0] += -0.004 * c;                         // weight over the stance foot (moves both feet: keep small)
  p.h[1] += -0.012 + 0.016 * Math.cos(2 * phi); // high at mid-stance
  return p;
}

/* ---------------------------------------------------------------- gestures */
export const WAVE_DUR = 2;     // seconds: raise, wave, lower

/** Friendly wave with the right hand, palm to camera. `e` is seconds since the
 *  wave began; outside 0..WAVE_DUR this is simply the idle pose. Joints move
 *  with overlapping timing (shoulder, then elbow, then wrist; reversed on the
 *  way down) because everything moving in lockstep reads as robotic. */
export function wavePose(t, e, p = emptyPose()) {
  idlePose(t, p);
  if (!(e > 0 && e < WAVE_DUR)) return p;
  const D = WAVE_DUR;
  const w = (up, down) => smooth(up, up + 0.6, e) * (1 - smooth(D - 0.75 - down, D - down, e));
  const wa = w(0, 0), wf = w(0.1, 0.12), wh = w(0.18, 0.22);
  const rock   = Math.sin(e * TAU * 1.35);                // forearm rocks side to side
  const follow = Math.sin(e * TAU * 1.35 - 0.9);          // the upper arm trails it a little
  toward(p, 'RightArm', 5, 20, -8 + 3 * follow, wa);     // upper arm out, slightly up
  toward(p, 'RightForeArm', 0, 10, -98 + 15 * rock, wf);  // forearm up
  toward(p, 'RightHand', -88, 0, 4, wh);                  // palm turned toward camera
  add(p, 'Spine2', 0, 0, 2.5, wa); add(p, 'Head', 1, -4, -3, wa);
  return p;
}

/** Point toward `side`: +1 = character's left, -1 = character's right. */
export function pointPose(t, side = -1, p = emptyPose()) {
  const s = side > 0 ? 'Left' : 'Right', sg = side > 0 ? -1 : 1;
  idlePose(t, p, s);
  add(p, `${s}Arm`, -42, 0, sg * 14);                     // forward-out, just under shoulder height
  add(p, `${s}ForeArm`, 0, sg * 12, 0);
  add(p, `${s}Hand`, 0, 0, sg * -4);
  // index straight, the rest curled into the palm
  for (const f of FINGERS) for (let j = 1; j <= 3; j++) {
    const k = f === 'Index' ? -1 : 1.7;                   // undo the relaxed curl on the index
    add(p, `${s}Hand${f}${j}`, 0, 0, sg * k * [14, 20, 12][j - 1]);
  }
  add(p, `${s}HandThumb2`, 0, 0, sg * 14);
  add(p, 'Spine1', 0, side * 8, 0); add(p, 'Spine2', 0, side * 4, 0);
  add(p, 'Head', 2, side * 18, 0);
  return p;
}

/** Standing in profile, chest and head turned toward the viewer. `k` scales
 *  the turn (0 = straight ahead). Toward camera is the character's right. */
export function lookPose(t, k = 1, p = emptyPose()) {
  idlePose(t, p);
  add(p, 'Spine', 0, -5 * k, 0);  add(p, 'Spine1', 0, -9 * k, 0);
  add(p, 'Spine2', 0, -11 * k, 0); add(p, 'Neck', 0, -16 * k, 0);
  add(p, 'Head', -3 * k, -30 * k, -2 * k);
  return p;
}

/* Arm conventions, learned the hard way: from the T-pose an arm points along
   the character's X axis, so an X rotation there is a TWIST that also turns
   the elbow's bend plane. Swing an arm forward with Y instead (right arm +Y,
   left arm -Y), then fold the forearm with Z (right -Z / left +Z = up).     */

/** Right hand raised to the headset: the arm comes up in front of the body,
 *  turned inward, so the hand meets the front-right of the visor. */
export function handToHeadPose(t, p = emptyPose()) {
  idlePose(t, p, 'Right');
  add(p, 'Spine1', 0, -5, 0); add(p, 'Spine2', 0, -6, 0);
  add(p, 'Neck', 0, -8, 0);   add(p, 'Head', 3, -14, 3);
  // Tuning (degrees). RightArm: 1st = turn inward (+) / outward (-),
  // 2nd = swing forward, 3rd = lift. RightForeArm 3rd = elbow bend (more
  // negative = more folded). RightHand = wrist angle.
  add(p, 'RightArm', -45, 80, 14);           // forward, turned inward: elbow in front of the chest
  add(p, 'RightForeArm', 0, 120, -27);    // folded up so the hand meets the side of the visor
  add(p, 'RightHand', 40, 10, 0);
  return p;
}

/** Facing the viewer, presenting toward the screen's right with the left hand. */
export function showPose(t, p = emptyPose()) {
  idlePose(t, p, 'Left');
  add(p, 'LeftArm', 0, -32, -52);          // lowered, swung forward
  add(p, 'LeftForeArm', 0, -18, 30);       // elbow bent, forearm lifting
  add(p, 'LeftHand', 0, 55, 6);            // palm up
  for (const f of FINGERS) for (let j = 1; j <= 3; j++)
    add(p, `LeftHand${f}${j}`, 0, 0, -0.6 * [14, 20, 12][j - 1]);   // open the fingers
  add(p, 'Spine1', 0, 6, 0); add(p, 'Spine2', 0, 4, 0);
  add(p, 'Head', 2, 14, 0);
  return p;
}

/* ================================================================ Avatar */
export class Avatar {
  constructor(model) {
    this.model = model;
    this.root = new THREE.Group();     // placement + facing; animation is below it
    this.root.add(model);
    this.bones = Object.create(null);
    this.meshes = [];
    model.traverse((o) => {
      if (o.isBone) this.bones[o.name] = o;
      if (o.isMesh) { o.frustumCulled = false; this.meshes.push(o); }
    });
    // rest data, captured while the root is still at identity
    model.updateMatrixWorld(true);
    this.rest = Object.create(null);
    for (const n in this.bones) {
      const b = this.bones[n];
      const pw = new THREE.Quaternion();
      b.parent.getWorldQuaternion(pw);
      this.rest[n] = { q: b.quaternion.clone(), p: b.position.clone(), pw, pwInv: pw.clone().invert() };
    }
    this._e = new THREE.Euler();
    this._qr = new THREE.Quaternion();
    this._qd = new THREE.Quaternion();
    this.apply(idlePose(0));
    model.updateMatrixWorld(true);
    this.buildSoles();
    this.restSoleY = this.soleY();      // lowest sole point when standing
    this.buildGait();
  }

  /** Points on the underside of each shoe — heel and ball fixed to the Foot
   *  bone, toe tip to the ToeBase bone — placed on the floor while standing.
   *  Joints alone are a poor proxy: the ankle sits ~7 cm above the heel. */
  buildSoles() {
    // standing soles = the lowest skinned vertex. The positions are quantised,
    // so raw geometry bounds are meaningless until skinning is applied.
    let floorY = Infinity;
    const bb = new THREE.Box3();
    for (const m of this.meshes) {
      if (m.isSkinnedMesh) { m.skeleton.update(); m.computeBoundingBox(); bb.copy(m.boundingBox); }
      else { m.geometry.computeBoundingBox(); bb.copy(m.geometry.boundingBox); }
      floorY = Math.min(floorY, bb.applyMatrix4(m.matrixWorld).min.y);
    }
    this.soles = [];
    for (const s of ['Left', 'Right']) {
      const foot = this.bones[`${s}Foot`], toe = this.bones[`${s}ToeBase`];
      if (!foot || !toe) continue;
      const a = foot.getWorldPosition(new THREE.Vector3()).setY(floorY);
      const b = toe.getWorldPosition(new THREE.Vector3()).setY(floorY);
      const fwd = b.clone().sub(a), len = fwd.length();
      fwd.divideScalar(len || 1);
      const local = (bone, p) => ({ bone, p: bone.worldToLocal(p.clone()) });
      this.soles.push(
        local(foot, a.clone().addScaledVector(fwd, -0.32 * len)),   // heel
        local(foot, b),                                            // ball
        local(toe,  b.clone().addScaledVector(fwd, 0.42 * len)),   // toe tip
      );
    }
  }

  /** World position of sole point j (matrices must be current). */
  sole(j, out = _v) { const s = this.soles[j]; return out.copy(s.p).applyMatrix4(s.bone.matrixWorld); }

  /** Height of the lowest sole point. */
  soleY() {
    let lo = Infinity;
    for (let j = 0; j < this.soles.length; j++) lo = Math.min(lo, this.sole(j).y);
    return lo;
  }

  /** Set every bone from a pose; bones the pose omits return to rest. */
  apply(p) {
    const e = this._e, qr = this._qr, qd = this._qd;
    for (const n in this.bones) {
      const b = this.bones[n], r = this.rest[n], a = p.b[n];
      if (!a) { b.quaternion.copy(r.q); continue; }
      e.set(a[0] * DEG, a[1] * DEG, a[2] * DEG, 'YXZ');
      qr.setFromEuler(e);
      qd.copy(r.pwInv).multiply(qr).multiply(r.pw);   // model-space -> local
      b.quaternion.multiplyQuaternions(qd, r.q);
    }
    const h = this.bones.Hips, hr = this.rest.Hips;
    if (h) h.position.set(hr.p.x + p.h[0], hr.p.y + p.h[1], hr.p.z + p.h[2]);
  }

  /** Build the distance -> phase table for the walk, plus a smoothed height
   *  correction. Whatever touches the floor slides back in local space as the
   *  body passes over it, and the body must advance by exactly that much.
   *  Contact is shared between sole points by how close each is to the floor,
   *  so it hands over gradually instead of snapping from foot to foot. */
  buildGait(samples = 360) {
    const yaw = this.root.rotation.y, pos = this.root.position.clone();
    this.root.rotation.set(0, 0, 0); this.root.position.set(0, 0, 0);
    const n = this.soles.length, SOFT = 0.004;            // contact softness, metres
    const ys = new Float64Array(n), zs = new Float64Array(n), pz = new Float64Array(n);
    const inc = new Float64Array(samples), low = new Float64Array(samples);
    const pose = emptyPose();
    for (let i = 0; i <= samples; i++) {
      this.apply(walkPose((i / samples) * TAU, pose));
      this.root.updateMatrixWorld(true);
      let lo = Infinity;
      for (let j = 0; j < n; j++) { const p = this.sole(j); ys[j] = p.y; zs[j] = p.z; lo = Math.min(lo, p.y); }
      if (i > 0) {
        let sw = 0, sd = 0;
        for (let j = 0; j < n; j++) { const w = Math.exp(-(ys[j] - lo) / SOFT); sw += w; sd += w * (pz[j] - zs[j]); }
        inc[i - 1] = sd / sw;
      }
      if (i < samples) low[i] = this.restSoleY - lo;      // lift that keeps that sole down
      pz.set(zs);
    }
    // gentle blur, and never let the phase race: a near-zero step in this
    // table is a moment where the legs would snap through part of a stride
    const step = blurLoop(inc, 3);
    const mean = step.reduce((a, b) => a + b, 0) / samples;
    const table = new Float32Array(samples + 1);
    for (let i = 0; i < samples; i++) table[i + 1] = table[i] + Math.max(step[i], 0.35 * mean);
    // the raw lift has corners wherever the lowest point changes (heel to toe,
    // foot to foot); keep the difference to a rounded version for ground()
    const lift = blurLoop(low, 4);
    this.liftFix = Float32Array.from(lift, (v, i) => v - low[i]);
    this.gait = table; this.stride = table[samples];
    this.root.rotation.y = yaw; this.root.position.copy(pos);
    return this.stride;
  }

  /** Gait phase (radians, unbounded) after walking `d` metres. */
  phaseAt(d) {
    const T = this.gait, S = this.stride, N = T.length - 1;
    const cycles = Math.floor(d / S), rem = d - cycles * S;
    let lo = 0, hi = N;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= rem) lo = m; else hi = m; }
    const span = T[hi] - T[lo] || 1;
    return (cycles + (lo + (rem - T[lo]) / span) / N) * TAU;
  }

  /** Offset the root so the lowest sole sits on the floor. The vertical bob
   *  of the walk then comes from the legs' own geometry. While walking
   *  (`walk` = blend weight of the walk pose at gait phase `phi`), the corners
   *  where contact passes from heel to toe or foot to foot are rounded off. */
  ground(phi = 0, walk = 0) {
    this.root.updateMatrixWorld(true);
    let dy = this.restSoleY - this.soleY();
    if (walk > 0) {
      const F = this.liftFix, N = F.length;
      const x = (((phi / TAU) % 1) + 1) % 1 * N, i = Math.floor(x) % N, f = x - Math.floor(x);
      dy += walk * (F[i] + (F[(i + 1) % N] - F[i]) * f);
    }
    this.root.position.y += dy;
    return dy;
  }
}

/** Load and wrap the avatar. Resolves to an Avatar; rejects on failure. */
export function loadAvatar(url, onProgress) {
  return new Promise((resolve, reject) => {
    new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load(
      url,
      (gltf) => resolve(new Avatar(gltf.scene)),
      onProgress,
      reject,
    );
  });
}
