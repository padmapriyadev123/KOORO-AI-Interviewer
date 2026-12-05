import * as THREE from 'three';

// Shared, physically based materials. Parts that need painted-on detail
// (panel seams, the face) get their own clone with a small shader patch.
export function createMaterials(P) {
  const shell = new THREE.MeshPhysicalMaterial({
    name: 'WhitePlastic',
    roughness: 0.4,
    clearcoatRoughness: 0.32,
    sheen: 0.25,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color('#ffffff'),
  });
  const accent = new THREE.MeshPhysicalMaterial({
    name: 'LavenderPlastic',
    clearcoat: 0.3,
    clearcoatRoughness: 0.3,
  });
  const metal = new THREE.MeshPhysicalMaterial({ name: 'Silver', metalness: 1 });
  const darkMetal = new THREE.MeshPhysicalMaterial({ name: 'DarkSteel', metalness: 1, roughness: 0.42, color: '#6d6b76' });
  const gap = new THREE.MeshStandardMaterial({ name: 'Gap', color: '#2c2438', roughness: 0.7 });
  const accentDark = new THREE.MeshPhysicalMaterial({ name: 'LavenderDeep', color: '#4b1fd1', roughness: 0.4, clearcoat: 0.3 });

  const family = { shell: [shell], accent: [accent], metal: [metal] };

  const mats = {
    shell, accent, accentDark, metal, darkMetal, gap, family,
    // clone a family material so it can carry its own shader patch
    variant(kind, name) {
      const m = family[kind][0].clone();
      m.name = name;
      family[kind].push(m);
      return m;
    },
    apply(P) {
      const C = P.colors, F = P.finish;
      for (const m of family.shell) {
        m.color.set(C[m.userData.colorKey || 'shell']);
        m.roughness = F.shellRoughness;
        m.clearcoat = F.shellClearcoat;
        if (m.userData.uniforms?.uSeamColor) m.userData.uniforms.uSeamColor.value.set(C.seam);
      }
      for (const m of family.accent) {
        m.color.set(C.accent);
        m.roughness = F.accentRoughness;
      }
      for (const m of family.metal) {
        m.color.set(C.metal);
        m.roughness = F.metalRoughness;
      }
    },
    dispose() {
      const all = new Set([darkMetal, gap, accentDark, ...family.shell, ...family.accent, ...family.metal]);
      for (const m of all) m.dispose();
    },
  };
  mats.apply(P);
  return mats;
}

