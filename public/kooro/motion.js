import * as THREE from 'three';

// Procedural animation clips. Each clip maps time -> joint offsets (radians,
// added on top of rest + editor pose), plus optional extras:
//   _pelvis [x,y,z]  body translation     grip [left, right]  finger curl
//   expr             face expression       glow  0..1 chest/ear light
// Signs (rest pose, robot faces +Z): arm out sideways = +Z on .L, -Z on .R;
// hanging arm/leg forward = -X; a raised arm swings forward with +Y on .R and
// -Y on .L; head down = +X on neck; head turns to its left = +Y.
// The helmet is huge, so raised arms stay below ~100 degrees to clear it.

const S = Math.sin, C = Math.cos, PI = Math.PI;
// Collision-checked arm poses (searched against src/robot/collide.js):
// the helmet is huge, so the highest clear hand sits beside the lower helmet.
const ARM_UP = { sx: -1.05, sy: 0.03, sz: 1.13, ex: -0.56, ez: 0.31 }; // hand high + outside the ear pod
const WAVE = { sx: -0.53, sy: 0.0, sz: 1.1, ex: -0.55, ez: 0.44 };
const armUp = (side, k = 1, pump = 0) => {
  const s = side === 'L' ? 1 : -1, A = ARM_UP;
  return {
    [`shoulder.${side}`]: [A.sx * k, -s * A.sy * k, s * (A.sz * k - 0.05 * pump)],
    [`elbow.${side}`]: [A.ex * k, 0, s * (A.ez * k + 0.1 * pump)],
  };
};
const smooth = (x) => x * x * (3 - 2 * x);
const clamp01 = (x) => Math.min(Math.max(x, 0), 1);

