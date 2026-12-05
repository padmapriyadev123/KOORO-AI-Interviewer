// Every value here can be changed live from the editor panel.
// Lengths are in scene units: the whole robot stands about 1.6 tall.
// Face values are in "visor units": the visor screen is 2 tall, centre = 0.

export const DEFAULTS = {
  colors: {
    shell: '#f3f2f6',
    accent: '#7c4dff',
    metal: '#cfcfd6',
    screen: '#d6d8e0',
    eye: '#22152d',
    eyeLow: '#6a3dff',
    shine: '#ffffff',
    mouth: '#2d1d3b',
    blush: '#f7bdae',
    seam: '#bdb8c6',
    button: '#dcdde8',
  },
  finish: {
    shellRoughness: 0.4,
    shellClearcoat: 0.35,
    accentRoughness: 0.34,
    metalRoughness: 0.34,
    screenRoughness: 0.06,
    screenGlow: 0.04,
    lightGlow: 1,
  },
  motion: {
    clip: 'idle',
    speed: 1,
    playing: true,
    autoFace: true, // let the animation pick the facial expression
  },
  head: {
    width: 0.56, // half width of the helmet shell (fitted to the reference outline)
    depth: 0.5, // half depth
    top: 0.542, // centre to crown
    bottom: 0.392, // centre to chin
    roundTop: 2.14, // superellipse exponents: 2 = sphere, higher = boxier
    roundBottom: 2.44,
    roundSide: 2.1,
    centerY: 1.06,
    seamWidth: 0.0042,
    seamCrown: 0.255, // seam half spacing over the crown
    seamFront: 0.19, // seam half spacing where they meet the visor
  },
  visor: {
    width: 0.402, // half width of the screen
    height: 0.288, // half height of the screen
    roundness: 3.3,
    offsetY: -0.005, // from the helmet centre
    bezelWidth: 0.036,
    bezelRaise: 0.017,
  },
  ears: {
    radius: 0.165,
    depth: 0.046,
    capRadius: 0.118,
    capDepth: 0.032,
    offsetY: -0.005,
  },
  label: {
    text: 'KOORO', // engraved under the chest button
    y: 0.336,
    size: 0.029, // letter height
    color: '#7c4dff',
    strength: 0.55,
  },
  arms: {
    shellLength: 0.262,
    shellRadius: 0.138,
    strutRadius: 0.026,
    ballRadius: 0.056,
  },
  hands: {
    grip: 0, // 0 = relaxed claw, 1 = closed fist, negative = spread open
    fingerRadius: 0.0185,
    fingerLength: 0.04,
  },
  legs: {
    bootRadius: 0.136,
    bootHeight: 0.285,
    bootDepth: 1.18,
    toeCap: 0.08,
  },
  face: {
    eyeSpacing: 0.745, // centre to each eye
    eyeY: -0.067,
    eyeWidth: 0.229,
    eyeHeight: 0.291,
    eyeLowSplit: -0.08, // where the lighter lower iris starts (eye units)
    shineX: 0.37,
    shineY: 0.54,
    shineSize: 0.26,
    mouthWidth: 0.25,
    mouthCurve: 0.13,
    mouthThickness: 0.061,
    mouthY: -0.424,
    mouthOpen: 0,
    blushSpacing: 0.976,
    blushY: -0.435,
    blushWidth: 0.36,
    blushHeight: 0.3,
    blushStrength: 0.75,
    lookX: 0,
    lookY: 0,
    blink: 0,
    expression: 'happy',
    autoBlink: true,
    followPointer: true,
  },
};

export const META = {
  'head.roundTop': [2, 4, 0.01],
  'head.roundBottom': [2, 4, 0.01],
  'head.roundSide': [2, 4, 0.01],
  'head.seamWidth': [0, 0.012, 0.0005],
  'visor.roundness': [2, 6, 0.05],
  'face.eyeSpacing': [0.3, 1.2, 0.005],
  'face.eyeY': [-0.6, 0.6, 0.005],
  'face.eyeLowSplit': [-1, 1, 0.01],
  'face.shineX': [-1, 1, 0.01],
  'face.shineY': [-1, 1, 0.01],
  'face.mouthCurve': [-0.3, 0.4, 0.005],
  'face.mouthY': [-0.9, 0.3, 0.005],
  'face.mouthOpen': [0, 1, 0.01],
  'face.blushStrength': [0, 1, 0.01],
  'face.lookX': [-1, 1, 0.01],
  'face.lookY': [-1, 1, 0.01],
  'face.blink': [0, 1, 0.01],
  'face.expression': [['happy', 'blink', 'wink', 'surprised', 'sleepy', 'love', 'sad', 'angry', 'talk']],
  'finish.screenGlow': [0, 1, 0.01],
  'hands.grip': [-0.6, 1, 0.01],
  'motion.speed': [0, 3, 0.01],
  'finish.lightGlow': [0, 3, 0.01],
  'legs.bootDepth': [0.8, 1.5, 0.01],
  'label.y': [0.22, 0.62, 0.001],
  'label.size': [0.01, 0.07, 0.001],
  'label.strength': [0, 1, 0.01],
};

// groups that update instantly; everything else rebuilds the geometry
export const LIVE_GROUPS = new Set(['colors', 'finish', 'face', 'pose', 'motion']);
const LIVE_PATHS = new Set(['hands.grip']);
export const isLive = (path) => LIVE_GROUPS.has(path.split('.')[0]) || LIVE_PATHS.has(path);

export function resolveParams(overrides = {}) {
  const P = structuredClone(DEFAULTS);
  for (const [path, value] of Object.entries(overrides)) {
    const keys = path.split('.');
    let o = P;
    for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]] ??= {};
    o[keys.at(-1)] = value;
  }
  return P;
}
