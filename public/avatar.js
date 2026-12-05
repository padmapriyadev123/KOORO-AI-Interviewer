// KOORO, the 3D interviewer. The robot itself (body, rig, face, motion clips) lives in ./kooro/
// and is built entirely from Three.js shapes. This file puts it on a stage and lets the
// interview app drive it.
// Public API:  bot.mount(el)  bot.setState(s)  bot.gesture(name)  bot.setSpeaking(on)  bot.setLevel(level, round)
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createRobot } from './kooro/index.js';

// stage glow colour for each interview state
const STATE_COLOR = {
  idle: 0x7c4dff, speaking: 0x7c4dff, listening: 0x45d69b,
  thinking: 0xffb547, judging: 0x5ab8ff, happy: 0x45d69b,
};
// what KOORO's voice module calls each state
const VOICE_MODE = { speaking: 'speaking', listening: 'listening', thinking: 'thinking', judging: 'thinking' };
// interview gesture → [KOORO motion clip, seconds, facial expression]
const GESTURES = {
  wave: ['wave', 2.8, 'happy'],
  nod: ['nod', 1.4, 'happy'],
  shake: ['shake', 1.4, null],
  tilt: ['curious', 2.2, null],
  think: ['think', 2.6, null],
  point: ['look', 1.8, null],
  celebrate: ['celebrate', 3.2, 'laugh'],
  excited: ['excited', 2.6, 'love'],
  explain: [null, 0, null], // KOORO already talks with its hands while speaking
};

export class Bot {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'bot-canvas';
    const r = this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NeutralToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.setClearColor(0x000000, 0);

    const scene = this.scene = new THREE.Scene();
    scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.85;
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.05, 100);
    this.target = new THREE.Vector3(0, 0.82, 0);

    // lights: the same studio set-up as the KOORO app
    scene.add(new THREE.HemisphereLight(0xffffff, 0xd9d2e8, 0.55));
    const key = new THREE.DirectionalLight(0xffffff, 1.55);
    key.position.set(-2.4, 4.6, 3.4); key.castShadow = true;
    key.shadow.mapSize.setScalar(2048);
    Object.assign(key.shadow.camera, { left: -2.2, right: 2.2, top: 2.6, bottom: -1.4, near: 0.5, far: 12 });
    key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02;
    key.target.position.set(0, 0.7, 0);
    scene.add(key, key.target);
    const rim = this.rim = new THREE.DirectionalLight(0xf1ecff, 0.9);
    rim.position.set(3.0, 2.6, -3.2); rim.target.position.copy(this.target); scene.add(rim, rim.target);
    const fill = new THREE.DirectionalLight(0xffffff, 0.35);
    fill.position.set(3.2, 1.2, 3.0); fill.target.position.copy(this.target); scene.add(fill, fill.target);
    // a coloured back light so the white shell glows in the state colour on a black stage
    this.backGlow = new THREE.PointLight(STATE_COLOR.idle, 2.2, 6, 1.6);
    this.backGlow.position.set(0, 1.3, -1.2); scene.add(this.backGlow);

    // glowing floor pad (the KOORO app's grey shadow would vanish on pure black)
    const g = document.createElement('canvas'); g.width = g.height = 256;
    const gx = g.getContext('2d'); const grad = gx.createRadialGradient(128, 128, 0, 128, 128, 128);
    grad.addColorStop(0, 'rgba(255,255,255,0.5)'); grad.addColorStop(0.5, 'rgba(255,255,255,0.1)'); 
