import * as THREE from 'three';

// The face is drawn by the screen's own shader, so eyes, lids, shine, blush and
// mouth stay razor sharp at any zoom and every feature is a live uniform.
// Coordinates are "visor units": the screen is 2 tall, x runs +-aspect.

const FACE_GLSL = /* glsl */ `
varying vec2 vFace;
varying float vRing;
uniform float uAspect;
uniform vec3 uEyeCol, uEyeLowCol, uShineCol, uMouthCol, uBlushCol;
uniform vec4 uEyeL, uEyeR;      // centre xy, radius xy
uniform vec4 uLidL, uLidR;      // lid height (eye units), lid tilt, closed amount, closed curve
uniform vec4 uShine;            // x, y (eye units, mirrored to the face centre), size, low split
uniform vec4 uMouth;            // y, half width, curve, thickness
uniform vec4 uMouth2;           // open, round "O", tongue, _
uniform vec4 uBlush;            // spacing, y, half width, half height
uniform float uBlushStrength;
uniform float uHeart;
uniform float uGlow;
uniform float uPower;            // 0 = screen off (dark glass), 1 = on
uniform vec2 uScan;              // scan line y (visor units), strength
uniform float uGlitch;
uniform float uDots;             // "thinking" dots instead of the mouth
uniform float uTime;

vec3 faceEmit = vec3(0.0);
float hash11(float n) { return fract(sin(n * 127.1) * 43758.5453); }

float sdEllipse(vec2 p, vec2 r) {
  float k0 = length(p / r);
  float k1 = length(p / (r * r));
  return k0 * (k0 - 1.0) / max(k1, 1e-5);
}
float sdHeart(vec2 p) {            // unit heart, point at the bottom (iq)
  p.x = abs(p.x);
  if (p.y + p.x > 1.0) return sqrt(dot(p - vec2(0.25, 0.75), p - vec2(0.25, 0.75))) - sqrt(2.0) / 4.0;
  return sqrt(min(dot(p - vec2(0.0, 1.0), p - vec2(0.0, 1.0)), dot(p - 0.5 * max(p.x + p.y, 0.0), p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
}
// distance to the curve y = y0 + c*(x/w)^2 for |x| <= w (ends capped)
float sdSmile(vec2 p, float y0, float w, float c) {
  float x = clamp(p.x, -w, w);
  float fy = y0 + c * (x / w) * (x / w);
  float slope = 2.0 * c * x / (w * w);
  float d = abs(p.y - fy) / sqrt(1.0 + slope * slope);
  vec2 e = vec2(w, y0 + c);
  float de = min(length(p - e), length(p - vec2(-w, e.y)));
  return abs(p.x) > w ? de : min(d, de);
}

vec4 drawEye(vec2 p, vec4 eye, vec4 lid, float mirror) {
  vec2 r = eye.zw;
  vec2 q = p - eye.xy;
  vec2 qn = q / r;
  float closed = lid.z;
  // squash toward the lower lid while blinking
  float open = max(1.0 - closed, 0.0);
  vec2 rr = vec2(r.x, r.y * max(open, 0.001));
  vec2 qq = vec2(q.x, q.y + r.y * (1.0 - open) * 0.35);
  float dEl = sdEllipse(qq, rr);
  float dHe = sdHeart(vec2(qq.x, qq.y * 1.05 + rr.y * 0.95) / (rr.x * 1.9)) * rr.x * 1.9;
  float d = mix(dEl, dHe, uHeart);
  // lid cut: everything above the lid line disappears
  float lidY = lid.x * r.y - lid.y * q.x * mirror;
  float dLid = qq.y - lidY;
  d = max(d, dLid);
  float aa = fwidth(d) + 1e-5;
  float m = 1.0 - smoothstep(-aa, aa, d);
  // two-tone iris: lighter crescent in the lower half, thin dark rim kept
  float split = uShine.w - 0.32 * qn.x * qn.x;
  float low = smoothstep(split + 0.04, split - 0.04, qn.y / max(open, 0.2));
  low *= smoothstep(-0.02 * r.x, -0.075 * r.x, d);
  vec3 col = mix(uEyeCol, uEyeLowCol, low * (1.0 - uHeart * 0.6));
  col = mix(col, vec3(0.86, 0.32, 0.52), uHeart * 0.85);
  // catch light, mirrored toward the centre of the face
  vec2 sc = vec2(uShine.x * mirror * r.x, uShine.y * r.y * open);
  float sr = uShine.z * r.x * open;
  float ds = length(q - sc) - sr;
  float aas = fwidth(ds) + 1e-5;
  float shine = 1.0 - smoothstep(-aas, aas, ds);
  float halo = (1.0 - smoothstep(0.0, sr * 0.55, ds)) * 0.35;
  col = mix(col, mix(uShineCol, vec3(0.83, 0.78, 0.95), 0.6), halo * step(0.0, ds));
  col = mix(col, uShineCol, shine);
  // closed-eye line (a soft arch) fades in as the lid shuts
  float lineD = sdSmile(q, -0.05 * r.y, r.x * 0.82, -lid.w * r.y) - 0.055 * r.y;
  float aal = fwidth(lineD) + 1e-5;
  float line = (1.0 - smoothstep(-aal, aal, lineD)) * smoothstep(0.8, 0.97, closed);
  col = mix(col, uEyeCol, line);
  m = max(m * smoothstep(0.98, 0.9, closed), line);
  return vec4(col, m);
}
vec3 drawFace(vec3 base) {
  vec2 p = vFace;
  vec3 col = base;
  // glitch: thin horizontal bands slide sideways for a frame or two
  if (uGlitch > 0.001) {
    float band = floor(p.y * 14.0 + floor(uTime * 24.0) * 3.0);
    p.x += (hash11(band) - 0.5) * 0.24 * uGlitch * step(0.6, hash11(band + 17.0));
  }
  // soft vignette toward the rim + shade under the top bezel
  float vig = smoothstep(0.55, 1.0, vRing);
  col *= 1.0 - 0.07 * vig;
  col *= 1.0 - 0.06 * smoothstep(0.55, 1.0, p.y);
  // blush
  for (int i = 0; i < 2; i++) {
    float sx = i == 0 ? -1.0 : 1.0;
    vec2 b = (p - vec2(sx * uBlush.x, uBlush.y)) / uBlush.zw;
    float k = exp(-2.6 * dot(b, b));
    col = mix(col, uBlushCol, k * uBlushStrength);
  }
  // eyes (robot's right eye is on the viewer's left)
  vec4 eR = drawEye(p, uEyeR, uLidR, 1.0);
  col = mix(col, eR.rgb, eR.a);
  vec4 eL = drawEye(p, uEyeL, uLidL, -1.0);
  col = mix(col, eL.rgb, eL.a);
  // mouth: smile curve, can open into a D shape or round into an "O"
  float w = uMouth.y, c = uMouth.z, th = uMouth.w;
  float open = uMouth2.x, oh = uMouth2.y;
  float yTop = uMouth.x + c;
  float dLine = sdSmile(p, uMouth.x, w, c) - th * 0.5;
  // open: region between the chord and a deeper curve
  float depth = c + open * 0.32;
  float xx = clamp(p.x / w, -1.0, 1.0);
  float bottom = yTop - depth * (1.0 - xx * xx);
  float inside = max(max(p.y - yTop, bottom - p.y), abs(p.x) - w);
  float dOpen = min(dLine, inside);
  float dMouth = mix(dLine, dOpen, step(0.001, open));
  vec2 oq = p - vec2(0.0, uMouth.x + c * 0.4);
  float dO = sdEllipse(oq, vec2(0.11 + 0.05 * open, 0.13 + 0.06 * open));
  dMouth = mix(dMouth, dO, oh);
  float aam = fwidth(dMouth) + 1e-5;
  float mm = 1.0 - smoothstep(-aam, aam, dMouth);
  vec3 mcol = uMouthCol;
  // tongue in the lower part of an open mouth
  float tongue = (1.0 - smoothstep(-aam, aam, length((p - vec2(0.0, bottom + 0.02)) / vec2(w * 0.55, 0.07)) - 1.0)) * step(0.001, open) * uMouth2.z;
  mcol = mix(mcol, vec3(0.93, 0.52, 0.6), tongue * (1.0 - smoothstep(-aam, aam, inside)) * (1.0 - oh));
  col = mix(col, mcol, mm * (1.0 - uDots));
  // thinking: three bouncing dots where the mouth was
  if (uDots > 0.001) {
    float dd = 1e3;
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float bounce = 0.055 * max(0.0, sin(uTime * 7.0 - fi * 0.9));
      dd = min(dd, length(p - vec2((fi - 1.0) * 0.17, uMouth.x + 0.07 + bounce)) - 0.042);
    }
    float aad = fwidth(dd) + 1e-5;
    col = mix(col, uMouthCol, (1.0 - smoothstep(-aad, aad, dd)) * uDots);
  }
  // power: an unlit screen is dark smoked glass
  col = mix(vec3(0.07, 0.055, 0.095), col, uPower);
  // scan line sweeping the visor, with a soft glow trail
  if (uScan.y > 0.001) {
    float dy = p.y - uScan.x;
    float line = exp(-dy * dy / 0.0005);
    float trail = dy > 0.0 ? exp(-dy / 0.2) : 0.0;
    vec3 sc = vec3(0.78, 0.68, 1.0);
    col = mix(col, sc, clamp(line, 0.0, 1.0) * uScan.y);
    col += sc * trail * 0.18 * uScan.y;
    faceEmit += sc * (line * 1.4 + trail * 0.25) * uScan.y;
  }
  // thin dark gap where the screen meets the bezel
  col *= 1.0 - 0.75 * smoothstep(0.972, 0.996, vRing);
  return col;
}
`;