export const CLIPS = {
  none: () => ({}),

  idle: (t) => ({
    spine: [0.018 * S(t * 1.7), 0.035 * S(t * 0.6), 0.014 * S(t * 0.9)],
    neck: [0.035 * S(t * 1.7 + 0.7), 0.09 * S(t * 0.45), 0.045 * S(t * 0.8)],
    'shoulder.L': [0.05 * S(t * 1.7), 0, 0.04 + 0.035 * S(t * 1.7)],
    'shoulder.R': [0.05 * S(t * 1.7 + 0.5), 0, -0.04 - 0.035 * S(t * 1.7 + 0.5)],
    'elbow.L': [-0.04, 0, 0.03 * S(t * 1.2)],
    'elbow.R': [-0.04, 0, -0.03 * S(t * 1.2 + 1)],
    'wrist.L': [0, 0.12 * S(t * 0.9), 0],
    'wrist.R': [0, -0.12 * S(t * 0.9 + 1), 0],
    _pelvis: [0, 0.004 * S(t * 3.4), 0],
    grip: [0.1 * S(t * 0.7), 0.1 * S(t * 0.7 + 2)],
    expr: 'happy',
  }),

  wave: (t) => {
    const w = S(t * 8.5);
    return {
      spine: [0, -0.06, 0.04],
      neck: [0.03, -0.14, -0.08 - 0.03 * S(t * 2.1)],
      'shoulder.R': [WAVE.sx, -WAVE.sy, -WAVE.sz],
      'elbow.R': [WAVE.ex, 0, -WAVE.ez - 0.12 - 0.12 * w],
      'wrist.R': [0, 0.5 * w, 0.18 * w],
      'shoulder.L': [0.05, 0, 0.1],
      'elbow.L': [-0.1, 0, 0.05],
      _pelvis: [0, 0.006 * Math.abs(S(t * 4.25)), 0],
      grip: [0.1, -0.55],
      expr: 'happy',
    };
  },

  walk: (t) => {
    const p = t * 6.4;
    const sw = S(p), lift = Math.abs(C(p));
    return {
      'hip.L': [-0.28 * sw, 0, 0.03],
      'hip.R': [0.28 * sw, 0, -0.03],
      'knee.L': [0.28 * sw + 0.08 * clamp01(sw), 0, -0.03],
      'knee.R': [-0.28 * sw + 0.08 * clamp01(-sw), 0, 0.03],
      'shoulder.L': [0.38 * sw, 0, 0.1],
      'shoulder.R': [-0.38 * sw, 0, -0.1],
      'elbow.L': [-0.12 - 0.12 * sw, 0, 0],
      'elbow.R': [-0.12 + 0.12 * sw, 0, 0],
      spine: [0.05, 0.09 * sw, 0.045 * sw],
      neck: [-0.03, -0.07 * sw, -0.04 * sw],
      _pelvis: [0, 0.02 * lift - 0.006, 0],
      grip: [0.15, 0.15],
      expr: 'happy',
    };
  },

  dance: (t) => {
    const b = t * 7.4;
    const half = S(b * 0.5);
    return {
      spine: [0.02 * S(b), 0.28 * half, 0.05 * half],
      neck: [0.09 * S(b), 0.22 * S(b * 0.5 + 1), -0.16 * half],
      'shoulder.L': [-0.3 - 0.25 * S(b), 0, 0.68 + 0.12 * half],
      'shoulder.R': [-0.3 - 0.25 * S(b + PI), 0, -0.68 + 0.12 * half],
      'elbow.L': [-0.3, 0, 0.35 + 0.3 * S(b)],
      'elbow.R': [-0.3, 0, -0.35 - 0.3 * S(b)],
      'wrist.L': [0, 0.6 * S(b * 2), 0],
      'wrist.R': [0, -0.6 * S(b * 2), 0],
      'hip.L': [-0.08 * S(b), 0, 0.04 * half],
      'hip.R': [0.08 * S(b), 0, 0.04 * half],
      'knee.L': [0.08 * S(b), 0, -0.04 * half],
      'knee.R': [-0.08 * S(b), 0, -0.04 * half],
      _pelvis: [0.025 * half, 0.02 * Math.abs(S(b)), 0],
      grip: [-0.4, -0.4],
      expr: 'love',
      glow: 0.5 + 0.5 * S(b * 2),
    };
  },

  jump: (t) => {
    const T = 1.7, u = (t % T) / T;
    let y = 0, crouch = 0;
    if (u < 0.28) crouch = smooth(u / 0.28);
    else if (u < 0.74) {
      const a = (u - 0.28) / 0.46;
      y = 0.4 * 4 * a * (1 - a);
      crouch = Math.max(0, 1 - a * 5);
    } else if (u < 0.92) crouch = S(((u - 0.74) / 0.18) * PI) * 0.7;
    const air = y / 0.4;
    return {
      spine: [0.12 * crouch - 0.04 * air, 0, 0],
      neck: [0.1 * crouch - 0.16 * air, 0, 0],
      ...armUp('L', air),
      ...armUp('R', air),
      'hip.L': [-0.08 * air, 0, 0.07 * air],
      'hip.R': [-0.08 * air, 0, -0.07 * air],
      'knee.L': [0.1 * air, 0, -0.04 * air],
      'knee.R': [0.1 * air, 0, 0.04 * air],
      _pelvis: [0, y - 0.012 * crouch, 0],
      grip: [-0.5 * air, -0.5 * air],
      expr: air > 0.25 ? 'laugh' : 'happy',
    };
  },

  nod: (t) => ({ neck: [0.22 * S(t * 6) + 0.05, 0, 0], spine: [0.03 * S(t * 6), 0, 0], expr: 'happy' }),
  shake: (t) => ({ neck: [0.04, 0.42 * S(t * 7), 0], spine: [0, 0.06 * S(t * 7), 0], expr: 'sad' }),

  look: (t) => ({
    neck: [0.08 * S(t * 1.1), 0.6 * S(t * 0.7), 0.1 * S(t * 0.7)],
    spine: [0, 0.12 * S(t * 0.7), 0],
    expr: 'happy',
    gaze: [S(t * 0.7) * 0.9, 0.3 * S(t * 1.1)],
  }),

  think: (t) => ({
    neck: [-0.08, 0.18, 0.2 + 0.04 * S(t * 1.3)],
    spine: [0, 0.08, 0.03],
    'shoulder.R': [-1.09, 0, 0.23],
    'elbow.R': [-0.67, 0, 0.74],
    'wrist.R': [0.2, 0, 0],
    'shoulder.L': [0.08, 0, 0.18],
    _pelvis: [0, 0.003 * S(t * 2), 0],
    grip: [0.2, 0.75],
    expr: 'sleepy',
    gaze: [0.6, 0.8],
  }),

  celebrate: (t) => {
    const b = t * 9;
    return {
      ...armUp('L', 1, 0.5 + 0.5 * S(b)),
      ...armUp('R', 1, 0.5 + 0.5 * S(b + PI)),
      neck: [-0.1, 0.12 * S(b * 0.5), 0.04 * S(b * 0.5)],
      spine: [-0.03, 0, 0.025 * S(b * 0.5)],
      _pelvis: [0, 0.03 * Math.abs(S(b)), 0],
      grip: [-0.6, -0.6],
      expr: 'laugh',
      glow: 1,
    };
  },

  // ---- getting around + free-will moods ---------------------------------
  run: (t) => {
    const p = t * 10.5, sw = S(p);
    return {
      'hip.L': [-0.3 * sw, 0, 0.03],
      'hip.R': [0.3 * sw, 0, -0.03],
      'knee.L': [0.3 * sw + 0.1 * clamp01(sw), 0, -0.03],
      'knee.R': [-0.3 * sw + 0.1 * clamp01(-sw), 0, 0.03],
      'shoulder.L': [0.55 * sw, 0, 0.16],
      'shoulder.R': [-0.55 * sw, 0, -0.16],
      'elbow.L': [-0.45 - 0.15 * sw, 0, 0],
      'elbow.R': [-0.45 + 0.15 * sw, 0, 0],
      spine: [0.08, 0.1 * sw, 0],
      neck: [-0.06, -0.08 * sw, 0],
      _pelvis: [0, 0.04 * Math.abs(C(p)), 0],
      grip: [0.5, 0.5],
      expr: 'happy',
    };
  },

  // bunny hops, the way kids bounce toward something they love
  hop: (t) => {
    const u = (t % 0.62) / 0.62;
    const air = S(PI * u);
    const squash = Math.max(0, 1 - Math.min(u, 1 - u) * 9);
    return {
      ...armUp('L', 0.45 + 0.4 * air),
      ...armUp('R', 0.45 + 0.4 * air),
      'hip.L': [-0.06 * air, 0, 0.05 * air],
      'hip.R': [-0.06 * air, 0, -0.05 * air],
      'knee.L': [0.07 * air, 0, 0],
      'knee.R': [0.07 * air, 0, 0],
      spine: [0.07 * squash - 0.03 * air, 0, 0],
      neck: [-0.08 * air, 0, 0],
      _pelvis: [0, 0.14 * air - 0.01 * squash, 0],
      grip: [-0.5, -0.5],
      expr: 'laugh',
    };
  },

  // jumping up and down with joy, arms pumping
  excited: (t) => {
    const b = t * 15;
    const air = Math.abs(S(b * 0.5));
    return {
      ...armUp('L', 0.85, 0.5 + 0.5 * S(b)),
      ...armUp('R', 0.85, 0.5 + 0.5 * S(b + PI)),
      spine: [0.02, 0.14 * S(t * 4.5), 0.03 * S(t * 4.5)],
      neck: [-0.08 + 0.05 * S(b), 0.15 * S(t * 4.5 + 1), 0.06 * S(t * 3)],
      'hip.L': [-0.05 * air, 0, 0.04 * air],
      'hip.R': [-0.05 * air, 0, -0.04 * air],
      _pelvis: [0, 0.075 * air, 0],
      grip: [-0.6, -0.6],
      expr: 'laugh',
      glow: 0.8,
    };
  },

  // leaning in from just outside the frame (named for the screen side it peeks from)
  peekFromRight: (t) => ({
    pelvis: [0, 0, 0.1],
    spine: [0.04, -0.1, 0.17],
    neck: [0, -0.18 + 0.06 * S(t * 2.2), 0.24 + 0.05 * S(t * 3.1)],
    'shoulder.R': [-0.5, 0.2, -0.55],
    'elbow.R': [-0.4, 0, -0.3],
    'shoulder.L': [0.05, 0, 0.08],
    _pelvis: [0, 0.022, 0],
    grip: [0.1, -0.2],
    expr: 'happy',
  }),
  peekFromLeft: (t) => ({
    pelvis: [0, 0, -0.1],
    spine: [0.04, 0.1, -0.17],
    neck: [0, 0.18 + 0.06 * S(t * 2.2), -0.24 - 0.05 * S(t * 3.1)],
    'shoulder.L': [-0.5, -0.2, 0.55],
    'elbow.L': [-0.4, 0, 0.3],
    'shoulder.R': [0.05, 0, -0.08],
    _pelvis: [0, 0.022, 0],
    grip: [-0.2, 0.1],
    expr: 'happy',
  }),

  curious: (t) => {
    const tilt = S(t * 1.9);
    return {
      spine: [0.07, 0.05 * tilt, 0],
      neck: [-0.04, 0.12 * tilt, 0.22 * tilt],
      'shoulder.R': [-0.55, 0, 0.12],
      'elbow.R': [-0.5, 0, 0.4],
      _pelvis: [0, 0.004 * S(t * 2), 0],
      grip: [0.2, 0.5],
      expr: 'surprised',
      gaze: [0.2 * tilt, 0.1],
    };
  },

  stretch: Object.assign((t) => {
    const k = (a, b) => clamp01((t - a) / (b - a));
    const up = smooth(k(0.2, 1.1)) * (1 - smooth(k(2.4, 3.2)));
    return {
      'shoulder.L': [-1.15 * up, 0, 0.32 * up],
      'shoulder.R': [-1.15 * up, 0, -0.32 * up],
      'elbow.L': [-0.25 * up, 0, 0.1 * up],
      'elbow.R': [-0.25 * up, 0, -0.1 * up],
      spine: [-0.05 * up, 0, 0],
      neck: [-0.16 * up, 0, 0.05 * up],
      _pelvis: [0, 0.01 * up, 0],
      grip: [-0.6 * up, -0.6 * up],
      blink: up > 0.6 ? 1 : 0,
      expr: up > 0.5 ? 'laugh' : 'happy',
    };
  }, { duration: 3.4 }),

  spin: Object.assign((t) => {
    const u = clamp01(t / 1.3);
    const turn = smooth(u) * PI * 2;
    return {
      pelvis: [0, turn, 0],
      'shoulder.L': [0, 0, 0.62 * S(PI * u)],
      'shoulder.R': [0, 0, -0.62 * S(PI * u)],
      _pelvis: [0, 0.05 * S(PI * u), 0],
      grip: [-0.5, -0.5],
      expr: 'laugh',
    };
  }, { duration: 1.6 }),

  doze: (t) => {
    const breath = S(t * 1.3);
    const bob = Math.max(0, S(t * 0.37)) ** 6; // every so often the head nods off a little more
    return {
      neck: [0.24 + 0.04 * breath + 0.08 * bob, 0.05, 0.06],
      spine: [0.05 + 0.015 * breath, 0, 0],
      'shoulder.L': [0.06, 0, 0.02],
      'shoulder.R': [0.06, 0, -0.02],
      _pelvis: [0, -0.004 + 0.003 * breath, 0],
      grip: [0.4, 0.4],
      blink: 1,
      glow: 0.12 + 0.12 * breath,
      expr: 'sleepy',
    };
  },

  // turned away, head down, arms behind its back, sneaking a look now and then
  sulk: (t) => {
    const peek = Math.max(0, S(t * 0.9)) ** 8;
    return {
      pelvis: [0, 0.85, 0],
      spine: [0.05, 0.1, 0],
      neck: [0.16 - 0.1 * peek, 0.25 - 0.55 * peek, 0.05],
      'shoulder.L': [0.16, 0, 0.05],
      'shoulder.R': [0.16, 0, -0.05],
      'elbow.L': [-0.08, 0, 0],
      'elbow.R': [-0.08, 0, 0],
      _pelvis: [0, 0.003 * S(t * 1.6), 0],
      grip: [0.6, 0.6],
      expr: 'angry',
      gaze: [-0.6 + 0.9 * peek, -0.3],
    };
  },

  // ---- futuristic -------------------------------------------------------
  // power-on: dark visor, chest flickers, scan line wakes the screen, eyes open
  boot: Object.assign((t) => {
    const k = (a, b) => clamp01((t - a) / (b - a));
    const wake = smooth(k(2.4, 3.3));
    const ramp = smooth(k(1.35, 2.5));
    const flicker = t > 1.35 && t < 2.5 ? 0.7 + 0.3 * S(t * 63) * S(t * 17) : 1;
    const look = t > 3.3 ? S((t - 3.3) * 2.6) * (1 - k(4.6, 5.4)) : 0;
    return {
      neck: [0.34 * (1 - wake), 0.5 * look, -0.06 * (1 - wake)],
      spine: [0.14 * (1 - wake), 0.06 * look, 0],
      'shoulder.L': [0.1 * (1 - wake), 0, 0.02 * (1 - wake)],
      'shoulder.R': [0.1 * (1 - wake), 0, -0.02 * (1 - wake)],
      'elbow.L': [0, 0, -0.04 * (1 - wake)],
      'elbow.R': [0, 0, 0.04 * (1 - wake)],
      _pelvis: [0, -0.008 * (1 - wake), 0],
      grip: [0.5 * (1 - wake), 0.5 * (1 - wake)],
      power: t < 1.35 ? 0 : ramp * flicker,
      scanY: 1.15 - 2.4 * ramp,
      scanA: t > 1.3 && t < 2.6 ? 1 - k(2.45, 2.6) : 0,
      glitch: t > 1.7 && t < 2.6 ? 0.7 * Math.max(0, S(t * 31)) : 0,
      blink: 1 - smooth(k(2.55, 2.95)),
      glow: t < 1.35 ? Math.max(0, S(t * 14)) * k(0.35, 0.9) : 0.6 * (1 - k(3.2, 4.2)),
      gaze: [look * 0.9, 0.1],
      expr: 'happy',
    };
  }, { duration: 5.6 }),

  // jet boots: lift off and hover with thrusters and a light pool below
  hover: (t) => {
    const bob = S(t * 2.1);
    return {
      _pelvis: [0.02 * S(t * 0.9), 0.15 + 0.022 * bob, 0.015 * S(t * 0.7)],
      spine: [0.06 + 0.02 * bob, 0.08 * S(t * 0.6), 0.04 * S(t * 0.9)],
      neck: [-0.06, 0.2 * S(t * 0.5), -0.05 * S(t * 0.9)],
      'shoulder.L': [-0.12, 0, 0.42 + 0.05 * bob],
      'shoulder.R': [-0.12, 0, -0.42 - 0.05 * bob],
      'elbow.L': [0, 0, 0.22],
      'elbow.R': [0, 0, -0.22],
      'hip.L': [0.05 + 0.04 * S(t * 1.3), 0, 0.05],
      'hip.R': [0.03 + 0.04 * S(t * 1.3 + 1), 0, -0.05],
      'knee.L': [-0.08, 0, 0],
      'knee.R': [-0.06, 0, 0],
      grip: [-0.3, -0.3],
      thrust: 1,
      gaze: [0.5 * S(t * 0.5), 0.15],
      expr: 'happy',
      glow: 0.35,
    };
  },

  // holographic body scan: a ring of light sweeps up and down
  scan: (t) => {
    const T = 3.4, u = (t % T) / T;
    const up = u < 0.5 ? smooth(u * 2) : smooth((1 - u) * 2);
    const ringY = 0.02 + 1.68 * up;
    const vy = (ringY - 1.055) / 0.288;
    return {
      ringY,
      ringA: 1,
      scanY: vy,
      scanA: Math.abs(vy) < 1.15 ? 1 : 0,
      neck: [0.16 - 0.34 * up, 0, 0],
      'shoulder.L': [0, 0, 0.28],
      'shoulder.R': [0, 0, -0.28],
      grip: [-0.45, -0.45],
      blink: Math.exp(-(((ringY - 1.04) / 0.07) ** 2)),
      glow: 0.3 + 0.5 * up,
      expr: 'happy',
    };
  },

  // parts fly in from all around, lock together, then the visor powers on
  assemble: Object.assign((t) => {
    const k = (a, b) => clamp01((t - a) / (b - a));
    return {
      assemble: clamp01(t / 2.7),
      power: smooth(k(2.75, 3.25)) * (t < 3.25 ? 0.75 + 0.25 * S(t * 70) : 1),
      scanY: 1.15 - 2.4 * smooth(k(2.7, 3.3)),
      scanA: t > 2.65 && t < 3.4 ? 1 : 0,
      glitch: t > 2.8 && t < 3.3 ? 0.5 : 0,
      blink: 1 - smooth(k(3.2, 3.5)),
      glow: Math.max(0, S(t * 9)) * 0.6 * (1 - k(3, 3.6)),
      neck: [0.1 * (1 - k(3.2, 3.8)), 0, 0],
      expr: 'happy',
    };
  }, { duration: 4.4 }),
};