grad.addColorStop(1, 'rgba(255,255,255,0)');
    gx.fillStyle = grad; gx.fillRect(0, 0, 256, 256);
    this.color = new THREE.Color(STATE_COLOR.idle); this.targetColor = this.color.clone();
    this.padMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(g), color: this.color.clone(), transparent: true, depthWrite: false, toneMapped: false });
    const pad = new THREE.Mesh(new THREE.CircleGeometry(0.85, 64), this.padMat);
    pad.rotation.x = -Math.PI / 2; pad.position.y = 0.002; // floor glow removed (Kiran: no circle under the robot)
    this.ringMat = new THREE.MeshBasicMaterial({ color: this.color.clone(), transparent: true, opacity: 0.75, toneMapped: false, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.56, 0.575, 96), this.ringMat);
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.003; // floor ring removed

    // KOORO itself. It powers on with its boot animation the first time.
    this.app = { camera: this.camera, controls: { target: this.target }, url: new URLSearchParams(), isPhone: false, shotMode: false };
    this.robot = createRobot({ app: this.app });
    scene.add(this.robot.root);

    this.state = 'idle'; this.speaking = false;
    this.level = 0; this.round = 0; this.mouth = 0; this.mouthRound = 0;
    this.pointer = { x: 0, y: 0 };
    this.clipUntil = 0;
    window.addEventListener('pointermove', e => {
      this.pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.pointer.y = (e.clientY / window.innerHeight) * 2 - 1;
    });
    // click KOORO's chest button to poke it
    this.canvas.addEventListener('click', () => this.robot.pressChest());
    this.ro = new ResizeObserver(() => this._resize());
    this.timer = new THREE.Timer();
    r.setAnimationLoop(now => this._tick(now));
  }

  // ---------- public ----------
  mount(el) {
    if (this.container === el) return;
    el.appendChild(this.canvas);
    this.container = el;
    this.ro.disconnect(); this.ro.observe(el);
    this._resize();
  }
  setState(s) {
    const was = this.state; this.state = s; this.targetColor.setHex(STATE_COLOR[s] ?? STATE_COLOR.idle);
    // thinking / judging: hold the hand-to-chin "think" pose for as long as it lasts
    const thinking = st => st === 'thinking' || st === 'judging';
    if (thinking(s) && !thinking(was)) { this.robot.play('think'); this.clipUntil = 0; this.holdThink = true; }
    else if (!thinking(s) && this.holdThink) { this.holdThink = false; if (!this.clipUntil) this.robot.play('idle'); }
  }
  gesture(name) {
    const [clip, secs, expr] = GESTURES[name] || [];
    if (expr) this.robot.react(expr, Math.max(secs, 1.5));
    if (!clip) return;
    this.robot.play(clip);
    this.clipUntil = this.time + secs;
  }
  setSpeaking(on) { this.speaking = on; if (on) this.setState('speaking'); }
  setLevel(level, round = 0) { this.level = Math.min(1, Math.max(0, level)); this.round = round; }

  // ---------- stage ----------
  _resize() {
    const el = this.container; if (!el) return;
    const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    const cam = this.camera; cam.aspect = w / h;
    const tan = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const d = Math.max(1.02 / tan, 0.85 / (tan * cam.aspect));
    cam.position.set(0, 1.12, d); cam.lookAt(this.target); cam.updateProjectionMatrix();
  }

  _tick(now) {
    this.timer.update(now);
    const dt = Math.min(this.timer.getDelta(), 1 / 20), t = this.timer.getElapsed();
    this.time = t;
    const R = this.robot;

    // hand the body back to idle after a gesture clip
    if (this.clipUntil && t > this.clipUntil) { this.clipUntil = 0; if (R.motion.current !== 'boot') R.play('idle'); }

    // voice → body language and lip sync (KOORO's own voice module uses the same three fields)
    let level = 0;
    if (this.speaking) {
      level = this.level > 0.01 ? this.level
        : 0.25 + 0.5 * Math.abs(Math.sin(t * 11.3) * Math.sin(t * 4.7 + 1)); // browser voice: no audio to read
    }
    this.mouth += (level - this.mouth) * (1 - Math.exp(-dt * (level > this.mouth ? 45 : 22)));
    this.mouthRound += ((this.speaking ? this.round : 0) - this.mouthRound) * (1 - Math.exp(-dt * 10));
    R.voice.mode = this.speaking ? 'speaking' : VOICE_MODE[this.state] || 'idle';
    R.voice.level = this.mouth;
    R.voice.round = this.mouthRound;

    // eyes and head: follow the mouse, or look at the candidate's camera tile while listening
    if (this.state === 'listening') R.lookAt(0.55, -0.05);
    else R.lookAt(this.pointer.x * 0.7, -this.pointer.y * 0.5);

    // stage colour
    this.color.lerp(this.targetColor, 1 - Math.exp(-6 * dt));
    this.padMat.color.copy(this.color); this.ringMat.color.copy(this.color);
    this.backGlow.color.copy(this.color);
    this.backGlow.intensity = this.state === 'listening' ? 1.6 + this.level * 3 : 2.2;

    R.update(dt, t);
    this.renderer.render(this.scene, this.camera);
  }
}