export const EXPRESSIONS = {
  happy: {},
  blink: { closedL: 1, closedR: 1 },
  wink: { closedL: 1, closedCurve: 0.55, mouthCurve: 0.17 },
  surprised: { eyeScale: 1.14, mouthRound: 1, mouthOpen: 0.25, blush: 0.5 },
  sleepy: { lid: 0.12, mouthCurve: 0.04, mouthWidth: 0.16, blush: 0.4 },
  love: { heart: 1, mouthOpen: 0.55, tongue: 1, blush: 1 },
  sad: { lid: 0.62, lidTilt: -0.55, mouthCurve: -0.1, mouthWidth: 0.2, eyeY: -0.03 },
  angry: { lid: 0.42, lidTilt: 0.75, mouthCurve: -0.08, mouthWidth: 0.2, blush: 0.15 },
  talk: { talk: 1 },
  laugh: { closedL: 1, closedR: 1, closedCurve: 0.6, mouthOpen: 0.75, tongue: 1, blush: 1 },
};

const NEUTRAL = {
  closedL: 0, closedR: 0, closedCurve: 0.45, eyeScale: 1, lid: 1.4, lidTilt: 0,
  heart: 0, mouthOpen: 0, mouthRound: 0, tongue: 0, blush: null, mouthCurve: null,
  mouthWidth: null, eyeY: 0, talk: 0,
};

