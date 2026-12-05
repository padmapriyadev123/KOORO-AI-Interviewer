import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Helmet: a superellipsoid with separate crown / chin roundness.
// F(p) = (|x/a|^m + |z/c|^m)^(n/m) + |y/b|^n = 1, with b,n picked by sign(y).
// F is homogeneous of degree n, so any ray hits the surface at F(dir)^(-1/n).
// ---------------------------------------------------------------------------
export class HelmetShape {
  constructor({ a, c, bTop, bBot, nTop, nBot, m }) {
    Object.assign(this, { a, c, bTop, bBot, nTop, nBot, m });
  }
  _bn(y) { return y >= 0 ? [this.bTop, this.nTop] : [this.bBot, this.nBot]; }
  F(x, y, z) {
    const [b, n] = this._bn(y);
    const S = Math.abs(x / this.a) ** this.m + Math.abs(z / this.c) ** this.m;
    return S ** (n / this.m) + Math.abs(y / b) ** n;
  }
  pointAlong(dir, out = new THREE.Vector3()) {
    const [, n] = this._bn(dir.y);
    return out.copy(dir).multiplyScalar(this.F(dir.x, dir.y, dir.z) ** (-1 / n));
  }
  normal(x, y, z, out = new THREE.Vector3()) {
    const { a, c, m } = this;
    const [b, n] = this._bn(y);
    const ax = Math.abs(x / a), az = Math.abs(z / c);
    const S = Math.max(ax ** m + az ** m, 1e-9);
    const k = n * S ** (n / m - 1);
    return out.set(
      (k * ax ** (m - 1) * Math.sign(x)) / a,
      (n * Math.abs(y / b) ** (n - 1) * Math.sign(y)) / b,
      (k * az ** (m - 1) * Math.sign(z)) / c,
    ).normalize();
  }
  // depth of the front surface for a point seen straight from the front
  frontZ(x, y) {
    const [b, n] = this._bn(y);
    const rest = 1 - Math.abs(y / b) ** n;
    if (rest <= 0) return 0;
    const s = rest ** (this.m / n) - Math.abs(x / this.a) ** this.m;
    return s <= 0 ? 0 : this.c * s ** (1 / this.m);
  }
  surfaceFront(x, y, out = new THREE.Vector3()) {
    return out.set(x, y, this.frontZ(x, y));
  }
  geometry(wSeg = 128, hSeg = 96) {
    const g = new THREE.SphereGeometry(1, wSeg, hSeg);
    const pos = g.attributes.position, nor = g.attributes.normal;
    const v = new THREE.Vector3(), nv = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      this.pointAlong(v, v);
      pos.setXYZ(i, v.x, v.y, v.z);
      this.normal(v.x, v.y, v.z, nv);
      nor.setXYZ(i, nv.x, nv.y, nv.z);
    }
    g.computeBoundingSphere();
    return g;
  }
}

// superellipse outline point, t in [0, 2PI)
export function squircle(t, w, h, p, out = new THREE.Vector2()) {
  const c = Math.cos(t), s = Math.sin(t);
  return out.set(w * Math.sign(c) * Math.abs(c) ** (2 / p), h * Math.sign(s) * Math.abs(s) ** (2 / p));
}

// Smooth lathe from a list of [radius, y] control points (bottom to top).
export function smoothLathe(points, { segments = 64, samples = 64, scaleZ = 1, phiStart = 0, phiLength = Math.PI * 2 } = {}) {
  const curve = new THREE.SplineCurve(points.map(([r, y]) => new THREE.Vector2(r, y)));
  const pts = curve.getSpacedPoints(samples).map((p) => new THREE.Vector2(Math.max(p.x, 0), p.y));
  const g = new THREE.LatheGeometry(pts, segments, phiStart, phiLength);
  if (scaleZ !== 1) g.scale(1, 1, scaleZ);
  g.computeVertexNormals();
  return g;
}

