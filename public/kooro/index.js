import * as THREE from 'three';
import { resolveParams } from './params.js';
import { createMaterials } from './materials.js';
import { createRig } from './rig.js';
import { buildHelmet, buildVisor, buildEars } from './parts/head.js';
import { createFace } from './parts/face.js';
import { buildTorso } from './parts/body.js';
import { buildArms, applyGrip } from './parts/arms.js';
import { buildLegs } from './parts/legs.js';
import { createMotion, CLIPS } from './motion.js';
import { buildFx } from './parts/fx.js';
import { createCollider } from './collide.js';
import { createLocomotion } from './locomotion.js';

export const STAGE = { index: 8, label: 'KOORO · voice, futuristic motion' };

export function createRobot({ overrides = {}, app } = {}) {
  const P = resolveParams(overrides);
  // review captures (?anim=0) freeze motion, blinking and pointer follow
  const clipParam = app?.url?.get('clip');
  if (clipParam) P.motion.clip = clipParam;
  if (app?.url?.get('expr')) Object.assign(P.face, { expression: app.url.get('expr') }), (P.motion.autoFace = false);
  if (app?.url?.get('anim') === '0') {
    Object.assign(P.motion, { clip: 'none', playing: false });
    Object.assign(P.face, { autoBlink: false, followPointer: false });
  }
  const mats = createMaterials(P);
  const rig = createRig(P);

  const phone = !!app?.isPhone && !app?.shotMode;
  const ctx = {
    P, mats, rig,
    // tessellation scale: lighter meshes on phones, full detail elsewhere
    detail: phone ? 0.62 : 1,
    seg: (n) => Math.max(12, Math.round(n * ctx.detail)),
    parts: {},
    updaters: [],
    part(name, mesh, parent, group) {
      mesh.name = name;
      mesh.userData.part = name;
      mesh.userData.group = group;
      // tiny hardware casts no shadow: saves a draw call each in the shadow pass
      mesh.castShadow = !/^(Knuckle|Finger|ElbowPin|UpperArmRib|HipBand|WristSwirl|WristDot|ChestLight|ArmLight|ForearmHollow|Tread|ChestReces s)/.test(name);
      mesh.receiveShadow = true;
      parent.add(mesh);
      ctx.parts[name] = mesh;
      return mesh;
    },
  };

  buildHelmet(ctx);
  buildVisor(ctx, createFace);
  buildEars(ctx);
  buildTorso(ctx);
  buildArms(ctx);
  buildLegs(ctx);
  const fxRig = buildFx(ctx);

  // lights that pulse: chest ring + ear rings share one glowing lavender
  const glowMat = mats.variant('accent', 'LavenderGlow');
  glowMat.emissive = new THREE.Color(P.colors.accent);
  glowMat.emissiveIntensity = 0;
  for (const n of ['ChestRing', 'EarRing.L', 'EarRing.R', 'ChestLight.L', 'ChestLight.R']) {
    if (ctx.parts[n]) ctx.parts[n].material = glowMat;
  }
  const buttonMat = ctx.chestButtonMat;
  buttonMat.emissive = new THREE.Color('#ffffff');
  buttonMat.emissiveIntensity = 0;
  mats.apply(P);

  // ---- pose stack: joint rotation = rest (built in) + pose (editor, degrees) + anim (motion)
  rig.joints.chest.userData.static = true;
  const D2R = Math.PI / 180;
  const motion = createMotion(ctx);
  motion.current = CLIPS[P.motion.clip] ? P.motion.clip : 'idle';
  motion.speed = P.motion.speed;
  motion.playing = P.motion.playing;
  applyGrip(ctx, P.hands.grip, P.hands.grip);
  for (const [name, j] of Object.entries(rig.joints)) {
    j.userData.rest ??= new THREE.Euler();
    j.userData.pose = new THREE.Vector3(
      overrides[`pose.${name}.x`] || 0, overrides[`pose.${name}.y`] || 0, overrides[`pose.${name}.z`] || 0,
    );
    j.userData.anim = new THREE.Vector3();
  }
  const headRestY = rig.joints.head.position.y;
  const spineRestY = rig.joints.spine.position.y;
  const composePose = () => {
    for (const j of Object.values(rig.joints)) {
      if (j.userData.static) continue;
      const r = j.userData.rest, p = j.userData.pose, a = j.userData.anim;
      j.rotation.set(r.x + p.x * D2R + a.x, r.y + p.y * D2R + a.y, r.z + p.z * D2R + a.z);
    }
    // springy neck: bending lifts the head so the helmet rim clears the torso
    const n = rig.joints.neck.rotation, h = rig.joints.head.rotation;
    rig.joints.head.position.y = headRestY + 0.2 * (Math.abs(n.x) + Math.abs(h.x)) + 0.16 * (Math.abs(n.z) + Math.abs(h.z));
    // same for the waist: leaning lifts the torso a touch so it clears the boot tops
    const w = rig.joints.spine.rotation;
    rig.joints.spine.position.y = spineRestY + 0.12 * (Math.abs(w.x) + Math.abs(w.z));
  };
  // ---- pointer follow, chest press, reactions, voice
  const look = new THREE.Vector2(), lookGoal = new THREE.Vector2();
  let press = 0, reaction = 0, reactionExpr = null, lastExpr = null, hold = 0, holdExpr = null;
  const capRest = ctx.chestCap.position.clone();
  // set every frame by the voice module: idle | listening | thinking | speaking
  const voice = { mode: 'idle', level: 0, round: 0 };
  const mood = { talk: 0, listen: 0, think: 0, level: 0 };
  const S = Math.sin;
  motion.onFinish = () => { if (CLIPS[P.motion.clip]?.duration) P.motion.clip = 'idle'; };
  // a fresh page powers KOORO on; hot swaps while editing do not
  if (app && !app.shotMode && !app.introPlayed && !app.url?.get('clip')) {
    app.introPlayed = true;
    motion.current = 'boot';
  }

  const update = (dt, t) => {
    loco?.update(dt);
    motion.update(dt);
    const g = P.hands.grip;
    applyGrip(ctx, g + motion.grip[0], g + motion.grip[1]);
    const J = (n) => rig.joints[n].userData.anim;

    // head + eyes follow the pointer (on top of the clip)
    look.lerp(P.face.followPointer ? lookGoal : lookGoal.set(0, 0), 1 - Math.exp(-dt * 5));
    const neck = J('neck');
    neck.y += look.x * 0.42;
    neck.x -= look.y * 0.2;
    J('head').z -= look.x * 0.06;

    // voice body language: gesture while speaking, tilt while listening, look up while thinking
    const e = 1 - Math.exp(-dt * 6);
    mood.talk += ((voice.mode === 'speaking' ? 1 : 0) - mood.talk) * e;
    mood.listen += ((voice.mode === 'listening' ? 1 : 0) - mood.listen) * e;
    mood.think += ((voice.mode === 'thinking' ? 1 : 0) - mood.think) * e;
    mood.level += (voice.level - mood.level) * (1 - Math.exp(-dt * (voice.level > mood.level ? 30 : 12)));
    const lv = mood.level * mood.talk;
    neck.x += -0.06 * lv + 0.035 * S(t * 7.1) * lv - 0.1 * mood.think;
    neck.z += 0.05 * S(t * 2.1) * mood.talk + 0.15 * mood.listen;
    neck.y += 0.22 * mood.think;
    J('spine').y += 0.05 * S(t * 1.3) * mood.talk;
    J('shoulder.L').x -= 0.3 * mood.talk;
    J('shoulder.L').z += 0.12 * mood.talk * (0.6 + 0.4 * S(t * 1.6));
    J('elbow.L').z += 0.5 * mood.talk * (0.6 + 0.4 * S(t * 1.6 + 0.7));
    J('wrist.L').y += 0.45 * mood.talk * S(t * 1.6);

    const gaze = motion.gaze;
    ctx.face.lookAt(
      look.x * 0.9 + (gaze ? gaze[0] : 0) + 0.55 * mood.think,
      look.y * 0.9 + (gaze ? gaze[1] : 0) + 0.65 * mood.think + 0.15 * mood.listen,
    );
    const fx = motion.fx;
    Object.assign(ctx.face.fx, {
      power: fx.power, scanY: fx.scanY, scanA: fx.scanA, glitch: fx.glitch, blink: fx.blink,
      dots: mood.think, speak: lv, round: voice.round * mood.talk,
    });
    fxRig.update(dt, fx);
    applyAssemble(fx.assemble);

    // chest button: spring back after a press, flash the lights
    press = Math.max(0, press - dt * 2.2);
    reaction = Math.max(0, reaction - dt);
    hold = Math.max(0, hold - dt);
    ctx.chestCap.position.copy(capRest).y -= 0.009 * Math.min(1, press * 3);
    buttonMat.emissiveIntensity = 0.35 * Math.min(1, press * 2) + 0.25 * lv;
    const listenPulse = mood.listen * (0.35 + 0.25 * S(t * 4.5));
    glowMat.emissiveIntensity = Math.max(motion.glow * 0.55, press * 0.9, lv * 0.95, listenPulse, mood.think * (0.3 + 0.3 * S(t * 9))) * P.finish.lightGlow;
    if (ctx.labelUniforms) ctx.labelUniforms.uLabelGlow.value = (lv * 1.6 + listenPulse * 0.5) * P.finish.lightGlow;
    if (reaction > 0) {
      rig.joints.pelvis.position.y += Math.max(0, Math.sin((1.2 - reaction) * 9)) * 0.03 * reaction;
    }

    // face: the clip picks the expression unless the user locked one
    const want = reaction > 0 ? reactionExpr : hold > 0 ? holdExpr
      : P.motion.autoFace ? motion.expr || P.face.expression : P.face.expression;
    if (want && want !== lastExpr) {
      ctx.face.setExpression(want);
      lastExpr = want;
    }
    for (const u of ctx.updaters) u(dt, t);
    composePose();
  };

  // ---- explode view: scale every part's offset from the model centre
  let explodeData = null;
  // assembly order: what lands first never sits in a later part's flight path
  const RANK = { leg: 0, torso: 1, arm: 2, hand: 2.35, head: 3.1 };
  const buildExplode = () => {
    const centre = new THREE.Vector3(0, 0.8, 0);
    const box = new THREE.Box3(), c = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
    rig.root.updateMatrixWorld(true);
    const entries = [];
    const toLocal = (mesh, from, vec) => {
      a.copy(from);
      b.copy(from).add(vec);
      mesh.parent.worldToLocal(a);
      mesh.parent.worldToLocal(b);
      return b.sub(a).clone();
    };
    Object.values(ctx.parts).forEach((mesh, i) => {
      box.setFromObject(mesh).getCenter(c);
      // explode view: straight out from the model centre
      const dir = toLocal(mesh, c, c.clone().sub(centre).multiplyScalar(1.2));
      // assembly: parts arrive from the sides and from above, never from under the floor
      const radial = new THREE.Vector3(c.x - rig.root.position.x, 0, c.z - rig.root.position.z);
      if (radial.length() < 0.06) radial.set(Math.sin(i * 2.4), 0, Math.cos(i * 2.4));
      radial.normalize().multiplyScalar(1.05).add(new THREE.Vector3(0, 1.3, 0));
      const fly = toLocal(mesh, c, radial);
      entries.push({
        mesh, base: mesh.position.clone(), dir, fly,
        rank: RANK[mesh.userData.group] ?? 2, jitter: (i * 0.618) % 1, rides: mesh.userData.explodeWithParent,
      });
    });
    // relief rides with the nearest real part in the same frame
    for (const e of entries) {
      if (!e.rides) continue;
      const host = entries.find((h) => !h.rides && h.mesh.parent === e.mesh.parent);
      if (host) Object.assign(e, { dir: host.dir, fly: host.fly, rank: host.rank, jitter: host.jitter });
    }
    return entries;
  };

  // explode (editor slider) and assemble (animation) both offset parts outward
  let explodeK = 0, assembleK = 1, offsetsDirty = false;
  const easeOutBack = (x) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2;
  const applyOffsets = () => {
    if (!explodeData) explodeData = buildExplode();
    for (const e of explodeData) {
      // legs, then torso, then arms and hands, then the head; a little shuffle within each
      const delay = 0.13 * e.rank + 0.04 * e.jitter;
      const p = THREE.MathUtils.clamp((assembleK - delay) / 0.42, 0, 1);
      const away = assembleK >= 1 ? 0 : (1 - easeOutBack(p)) * 1.9;
      e.mesh.position.copy(e.base).addScaledVector(e.dir, explodeK).addScaledVector(e.fly, away);
      e.mesh.visible = assembleK >= 1 || p > 0.001;
    }
  };
  function applyAssemble(a) {
    if (a >= 1 && assembleK >= 1 && !offsetsDirty) return;
    assembleK = Math.min(1, a);
    offsetsDirty = assembleK < 1;
    applyOffsets();
  }

  // collision model: baseline taken in the pure rest pose
  for (const j of Object.values(rig.joints)) {
    if (j.userData.static) continue;
    const r = j.userData.rest;
    j.rotation.set(r.x, r.y, r.z);
  }
  const collider = createCollider(ctx);
  collider.captureBaseline();

  const loco = createLocomotion(rig.root, app);
  // keep KOORO where it was across hot swaps while editing
  if (app?.robot?.loco) loco.teleport(app.robot.loco.position, app.robot.loco.yaw);
  update(0, 0);

  // sweep a clip and report the worst overlap per body-part pair (dev tool)
  const sweep = (name, seconds = 4, steps = 96) => {
    const saved = { current: motion.current, time: motion.time, previous: motion.previous, fade: motion.fade, playing: motion.playing };
    const worst = {};
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * seconds;
      Object.assign(motion, { current: name, time: t, previous: null, fade: 1, playing: true });
      update(0, t);
      const rep = collider.measure();
      for (const [k, v] of Object.entries(rep)) if (!worst[k] || v > worst[k].depth) worst[k] = { depth: v, t: +t.toFixed(2) };
    }
    Object.assign(motion, saved);
    update(0, 0);
    return worst;
  };

  const root = rig.root;
  const runtime = {
    root,
    joints: rig.joints,
    parts: ctx.parts,
    params: P,
    materials: mats,
    motion,
    face: ctx.face,
    sockets: {
      'hand.L': rig.joints['wrist.L'], 'hand.R': rig.joints['wrist.R'],
      head: ctx.helmetFrame, chest: rig.joints.chest, back: rig.joints.spine,
    },
    update,
    lookAt(x, y) { lookGoal.set(THREE.MathUtils.clamp(x, -1, 1), THREE.MathUtils.clamp(y, -1, 1)); },
    pressChest() {
      press = 1;
      reaction = 1.2;
      reactionExpr = ['laugh', 'love', 'surprised', 'wink'][Math.floor(Math.random() * 4)];
    },
    explode(k) {
      explodeK = k;
      applyOffsets();
    },
    voice,
    loco,
    collider,
    sweep,
    play(name) { if (CLIPS[name]) motion.play(name); },
    react(expr, seconds = 3) { holdExpr = expr; hold = seconds; },
    applyLive() {
      mats.apply(P);
      glowMat.emissive.set(P.colors.accent);
      ctx.face.applyColors(P);
      motion.speed = P.motion.speed;
      motion.playing = P.motion.playing;
      motion.play(P.motion.clip);
      lastExpr = null;
    },
    dispose() {
      root.traverse((o) => o.geometry?.dispose());
      mats.dispose();
      ctx.face.material.dispose();
    },
  };
  root.userData.sculptRuntime = runtime;
  return runtime;
}