export function createFace(P, layout) {
  const C = P.colors;
  const uniforms = {
    uAspect: { value: layout.aspect },
    uEyeCol: { value: new THREE.Color(C.eye) },
    uEyeLowCol: { value: new THREE.Color(C.eyeLow) },
    uShineCol: { value: new THREE.Color(C.shine) },
    uMouthCol: { value: new THREE.Color(C.mouth) },
    uBlushCol: { value: new THREE.Color(C.blush) },
    uEyeL: { value: new THREE.Vector4() },
    uEyeR: { value: new THREE.Vector4() },
    uLidL: { value: new THREE.Vector4(1.4, 0, 0, 0.45) },
    uLidR: { value: new THREE.Vector4(1.4, 0, 0, 0.45) },
    uShine: { value: new THREE.Vector4() },
    uMouth: { value: new THREE.Vector4() },
    uMouth2: { value: new THREE.Vector4() },
    uBlush: { value: new THREE.Vector4() },
    uBlushStrength: { value: 0 },
    uHeart: { value: 0 },
    uGlow: { value: 0 },
    uPower: { value: 1 },
    uScan: { value: new THREE.Vector2(-3, 0) },
    uGlitch: { value: 0 },
    uDots: { value: 0 },
    uTime: { value: 0 },
  };

  const material = new THREE.MeshPhysicalMaterial({
    name: 'FaceScreen',
    color: C.screen,
    roughness: P.finish.screenRoughness,
    clearcoat: 1,
    clearcoatRoughness: 0.03,
    emissive: new THREE.Color('#ffffff'),
    emissiveIntensity: P.finish.screenGlow,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 faceCoord;\nvarying vec2 vFace;\nvarying float vRing;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFace = faceCoord.xy;\nvRing = faceCoord.z;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FACE_GLSL}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = drawFace(diffuseColor.rgb);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance = totalEmissiveRadiance * diffuseColor.rgb + faceEmit;');
  };
  material.customProgramCacheKey = () => 'robot-face-v2';

  // animated state (smoothly chases its targets)
  const state = { ...NEUTRAL, blush: P.face.blushStrength, mouthCurve: P.face.mouthCurve, mouthWidth: P.face.mouthWidth };
  const target = { ...state };
  let blinkT = 2 + Math.random() * 2, blinkPhase = -1, talkT = 0;
  const look = new THREE.Vector2(), pointerLook = new THREE.Vector2(), lookGoal = new THREE.Vector2();

  const face = {
    material,
    uniforms,
    expression: P.face.expression,
    // driven every frame by the robot runtime (animations, voice)
    fx: { power: 1, scanY: -3, scanA: 0, glitch: 0, dots: 0, speak: 0, round: 0, blink: 0 },
    setExpression(name) {
      face.expression = name;
      const e = EXPRESSIONS[name] || {};
      Object.assign(target, NEUTRAL, {
        blush: P.face.blushStrength, mouthCurve: P.face.mouthCurve, mouthWidth: P.face.mouthWidth,
      }, e);
      if (e.blush != null) target.blush = e.blush * P.face.blushStrength / 0.75;
    },
    // gaze from outside (pointer follow); the panel's lookX/lookY add on top
    lookAt(x, y) { pointerLook.set(x, y); },
    applyColors(P) {
      const C = P.colors;
      uniforms.uEyeCol.value.set(C.eye);
      uniforms.uEyeLowCol.value.set(C.eyeLow);
      uniforms.uShineCol.value.set(C.shine);
      uniforms.uMouthCol.value.set(C.mouth);
      uniforms.uBlushCol.value.set(C.blush);
      material.color.set(C.screen);
      material.roughness = P.finish.screenRoughness;
      material.emissiveIntensity = P.finish.screenGlow;
    },
    update(dt, t) {
      const F = P.face;
      const k = 1 - Math.exp(-dt * 14);
      for (const key of Object.keys(target)) {
        if (typeof target[key] === 'number') state[key] += (target[key] - state[key]) * k;
      }
      const fx = face.fx;
      uniforms.uTime.value += dt;
      uniforms.uPower.value = fx.power;
      uniforms.uScan.value.set(fx.scanY, fx.scanA);
      uniforms.uGlitch.value = fx.glitch;
      uniforms.uDots.value = 0; // no 'thinking' dots: KOORO keeps its normal mouth and uses a thinking pose instead
      // blinking
      let blink = Math.max(F.blink, fx.blink);
      if (F.autoBlink && face.expression !== 'blink') {
        blinkT -= dt;
        if (blinkT <= 0 && blinkPhase < 0) { blinkPhase = 0; blinkT = 2.2 + Math.random() * 3.2; }
        if (blinkPhase >= 0) {
          blinkPhase += dt / 0.16;
          blink = Math.max(blink, Math.sin(Math.min(blinkPhase, 1) * Math.PI));
          if (blinkPhase >= 1) blinkPhase = -1;
        }
      }
      lookGoal.set(
        THREE.MathUtils.clamp(F.lookX + pointerLook.x, -1, 1),
        THREE.MathUtils.clamp(F.lookY + pointerLook.y, -1, 1),
      );
      look.lerp(lookGoal, 1 - Math.exp(-dt * 8));
      // talking mouth
      let mouthOpen = state.mouthOpen + F.mouthOpen + fx.speak * 0.85;
      if (state.talk > 0.01) {
        talkT += dt;
        mouthOpen += state.talk * (0.25 + 0.25 * Math.sin(talkT * 17) * Math.sin(talkT * 5.3 + 1.0)) ;
      }
      const s = state.eyeScale;
      const lx = look.x * 0.13, ly = look.y * 0.09;
      const ey = F.eyeY + state.eyeY + ly;
      uniforms.uEyeL.value.set(F.eyeSpacing + lx, ey, F.eyeWidth * s, F.eyeHeight * s);
      uniforms.uEyeR.value.set(-F.eyeSpacing + lx, ey, F.eyeWidth * s, F.eyeHeight * s);
      const cl = Math.max(state.closedL, blink), cr = Math.max(state.closedR, blink);
      uniforms.uLidL.value.set(state.lid, state.lidTilt, cl, state.closedCurve);
      uniforms.uLidR.value.set(state.lid, state.lidTilt, cr, state.closedCurve);
      uniforms.uShine.value.set(F.shineX, F.shineY, F.shineSize, F.eyeLowSplit);
      uniforms.uMouth.value.set(F.mouthY + ly * 0.5, state.mouthWidth, state.mouthCurve, F.mouthThickness);
      uniforms.uMouth2.value.set(Math.max(mouthOpen, 0), Math.min(1, state.mouthRound + fx.round), state.tongue, 0);
      uniforms.uBlush.value.set(F.blushSpacing, F.blushY, F.blushWidth, F.blushHeight);
      uniforms.uBlushStrength.value = state.blush;
      uniforms.uHeart.value = state.heart;
    },
  };
  face.setExpression(P.face.expression);
  Object.assign(state, target);
  face.update(0, 0);
  return face;
}