export const CLIP_NAMES = Object.keys(CLIPS);

// values clips can drive besides joints, with their resting defaults
export const FX_DEFAULTS = {
  power: 1, scanY: -3, scanA: 0, glitch: 0, blink: 0, thrust: 0, ringY: 0, ringA: 0, assemble: 1, glow: 0,
};

export function createMotion(ctx) {
  const joints = ctx.rig.joints;
  const pelvis = joints.pelvis;
  pelvis.userData.restPos = pelvis.position.clone();
  const tmpV = new THREE.Vector3();

  const m = {
    current: 'idle',
    previous: null,
    fade: 1,
    time: 0,
    prevTime: 0,
    speed: 1,
    playing: true,
    grip: [0, 0],
    gaze: null,
    glow: 0,
    expr: null,
    fx: { ...FX_DEFAULTS },
    onFinish: null,
    play(name) {
      if (!CLIPS[name] || name === m.current) return;
      m.previous = m.current;
      m.prevTime = m.time;
      m.current = name;
      m.time = 0;
      m.fade = 0;
    },
    update(dt) {
      if (!m.playing) dt = 0;
      m.time += dt * m.speed;
      m.prevTime += dt * m.speed;
      // one-shot clips (boot, assemble) hand back to idle when done
      const dur = CLIPS[m.current].duration;
      if (dur && m.time >= dur) {
        const done = m.current;
        m.play('idle');
        m.onFinish?.(done);
      }
      m.fade = Math.min(1, m.fade + dt / 0.4);
      const w = smooth(m.fade);
      const a = CLIPS[m.current](m.time) || {};
      const b = m.previous && w < 1 ? CLIPS[m.previous](m.prevTime) || {} : {};
      for (const j of Object.values(joints)) j.userData.anim?.set(0, 0, 0);
      tmpV.set(0, 0, 0);
      let grip = [0, 0], gaze = null;
      for (const key of Object.keys(FX_DEFAULTS)) m.fx[key] = 0;
      const add = (pose, wt) => {
        for (const key of Object.keys(FX_DEFAULTS)) m.fx[key] += (pose[key] ?? FX_DEFAULTS[key]) * wt;
        if (wt <= 0) return;
        for (const [k, v] of Object.entries(pose)) {
          if (k === '_pelvis') tmpV.x += v[0] * wt, tmpV.y += v[1] * wt, tmpV.z += v[2] * wt;
          else if (k === 'grip') grip = [grip[0] + v[0] * wt, grip[1] + v[1] * wt];
          else if (k === 'gaze') gaze = gaze ? [gaze[0] + v[0] * wt, gaze[1] + v[1] * wt] : [v[0] * wt, v[1] * wt];
          else if (joints[k]?.userData.anim) joints[k].userData.anim.x += v[0] * wt, joints[k].userData.anim.y += v[1] * wt, joints[k].userData.anim.z += v[2] * wt;
        }
      };
      add(b, 1 - w);
      add(a, w);
      const glow = m.fx.glow;
      pelvis.position.copy(pelvis.userData.restPos).add(tmpV);
      m.grip = grip;
      m.gaze = gaze;
      m.glow = glow;
      m.expr = (w > 0.5 ? a.expr : b.expr) || a.expr || null;
    },
  };
  return m;
}
