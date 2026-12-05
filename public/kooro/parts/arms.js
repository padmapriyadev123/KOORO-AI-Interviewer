import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { LatheSurface, filletLathe, seatOn } from '../shapes.js';

const UP = new THREE.Vector3(0, 1, 0);

// Forearm shell outline [radius, y] in shell space: y = 0 at the dome top,
// negative toward the cuff opening.
function shellProfile(R, L) {
  const k = (v) => v * (L / 0.254);
  return [
    [0, 0], [R * 0.4, k(-0.011)], [R * 0.62, k(-0.034)], [R * 0.78, k(-0.068)], [R * 0.9, k(-0.112)],
    [R * 0.975, k(-0.16)], [R, k(-0.205)], [R * 0.985, k(-0.236)],
  ];
}

export function buildArms(ctx) {
  const { P, mats, rig, part } = ctx;
  const A = P.arms;
  ctx.fingers = [];
  ctx.armVolumes = {};

  for (const [side, s] of [['L', 1], ['R', -1]]) {
    const W = rig.world;
    const shoulder = rig.joints[`shoulder.${side}`];

    // ---- forearm shell placement (world rest pose, from the reference)
    const top = new THREE.Vector3(0.405 * s, 0.584, 0.0);
    const open = new THREE.Vector3(0.452 * s, 0.322, 0.014);
    const L = A.shellLength;
    const axisUp = top.clone().sub(open).normalize();
    const shellSurf = new LatheSurface(shellProfile(A.shellRadius, L).reverse(), { samples: 120 });

    // elbow hinge sits on the shell's front-inner face, near the top
    const hingeTheta = -s * 0.62, hingeY = -0.058 * (L / 0.254);
    const shellQ = new THREE.Quaternion().setFromUnitVectors(UP, axisUp);
    const hingeLocal = shellSurf.point(hingeTheta, hingeY);
    const hingeN = shellSurf.normal(hingeTheta, hingeY).applyQuaternion(shellQ);
    const hingeWorld = hingeLocal.clone().applyQuaternion(shellQ).add(top);
    rig.move(`elbow.${side}`, hingeWorld.clone().addScaledVector(hingeN, -0.012));
    rig.move(`wrist.${side}`, open.clone().addScaledVector(axisUp, -0.034));
    const elbow = rig.joints[`elbow.${side}`];
    const wrist = rig.joints[`wrist.${side}`];

    // ---- shoulder ball (rides with the arm)
    part(`ShoulderBall.${side}`, new THREE.Mesh(new THREE.SphereGeometry(A.ballRadius, 40, 28), mats.shell), shoulder, 'arm');
    const socket = new THREE.Mesh(new THREE.CylinderGeometry(A.ballRadius * 0.62, A.ballRadius * 0.7, 0.03, 32), mats.metal);
    const toElbow = W[`elbow.${side}`].clone().sub(W[`shoulder.${side}`]);
    seatOn(socket, toElbow.clone().normalize().multiplyScalar(A.ballRadius * 0.82), toElbow.clone().normalize().negate());
    part(`ShoulderSocket.${side}`, socket, shoulder, 'arm');

    // ---- upper arm: ribbed silver strut from the shoulder ball to the hinge
    const len = toElbow.length();
    const strut = new THREE.Group();
    strut.name = `UpperArmFrame.${side}`;
    strut.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), toElbow.clone().normalize());
    shoulder.add(strut);
    const tube = new THREE.CylinderGeometry(A.strutRadius, A.strutRadius * 1.08, len, 32);
    tube.translate(0, -len / 2, 0);
    part(`UpperArm.${side}`, new THREE.Mesh(tube, mats.metal), strut, 'arm');
    const ribGeo = new THREE.TorusGeometry(A.strutRadius * 1.04, 0.0045, 10, 36).rotateX(Math.PI / 2);
    [0.38, 0.52].forEach((t, i) => {
      const rib = new THREE.Mesh(ribGeo, mats.darkMetal);
      rib.position.y = -len * t;
      part(`UpperArmRib${i}.${side}`, rib, strut, 'arm').userData.explodeWithParent = true;
    });

    // ---- elbow hinge disc with a recessed centre
    const hinge = new THREE.Group();
    hinge.name = `ElbowHingeFrame.${side}`;
    hinge.quaternion.setFromUnitVectors(UP, hingeN);
    elbow.add(hinge);
    const disc = filletLathe([[0, -0.02], [0.036, -0.02], [0.037, 0.008], [0.031, 0.016], [0.022, 0.016], [0.02, 0.01], [0, 0.01]],
      [0, 0, 0.004, 0.004, 0.002, 0.002, 0], 48);
    part(`ElbowHinge.${side}`, new THREE.Mesh(disc, mats.metal), hinge, 'arm');
    const pin = filletLathe([[0, 0.006], [0.013, 0.006], [0.013, 0.017], [0, 0.02]], [0, 0, 0.004, 0], 32);
    part(`ElbowPin.${side}`, new THREE.Mesh(pin, mats.darkMetal), hinge, 'arm').userData.explodeWithParent = true;

    // ---- forearm shell + lavender cuff + small light, all on the elbow
    const frame = new THREE.Group();
    frame.name = `ForearmFrame.${side}`;
    ctx.armVolumes[side] = { frame, surf: shellSurf, bottom: shellProfile(A.shellRadius, L).at(-1)[1] - 0.03 };
    frame.position.copy(top).sub(W[`elbow.${side}`]);
    frame.quaternion.copy(shellQ);
    elbow.add(frame);
    const shellPts = shellProfile(A.shellRadius, L).reverse(); // bottom -> top for outward normals
    const outer = new THREE.SplineCurve(shellPts.map(([r, y]) => new THREE.Vector2(r, y))).getSpacedPoints(48);
    const prof = [new THREE.Vector2(A.shellRadius * 0.75, shellPts[0][1]), ...outer];
    prof[prof.length - 1].x = 0;
    const shellGeo = new THREE.LatheGeometry(prof, ctx.seg(56));
    shellGeo.computeVertexNormals();
    part(`Forearm.${side}`, new THREE.Mesh(shellGeo, mats.shell), frame, 'arm');

    const R = A.shellRadius, yb = shellPts[0][1];
    const cuff = filletLathe([
      [R * 0.77, yb + 0.018], [R * 0.77, yb - 0.022], [R * 0.93, yb - 0.028], [R * 0.985, yb - 0.004], [R * 0.975, yb + 0.012], [R * 0.9, yb + 0.016],
    ], [0, 0.006, 0.007, 0.006, 0.004, 0], 64);
    part(`Cuff.${side}`, new THREE.Mesh(cuff, mats.accent), frame, 'arm');
    const hollow = new THREE.Mesh(new THREE.CircleGeometry(R * 0.78, 40).rotateX(Math.PI / 2), mats.gap);
    hollow.position.y = yb + 0.012;
    part(`ForearmHollow.${side}`, hollow, frame, 'arm').userData.explodeWithParent = true;

    const pillTheta = s * 1.2, pillY = -0.155 * (L / 0.254);
    const pill = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, 0.022, 6, 16).scale(1, 1, 0.45).rotateX(Math.PI / 2).rotateY(Math.PI / 2), mats.accent);
    seatOn(pill, shellSurf.point(pillTheta, pillY).addScaledVector(shellSurf.normal(pillTheta, pillY), 0.0015), shellSurf.normal(pillTheta, pillY));
    part(`ArmLight.${side}`, pill, frame, 'arm');

    buildHand(ctx, side, s, wrist, axisUp);
  }
}