// Sweep a closed 2D profile (in the plane of side x normal) along a closed
// loop of surface points. side = in-surface direction across the loop.
export function sweepProfile(loop, profile) {
  const nL = loop.length, nP = profile.length;
  const positions = new Float32Array(nL * nP * 3);
  const normals = new Float32Array(nL * nP * 3);
  const v = new THREE.Vector3(), nv = new THREE.Vector3();
  for (let i = 0; i < nL; i++) {
    const { p, n, side } = loop[i];
    for (let j = 0; j < nP; j++) {
      const q = profile[j];
      v.copy(p).addScaledVector(side, q.x).addScaledVector(n, q.y);
      nv.copy(side).multiplyScalar(q.nx).addScaledVector(n, q.ny).normalize();
      const k = (i * nP + j) * 3;
      positions[k] = v.x; positions[k + 1] = v.y; positions[k + 2] = v.z;
      normals[k] = nv.x; normals[k + 1] = nv.y; normals[k + 2] = nv.z;
    }
  }
  const index = [];
  for (let i = 0; i < nL; i++) {
    const i2 = (i + 1) % nL;
    for (let j = 0; j < nP; j++) {
      const j2 = (j + 1) % nP;
      const a = i * nP + j, b = i2 * nP + j, c = i2 * nP + j2, d = i * nP + j2;
      index.push(a, b, d, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

// Polyline [[x, y], ...] with rounded corners. radii[i] rounds vertex i
// (first and last vertices stay sharp). Returns THREE.Vector2[].
export function filletPath(points, radii, steps = 8) {
  const P = points.map(([x, y]) => new THREE.Vector2(x, y));
  const out = [P[0].clone()];
  for (let i = 1; i < P.length - 1; i++) {
    const r = typeof radii === 'number' ? radii : radii[i] || 0;
    const a = P[i - 1], b = P[i], c = P[i + 1];
    const d1 = b.clone().sub(a).normalize();
    const d2 = c.clone().sub(b).normalize();
    const cross = d1.x * d2.y - d1.y * d2.x;
    const turn = Math.acos(THREE.MathUtils.clamp(d1.dot(d2), -1, 1)); // exterior turn angle
    if (r <= 0 || turn < 1e-3) { out.push(b.clone()); continue; }
    const tLen = Math.min(r * Math.tan(turn / 2), b.distanceTo(a) * 0.5, b.distanceTo(c) * 0.5);
    const rr = tLen / Math.tan(turn / 2);
    const s = b.clone().addScaledVector(d1, -tLen);
    const nrm = new THREE.Vector2(-d1.y, d1.x).multiplyScalar(Math.sign(cross));
    const ctr = s.clone().addScaledVector(nrm, rr);
    const a0 = Math.atan2(s.y - ctr.y, s.x - ctr.x);
    for (let k = 0; k <= steps; k++) {
      const ang = a0 + Math.sign(cross) * turn * (k / steps);
      out.push(new THREE.Vector2(ctr.x + Math.cos(ang) * rr, ctr.y + Math.sin(ang) * rr));
    }
  }
  out.push(P.at(-1).clone());
  return out;
}

// Lathe around +Y from [[radius, y], ...] with filleted corners.
export function filletLathe(points, radii, segments = 64, steps = 8) {
  const path = filletPath(points, radii, steps).map((v) => new THREE.Vector2(Math.max(v.x, 0), v.y));
  return new THREE.LatheGeometry(path, segments);
}

// rounded-rectangle cross-section (counter-clockwise) with outward normals, for sweepProfile
export function roundedProfile(width, height, radius, base = 0, steps = 5) {
  const out = [];
  const hw = width / 2, r = Math.min(radius, hw, height / 2);
  const corners = [
    [hw - r, base + height - r, 0], // top right
    [-hw + r, base + height - r, Math.PI / 2], // top left
    [-hw + r, base + r, Math.PI], // bottom left
    [hw - r, base + r, Math.PI * 1.5], // bottom right
  ];
  for (const [cx, cy, a0] of corners) {
    for (let s = 0; s <= steps; s++) {
      const a = a0 + (s / steps) * (Math.PI / 2);
      const nx = Math.cos(a), ny = Math.sin(a);
      out.push({ x: cx + nx * r, y: cy + ny * r, nx, ny });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Surface of revolution r(y) (optionally squashed in z) that can be queried,
// so small parts can be seated exactly on it with the right orientation.
// ---------------------------------------------------------------------------
export class LatheSurface {
  constructor(points, { scaleZ = 1, samples = 160 } = {}) {
    this.scaleZ = scaleZ;
    const curve = new THREE.SplineCurve(points.map(([r, y]) => new THREE.Vector2(r, y)));
    this.profile = curve.getSpacedPoints(samples).map((p) => new THREE.Vector2(Math.max(p.x, 0), p.y));
  }
  geometry(segments = 72) {
    const g = new THREE.LatheGeometry(this.profile, segments);
    g.scale(1, 1, this.scaleZ);
    g.computeVertexNormals();
    return g;
  }
  // radius at height y (profile must be monotonic in y over the queried range)
  radiusAt(y) {
    const pr = this.profile;
    for (let i = 0; i < pr.length - 1; i++) {
      const a = pr[i], b = pr[i + 1];
      if ((y - a.y) * (y - b.y) <= 0 && a.y !== b.y) return a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x);
    }
    return 0;
  }
  point(theta, y, out = new THREE.Vector3()) {
    const r = this.radiusAt(y);
    return out.set(r * Math.sin(theta), y, r * Math.cos(theta) * this.scaleZ);
  }
  normal(theta, y, out = new THREE.Vector3()) {
    const e = 1e-3;
    const p0 = this.point(theta, y), pt = this.point(theta + e, y), py = this.point(theta, y + e);
    return out.crossVectors(pt.sub(p0), py.sub(p0)).normalize();
  }
  // point + normal on the front for a given x (seen from the front) and y
  front(x, y) {
    const r = Math.max(this.radiusAt(y), 1e-4);
    const theta = Math.asin(THREE.MathUtils.clamp(x / r, -1, 1));
    return { theta, p: this.point(theta, y), n: this.normal(theta, y) };
  }
}

// orient an object so its local +Y axis points along `normal`, then spin it
export function seatOn(obj, p, normal, spin = 0) {
  obj.position.copy(p);
  obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal.clone().normalize());
  if (spin) obj.rotateY(spin);
  return obj;
}
