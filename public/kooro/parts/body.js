import * as THREE from 'three';
import { LatheSurface, filletLathe, seatOn } from '../shapes.js';
import { addSeams, addLabel } from '../materials.js';

// Torso profile [radius, worldY], bottom to top, measured from the reference.
const TORSO = [
  [0.0, 0.212], [0.1, 0.219], [0.17, 0.24], [0.222, 0.272], [0.26, 0.31], [0.285, 0.365],
  [0.297, 0.43], [0.294, 0.5], [0.283, 0.57], [0.262, 0.625], [0.224, 0.664], [0.17, 0.688], [0.0, 0.7],
];

export function buildTorso(ctx) {
  const { P, mats, rig, part } = ctx;
  const spine = rig.joints.spine;
  const origin = rig.world.spine;
  const surf = new LatheSurface(TORSO, { scaleZ: 0.86, samples: ctx.seg(84) });
  ctx.torso = surf;
  ctx.torsoOrigin = origin.clone();

  const mat = addSeams(mats.variant('shell', 'TorsoPlastic'), /* glsl */ `
uniform vec3 uOrigin;
float sdEll(vec2 p, vec2 r) {
  float k0 = length(p / r);
  float k1 = length(p / (r * r));
  return k0 * (k0 - 1.0) / max(k1, 1e-5);
}
float seamDist(vec3 p) {
  vec3 w = p + uOrigin;
  float ax = abs(w.x);
  // smile seam running from each chest light down behind the button
  float k = 3.39;
  float fy = 0.462 + k * ax * ax;
  float d1 = abs(w.y - fy) / sqrt(1.0 + 4.0 * k * k * ax * ax);
  d1 = ax < 0.172 ? d1 : 1.0;
  // belly panel: two quarter ellipses sweeping from the waist to the crotch
  vec2 q = vec2(ax - 0.30, w.y - 0.217);
  float d2 = abs(sdEll(q, vec2(0.2, 0.215)));
  d2 = (q.x < 0.0 && q.y > -0.03 && q.y < 0.2) ? d2 : 1.0;
  return min(d1, d2);
}
float seamMask(vec3 p) { return smoothstep(0.03, 0.09, p.z); }`, P, {
    uOrigin: { value: origin.clone() },
  });
  // the robot's name, engraved small under the chest button
  const N = P.label;
  if (N.text) {
    addLabel(mat, {
      text: N.text.toUpperCase(),
      center: new THREE.Vector2(0, N.y),
      halfSize: new THREE.Vector2(N.size * 2, N.size / 2),
      origin,
      color: N.color,
      strength: N.strength,
    });
    ctx.labelUniforms = mat.userData.labelUniforms;
  }
  const g = surf.geometry(ctx.seg(96));
  g.translate(-origin.x, -origin.y, -origin.z);
  part('Torso', new THREE.Mesh(g, mat), spine, 'torso');

  // lavender collar (neck socket) the helmet rests on
  const collar = filletLathe([[0, 0.0], [0.142, 0.0], [0.146, 0.022], [0.128, 0.04], [0, 0.04]], [0, 0.006, 0.014, 0.004, 0], 64);
  collar.translate(0, 0.648 - origin.y, 0);
  part('Collar', new THREE.Mesh(collar, mats.accent), spine, 'torso');
  const neck = new THREE.CylinderGeometry(0.085, 0.095, 0.08, 40);
  neck.translate(0, 0.0, 0);
  part('NeckCore', new THREE.Mesh(neck, mats.darkMetal), rig.joints.neck, 'torso');

  // chest button: lavender ring in a dark recess + pressable white cap
  const chestY = rig.world.chest.y;
  const seat = surf.front(0, chestY);
  const chest = rig.joints.chest;
  chest.position.copy(seat.p).sub(origin).addScaledVector(seat.n, -0.004);
  chest.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), seat.n);
  chest.userData.restQuaternion = chest.quaternion.clone();
  const recess = filletLathe([[0, -0.02], [0.108, -0.02], [0.108, 0.006], [0, 0.006]], [0, 0, 0.003, 0], 64);
  part('ChestRecess', new THREE.Mesh(recess, mats.gap), chest, 'torso').userData.explodeWithParent = true;
  const ring = filletLathe([[0.079, -0.01], [0.104, -0.01], [0.104, 0.012], [0.093, 0.02], [0.081, 0.018], [0.079, -0.01]],
    [0, 0, 0.006, 0.006, 0.003, 0], 72);
  part('ChestRing', new THREE.Mesh(ring, mats.accent), chest, 'torso');
  const cap = new THREE.Group();
  cap.name = 'ChestButtonPivot';
  chest.add(cap);
  ctx.chestCap = cap;
  const capGeo = filletLathe([[0, -0.012], [0.074, -0.012], [0.074, 0.01], [0.05, 0.017], [0, 0.019]], [0, 0, 0.007, 0.02, 0], 64);
  const capMat = mats.variant('shell', 'ChestButtonPlastic');
  capMat.userData.colorKey = 'button';
  part('ChestButton', new THREE.Mesh(capGeo, capMat), cap, 'torso');
  ctx.chestButtonMat = capMat;

  // two small lavender lights on the upper chest
  const pillGeo = new THREE.CapsuleGeometry(0.0175, 0.016, 6, 16);
  pillGeo.scale(1, 1, 0.42);
  pillGeo.rotateX(Math.PI / 2); // flatten along the surface normal (local +Y)
  for (const [side, s] of [['L', 1], ['R', -1]]) {
    const f = surf.front(0.178 * s, 0.579);
    const pill = new THREE.Mesh(pillGeo, mats.accent);
    seatOn(pill, f.p.clone().sub(origin).addScaledVector(f.n, 0.001), f.n);
    // tilt the lozenge so its top leans outward like the reference
    pill.rotateOnWorldAxis(f.n.clone().normalize(), -s * 0.38);
    part(`ChestLight.${side}`, pill, spine, 'torso');
  }
}
