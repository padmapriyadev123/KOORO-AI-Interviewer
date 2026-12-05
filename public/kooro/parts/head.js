import * as THREE from 'three';
import { HelmetShape, squircle, sweepProfile, roundedProfile, filletLathe } from '../shapes.js';
import { addSeams } from '../materials.js';

export function helmetShapeFrom(P) {
  const H = P.head;
  return new HelmetShape({
    a: H.width, c: H.depth, bTop: H.top, bBot: H.bottom,
    nTop: H.roundTop, nBot: H.roundBottom, m: H.roundSide,
  });
}

// Helmet shell with the two crown seams that frame the centre panel.
export function buildHelmet(ctx) {
  const { P, mats, rig, part } = ctx;
  const shape = helmetShapeFrom(P);
  ctx.helmetShape = shape;

  const frame = new THREE.Group();
  frame.name = 'HelmetFrame';
  frame.position.copy(rig.local('head', 0, P.head.centerY, 0));
  rig.joints.head.add(frame);
  ctx.helmetFrame = frame;

  const visorTop = P.visor.offsetY + P.visor.height + P.visor.bezelWidth;
  const seamZ = Math.max(shape.frontZ(P.head.seamFront, visorTop), 0.05);
  const mat = addSeams(mats.variant('shell', 'HelmetPlastic'), /* glsl */ `
uniform float uSeamCrown;
uniform float uSeamFront;
uniform float uSeamZ;
uniform float uVisorTop;
float seamDist(vec3 p) {
  float k = clamp(p.z / uSeamZ, -1.25, 1.25);
  return abs(p.x) - mix(uSeamCrown, uSeamFront, k * k);
}
float seamMask(vec3 p) {
  return step(p.z > 0.0 ? uVisorTop : -0.24, p.y);
}`, P, {
    uSeamCrown: { value: P.head.seamCrown },
    uSeamFront: { value: P.head.seamFront },
    uSeamZ: { value: seamZ },
    uVisorTop: { value: visorTop - 0.004 },
  });

  part('Helmet', new THREE.Mesh(shape.geometry(ctx.seg(112), ctx.seg(80)), mat), frame, 'head');
}

