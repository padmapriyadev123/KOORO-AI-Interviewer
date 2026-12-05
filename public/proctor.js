// Proctoring: watches the interview the way an online exam does.
// Face tracking runs on this laptop only (face-api tiny models from the KOORO project),
// so no video leaves the browser. It tracks:
//   face in frame · more than one person · looking away · tab / window switches · pasted answers · leaving full screen
const FACEAPI = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/dist/face-api.esm.js';

export class Proctor {
  constructor({ video, overlay, onAlert }) {
    this.video = video; this.overlay = overlay; this.onAlert = onAlert || (() => {});
    this.ready = false; this.running = false; this.events = []; this.ans = null;
    this.status = 'idle'; this.since = { noface: null, multi: null, away: null }; this.flagged = {}; this.slowHits = 0;
    this.mood = {};
    this._onVis = () => { if (this.running && document.hidden) this.flag('tab', 'Left the interview tab'); };
    this._onBlur = () => { if (this.running && !document.hidden) this.flag('blur', 'Switched to another window'); };
    this._onFs = () => { if (this.running && this.wantFullscreen && !document.fullscreenElement) this.flag('fullscreen', 'Left full screen'); };
    this._onPaste = e => { if (this.running && e.target?.id === 'typed') this.flag('paste', 'Pasted text into the answer box'); };
  }

  // load the face models (about 600 KB, cached by the browser after the first time)
  async load() {
    try {
      const faceapi = this.faceapi = await import(FACEAPI);
      try { await faceapi.tf.setBackend('webgl'); } catch { /* falls back to CPU */ }
      await faceapi.tf.ready();
      const N = faceapi.nets;
      await Promise.all([N.tinyFaceDetector.loadFromUri('models'), N.faceLandmark68TinyNet.loadFromUri('models'), N.faceExpressionNet.loadFromUri('models')]);
      this.ready = true;
    } catch (e) { console.warn('[proctor] face tracking unavailable:', e); }
    return this.ready;
  }

  start({ fullscreen = false, face = true } = {}) {
    this.events = []; this.t0 = performance.now(); this.running = true; this.wantFullscreen = fullscreen; this.face = face;
    document.addEventListener('visibilitychange', this._onVis);
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('fullscreenchange', this._onFs);
    document.addEventListener('paste', this._onPaste, true);
    clearTimeout(this.timer);
    if (face) this._loop(); // face tracking only when the candidate allowed camera analysis
  }
  stop() {
    this.running = false; clearTimeout(this.timer);
    document.removeEventListener('visibilitychange', this._onVis);
    window.removeEventListener('blur', this._onBlur);
    document.removeEventListener('fullscreenchange', this._onFs);
    document.removeEventListener('paste', this._onPaste, true);
    this._draw([]);
  }

  // per-answer numbers that go to the judge
  beginAnswer() { this.ans = { n: 0, face: 0, eye: 0, lookAways: 0, multi: false, mood: {} }; }
  endAnswer() {
    const a = this.ans; this.ans = null;
    if (!a || !a.n) return null;
    const mood = Object.entries(a.mood).sort((x, y) => y[1] - x[1])[0]?.[0] || 'neutral';
    return { facePct: Math.round(100 * a.face / a.n), eyePct: Math.round(100 * a.eye / a.n), lookAways: a.lookAways, multi: a.multi, mood };
  }

  // running numbers for the answer in progress
  live() {
    const a = this.ans; if (!a || a.n < 2) return null;
    const r = (this.recent || []).slice(-12); // roughly the last 2–3 seconds
    return { facePct: Math.round(100 * a.face / a.n), eyePct: Math.round(100 * a.eye / a.n), recentPct: r.length ? Math.round(100 * r.filter(Boolean).length / r.length) : 100 };
  }

  summary() {
    const count = t => this.events.filter(e => e.type === t).length;
    const c = { tab: count('tab') + count('blur'), noface: count('noface'), multi: count('multi'), away: count('away'), paste: count('paste'), fullscreen: count('fullscreen') };
    const score = Math.max(0, 100 - 12 * c.tab - 15 * c.multi - 6 * c.noface - 10 * c.paste - 8 * c.fullscreen - 2 * c.away);
    return { score, ...c, events: this.events.slice(-30), tracked: this.ready && this.face };
  }

  flag(type, text) {
    const last = this.events.at(-1);
    const t = Math.round((performance.now() - this.t0) / 1000);
    if (last && last.type === type && t - last.t < 3) return; // no spam
    this.events.push({ type, text, t });
    this.onAlert(type, text);
  }