// ---------------------------------------------------------------------------
// Hand: lavender wrist rotor, rounded palm, thumb + two fingers with silver
// knuckles and lavender tips. Every finger segment is its own joint.
// ---------------------------------------------------------------------------
function buildHand(ctx, side, s, wrist, axisUp) {
  const { P, mats, rig, part } = ctx;
  const H = P.hands;
  const r = H.fingerRadius, seg = H.fingerLength;
  const down = axisUp.clone().negate();

  const rotor = new THREE.Group();
  rotor.name = `WristRotorFrame.${side}`;
  rotor.quaternion.setFromUnitVectors(UP, new THREE.Vector3(0, 0.25, 1).normalize());
  rotor.position.set(0, -0.006, 0.016);
  wrist.add(rotor);
  const rotorGeo = filletLathe([[0, -0.02], [0.03, -0.02], [0.031, 0.006], [0.024, 0.013], [0, 0.014]], [0, 0, 0.005, 0.006, 0], 40);
  part(`WristRotor.${side}`, new THREE.Mesh(rotorGeo, mats.accent), rotor, 'hand');
  const swirl = new THREE.TorusGeometry(0.0145, 0.0022, 8, 40, Math.PI * 1.6).rotateX(-Math.PI / 2);
  const sw = new THREE.Mesh(swirl, mats.accentDark);
  sw.position.y = 0.0135;
  part(`WristSwirl.${side}`, sw, rotor, 'hand').userData.explodeWithParent = true;
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.006, 12, 8), mats.accentDark);
  dot.position.y = 0.0135;
  part(`WristDot.${side}`, dot, rotor, 'hand').userData.explodeWithParent = true;

  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.05, 20), mats.metal);
  axle.quaternion.setFromUnitVectors(UP, down);
  axle.position.copy(down).multiplyScalar(0.012);
  part(`WristAxle.${side}`, axle, wrist, 'hand');

  // palm hangs along the forearm axis
  const palmFrame = new THREE.Group();
  palmFrame.name = `PalmFrame.${side}`;
  palmFrame.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), down);
  wrist.add(palmFrame);
  const palm = new THREE.Mesh(new RoundedBoxGeometry(0.088, 0.046, 0.07, 4, 0.02), mats.shell);
  palm.position.y = -0.032;
  part(`Palm.${side}`, palm, palmFrame, 'hand');

  // fingers: [name, x (outward +), z, segment lengths, curl direction, rest curl]
  const fingers = [
    ['thumb', -0.036, 0.0, [seg * 1.0, seg * 0.95], 1, [0.06, 0.26]],
    ['index', 0.034, 0.02, [seg, seg * 0.95, seg * 0.9], -1, [0.14, 0.36, 0.46]],
    ['middle', 0.034, -0.02, [seg, seg * 0.95, seg * 0.9], -1, [0.12, 0.34, 0.44]],
  ];
  const gap = 0.007;
  const pinGeo = new THREE.CylinderGeometry(r * 0.56, r * 0.56, r * 2.25, 20).rotateX(Math.PI / 2);
  const beads = new Map();
  // rounded cylinder ("bead") so neighbouring segments never overlap
  const bead = (len, tip) => {
    const key = `${len.toFixed(4)}:${tip}`;
    if (beads.has(key)) return beads.get(key);
    const h = len / 2, e = Math.min(r * 0.45, h * 0.6);
    const g = tip
      ? filletLathe([[0, -h], [r * 0.2, -h], [r, -h + r * 0.95], [r, h], [0, h]], [0, 0.004, r * 0.9, 0.004, 0], 28)
      : filletLathe([[0, -h], [r * 0.92, -h], [r, -h + e], [r, h - e], [r * 0.92, h], [0, h]], [0, e * 0.5, e * 0.6, e * 0.6, e * 0.5, 0], 28);
    beads.set(key, g);
    return g;
  };
  for (const [fname, fx, fz, lengths, dir, rest] of fingers) {
    let parent = palmFrame;
    let offset = new THREE.Vector3(fx * s, -0.05, fz);
    const chain = [];
    lengths.forEach((l, i) => {
      const j = new THREE.Group();
      j.name = `joint:finger.${side}.${fname}.${i}`;
      j.userData.joint = `finger.${side}.${fname}.${i}`;
      j.position.copy(offset);
      parent.add(j);
      rig.joints[j.userData.joint] = j;
      part(`Knuckle.${side}.${fname}.${i}`, new THREE.Mesh(pinGeo, mats.metal), j, 'hand');
      const last = i === lengths.length - 1;
      const len = l - gap;
      const seg3 = new THREE.Mesh(bead(len, last), last ? mats.accent : mats.shell);
      seg3.position.y = -gap / 2 - len / 2;
      part(last ? `FingerTip.${side}.${fname}` : `Finger.${side}.${fname}.${i}`, seg3, j, 'hand');
      chain.push({ joint: j, curl: rest[i], sign: dir * s });
      parent = j;
      offset = new THREE.Vector3(0, -l, 0);
    });
    ctx.fingers.push({ side, name: fname, chain });
  }
}

// grip: 0 relaxed claw, 1 closed, negative opens the hand
export function applyGrip(ctx, gripL, gripR) {
  for (const f of ctx.fingers || []) {
    const g = f.side === 'L' ? gripL : gripR;
    for (const { joint, curl, sign } of f.chain) {
      joint.userData.rest = new THREE.Euler(0, 0, sign * (curl + g * 0.55));
    }
  }
}
