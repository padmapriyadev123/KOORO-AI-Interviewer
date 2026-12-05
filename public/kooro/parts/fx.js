import * as THREE from 'three';

// Effects that are not body parts: boot thrusters for hovering and a
// holographic scanner ring. None of these are pickable or explodable.

const noPick = (o) => { o.raycast = () => {}; o.castShadow = false; o.receiveShadow = false; return o; };

const flameMaterial = (color) => new THREE.ShaderMaterial({
  uniforms: { uThrust: { value: 0 }, uTime: { value: 0 }, uColor: { value: new THREE.Color(color) } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    varying vec3 vN, vV;
    void main() {
      vUv = uv;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vN = normalize(normalMatrix * normal);
      vV = normalize(-mv.xyz);
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: /* glsl */ `
    uniform float uThrust, uTime;
    uniform vec3 uColor;
    varying vec2 vUv;
    varying vec3 vN, vV;
    void main() {
      float y = vUv.y;                       // 1 at the sole, 0 at the tip
      float flick = 0.8 + 0.2 * sin(uTime * 41.0 + vUv.x * 18.0) * sin(uTime * 23.0 + 1.3);
      float soft = pow(abs(dot(normalize(vN), normalize(vV))), 2.2); // fade the cone's silhouette
      float a = pow(y, 1.7) * flick * uThrust * 0.75 * soft;
      vec3 c = mix(uColor, vec3(1.0), pow(y, 5.0) * 0.85);
      gl_FragColor = vec4(c, a);
    }`,
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
  toneMapped: false,
});

const radialMaterial = (color, power = 2) => new THREE.ShaderMaterial({
  uniforms: { uAlpha: { value: 0 }, uColor: { value: new THREE.Color(color) } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform float uAlpha;
    uniform vec3 uColor;
    varying vec2 vUv;
    void main() {
      float r = length(vUv - 0.5) * 2.0;
      float a = pow(max(1.0 - r, 0.0), ${power.toFixed(1)}) * uAlpha;
      gl_FragColor = vec4(uColor, a);
    }`,
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  toneMapped: false,
});

export function buildFx(ctx) {
  const { rig } = ctx;
  const glow = '#a98bff';
  const thrusters = [];

  for (const side of ['L', 'R']) {
    const boot = rig.joints[`knee.${side}`].getObjectByName(`BootFrame.${side}`);
    const g = new THREE.Group();
    g.name = `Thruster.${side}`;
    boot.add(g);
    const flame = noPick(new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.012, 0.3, 32, 1, true), flameMaterial(glow)));
    flame.position.y = -0.15;
    flame.renderOrder = 6;
    g.add(flame);
    const core = noPick(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.006, 0.17, 24, 1, true), flameMaterial('#ffffff')));
    core.position.y = -0.085;
    core.renderOrder = 7;
    g.add(core);
    const disc = noPick(new THREE.Mesh(new THREE.CircleGeometry(0.16, 40).rotateX(Math.PI / 2), radialMaterial(glow, 1.6)));
    disc.position.y = -0.004;
    g.add(disc);
    const rings = [0, 1, 2].map(() => {
      const m = new THREE.MeshBasicMaterial({ color: glow, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
      const ring = noPick(new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.0045, 8, 48).rotateX(Math.PI / 2), m));
      g.add(ring);
      return ring;
    });
    thrusters.push({ g, flame, core, disc, rings });
  }

  // soft light pool on the floor while hovering
  const pool = noPick(new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.1).rotateX(-Math.PI / 2), radialMaterial(glow, 2.2)));
  pool.position.y = 0.003;
  pool.renderOrder = 2;
  rig.root.add(pool);

  // holographic scanner: a bright ring with a fading light curtain above it
  const scanner = new THREE.Group();
  scanner.name = 'Scanner';
  rig.root.add(scanner);
  const ringMat = new THREE.MeshBasicMaterial({ color: '#c9b6ff', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const ring = noPick(new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.006, 8, 180).rotateX(Math.PI / 2), ringMat));
  scanner.add(ring);
  const curtainMat = new THREE.ShaderMaterial({
    uniforms: { uAlpha: { value: 0 }, uColor: { value: new THREE.Color(glow) }, uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uAlpha, uTime;
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        float fade = pow(1.0 - vUv.y, 2.2);
        float lines = 0.75 + 0.25 * sin(vUv.x * 380.0 + uTime * 2.0);
        gl_FragColor = vec4(uColor, fade * lines * uAlpha * 0.32);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const curtain = noPick(new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 0.22, 120, 1, true), curtainMat));
  curtain.position.y = 0.11;
  scanner.add(curtain);
  scanner.visible = false;

  let time = 0;
  return {
    update(dt, fx) {
      time += dt;
      const thrust = fx.thrust;
      for (const t of thrusters) {
        t.g.visible = thrust > 0.01;
        if (!t.g.visible) continue;
        t.flame.material.uniforms.uThrust.value = thrust;
        t.flame.material.uniforms.uTime.value = time;
        t.core.material.uniforms.uThrust.value = thrust;
        t.core.material.uniforms.uTime.value = time + 0.5;
        t.disc.material.uniforms.uAlpha.value = thrust * 0.9;
        t.flame.scale.y = 0.85 + 0.15 * Math.sin(time * 29);
        t.rings.forEach((r, i) => {
          const ph = (time * 1.7 + i / 3) % 1;
          r.position.y = -0.02 - ph * 0.26;
          r.scale.setScalar(1 + ph * 1.3);
          r.material.opacity = (1 - ph) * thrust * 0.8;
        });
      }
      pool.visible = thrust > 0.01;
      pool.material.uniforms.uAlpha.value = thrust * 0.55;

      scanner.visible = fx.ringA > 0.01;
      if (scanner.visible) {
        scanner.position.y = fx.ringY;
        ringMat.opacity = fx.ringA;
        curtainMat.uniforms.uAlpha.value = fx.ringA;
        curtainMat.uniforms.uTime.value = time;
      }
    },
  };
}