  async _loop() {
    if (!this.running) return;
    const v = this.video;
    let gap = 200;
    if (this.ready && v.videoWidth && !document.hidden) {
      try {
        const t = performance.now();
        const res = await this.faceapi.detectAllFaces(v, new this.faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.45 }))
          .withFaceLandmarks(true).withFaceExpressions();
        const ms = performance.now() - t;
        this.slow = (this.slow || 0) * 0.7 + ms * 0.3;
        // slow laptop: check less often so KOORO and the mic stay smooth; very slow: tabs-only proctoring
        if (this.slow > 1200 && ++this.slowHits > 3) { this.ready = false; this.onAlert('status', 'ok'); 
this._draw([]); console.warn('[proctor] face tracking too slow here; tab checks only'); }
        else { if (ms < 1200) this.slowHits = 0; this._process(res); }
        gap = Math.max(150, this.slow * 1.5);
      } catch (e) { console.warn('[proctor]', e); gap = 2000; }
    }
    if (this.running) this.timer = setTimeout(() => this._loop(), gap);
  }

  _process(res) {
    const a = this.ans;
    let state = 'ok', frontal = false;
    if (!res.length) state = 'noface';
    else if (res.length > 1) state = 'multi';
    else {
      const f = isFrontal(res[0].landmarks.positions);
      this.hist = (this.hist || []).concat(f).slice(-4);           // majority of the last 4 frames
      frontal = this.hist.filter(Boolean).length >= 2;
      if (!frontal) state = 'away';
      const ex = res[0].expressions; const top = Object.keys(ex).reduce((x, y) => (ex[x] > ex[y] ? x : y));
      if (a) a.mood[top] = (a.mood[top] || 0) + 1;
    }
    // a state must hold for a moment before it counts (time-based, so slow laptops behave the same)
    const now = performance.now(), since = this.since, done = this.flagged;
    for (const k of ['noface', 'multi', 'away']) {
      if (state === k) since[k] ??= now; else { since[k] = null; done[k] = false; }
    }
    const held = k => (since[k] == null ? 0 : now - since[k]);
    if (held('noface') > 3000 && !done.noface) { done.noface = true; this.flag('noface', 'Face not visible'); }
    if (held('multi') > 1000 && !done.multi) { done.multi = true; this.flag('multi', 'Another person in the frame'); }
    if (held('away') > 1500 && !done.away) { done.away = true; this.flag('away', 'Looking away from the screen'); if (a) a.lookAways++; }
    if (a) {
      a.n++;
      if (res.length) a.face++;
      if (state === 'ok') a.eye++;
      this.recent = (this.recent || []).concat(state === 'ok').slice(-12);
      if (state === 'multi') a.multi = true;
    }
    // the on-screen status reacts almost at once (flags for the report still need the longer hold above)
    const status = held('noface') > 250 ? 'noface' : held('multi') > 150 ? 'multi' : held('away') > 300 ? 'away' : 'ok';
    if (status !== this.status) { this.status = status; this.onAlert('status', status); }
    this._draw(res, status);
  }

  // thin box around each detected face, mirrored like the video
  _draw(res, status = 'ok') {
    const c = this.overlay; if (!c) return;
    const v = this.video, w = v.videoWidth || 640, h = v.videoHeight || 480;
    if (c.width !== w) { c.width = w; c.height = h; }
    const g = c.getContext('2d'); g.clearRect(0, 0, w, h);
    g.lineWidth = Math.max(2, w / 320);
    g.strokeStyle = status === 'ok' ? '#45d69b' : status === 'away' ? '#ffb547' : '#ff6b6b';
    for (const r of res) {
      const b = r.detection.box, x = w - b.x - b.width, k = b.width * 0.18;
      g.beginPath(); // corner brackets
      for (const [cx, cy, dx, dy] of [[x, b.y, 1, 1], [x + b.width, b.y, -1, 1], [x, b.y + b.height, 1, -1], [x + b.width, b.y + b.height, -1, -1]]) {
        g.moveTo(cx, cy + dy * k); g.lineTo(cx, cy); g.lineTo(cx + dx * k, cy);
      }
      g.stroke();
    }
  }
}

// Is the head facing the screen? Uses the nose tip against the eyes and mouth (68-point landmarks).
function isFrontal(p) {
  const L = p[36], R = p[45], N = p[30], M1 = p[48], M2 = p[54];
  const ex = (L.x + R.x) / 2, ey = (L.y + R.y) / 2, my = (M1.y + M2.y) / 2;
  const eyeDist = Math.hypot(R.x - L.x, R.y - L.y) || 1;
  const yaw = (N.x - ex) / eyeDist;               // 0 when facing forward
  const pitch = (N.y - ey) / Math.max(1, my - ey); // about 0.6 when facing forward
  return Math.abs(yaw) < 0.26 && pitch > 0.28 && pitch < 0.95;
}
