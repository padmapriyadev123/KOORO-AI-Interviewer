import * as THREE from 'three';
import { LatheSurface, filletLathe } from '../shapes.js';
import { addClip } from '../materials.js';

const UP = new THREE.Vector3(0, 1, 0);

// Boot outline [radius, y] from the sole up to the dome, measured from the reference.
function bootProfile(R, H) {
  const k = H / 0.302, q = R / 0.136;
  return [
    [0, 0], [0.118 * q, 0], [0.131 * q, 0.012 * k], [0.135 * q, 0.045 * k], [0.136 * q, 0.09 * k], [0.132 * q, 0.15 * k],
    [0.12 * q, 0.21 * k], [0.1 * q, 0.255 * k], [0.07 * q, 0.285 * k], [0.035 * q, 0.298 * k], [0, 0.302 * k],
  ];
}

// band of the boot surface between y = 0 and y = height(theta), pushed out by `lift`
function bootBand(surf, height, lift, segs = 120, rows = 12) {
  const pos = [], nor = [], idx = [];
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const th = (i / segs) * Math.PI * 2;
    const h = height(th);
    for (let j = 0; j <= rows; j++) {
      const y = Math.max(0.014, h * (j / rows));
      surf.point(th, y, p);
      surf.normal(th, y, n);
      p.addScaledVector(n, lift);
      pos.push(p.x, p.y, p.z);
      nor.push(n.x, n.y, n.z);
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < rows; j++) {
      const a = i * (rows + 1) + j, b = (i + 1) * (rows + 1) + j;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  // make sure triangles face outward (test a triangle mid-band, never a degenerate one)
  const t0 = ((segs >> 2) * rows + (rows >> 1)) * 6;
  const ia = idx[t0], ib = idx[t0 + 1], ic = idx[t0 + 2];
  const va = new THREE.Vector3().fromArray(pos, ia * 3), vb = new THREE.Vector3().fromArray(pos, ib * 3), vc = new THREE.Vector3().fromArray(pos, ic * 3);
  const fn = vb.sub(va).cross(vc.sub(va));
  if (fn.dot(new THREE.Vector3().fromArray(nor, ia * 3)) < 0) {
    for (let t = 0; t < idx.length; t += 3) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];
    g.setIndex(idx);
  }
  g.computeBoundingSphere();
  return g;
}

export function buildLegs(ctx) {
  const { P, mats, rig, part } = ctx;
  const G = P.legs;
  for (const [side, s] of [['L', 1], ['R', -1]]) {
    const hip = rig.joints[`hip.${side}`], knee = rig.joints[`knee.${side}`];
    const W = rig.world;
    const bootCenter = new THREE.Vector3(0.195 * s, 0, 0.045);

    // ---- silver hip barrel from the torso underside into the boot
    const a = W[`hip.${side}`], b = W[`knee.${side}`];
    const dir = b.clone().sub(a).normalize();
    const barrelLen = a.distanceTo(b) + 0.075;
    const barrel = new THREE.Group();
    barrel.name = `HipBarrelFrame.${side}`;
    barrel.quaternion.setFromUnitVectors(UP, dir);
    hip.add(barrel);
    const barrelGeo = filletLathe([[0, -0.03], [0.04, -0.03], [0.042, 0.0], [0.042, barrelLen - 0.04], [0.038, barrelLen - 0.03], [0, barrelLen - 0.03]],
      [0, 0.004, 0.006, 0.006, 0.004, 0], 40);
    part(`HipBarrel.${side}`, new THREE.Mesh(barrelGeo, mats.metal), barrel, 'leg');
    const bandGeo = new THREE.CylinderGeometry(0.0435, 0.0435, 0.012, 40);
    [0.03, barrelLen * 0.62].forEach((y, i) => {
      const band = new THREE.Mesh(bandGeo, mats.darkMetal);
      band.position.y = y;
      part(`HipBand${i}.${side}`, band, barrel, 'leg').userData.explodeWithParent = true;
    });

    // ---- boot (white shell) + lavender sole with a raised toe cap
    const surf = new LatheSurface(bootProfile(G.bootRadius, G.bootHeight), { scaleZ: G.bootDepth, samples: ctx.seg(72) });
    const frame = new THREE.Group();
    frame.name = `BootFrame.${side}`;
    (ctx.bootVolumes ??= {})[side] = { frame, surf, top: G.bootHeight };
    frame.position.copy(bootCenter).sub(W[`knee.${side}`]);
    knee.add(frame);
    // the cup opens up and inward where the hip barrel plugs in
    const bootMat = addClip(mats.variant('shell', `BootPlastic.${side}`),
      new THREE.Vector3(-0.075 * s, 0.18, 0.02), new THREE.Vector3(-0.06 * s, 0.236, 0));
    part(`Boot.${side}`, new THREE.Mesh(surf.geometry(ctx.seg(72)), bootMat), frame, 'leg');

    const cap = G.toeCap;
    const front = (th) => Math.max(Math.cos(th), 0);
    const sole = bootBand(surf, (th) => 0.044 + cap * front(th) ** 2.2, 0.0045, ctx.seg(112));
    part(`Sole.${side}`, new THREE.Mesh(sole, mats.accent), frame, 'leg');
    const toe = bootBand(surf, (th) => 0.03 + (cap - 0.016) * front(th) ** 2.6, 0.0085, ctx.seg(112), 10);
    part(`ToeCap.${side}`, new THREE.Mesh(toe, mats.accent), frame, 'leg');
    const tread = new THREE.Mesh(new THREE.CircleGeometry(G.bootRadius * 0.93, 48).rotateX(Math.PI / 2).scale(1, 1, G.bootDepth), mats.accent);
    tread.position.y = 0.001;
    part(`Tread.${side}`, tread, frame, 'leg').userData.explodeWithParent = true;
  }
}