// Paint thin panel grooves onto a material. `distGLSL` must define, in the
// mesh's local space, `float seamDist(vec3 p)` (continuous, 0 on the seam
// line) and `float seamMask(vec3 p)` (1 where seams may show).
export function addSeams(material, distGLSL, P, extraUniforms = {}) {
  const uniforms = {
    uSeamWidth: { value: P.head.seamWidth },
    uSeamColor: { value: new THREE.Color(P.colors.seam) },
    ...extraUniforms,
  };
  material.userData.uniforms = uniforms;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSeamPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSeamPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vSeamPos;
uniform float uSeamWidth;
uniform vec3 uSeamColor;
${distGLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float sd = seamDist(vSeamPos);
  float aa = min(fwidth(sd) * 1.2, uSeamWidth * 1.5) + 1e-5;
  float msk = seamMask(vSeamPos);
  float line = (1.0 - smoothstep(uSeamWidth * 0.5, uSeamWidth * 0.5 + aa, abs(sd))) * msk;
  float lip = (1.0 - smoothstep(uSeamWidth * 0.5, uSeamWidth * 1.6 + aa, abs(sd))) * 0.5 * msk;
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.97, lip);
  diffuseColor.rgb = mix(diffuseColor.rgb, uSeamColor * 0.86, line);
}`);
  };
  material.customProgramCacheKey = () => distGLSL;
  material.needsUpdate = true;
  return material;
}

// Cut a shell open with a plane (local space): everything on the +normal side
// is discarded and the inside shows as a dark cavity. Used for the boot cups.
export function addClip(material, normal, point, inside = '#3b3450') {
  const uniforms = {
    uClipN: { value: normal.clone().normalize() },
    uClipP: { value: point.clone() },
    uInside: { value: new THREE.Color(inside) },
  };
  material.side = THREE.DoubleSide;
  material.userData.clip = { normal: uniforms.uClipN.value, point: uniforms.uClipP.value };
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, r) => {
    prev?.call(material, shader, r);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vClipPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvClipPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vClipPos;\nuniform vec3 uClipN;\nuniform vec3 uClipP;\nuniform vec3 uInside;')
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (dot(vClipPos - uClipP, uClipN) > 0.0) discard;')
      .replace('#include <color_fragment>', '#include <color_fragment>\nif (!gl_FrontFacing) diffuseColor.rgb = uInside;');
  };
  material.customProgramCacheKey = () => 'clip';
  material.needsUpdate = true;
  return material;
}
// Engrave a name onto a shell (front side only). The text lives in a canvas
// texture mapped by the mesh's front-projected local x/y, so it follows the
// curved surface with no decal geometry. `glow` lights it up while talking.
export function addLabel(material, { text, center, halfSize, origin, color, strength }) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  g.font = '600 170px "Avenir Next", "SF Pro Display", "Helvetica Neue", Arial, sans-serif';
  const tracking = 46;
  const chars = [...text];
  const widths = chars.map((c) => g.measureText(c).width);
  const total = widths.reduce((a, b) => a + b, 0) + tracking * (chars.length - 1);
  const scale = Math.min(1, 980 / total);
  g.setTransform(scale, 0, 0, 1, 512 - (total * scale) / 2, 0);
  let x = 0;
  chars.forEach((c, i) => { g.fillText(c, x, 136); x += widths[i] + tracking; });
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 8;

  const uniforms = {
    uLabel: { value: tex },
    uLabelRect: { value: new THREE.Vector4(center.x, center.y, halfSize.x, halfSize.y) },
    uLabelOrigin: { value: origin.clone() },
    uLabelColor: { value: new THREE.Color(color) },
    uLabelStrength: { value: strength },
    uLabelGlow: { value: 0 },
    uLabelGlowColor: { value: new THREE.Color('#9d7bff') },
  };
  material.userData.labelUniforms = uniforms;
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey?.() || '';
  material.onBeforeCompile = (shader, r) => {
    prev?.call(material, shader, r);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLabelPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLabelPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vLabelPos;
uniform sampler2D uLabel;
uniform vec4 uLabelRect;
uniform vec3 uLabelOrigin, uLabelColor, uLabelGlowColor;
uniform float uLabelStrength, uLabelGlow;
float labelAt(vec2 uv) {
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 0.0;
  return texture2D(uLabel, uv).a;
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
float labelA = 0.0;
{
  vec3 lw = vLabelPos + uLabelOrigin;
  vec2 luv = vec2((lw.x - uLabelRect.x) / (2.0 * uLabelRect.z) + 0.5, (lw.y - uLabelRect.y) / (2.0 * uLabelRect.w) + 0.5);
  if (lw.z > 0.0) {
    labelA = labelAt(luv);
    float above = labelAt(luv + vec2(0.0, 0.035));
    float below = labelAt(luv - vec2(0.0, 0.035));
    diffuseColor.rgb = mix(diffuseColor.rgb, uLabelColor, labelA * uLabelStrength);
    diffuseColor.rgb *= 1.0 - 0.16 * labelA * (1.0 - above);   // engraved: shaded top lip
    diffuseColor.rgb += 0.05 * labelA * (1.0 - below);         // lit bottom lip
  }
}`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uLabelGlowColor * labelA * uLabelGlow;');
  };
  material.customProgramCacheKey = () => `${prevKey}|label`;
  material.needsUpdate = true;
  return material;
}