// ---------------------------------------------------------------------------
// Visor: curved face screen hugging the helmet front + raised lavender bezel.
// ---------------------------------------------------------------------------
function visorLayout(P) {
  const V = P.visor;
  return { w: V.width, h: V.height, p: V.roundness, cy: V.offsetY, aspect: V.width / V.height };
}
function screenGeometry(shape, L, lift, rings = 44, segs = 176) {
  const pos = [], nor = [], fc = [], idx = [];
  const v = new THREE.Vector3(), n = new THREE.Vector3(), q = new THREE.Vector2();
  const push = (sx, sy, k) => {
    v.set(sx, L.cy + sy, 0);
    v.z = shape.frontZ(v.x, v.y);
    shape.normal(v.x, v.y, v.z, n);
    v.addScaledVector(n, lift);
    pos.push(v.x, v.y, v.z);
    nor.push(n.x, n.y, n.z);
    fc.push(sx / L.h, sy / L.h, k);
  };
  push(0, 0, 0);
  for (let i = 1; i <= rings; i++) {
    const k = 1 - (1 - i / rings) ** 1.35; // denser rings toward the rim
    for (let j = 0; j < segs; j++) {
      squircle((j / segs) * Math.PI * 2, L.w, L.h, L.p, q);
      push(q.x * k, q.y * k, k);
    }
  }
  for (let j = 0; j < segs; j++) idx.push(0, 1 + j, 1 + ((j + 1) % segs));
  for (let i = 1; i < rings; i++) {
    const a0 = 1 + (i - 1) * segs, b0 = 1 + i * segs;
    for (let j = 0; j < segs; j++) {
      const j2 = (j + 1) % segs;
      idx.push(a0 + j, b0 + j, b0 + j2, a0 + j, b0 + j2, a0 + j2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('faceCoord', new THREE.Float32BufferAttribute(fc, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

// closed loop on the helmet surface, offset outward from the screen rim
function rimLoop(shape, L, offset, samples = 260) {
  const pts = [];
  const a = new THREE.Vector2(), b = new THREE.Vector2();
  for (let j = 0; j < samples; j++) {
    const t = (j / samples) * Math.PI * 2, dt = 1e-3;
    squircle(t, L.w, L.h, L.p, a);
    squircle(t + dt, L.w, L.h, L.p, b);
    const tan = b.clone().sub(a).normalize();
    const out2 = new THREE.Vector2(tan.y, -tan.x); // outward for a CCW loop
    const x = a.x + out2.x * offset, y = L.cy + a.y + out2.y * offset;
    const p = new THREE.Vector3(x, y, shape.frontZ(x, y));
    pts.push({ p, n: shape.normal(p.x, p.y, p.z) });
  }
  for (let j = 0; j < samples; j++) {
    const prev = pts[(j - 1 + samples) % samples].p, next = pts[(j + 1) % samples].p;
    const T = next.clone().sub(prev).normalize();
    pts[j].side = new THREE.Vector3().crossVectors(T, pts[j].n).normalize();
  }
  return pts;
}

export function buildVisor(ctx, createFace) {
  const { P, mats, part } = ctx;
  const shape = ctx.helmetShape;
  if (!ctx.seg) ctx.seg = (n) => n;
  const L = visorLayout(P);
  const frame = ctx.helmetFrame;

  const face = createFace(P, L);
  ctx.face = face;
  ctx.updaters.push((dt, t) => face.update(dt, t));
  part('FaceScreen', new THREE.Mesh(screenGeometry(shape, L, 0.003, ctx.seg(36), ctx.seg(144)), face.material), frame, 'head');

  const bw = P.visor.bezelWidth, raise = P.visor.bezelRaise, embed = 0.008;
  const loop = rimLoop(shape, L, bw / 2 - 0.002, ctx.seg(208));
  const profile = roundedProfile(bw, raise + embed, Math.min(raise * 0.85, bw * 0.45), -embed, 6);
  part('VisorBezel', new THREE.Mesh(sweepProfile(loop, profile), mats.accent), frame, 'head');
}
// ---------------------------------------------------------------------------
// Ear pods: lavender cup, stepped ring and a domed white cap on each side.
// Built around the joint's +X axis so ear.L / ear.R can spin like dials.
// ---------------------------------------------------------------------------
export function buildEars(ctx) {
  const { P, mats, rig, part } = ctx;
  const E = P.ears;
  for (const [side, s] of [['L', 1], ['R', -1]]) {
    const joint = rig.joints[`ear.${side}`];
    joint.position.y = rig.local('head', 0, P.head.centerY + E.offsetY, 0).y;
    const toAxis = (g) => g.rotateZ(-s * Math.PI / 2); // lathe +Y -> +-X

    const r = E.radius, d = E.depth;
    const cup = filletLathe([
      [0, -0.035], [r * 0.97, -0.035], [r, 0.004], [r * 0.985, d * 0.62], [r * 0.9, d * 0.68], [0, d * 0.68],
    ], [0, 0.004, 0.02, 0.016, 0.004, 0], 72);
    part(`EarCup.${side}`, new THREE.Mesh(toAxis(cup), mats.accent), joint, 'head');

    const rr = E.capRadius * 1.15;
    const ring = filletLathe([
      [0, d * 0.6], [rr, d * 0.6], [rr, d * 0.86], [0, d * 0.86],
    ], [0, 0.004, 0.006, 0], 64);
    part(`EarRing.${side}`, new THREE.Mesh(toAxis(ring), mats.accent), joint, 'head');

    const cr = E.capRadius, cd = E.capDepth;
    const cap = filletLathe([
      [0, d * 0.8], [cr, d * 0.8], [cr, d * 0.86 + cd * 0.25], [cr * 0.7, d * 0.86 + cd * 0.85], [0, d * 0.86 + cd],
    ], [0, 0.003, 0.012, 0.03, 0], 64);
    part(`EarCap.${side}`, new THREE.Mesh(toAxis(cap), mats.shell), joint, 'head');
  }
}
