import * as THREE from 'three';

// Analytic collision model for KOORO. Big shells are exact implicit volumes
// (helmet superellipsoid, torso/boot/forearm lathes, ear cylinders, shoulder
// spheres); moving parts are sampled from their real mesh vertices. Depths
// are measured against the rest pose, so overlaps that are part of the design
// (ball joints, plugged-in barrels, helmet seated on the collar) never count.

const tmp = new THREE.Vector3();

function sampleMesh(mesh, max = 48) {
  const pos = mesh.geometry.attributes.position;
  const clip = mesh.material.userData?.clip; // cut-away shell regions are never drawn
  const step = Math.max(1, Math.floor(pos.count / max));
  const out = [];
  const d = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += step) {
    const v = new THREE.Vector3().fromBufferAttribute(pos, i);
    if (clip && d.copy(v).sub(clip.point).dot(clip.normal) > 0) continue;
    out.push(v);
  }
  return out;
}

export function createCollider(ctx) {
  const { rig } = ctx;
  const J = rig.joints;

  // ---- volumes: inside test returns penetration depth (>0) or <= 0
  const latheDepth = (surf, x, y, z, y0, y1) => {
    if (y < y0 || y > y1) return -1;
    const r = surf.radiusAt(y);
    return r - Math.hypot(x, z / surf.scaleZ);
  };
  const H = ctx.helmetShape;
  const volumes = {
    helmet: { frame: ctx.helmetFrame, depth: (p) => {
      const n = p.y >= 0 ? H.nTop : H.nBot;
      const s = H.F(p.x, p.y, p.z) ** (1 / n);
      return s >= 1 ? 1 - s : p.length() * (1 / Math.max(s, 1e-3) - 1);
    } },
    torso: { frame: J.spine, depth: (p) => {
      const o = ctx.torsoOrigin;
      return latheDepth(ctx.torso, p.x + o.x, p.y + o.y, p.z + o.z, 0.215, 0.69);
    } },
  };
  for (const side of ['L', 'R']) {
    const s = side === 'L' ? 1 : -1;
    volumes[`ear.${side}`] = { frame: J[`ear.${side}`], depth: (p) => {
      const ax = p.x * s;
      if (ax < -0.035 || ax > 0.08) return -1;
      return 0.172 - Math.hypot(p.y, p.z);
    } };
    const b = ctx.bootVolumes[side];
    volumes[`boot.${side}`] = { frame: b.frame, depth: (p) => latheDepth(b.surf, p.x, p.y, p.z, 0.0, b.top) };
    const a = ctx.armVolumes[side];
    volumes[`forearm.${side}`] = { frame: a.frame, depth: (p) => latheDepth(a.surf, p.x, p.y, p.z, a.bottom, 0) };
    volumes[`ball.${side}`] = { frame: J[`shoulder.${side}`], depth: (p) => 0.056 - p.length() };
  }

  // ---- probe groups: sampled vertices of the parts that move into things
  const under = (joint, skip = () => false) => {
    const meshes = [];
    joint.traverse((o) => { if (o.isMesh && o.userData.part && !skip(o.userData.part)) meshes.push(o); });
    return meshes;
  };
  const groups = {};
  for (const side of ['L', 'R']) {
    const o = side === 'L' ? 'R' : 'L';
    groups[`arm.${side}`] = {
      meshes: under(J[`shoulder.${side}`], (n) => n.startsWith('ShoulderBall') || n.startsWith('ShoulderSocket')),
      against: ['helmet', 'ear.L', 'ear.R', 'torso', 'boot.L', 'boot.R', `forearm.${o}`, `ball.${o}`],
    };
    // the hip barrels plug into the torso by design, so only the boot itself is probed
    groups[`leg.${side}`] = {
      meshes: under(J[`knee.${side}`]),
      against: [`boot.${o}`, 'torso', 'forearm.L', 'forearm.R'],
    };
  }
  groups.head = {
    meshes: under(J.head, (n) => n === 'FaceScreen'),
    against: ['torso', 'ball.L', 'ball.R', 'forearm.L', 'forearm.R'],
  };
  for (const g of Object.values(groups)) {
    g.probes = g.meshes.map((m) => ({ mesh: m, pts: sampleMesh(m, m.userData.part.startsWith('Helmet') ? 400 : 48) }));
  }

  // ---- measuring
  const inv = {};
  const measureGroup = (g, out) => {
    for (const vname of g.against) {
      const v = volumes[vname];
      const m = inv[vname] ??= new THREE.Matrix4().copy(v.frame.matrixWorld).invert();
      let k = 0;
      for (const pr of g.probes) {
        const mw = pr.mesh.matrixWorld;
        for (const p of pr.pts) {
          tmp.copy(p).applyMatrix4(mw).applyMatrix4(m);
          out.push(v.depth(tmp));
          k++;
        }
      }
    }
  };
  let baseline = null;
  const sample = () => {
    rig.root.updateMatrixWorld(true);
    for (const k in inv) delete inv[k];
    const res = {};
    for (const [name, g] of Object.entries(groups)) { res[name] = []; measureGroup(g, res[name]); }
    return res;
  };

  return {
    groups,
    volumes,
    // call once with the robot in its rest pose
    captureBaseline() { baseline = sample(); },
    // worst excess penetration (beyond rest) per group -> volume, in scene units
    measure(tolerance = 0.004) {
      if (!baseline) return null;
      const now = sample();
      const report = {};
      for (const [name, g] of Object.entries(groups)) {
        const a = now[name], b = baseline[name];
        const per = a.length / g.against.length;
        g.against.forEach((vname, vi) => {
          let worst = 0;
          for (let i = vi * per; i < (vi + 1) * per; i++) {
            const excess = a[i] - Math.max(b[i], 0) - tolerance;
            if (a[i] > 0 && excess > worst) worst = excess;
          }
          if (worst > 0) report[`${name} → ${vname}`] = +worst.toFixed(3);
        });
      }
      return report;
    },
  };
}
