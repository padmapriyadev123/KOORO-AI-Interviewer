// Mock Interview Agent: the agent loop lives here.
// THINK (pick a question) → SPEAK (avatar asks) → LISTEN (mic) → OBSERVE (camera + speech stats) → JUDGE (score) → repeat
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); const short = m => String(m || '').split('/').pop();

// ---------------------------------------------------------------- data
const ROLES = {
  'Java Full Stack Developer': ['Core Java', 'OOP', 'Collections', 'SQL', 'Spring Boot', 'HTML/CSS/JS', 'Projects'],
  'Python Full Stack Developer': ['Python basics', 'OOP', 'Data structures', 'SQL', 'Django / Flask', 'REST APIs', 'Projects'],
  'Frontend Developer (React)': ['HTML', 'CSS', 'JavaScript', 'React', 'Browser & DOM', 'REST APIs', 'Projects'],
  'Software Engineer (Fresher)': ['DSA', 'OOP', 'DBMS', 'Operating Systems', 'Computer Networks', 'Projects'],
  'Data Analyst': ['SQL', 'Excel', 'Statistics', 'Python (pandas)', 'Power BI', 'Case study'],
  'Software Tester (QA)': ['Testing basics', 'Manual testing', 'Selenium', 'SQL', 'API testing', 'Projects'],
};
const HR_TOPICS = ['Tell me about yourself', 'Strengths & weaknesses', 'Why should we hire you', 'Teamwork & conflict', 'Career goals', 'Handling pressure'];
const LEVEL_HINT = {
  Easy: 'fresher; basic definitions and simple examples',
  Medium: 'fresher with projects; concepts plus "why" and small scenarios',
  Tough: 'product-company bar; deeper follow-ups and real scenarios',
};
const BACKUP_Q = [
  'Can you explain one project you built, and the hardest problem you solved in it?',
  'What is the difference between a process and a thread?',
  'Explain object oriented programming with a real-life example.',
  'What is the difference between SQL and NoSQL databases?',
  'What happens when you type a website address and press Enter?',
  'Tell me about a time you worked in a team and something went wrong.',
];
const STATE_LABEL = { idle: 'Ready', speaking: 'Speaking', listening: 'Listening', thinking: 'Thinking', judging: 'Judging', happy: 'Ready' };
const STATE_VAR = { idle: '--violet', speaking: '--violet', listening: '--green', thinking: '--amber', judging: '--sky', happy: '--green' };

// ---------------------------------------------------------------- prompts (the agent's instructions)
function interviewerPrompt(k) {
  const c = S.cfg;
  const round = c.round === 'HR' ? '\n- This is an HR round: ask behavioural questions only (expect STAR-style answers).'
    : c.round === 'Mixed' ? '\n- Mix technical questions with a few HR (behavioural) questions.' : '';
  return `You are KOORO, a warm but sharp interviewer at a top product company in India, taking a realistic face-to-face mock interview. Candidate: ${c.name}. Role: ${c.role}. Level: ${c.level} (${LEVEL_HINT[c.level]}). Round: ${c.round}. Topics to cover: ${c.topics.join(', ')}.${c.resume ? `\nCandidate's resume (ask about their real projects and skills when it fits):\n"""${c.resume.slice(0, 2500)}"""` : ''}${c.weak?.length ? `\nIn earlier practice sessions they struggled with: ${c.weak.join(', ')}. Revisit one of these once.` : ''} Rules: - This is question ${k} of ${c.count}. Ask exactly ONE question. It will be spoken aloud: at most 2 short sentences, no code, no lists, no markdown, no symbols. - Go from easier to harder. Mix "what is", "why / difference between" and "how would you" scenario questions.${round} - If the last answer was wrong, vague or very short, ask ONE follow-up that probes the same idea from a new angle (type "followup"). Never two follow-ups in a row. Never repeat a question. - Never reveal the correct answer or any score. - "reaction": a short, NEUTRAL acknowledgement of the last answer, at most 5 words, like a real interviewer ("Okay.", "Thank you.", "Got it, moving on."). Never say whether the answer was right or wrong and never correct it now: feedback comes at the end of the interview. Empty for question 1. Reply with JSON only: {"reaction":"","question":"","topic":"","type":"concept|reasoning|scenario|followup|project|hr","gesture":"explain|til t|point"}`; }

const EVAL_PROMPT = `You are a strict technical interviewer grading ONE spoken answer from a fresher. You are a separate agent from the interviewer. Grade the CONTENT first and the delivery second. Do not reward fluent language, buzzwords or length. 1. List the 3-5 key points that a correct, complete fresher-level answer must contain (for HR questions: situation, action, result, and relevance to the question). 2. For each key point decide its status: "covered" (stated correctly), "partial" (vague or incomplete), "missed" (not said) or "wrong" (they said something incorrect about it). 3. List every factually wrong or misleading statement in the answer, quoting what they said, with a short correction. Never invent mistakes. Scores (integers 0-10): - technical: follow the key points. All covered with an example = 8-9. Most covered = 6-7. About half = 4-5. Mostly missed or vague = 2-3. Wrong, off-topic, nonsense or "I don't know" = 0-2. Never more than 3 if the core concept is wrong or missing. - communication: how clearly THIS answer explains the right content (direct answer first, then explanation, then example). If the answer does not address the question, communication is at most 3. Ignore accent and transcription errors. - confidence: the delivery: pace (110-160 words per minute is ideal), filler words, long pauses, hedging ("I think maybe", "not sure"), and eye contact from the camera data. If there is no real answer, confidence is at most 3. verdict: strong (technical 8+), good (6-7), okay (4-5), weak (1-3), no_answer (0). feedback: 2 short sentences to the candidate ("you"): the most important thing that was wrong or missing, then one concrete fix. correction: ONE short sentence the interviewer will say out loud right now, stating the most important correct fact they missed or got wrong. Empty if the answer was strong. ideal_answer: a crisp 3-5 sentence model answer a fresher could say out loud. tip: one delivery tip, max 14 words. Reply with JSON only.`;

// The judge must always answer in exactly this shape (Groq "strict" JSON Schema mode)
const JUDGE_SCHEMA = { name: 'judgement', schema: {
  type: 'object', additionalProperties: false,
  required: ['key_points', 'mistakes', 'technical', 'communication', 'confidence', 'verdict', 'feedback', 'correction', 'ideal_answer', 'tip'],
  properties: {
    key_points: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['point', 'status'],
      properties: { point: { type: 'string' }, status: { type: 'string', enum: ['covered', 'partial', 'missed', 'wrong'] } } } },
    mistakes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['said', 'correction'],
      properties: { said: { type: 'string' }, correction: { type: 'string' } } } },
    technical: { type: 'integer' }, communication: { type: 'integer' }, confidence: { type: 'integer' },
    verdict: { type: 'string', enum: ['strong', 'good', 'okay', 'weak', 'no_answer'] },
    feedback: { type: 'string' }, correction: { type: 'string' }, ideal_answer: { type: 'string' }, tip: { type: 'string' },
  },
} };

const VISION_PROMPT = `You see one webcam frame of a candidate during a video interview. Judge only what is visible. Do not comment on identity, age, gender or looks. Reply with JSON only: {"face_visible":true,"eye_contact":"good|partial|poor","posture":"upright|slouched|leaning|unclear","expression":"conf ident|calm|nervous|unclear","lighting":"good|dim|backlit","note":"one short body-language tip, max 12 words"}`;

const COACH_PROMPT = `You are an interview coach writing the final report of a mock interview. Be specific, kind and honest. Talk to the candidate as "you". Reply with JSON only: {"readiness":"Interview-ready|Almost there|Needs practice","headline":"one honest, encouraging sentence","strengths": ["3 short points"],"improve":["3 short, specific points"],"plan":["7 items, Day 1: ... to Day 7: ..."],"weak_topics": ["topics to revisit next time"]}`;

// ---------------------------------------------------------------- state
const S = {
  cfg: null, models: null, ready: false, mock: false,
  stream: null, hasCam: false, noMic: false, audioCtx: null, analyser: null, level: 0, mime: '',
  history: [], ended: false, finishing: false, closing: false, listening: false, typing: false,
  listenCtl: null, stopSpeech: null, timer: null, timerStart: 0,
};
const prefs = load('ira.prefs', {});
const extraTopics = new Set(prefs.extraTopics || []);
let chosenTopics = new Set(prefs.topics || []);

// 3D avatar (loaded separately so the app still works if the 3D library can't load)
const noop = () => {};
let bot = { mount: noop, setState: noop, gesture: noop, setSpeaking: noop, setLevel: noop };
let botHome = '#heroStage';
import('./avatar.js').then(m => {
  bot = new m.Bot(); bot.mount($(botHome));
  setTimeout(() => bot.gesture('wave'), 6000); // after KOORO's power-on animation
}).catch(err => { console.warn(err); toast('The 3D avatar could not load (no internet?). The interview still works.'); 
});
function mountBot(sel) { botHome = sel; bot.mount($(sel)); }

// ---------------------------------------------------------------- small UI helpers
function load(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }
function save(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* private mode */ } }
function toast(msg, err = false) {
  const d = document.createElement('div'); d.className = 'toast' + (err ? ' err' : ''); d.textContent = msg;
  $('#toasts').append(d); setTimeout(() => d.remove(), 6500);
}
function banner(html) {
  const b = $('#banner'); b.innerHTML = html; b.hidden = !html;
  document.body.style.setProperty('--banner-h', html ? `${b.offsetHeight + 12}px` : '0px'); // keep the room on one screen
}
function showScreen(name) { document.body.dataset.screen = name; window.scrollTo(0, 0); }
function setState(s) {
  bot.setState(s);
  $('#state').textContent = STATE_LABEL[s] || s;
  document.body.style.setProperty('--state', `var(${STATE_VAR[s] || '--sky'})`);
  document.body.classList.toggle('listening', s === 'listening');
}
function loopStep(step) { $$('#loop .node').forEach(n => n.classList.toggle('on', n.dataset.step === step)); }
function typeOut(el, text) {
  clearInterval(el._t); el.textContent = ''; let i = 0;
  el._t = setInterval(() => { el.textContent = text.slice(0, ++i); if (i >= text.length) clearInterval(el._t); }, 16);
}
function addLog(who, text, extra = '') {
  const d = document.createElement('div');
  d.className = 'msg ' + who;
  const label = { ira: 'KOORO', you2: 'You', warn: 'Proctor' }[who];
  d.innerHTML = `${label ? `<span class="who">${label}</span>` : ''}${text ? `<p>${esc(text)}</p>` : ''}${extra}`;
  $('#log').append(d); $('#log').scrollTop = 1e9;
}
function parseJSON(t) {
  t = String(t || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  try { return JSON.parse(t); } catch { /* fall through */ }
  const m = t.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch { /* ignore */ } }
  return {};
}

// ---------------------------------------------------------------- talking to the server
async function post(path, body, contentType = 'application/json') {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': contentType },
      body: contentType === 'application/json' ? JSON.stringify(body) : body });
    if (r.status === 429 && attempt < 2) {
      const wait = clamp(Number(r.headers.get('retry-after')) || 4, 1, 20);
      toast(`Groq free-tier limit reached. Waiting ${Math.ceil(wait)}s…`);
      await sleep(wait * 1000); continue;
    }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error?.message || d.error || `HTTP ${r.status}`);
    return d;
  }
}
async function llm(messages, opts = {}) {
  let d;
  try { d = await post('/api/chat', { messages, json: true, ...opts }); }
  catch (e) {
    if (!opts.schema || !/schema|response_format|json/i.test(e.message)) throw e;
    const { schema, ...rest } = opts; // this model can't do strict schemas: fall back to plain JSON mode
    d = await post('/api/chat', { messages, json: true, ...rest });
  }
  return parseJSON(d.choices?.[0]?.message?.content);
}

async function checkServer() {
  const el = $('#server');
  if (location.protocol === 'file:') {
    banner('Start the server first: open a terminal in this folder, run <code>npm start</code>, then open <code>http://localhost:3000</code>.');
    el.className = 'server bad'; $('#serverText').textContent = 'No server'; return;
  }
  try {
    const d = await (await fetch('/api/config')).json();
    S.models = d.models; S.ready = d.ready; S.mock = Boolean(d.mock); S.voiceReady = Boolean(d.voiceReady);
    $('#mBrain').textContent = short(d.models.chat);
    $('#mEars').textContent = short(d.models.stt);
    $('#mEyes').textContent = short(d.models.vision);
    $('#mVoice').textContent = d.models.voice === 'pocket' ? (d.voiceReady ? 'pocket-tts' : 'browser') : d.models.voice === 'groq' ? short(d.models.tts) : 'browser';
    if (d.models.voice === 'pocket' && !d.voiceReady) toast("KOORO's Pocket TTS voice isn't running, so the browser voice is used. Start it with: uvx pocket-tts serve");
    if (S.mock) {
      el.className = 'server bad'; $('#serverText').textContent = 'DEMO: no AI';
      banner('<b>Demo mode: no AI is running.</b> The questions are fixed and the scores are a rough keyword check, not real judging. For a real interview, put your Groq key in <code>.env</code> and run <code>npm start</code>.');
    }
    else if (!d.ready) {
      el.className = 'server bad'; $('#serverText').textContent = 'No API key';
      banner('<b>Groq key missing.</b> Open <code>.env</code> in the project folder (copy it from <code>.env.example</code> if it isn\'t there), paste your free key from <code>console.groq.com/keys</code> after <code>GROQ_API_KEY=</code> and save. This page picks it up by itself.');
      clearTimeout(S.keyTimer); S.keyTimer = setTimeout(waitForKey, 3000); // check again until the key is there
    } else { el.className = 'server ok'; $('#serverText').textContent = `Groq · ${short(d.models.chat)}`; banner(''); 
}
  } catch {
    el.className = 'server bad'; $('#serverText').textContent = 'Server offline';
    banner('The server is not running. Run <code>npm start</code> in the project folder, then refresh.');
  }
  loadVoices(); updateStart();
}
// quietly re-check every 3 s until a key appears in .env, then load everything once
async function waitForKey() {
  try { if ((await (await fetch('/api/config')).json()).ready) return checkServer(); } catch { /* server restarting */ 
}
  S.keyTimer = setTimeout(waitForKey, 3000);
}

// ---------------------------------------------------------------- setup screen
const roleSel = $('#role');
Object.keys(ROLES).forEach(r => roleSel.add(new Option(r, r)));
if (prefs.role && ROLES[prefs.role]) roleSel.value = prefs.role;
$('#name').value = prefs.name || '';
$('#resume').value = prefs.resume || '';
for (const k of ['round', 'level']) if (prefs[k]) setSeg(k, prefs[k]);
if (prefs.count) $('#qNum').value = prefs.count;
if (prefs.autoStop === false) $('#autoStop').checked = false;
if (prefs.useCam === false) $('#useCam').checked = false;
if (prefs.practice === false) $('#practice').checked = false;

function segVal(name) { return $(`.seg[data-name="${name}"] .on`)?.dataset.v; }
function setSeg(name, v) { $$(`.seg[data-name="${name}"] button`).forEach(b => b.classList.toggle('on', b.dataset.v === String(v))); }
$$('.seg').forEach(seg => seg.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  setSeg(seg.dataset.name, b.dataset.v);
  if (seg.dataset.name === 'round') { chosenTopics = new Set(); renderTopics(); }
}));

function topicList() { return segVal('round') === 'HR' ? HR_TOPICS : [...ROLES[roleSel.value], ...extraTopics]; }
function renderTopics() {
  const list = topicList();
  chosenTopics = new Set([...chosenTopics].filter(t => list.includes(t)));
  if (!chosenTopics.size) list.slice(0, 3).forEach(t => chosenTopics.add(t));
  $('#topics').innerHTML = list.map(t => `<button type="button" class="${chosenTopics.has(t) ? 'on' : ''}" data-t="${esc(t)}">${esc(t)}</button>`).join('');
}
$('#topics').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const t = b.dataset.t;
  if (chosenTopics.has(t)) { if (chosenTopics.size > 1) chosenTopics.delete(t); } else chosenTopics.add(t);
  renderTopics();
});
$('#customTopic').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const t = e.target.value.trim(); if (!t) return;
  if (segVal('round') === 'HR') setSeg('round', 'Technical');
  extraTopics.add(t); chosenTopics.add(t); e.target.value = ''; renderTopics();
});
roleSel.addEventListener('change', () => { chosenTopics = new Set(); renderTopics(); });
$('#name').addEventListener('input', updateStart);
renderTopics();

function updateStart() {
  const serverOk = S.ready || S.mock;
  const devicesOk = Boolean(S.stream); // the mic is required (the camera is optional)
  $('#start').disabled = !(serverOk && devicesOk && $('#name').value.trim());
  $('#start').textContent = !serverOk ? (S.models ? 'Add your Groq key to .env' : 'Waiting for the server…') : !devicesOk ? 'Allow the mic first' : !$('#name').value.trim() ? 'Enter your name' : 'Start interview';
}

function renderMemory() {
  const sessions = load('ira.sessions', []);
  const note = $('#memoryNote');
  if (!sessions.length) { note.hidden = true; return; }
  const last = sessions[sessions.length - 1];
  note.hidden = false;
  note.innerHTML = `<b>KOORO remembers:</b> ${sessions.length} past session${sessions.length > 1 ? 's' : ''}. Last score <b>${last.overall}/100</b>${last.weak?.length ? `. KOORO will revisit <b>${esc(last.weak.slice(0, 2).join(', '))}</b>.` : '.'}`;
}
renderMemory();

// ---------------------------------------------------------------- camera + mic
const buf = new Float32Array(1024);
async function allowDevices(withCam = true) {
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  try {
    if (withCam === false) { S.stream = await navigator.mediaDevices.getUserMedia({ audio }); $('#useCam').checked = false; }
    else S.stream = await navigator.mediaDevices.getUserMedia({ audio, video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } });
  } catch {
    try { S.stream = await navigator.mediaDevices.getUserMedia({ audio }); toast('No camera found. Continuing with the mic only.'); }
    catch {
      S.noMic = true;
      $('#devNote').textContent = 'No mic access. KOORO needs your mic: click the camera/mic icon in the address bar, allow the microphone, then try again.';
      toast('KOORO needs your microphone. Allow it from the browser address bar and try again.', true);
      updateStart(); return;
    }
  }
  S.noMic = false;
  S.hasCam = S.stream.getVideoTracks().length > 0;
  $('#camSetup').srcObject = S.stream; $('#camRoom').srcObject = S.stream;
  $('#camOff').hidden = S.hasCam; $('#camRoomOff').hidden = S.hasCam;
  S.audioCtx = S.audioCtx || new AudioContext();
  S.analyser = S.audioCtx.createAnalyser(); S.analyser.fftSize = 1024;
  S.audioCtx.createMediaStreamSource(S.stream).connect(S.analyser);
  S.mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(t => window.MediaRecorder?.isTypeSupported(t)) || '';
  $('#allow').textContent = S.hasCam ? 'Camera & mic ready' : 'Mic ready (no camera)'; $('#allow').disabled = true; 
$('#allowMic').hidden = true;
  $('#devNote').textContent = 'Say something. The green bar should move.';
  meterLoop(); updateStart();
  if (!S.proctor) loadProctor(); // tab / paste checks work without a camera too; face tracking only runs with one
}
$('#allow').addEventListener('click', () => allowDevices(true));
$('#allowMic').addEventListener('click', () => allowDevices(false));

// ---------------------------------------------------------------- proctoring (runs on this laptop)
async function loadProctor() {
  try {
    const { Proctor } = await import('./proctor.js');
    S.proctor = new Proctor({ video: $('#camRoom'), overlay: $('#faceBox'), onAlert: proctorAlert });
    const ok = await S.proctor.load();
    $('#mProctor').textContent = ok ? 'face tracking' : 'tabs only';
  } catch (e) { console.warn(e); }
}
const PROC_TEXT = { ok: 'Proctoring on', away: 'Look at the screen', noface: 'Face not visible', multi: 'More than one person' };
// big, unmissable warning in the middle-top of the room
const BIG = { away: 'Look at the screen', noface: 'Face not visible', multi: 'Another person detected', tab: 'You left the interview tab', blur: 'You switched windows', paste: 'Pasted answer detected', fullscreen: 'You left full screen' 
};
function bigAlert(type, sticky) {
  const el = $('#bigAlert'); if (!el) return;
  clearTimeout(S.bigT);
  if (!type || type === 'ok') { el.hidden = true; return; }
  el.className = 'big-alert ' + (type === 'away' ? 'warn' : 'bad');
  el.querySelector('b').textContent = BIG[type] || type; el.hidden = false;
  if (!sticky) S.bigT = setTimeout(() => { el.hidden = true; }, 3200);
}
function proctorAlert(type, text) {
  const badge = $('#procBadge');
  if (type === 'status') {
    badge.className = 'proc ' + text; badge.querySelector('b').textContent = PROC_TEXT[text] || text;
    if (document.body.dataset.screen === 'room' && !S.ended) {
      bigAlert(text, true);
      // eye-contact chip changes the instant the face turns away or leaves
      if (text !== 'ok') chip('#cEye', { away: 'Away', noface: 'No face', multi: '2 people' }[text] || text, false, text === 'away');
    }
    return;
  }
  if (!S.history || S.ended) return;
  if (['tab', 'blur', 'paste', 'fullscreen'].includes(type)) bigAlert(type);
  addLog('warn', text);
  if (type === 'tab' || type === 'blur' || type === 'paste' || type === 'fullscreen') toast(`Proctor alert: ${text}. This goes in your report.`, true);
}

function meterLoop() {
  if (!S.analyser) return;
  S.analyser.getFloatTimeDomainData(buf);
  let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  S.level = Math.max(Math.sqrt(sum / buf.length), S.level * 0.86);
  if (document.body.dataset.screen === 'setup') $('#micBar').style.width = Math.min(100, S.level * 700) + '%';
  else if (document.body.dataset.screen === 'room') drawWave();
  if (S.listening) bot.setLevel(Math.min(1, S.level * 9));
  requestAnimationFrame(meterLoop);
}
function drawWave() {
  const c = $('#wave'), g = c.getContext('2d'), W = c.width, H = c.height;
  g.clearRect(0, 0, W, H);
  g.strokeStyle = S.listening ? '#45d69b' : '#2a3858'; g.lineWidth = 3; g.lineCap = 'round';
  g.beginPath();
  const n = 60;
  for (let i = 0; i < n; i++) {
    const v = S.listening ? buf[Math.floor(i * buf.length / n)] : 0;
    const x = (i / (n - 1)) * W, y = H / 2 + clamp(v * 7, -1, 1) * (H / 2 - 4);
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  }
  g.stroke();
}

function snapshot() {
  const v = $('#camRoom');
  if (!S.hasCam || !v.videoWidth) return null;
  const c = document.createElement('canvas'); c.width = 512; c.height = Math.round(512 * v.videoHeight / v.videoWidth);
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
}

// ---------------------------------------------------------------- voice (speaking)
let voices = [];
function voiceScore(v) {
  let s = 0;
  if (/en-IN/i.test(v.lang)) s += 5;
  if (/natural|neural|premium|enhanced/i.test(v.name)) s += 4;
  if (/google/i.test(v.name)) s += 2;
  if (/female|samantha|veena|neerja|aria|jenny|zira|karen|moira/i.test(v.name)) s += 1;
  return s;
}
function loadVoices() {
  voices = (window.speechSynthesis?.getVoices() || []).filter(v => /^en/i.test(v.lang));
  const sel = $('#voice'); const prev = sel.value || prefs.voice;
  sel.innerHTML = '';
  if (S.models?.voice === 'pocket' && S.voiceReady) sel.add(new Option(`KOORO's voice (Pocket TTS${S.models.pocketVoice ? ' · ' + S.models.pocketVoice : ''})`, 'pocket'));
  if (S.models?.voice === 'groq') sel.add(new Option(`Natural voice (Groq ${short(S.models.tts)})`, 'groq'));
  [...voices].sort((a, b) => voiceScore(b) - voiceScore(a)).forEach(v => sel.add(new Option(`${v.name} (${v.lang})`, v.name)));
  if (!sel.options.length) sel.add(new Option('Default voice', ''));
  sel.value = [...sel.options].some(o => o.value === prev) && !(sel.options[0].value === 'pocket' && prev !== 'pocket') ? prev : sel.options[0].value;
}
if (window.speechSynthesis) speechSynthesis.onvoiceschanged = loadVoices;
loadVoices();

async function say(text) {
  if (!text || (S.ended && !S.closing)) return;
  setState('speaking'); bot.setSpeaking(true);
  try {
    if ($('#voice').value === 'pocket') {
      try { await sayPocket(text); return; } catch (e) {
        console.warn(e);
        if (e.played) return;
        toast(`Pocket TTS voice failed (${e.message}). Using the browser voice.`);
      }
    }
    if ($('#voice').value === 'groq') {
      try { await sayGroq(text); return; } catch (e) { console.warn(e); toast('Natural voice unavailable right now. Using the browser voice.'); }
    }
    await sayBrowser(text, $('#voice').value);
  } finally { bot.setSpeaking(false); bot.setLevel(0); }
}
function sayBrowser(text, name) {
  return new Promise(resolve => {
    if (!window.speechSynthesis) return resolve();
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = voices.find(x => x.name === name); if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = 1; u.pitch = 1.05;
    let started = false, done = false;
    const finish = () => { if (done) return; done = true; clearInterval(poll); clearTimeout(cap); 
clearTimeout(noStart); resolve(); };
    u.onstart = () => { started = true; }; u.onend = finish; u.onerror = finish;
    speechSynthesis.speak(u);
    // Chrome sometimes never fires "end": watch the speaking flag, plus a hard time limit
    const poll = setInterval(() => { if (speechSynthesis.speaking) started = true; else if (started) finish(); }, 200);
    const cap = setTimeout(finish, 3000 + text.length * 110);
    const noStart = setTimeout(() => { if (!started) finish(); }, 4000); // no voices installed: don't hang
    S.stopSpeech = () => { speechSynthesis.cancel(); finish(); };
  });
}
function chunkText(text, max = 190) {
  const parts = []; let cur = '';
  for (const s of text.match(/[^.!?]+[.!?]*\s*/g) || [text]) {
    if ((cur + s).length > max && cur) { parts.push(cur.trim()); cur = ''; }
    cur += s;
    while (cur.length > max) { const cut = cur.lastIndexOf(' ', max); parts.push(cur.slice(0, cut > 40 ? cut : max).trim()); cur = cur.slice(cut > 40 ? cut : max); }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}
// KOORO's voice: Pocket TTS streams a WAV; we play the PCM as it arrives (gapless) and read
// the loudness + pitch of the audio to move KOORO's mouth, exactly like the KOORO app does.
async function streamWav(reader, schedule) {
  let pending = new Uint8Array(0), started = false, rate = 24000;
  for (;;) {
    const { value, done } = await reader.read();
    if (value) { const n = new Uint8Array(pending.length + value.length); n.set(pending); n.set(value, pending.length); pending = n; }
    if (!started) {
      if (pending.length < 12) { if (done) break; continue; }
      const dv = new DataView(pending.buffer, pending.byteOffset, pending.byteLength);
      let off = 12, dataAt = -1;
      while (off + 8 <= pending.length) {
        const id = String.fromCharCode(...pending.subarray(off, off + 4));
        const size = dv.getUint32(off + 4, true);
        if (id === 'fmt ' && off + 16 <= pending.length) rate = dv.getUint32(off + 12, true);
        if (id === 'data') { dataAt = off + 8; break; }
        off += 8 + size;
      }
      if (dataAt < 0 || dataAt > pending.length) { if (done) break; continue; }
      pending = pending.subarray(dataAt); started = true;
    }
    const usable = pending.length - (pending.length % 2);
    if (usable >= 9600 || (done && usable > 0)) { schedule(pending.subarray(0, usable), rate); pending = pending.subarray(usable); }
    if (done) break;
  }
}
async function sayPocket(text) {
  const ctx = S.audioCtx || (S.audioCtx = new AudioContext());
  if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
  const an = ctx.createAnalyser(); an.fftSize = 1024; an.smoothingTimeConstant = 0.15; an.connect(ctx.destination);
  const td = new Float32Array(an.fftSize), fd = new Uint8Array(an.frequencyBinCount);
  const sources = new Set(), ctrl = new AbortController(), mouth = [];
  let nextTime = 0, stopped = false, played = false, raf = 0;
  S.stopSpeech = () => { stopped = true; ctrl.abort(); sources.forEach(x => { try { x.stop(); } catch { /* done */ } }); sources.clear(); };
  const schedule = (bytes, rate) => {
    if (stopped || bytes.length < 2) return;
    const pcm = new Int16Array(bytes.slice().buffer, 0, bytes.length >> 1);
    const buf = ctx.createBuffer(1, pcm.length, rate), ch = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(an);
    const at = Math.max(nextTime, ctx.currentTime + 0.05);
    src.start(at); nextTime = at + buf.duration; played = true;
    sources.add(src); src.onended = () => sources.delete(src);
    // mouth timeline for this chunk: loudness + "roundness" every 1/60 s, played against the real audio clock
    const step = Math.max(1, Math.round(rate / 60)), frames = [];
    for (let i = 0; i < ch.length; i += step) {
      let sum = 0, zc = 0; const end = Math.min(ch.length, i + step);
      for (let j = i; j < end; j++) { sum += ch[j] * ch[j]; if (j > i && (ch[j] > 0) !== (ch[j - 1] > 0)) zc++; }
      frames.push([Math.sqrt(sum / (end - i)), zc / (end - i)]);
    }
    mouth.push({ at, fps: rate / step, frames });
  };
  const lip = () => {
    // what the listener hears right now = scheduled time minus the speakers' output delay
    const now = ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0);
    while (mouth.length && now > mouth[0].at + mouth[0].frames.length / mouth[0].fps) mouth.shift();
    const seg = mouth[0];
    if (seg && now >= seg.at) {
      const [rms, zcr] = seg.frames[Math.min(seg.frames.length - 1, Math.floor((now - seg.at) * seg.fps))];
      const level = clamp((rms - 0.01) * 8, 0, 1);
      bot.setLevel(level, level > 0.08 && zcr < 0.05 ? 0.7 : 0); // low, voiced sounds → rounder "oo" mouth
    } else bot.setLevel(0);
    raf = requestAnimationFrame(lip);
  };
  lip();
  try {
    for (const part of chunkText(text, 260)) {
      if (stopped) break;
      const r = await fetch('/api/speak', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: part }), signal: ctrl.signal });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `voice server answered ${r.status}`);
      await streamWav(r.body.getReader(), schedule);
    }
    while (!stopped && ctx.currentTime < nextTime) await sleep(60);
  } catch (e) {
    if (stopped) return;
    e.played = played; throw e;
  } finally { cancelAnimationFrame(raf); bot.setLevel(0); setTimeout(() => an.disconnect(), 200); }
}
async function sayGroq(text) {
  const ctx = S.audioCtx || (S.audioCtx = new AudioContext());
  const get = p => fetch('/api/speak', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: p }) })
    .then(async r => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error?.message || 'TTS failed'); return r.arrayBuffer(); });
  const parts = chunkText(text);
  let next = get(parts[0]);
  for (let i = 0; i < parts.length; i++) {
    const data = await next;
    if (i + 1 < parts.length) next = get(parts[i + 1]);
    const audio = await ctx.decodeAudioData(data);
    const stopped = await new Promise(res => {
      const src = ctx.createBufferSource(); src.buffer = audio;
      const an = ctx.createAnalyser(); an.fftSize = 512; src.connect(an); an.connect(ctx.destination);
      const d = new Float32Array(512); let raf, stop = false;
      const tick = () => { an.getFloatTimeDomainData(d); let s = 0; for (const x of d) s += x * x; 
bot.setLevel(Math.sqrt(s / d.length) * 3); raf = requestAnimationFrame(tick); };
      src.onended = () => { cancelAnimationFrame(raf); res(stop); };
      S.stopSpeech = () => { stop = true; try { src.stop(); } catch { /* already stopped */ } };
      src.start(); tick();
    });
    if (stopped || (S.ended && !S.closing)) break;
  }
}

// ---------------------------------------------------------------- listening (mic → answer)
function startCaptions(onText) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return null;
  const r = new SR(); r.continuous = true; r.interimResults = true; r.lang = 'en-IN';
  let final = '', active = true;
  r.onresult = e => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) final += e.results[i][0].transcript + ' '; else interim += e.results[i][0].transcript;
    }
    onText((final + interim).trim());
  };
  r.onend = () => { if (active) { try { r.start(); } catch { /* restarting too fast */ } } };
  r.onerror = e => { if (/not-allowed|service-not-allowed|network/.test(e.error)) active = false; };
  try { r.start(); } catch { return null; }
  return { stop() { active = false; try { r.stop(); } catch { /* fine */ } }, text: () => final.trim() };
}
function renderCaption(text) {
  const c = $('#caption'); c.dataset.text = text;
  c.textContent = text.length > 220 ? '…' + text.slice(-220) : text;
}

function listen() {
  return new Promise(resolve => {
    const t0 = performance.now(); S.listenT0 = t0;
    const chunks = []; let rec = null;
    if (S.stream?.getAudioTracks().length && window.MediaRecorder) {
      try {
        rec = new MediaRecorder(new MediaStream(S.stream.getAudioTracks()), S.mime ? { mimeType: S.mime } : undefined);
        rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
        rec.start(250);
      } catch (e) { console.warn(e); rec = null; }
    }
    const cap = S.typing ? null : startCaptions(renderCaption);
    S.proctor?.beginAnswer();
    let visionP = null;
    const snapTimer = setTimeout(() => { visionP = observe(); }, 3500);

    // simple voice-activity detection: when did they start, how long were the pauses?
    const TH = 0.02;
    let firstVoice = null, lastVoice = null, silentSince = null, pauses = 0, pauseMs = 0, longest = 0, finished = false;
    const vad = setInterval(() => {
      const now = performance.now();
      if (S.level > TH && !S.typing) {
        if (firstVoice === null) firstVoice = now;
        if (silentSince !== null && lastVoice !== null) {
          const gap = now - silentSince;
          if (gap > 2000) { pauses++; pauseMs += gap; }
          longest = Math.max(longest, gap);
        }
        silentSince = null; lastVoice = now;
      } else if (silentSince === null) silentSince = now;
      const quiet = firstVoice !== null && silentSince !== null ? now - silentSince : 0;
      let p = 0;
      if (S.cfg.autoStop && !S.typing && quiet > 1200 && now - t0 > 3000) {
        p = clamp((quiet - 1200) / 2800, 0, 1);
        if (quiet > 4000) finish('done');
      }
      $('#doneRing').style.setProperty('--p', p * 100 + '%');
      if (now - t0 > 180000) finish('done');
    }, 50);

    function finish(how) {
      if (finished) return; finished = true;
      clearInterval(vad); clearTimeout(snapTimer); cap?.stop();
      $('#doneRing').style.setProperty('--p', '0%');
      const result = {
        how, live: cap?.text() || $('#caption').dataset.text || '', typed: S.typing ? $('#typed').value.trim() : '',
        ms: performance.now() - t0,
        firstVoice: firstVoice === null ? null : (firstVoice - t0) / 1000,
        speakMs: firstVoice === null ? 0 : Math.max(0, lastVoice - firstVoice - pauseMs),
        pauses, longest: longest / 1000,
        visionP: visionP || (how === 'done' ? observe() : null),
        proctor: S.proctor?.endAnswer() || null,
      };
      if (rec && rec.state !== 'inactive') {
        rec.onstop = () => resolve({ ...result, blob: new Blob(chunks, { type: rec.mimeType || S.mime || 'audio/webm' }) });
        rec.stop();
      } else resolve(result);
    }
    S.listenCtl = finish;
  });
}

async function listenPhase() {
  loopStep('listen'); setState('listening'); S.listening = true;
  $('#caption').dataset.text = '';
  $('#caption').innerHTML = `<span class="hint">${S.typing ? 'Type your answer below, then press Done.' : 'Listening… answer out loud, then click Done (or press Space).'}</span>`;
  $('#typed').value = '';
  setButtons(true);
  const ans = await listen();
  S.listening = false; S.listenCtl = null; bot.setLevel(0);
  setButtons(false);
  return ans;
}
function setButtons(on) {
  for (const id of ['#done', '#repeat', '#skip', '#typeBtn']) $(id).disabled = !on;
  if (S.noMic) $('#typeBtn').disabled = true;
}

// ---------------------------------------------------------------- observe + judge
async function observe() {
  if (!S.cfg?.useCam || !S.hasCam) return null;
  const img = snapshot(); if (!img) return null;
  const f = $('#flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
  try {
    const o = await llm([{ role: 'user', content: [{ type: 'text', text: VISION_PROMPT }, { type: 'image_url', image_url: { url: img } }] }],
      { vision: true, temperature: 0.1, max_tokens: 800 });
    if (o.eye_contact && !S.proctor?.ready) {
      const el = $('#cEye'); if (/%/.test(el.textContent)) return; el.textContent = o.face_visible === false ? 'no face' : o.eye_contact;
      el.style.color = o.eye_contact === 'good' ? 'var(--green)' : o.eye_contact === 'partial' ? 'var(--amber)' : 'var(--red)';
    }
    return o;
  } catch (e) { console.warn('vision', e); return null; }
}

const FILLER_RE = /\b(u+m+|u+h+|uhm|erm|hmm+|basically|actually|you know|i mean|kind of|sort of)\b/gi;
function metricsFrom(text, ans) {
  const words = (text.match(/[A-Za-z0-9'+#]+/g) || []).length;
  const typed = Boolean(ans.typed);
  // speaking time: from the first word to the last, minus long pauses (never less than 60% of the time after starting)
  const afterStart = Math.max(1, ans.ms / 1000 - (ans.firstVoice || 0));
  const speakSec = Math.max(ans.speakMs / 1000, afterStart * 0.6, 1);
  const src = ((ans.live || '').match(FILLER_RE) || []).length > (text.match(FILLER_RE) || []).length ? ans.live : text;
  const fillers = (src.match(FILLER_RE) || []).map(w => w.toLowerCase().replace(/^u+m+$/, 'um').replace(/^u+h+$/, 'uh').replace(/^h+m+$/, 'hmm'));
  const counts = {}; fillers.forEach(w => { counts[w] = (counts[w] || 0) + 1; });
  return {
    typed, words, seconds: Math.round(ans.ms / 1000),
    wpm: typed || !words || ans.firstVoice === null ? 0 : Math.round(words / (speakSec / 60)),
    fillers: fillers.length,
    fillerText: Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([w, n]) => `${w} ×${n}`).join(', '),
    pauses: ans.pauses || 0, longest: Math.round((ans.longest || 0) * 10) / 10,
    startDelay: ans.firstVoice === null ? null : Math.round(ans.firstVoice * 10) / 10,
  };
}
function camText(t) {
  const p = t.proctor, o = t.camera, parts = [];
  if (p) parts.push(`tracked on the laptop during the answer: face visible ${p.facePct}% of the time, looking at the screen ${p.eyePct}%, looked away ${p.lookAways} times${p.multi ? ', another person appeared in frame' : ''}, expression mostly ${p.mood}`);
  if (o) parts.push(`snapshot: posture ${o.posture}, looks ${o.expression}. ${o.note || ''}`);
  return parts.join('; ') || 'not available';
}

async function evaluate(t) {
  const m = t.metrics;
  const speech = m.typed ? 'Typed answer (no speech data).'
    : `${m.seconds}s, ${m.words} words, ${m.wpm} words/min, fillers ${m.fillers}${m.fillers ? ` (${m.fillerText})` : ''}, long pauses ${m.pauses}, started speaking after ${m.startDelay ?? '?'}s.`;
  const e = await llm([{ role: 'system', content: EVAL_PROMPT }, { role: 'user', content:
    `Role: ${S.cfg.role} (${S.cfg.level}). Round: ${S.cfg.round}.
Question [${t.topic}]: ${t.question}
Answer (speech-to-text): <answer>${t.answer.slice(0, 2500)}</answer>
Speech: ${speech}
Camera: ${camText(t)}` }], { schema: JUDGE_SCHEMA, reasoning: 'medium', temperature: 0, max_tokens: 2500 });
  return strictScores(e, Boolean(t.answer));
}

// Keep the scores honest: they must match what was actually said
function strictScores(e, answered = true) {
  for (const k of ['technical', 'communication', 'confidence']) e[k] = clamp(Math.round(Number(e[k]) || 0), 0, 10);
  e.key_points = Array.isArray(e.key_points) ? e.key_points.filter(k => k?.point) : [];
  e.mistakes = Array.isArray(e.mistakes) ? e.mistakes.filter(x => x?.correction) : [];
  if (e.key_points.length) { // coverage of the key points caps the technical score
    const val = { covered: 1, partial: 0.5, missed: 0, wrong: 0 };
    const cov = e.key_points.reduce((s, k) => s + (val[k.status] ?? 0), 0) / e.key_points.length;
    const wrong = e.key_points.filter(k => k.status === 'wrong').length;
    e.technical = Math.min(e.technical, Math.max(0, Math.round(cov * 9 + 1) - 2 * wrong));
  }
  if (e.mistakes.length) e.technical = Math.min(e.technical, Math.max(1, 8 - e.mistakes.length));
  e.communication = Math.min(e.communication, e.technical + 3);   // fluent but wrong is not good communication
  if (e.technical <= 2) e.confidence = Math.min(e.confidence, 4);
  e.verdict = e.technical >= 8 ? 'strong' : e.technical >= 6 ? 'good' : e.technical >= 4 ? 'okay' : e.technical >= 1 || answered ? 'weak' : 'no_answer';
  e.missed = e.key_points.filter(k => k.status === 'missed' || k.status === 'partial').map(k => k.point).slice(0, 4);
  return e;
}
function emptyEval(how) {
  return { technical: 0, communication: 0, confidence: 0, verdict: 'no_answer', skipped: how === 'skip', key_points: [], mistakes: [], missed: [],
    feedback: how === 'skip' ? 'You skipped this one. In a real interview, say what you do know and how you would find out the rest.' : 'KOORO could not hear an answer to this question.',
    correction: '', ideal_answer: '', tip: 'Even a partial answer beats silence: start with what you know.' };
}
const VERDICT = { strong: 'Strong answer', good: 'Good answer', okay: 'Partly right', weak: 'Wrong or weak', no_answer: 'No answer' };
function judgeCard(e) {
  const wrong = e.mistakes.map(m => `<li class="bad"><span class="lbl">You said</span>“${esc(m.said)}”<span class="lbl">Correct</span>${esc(m.correction)}</li>`).join('');
  const missed = (e.missed || []).map(p => `<li class="miss"><span class="lbl">Missed</span>${esc(p)}</li>`).join('');
  return `<div class="judge v-${e.verdict}"><div class="judge-top"><b>${VERDICT[e.verdict] || ''}</b><span class="pill t">Tech ${e.technical}</span><span class="pill c">Comm ${e.communication}</span><span class="pill f">Conf ${e.confidence}</span></div>${wrong || missed ? `<ul>${wrong}${missed}</ul>` : ''}</div>`;
}

async function nextQuestion() {
  const k = S.history.length + 1;
  const hist = S.history.map((h, i) => `Q${i + 1} [${h.topic}${h.type === 'followup' ? ', follow-up' : ''}]: ${h.question}\nCandidate: ${(h.answer || '(no answer)').slice(0, 700)}`).join('\n\n');
  const q = await llm([{ role: 'system', content: interviewerPrompt(k) },
    { role: 'user', content: `${hist ? `Interview so far:\n${hist}\n\n` : ''}Now ask question ${k} of ${S.cfg.count}. JSON only.` }],
  { temperature: 0.7, max_tokens: 900 });
  if (!q.question) throw new Error('The model returned no question');
  return q;
}
function backupQuestion() {
  const asked = new Set(S.history.map(h => h.question));
  const q = BACKUP_Q.find(x => !asked.has(x)) || BACKUP_Q[0];
  return { reaction: 'Okay.', question: q, topic: 'General', type: 'concept', gesture: 'explain' };
}

// ---------------------------------------------------------------- the interview loop
function readConfig() {
  return {
    name: $('#name').value.trim(), role: roleSel.value, round: segVal('round'), level: segVal('level'),
    count: Math.min(50, Math.max(1, Math.round(Number($('#qNum').value) || 5))), topics: [...chosenTopics], resume: $('#resume').value.trim(),
    autoStop: $('#autoStop').checked, useCam: $('#useCam').checked, practice: $('#practice').checked, fullscreen: $('#fullscreen').checked,
    weak: (load('ira.sessions', []).at(-1)?.weak || []).slice(0, 3),
  };
}

async function startInterview(cfg) {
  S.cfg = cfg;
  save('ira.prefs', { ...cfg, weak: undefined, topics: cfg.topics, extraTopics: [...extraTopics], voice: $('#voice').value });
  Object.assign(S, { history: [], ended: false, finishing: false, closing: false, typing: S.noMic });
  $('#typed').hidden = !S.typing; document.body.classList.toggle('typing', S.typing);
  $('#camRoomOff').hidden = S.hasCam;
  if (!S.hasCam || !cfg.useCam) { $('#cEye').textContent = 'No camera'; $('#cEye').style.color = 'var(--mute)'; }
  $('#log').innerHTML = ''; ['#cEye', '#cPace', '#cFill'].forEach(id => { $(id).textContent = '–'; $(id).style.color = ''; });
  $('#end').disabled = false;
  showScreen('room'); mountBot('#roomStage');
  S.audioCtx?.resume();
  const faceOn = Boolean(S.proctor?.ready && S.hasCam && cfg.useCam);
  S.proctor?.start({ fullscreen: cfg.fullscreen, face: faceOn }); // tab, paste and full-screen checks always run
  $('#procBadge').hidden = !faceOn;
  clearInterval(S.timer); S.timerStart = Date.now();
  S.timer = setInterval(() => { const s = Math.floor((Date.now() - S.timerStart) / 1000); $('#timer').textContent = `${String(s / 60 | 0).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }, 500);
  $('#qCount').textContent = `Q 1 / ${cfg.count}`;
  $('#qMeta').textContent = 'Welcome';
  const greet = `Hi ${cfg.name}! I'm KOORO, and I'll be your interviewer today. This is a ${cfg.round === 'HR' ? 'HR' : cfg.round.toLowerCase()} round for the ${cfg.role} role, with ${cfg.count} questions. Answer like it's the real thing. Let's begin.`;
  typeOut($('#qText'), greet); addLog('ira', greet);
  loopStep('think'); bot.gesture('wave');
  const [, q] = await Promise.all([say(greet), nextQuestion().catch(e => e)]);
  if (S.ended) return;
  if (q instanceof Error) { toast(`KOORO's brain didn't answer: ${q.message}`, true); return runTurn(backupQuestion()); }
  runTurn(q);
}

async function runTurn(q) {
  if (S.ended) return;
  const k = S.history.length + 1;
  const turn = { question: q.question, topic: q.topic || 'General', type: q.type || 'concept' };
  $('#qCount').textContent = `Q ${k} / ${S.cfg.count}`;
  $('#qMeta').textContent = `Question ${k} · ${turn.topic}${turn.type === 'followup' ? ' · follow-up' : ''}`;
  typeOut($('#qText'), turn.question);
  const spoken = q.reaction ? `${q.reaction} ${turn.question}` : turn.question;
  addLog('ira', spoken);
  // SPEAK
  loopStep('speak');
  bot.gesture(q.gesture === 'point' ? 'point' : q.gesture === 'tilt' ? 'tilt' : 'explain');
  await say(spoken);
  if (S.ended) return;

  // LISTEN (one retry if nothing was heard)
  let ans;
  for (let attempt = 0; ; attempt++) {
    ans = await listenPhase();
    if (S.ended) return;
    if (ans.how === 'repeat') { loopStep('speak'); bot.gesture('explain'); await say(turn.question); if (S.ended) 
return; continue; }
    loopStep('observe'); setState('thinking'); bot.gesture('think');
    $('#caption').innerHTML = '<span class="hint">KOORO is thinking…</span>';
    turn.answer = ans.how === 'skip' ? '' : ans.typed;
    if (!turn.answer && ans.how !== 'skip' && ans.blob?.size > 1500) {
      try { turn.answer = String((await post('/api/transcribe', ans.blob, ans.blob.type || 'audio/webm')).text || '').trim(); }
      catch (e) { console.warn(e); toast(`Speech-to-text failed (${e.message}). Using live captions instead.`); }
    }
    if (!turn.answer && ans.how !== 'skip') turn.answer = (ans.live || '').trim();
    // Whisper sometimes "hears" a word or two in pure silence: ignore that
    if (!ans.typed && ans.firstVoice === null && turn.answer.split(/\s+/).length < 4) turn.answer = '';
    if (turn.answer || ans.how !== 'done' || attempt > 0) break;
    bot.gesture('tilt');
    await say("Sorry, I couldn't hear you. Please check your mic and answer once more.");
    if (S.ended) return;
  }

  // OBSERVE: speech numbers + camera
  turn.metrics = metricsFrom(turn.answer, ans);
  if (turn.answer) addLog('you2', turn.answer);
  if (turn.metrics.wpm) {
    const ok = turn.metrics.wpm >= 110 && turn.metrics.wpm <= 165;
    $('#cPace').textContent = `${turn.metrics.wpm} wpm`; $('#cPace').style.color = ok ? 'var(--green)' : 'var(--amber)';
  }
  if (turn.answer && !turn.metrics.typed) {
    $('#cFill').textContent = turn.metrics.fillers; $('#cFill').style.color = turn.metrics.fillers > 4 ? 'var(--amber)' : 'var(--green)';
  }
  turn.proctor = ans.proctor;
  if (ans.proctor) {
    const el = $('#cEye'); el.textContent = `${ans.proctor.eyePct}%`;
    el.style.color = ans.proctor.eyePct >= 70 ? 'var(--green)' : ans.proctor.eyePct >= 45 ? 'var(--amber)' : 'var(--red)';
  }
  turn.camera = await (ans.visionP || null);

  // JUDGE (evaluator agent) and THINK (next question) run in parallel
  loopStep('judge'); setState('judging');
  S.history.push(turn);
  const last = S.history.length >= S.cfg.count;
  const evalP = turn.answer ? evaluate(turn).catch(e => { console.warn(e); toast(`Scoring failed: ${e.message}`, true); return null; }) : Promise.resolve(emptyEval(ans.how));
  const nextP = last ? null : nextQuestion().catch(e => e);
  turn.eval = await evalP;
  if (S.ended && !S.finishing) return;
  let corrected = false;
  if (turn.eval) {
    const e = turn.eval;
    // like a real interviewer: no verdict and no correction during the interview (the review comes at the end)
    bot.gesture('nod');
  }
  if (last) return finish();
  loopStep('think'); setState('thinking');
  let nq = await nextP;
  if (nq instanceof Error) { console.warn(nq); nq = await nextQuestion().catch(() => backupQuestion()); }
  if (corrected && nq) nq = { ...nq, reaction: 'Okay, next one.' };
  await sleep(350);
  runTurn(nq);
}

// End-of-interview review: for each answer, what was good and how it could be answered better.
async function reviewAnswers(scored) {
  for (let i = 0; i < scored.length && !S.skipReview; i++) {
    const h = scored[i], e = h.eval;
    $('#qMeta').textContent = `Review · Question ${i + 1} of ${scored.length}`;
    typeOut($('#qText'), h.question);
    addLog('ev', '', judgeCard(e));
    const good = ['strong', 'good'].includes(e.verdict);
    bot.gesture(good ? 'nod' : 'tilt');
    const better = e.correction || (e.ideal_answer || '').split(/(?<=\.)\s/)[0] || '';
    const line = e.verdict === 'no_answer'
      ? `Question ${i + 1}: you didn't answer this one. ${better ? 'A good answer: ' + better : ''}`
      : `Question ${i + 1}: ${String(e.feedback || '').split(/(?<=\.)\s/)[0]} ${good && !e.correction ? 'Well answered.' : better ? 'It could be answered like this: ' + better : ''}`;
    await say(line.slice(0, 420));
    await sleep(250);
  }
}
async function finish() {
  if (S.finishing) return;
  S.finishing = true; S.ended = true; S.skipReview = false; bigAlert(null);
  S.procSummary = S.proctor?.summary() || null; S.proctor?.stop();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  S.listenCtl?.('end'); S.stopSpeech?.();
  setButtons(false); $('#end').disabled = true;
  clearInterval(S.timer);
  const scored = S.history.filter(h => h.eval);
  if (!scored.length) { toast('The interview ended before any answer was scored.'); return goSetup(); }
  loopStep('think'); setState('happy'); bot.gesture('celebrate');
  $('#qMeta').textContent = 'Interview complete'; typeOut($('#qText'), 'Preparing your report…');
  $('#caption').innerHTML = '';
  S.closing = true;
  const [, summary] = await Promise.all([
    (async () => { await say(`That's the end of our interview, ${S.cfg.name}. Thank you! Before your report, let's go through your answers.`); await reviewAnswers(scored); })(),
    summarize(scored).catch(e => { console.warn(e); return null; }),
  ]);
  typeOut($('#qText'), 'Preparing your report…');
  S.closing = false;
  renderReport(scored, summary || {});
}
function goSetup() { S.proctor?.stop(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); 
S.ended = true; clearInterval(S.timer); showScreen('setup'); mountBot('#heroStage'); setState('idle'); loopStep(null); 
renderMemory(); updateStart(); }

// ---------------------------------------------------------------- report
function aggregate(scored) {
  const avg = k => scored.reduce((s, h) => s + h.eval[k], 0) / scored.length;
  const spoken = scored.filter(h => h.metrics?.wpm);
  const cams = scored.map(h => h.camera).filter(c => c?.eye_contact);
  const mode = key => { const n = {}; cams.forEach(c => { n[c[key]] = (n[c[key]] || 0) + 1; }); return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || '–'; };
  const fillers = {}; scored.forEach(h => (h.metrics?.fillerText || '').split(', ').filter(Boolean).forEach(x => { const [w, n] = x.split(' ×'); fillers[w] = (fillers[w] || 0) + Number(n); }));
  const delays = scored.map(h => h.metrics?.startDelay).filter(x => x != null);
  const tracked = scored.map(h => h.proctor).filter(Boolean);
  const pct = k => tracked.length ? Math.round(tracked.reduce((s, p) => s + p[k], 0) / tracked.length) : null;
  return {
    t: avg('technical'), c: avg('communication'), f: avg('confidence'),
    wpm: spoken.length ? Math.round(spoken.reduce((s, h) => s + h.metrics.wpm, 0) / spoken.length) : 0,
    fillers: scored.reduce((s, h) => s + (h.metrics?.fillers || 0), 0),
    topFillers: Object.entries(fillers).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w, n]) => `${w} ×${n}`).join(', '),
    pauses: scored.reduce((s, h) => s + (h.metrics?.pauses || 0), 0),
    delay: delays.length ? Math.round(delays.reduce((a, b) => a + b, 0) / delays.length * 10) / 10 : null,
    eye: mode('eye_contact'), posture: mode('posture'), expression: mode('expression'), camNote: cams.at(-1)?.note || '',
    eyePct: pct('eyePct'), facePct: pct('facePct'), lookAways: tracked.reduce((s, p) => s + p.lookAways, 0),
  };
}
async function summarize(scored) {
  const a = aggregate(scored);
  const lines = scored.map((h, i) => `Q${i + 1} [${h.topic}] ${h.question}\nAnswer: ${(h.answer || '(none)').slice(0, 500)}\nScores: technical ${h.eval.technical}, communication ${h.eval.communication}, confidence ${h.eval.confidence}. ${h.eval.feedback || ''}`).join('\n\n');
  return llm([{ role: 'system', content: COACH_PROMPT }, { role: 'user', content:
    `Candidate: ${S.cfg.name}, ${S.cfg.role} (${S.cfg.level}), ${S.cfg.round} round.\n\n${lines}\n\nDelivery overall: ${a.wpm || '?'} words/min average, ${a.fillers} filler words (${a.topFillers || 'none'}), ${a.pauses} long pauses. Camera: looking at the screen ${a.eyePct ?? '?'}% of the time, posture ${a.posture}.` }],
  { temperature: 0.4, max_tokens: 1600 });
}
function renderReport(scored, sum) {
  const a = aggregate(scored);
  const overall = Math.round((a.t * 0.45 + a.c * 0.3 + a.f * 0.25) * 10);
  const readiness = sum.readiness || (overall >= 75 ? 'Interview-ready' : overall >= 55 ? 'Almost there' : 'Needs practice');
  const weak = Array.isArray(sum.weak_topics) && sum.weak_topics.length ? sum.weak_topics : scored.filter(h => h.eval.technical < 6).map(h => h.topic);

  // memory: remember this session in the browser
  const sessions = load('ira.sessions', []);
  sessions.push({ date: new Date().toISOString(), role: S.cfg.role, round: S.cfg.round, overall,
    t: +a.t.toFixed(1), c: +a.c.toFixed(1), f: +a.f.toFixed(1), weak: [...new Set(weak)].slice(0, 4) });
  save('ira.sessions', sessions.slice(-30));
  S.lastReport = { config: S.cfg, overall, summary: sum, aggregate: a, questions: scored };

  $('#repMeta').textContent = `${S.cfg.role} · ${S.cfg.round} round · ${S.cfg.level} · ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`;
  $('#repTitle').textContent = `${S.cfg.name}, here's your report`;
  $('#repHeadline').textContent = sum.headline || 'Here is how you did, question by question.';
  $('#repReady').textContent = S.mock ? 'Demo report (no AI)' : readiness;

  const card = (label, v, col, what) => `<div class="card score-card"><div class="top"><h3>${label}</h3><span class="num" style="color:var(${col})">${v.toFixed(1)}<small> / 10</small></span></div>
    <div class="bar"><i style="background:var(${col})" data-w="${v * 10}%"></i></div><p>${what}</p></div>`;
  $('#scores').innerHTML = card('Technical', a.t, '--sky', 'Correctness, depth and examples')
    + card('Communication', a.c, '--green', 'Structure, clarity, staying on point')
    + card('Confidence', a.f, '--amber', 'Pace, fillers, pauses, eye contact');

  const li = (k, v) => `<li><span>${k}</span><b>${esc(v)}</b></li>`;
  $('#speechStats').innerHTML = li('Average pace', a.wpm ? `${a.wpm} words/min` : '–') + li('Ideal pace', '110–160 words/min')
    + li('Filler words', a.fillers ? `${a.fillers} (${a.topFillers})` : '0') + li('Long pauses (2s+)', a.pauses)
    + li('Time to start answering', a.delay != null ? `${a.delay}s` : '–');
  $('#bodyStats').innerHTML = (a.eyePct != null ? li('Looking at the screen', `${a.eyePct}% of answer time`) + li('Face in frame', `${a.facePct}%`) + li('Looked away', `${a.lookAways} times`) : '')
    + (a.eye === '–' ? (a.eyePct == null ? li('Camera', 'not used') : '') : li('Posture', a.posture) + li('Looked', a.expression))
    + (a.camNote ? `<li><span>${esc(a.camNote)}</span></li>` : '');
  const trend = sessions.slice(-5).map(s => s.overall).join(' → ');
  $('#memoryStats').innerHTML = li('Sessions so far', sessions.length) + li('Score trend', trend)
    + li('Best score', Math.max(...sessions.map(s => s.overall))) + li('Revisit next time', weak.slice(0, 2).join(', ') || '–');

  const list = (sel, items, fallback) => { $(sel).innerHTML = (Array.isArray(items) && items.length ? items : fallback).map(x => `<li>${esc(x)}</li>`).join(''); };
  list('#strengths', sum.strengths, scored.filter(h => h.eval.technical >= 7).map(h => `Solid on ${h.topic}`).slice(0, 3).concat(['You completed the interview']).slice(0, 3));
  list('#improve', sum.improve, scored.map(h => h.eval.tip).filter(Boolean).slice(0, 3));
  list('#plan', sum.plan, ['Day 1: Revise the questions you missed', 'Day 2: Practise answers out loud', 'Day 3: Take another mock with KOORO']);

  const KP = { covered: ['✓', 'Covered'], partial: ['~', 'Partly'], missed: ['✗', 'Missed'], wrong: ['!', 'Wrong'] };
  $('#qa').innerHTML = scored.map((h, i) => {
    const e = h.eval;
    const kp = (e.key_points || []).map(k => `<li class="kp-${k.status}"><span class="mark" title="${KP[k.status]?.[1] || ''}">${KP[k.status]?.[0] || '·'}</span>${esc(k.point)}</li>`).join('');
    const wrong = (e.mistakes || []).map(m => `<li><span class="lbl">You said</span><span>“${esc(m.said)}”</span><span class="lbl ok">Correct</span><span>${esc(m.correction)}</span></li>`).join('');
    return `<article class="qa-item v-${e.verdict}">
      <header class="qa-q"><div><span class="qa-topic">Q${i + 1} · ${esc(h.topic)}${h.type === 'followup' ? ' · follow-up' : ''} · ${VERDICT[e.verdict] || ''}</span><h4>${esc(h.question)}</h4></div>
        <div class="ev"><span class="pill t">Tech ${e.technical}</span><span class="pill c">Comm ${e.communication}
</span><span class="pill f">Conf ${e.confidence}</span></div></header>
      <div class="qa-grid">
        <section class="qa-block"><h5>Your answer</h5><p class="qa-a">${h.answer ? esc(h.answer) : '<i>No answer</i>'}
</p></section>
        ${wrong ? `<section class="qa-block bad"><h5>What was wrong</h5><ul class="fix">${wrong}</ul></section>` : ''}
        ${kp ? `<section class="qa-block"><h5>Key points</h5><ul class="kp">${kp}</ul></section>` : ''}
        ${e.ideal_answer ? `<section class="qa-block good"><h5>Correct answer</h5><p>${esc(e.ideal_answer)}</p> </section>` : ''}
        <section class="qa-block"><h5>Feedback</h5><p>${esc(e.feedback || '')}</p>${e.tip ? `<p class="tip"> <b>Delivery tip:</b> ${esc(e.tip)}</p>` : ''}</section>
      </div></article>`;
  }).join('');

  // proctoring summary
  const P = S.procSummary;
  $('#procCard').hidden = !P;
  if (P) {
    const col = P.score >= 85 ? 'green' : P.score >= 60 ? 'amber' : 'red';
    const fmtT = t => `${String(t / 60 | 0).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    $('#procCard').innerHTML = `<div class="proc-head"><h3>Proctoring</h3><span class="proc-score t-${col}">Integrity ${P.score}/100</span></div>
      <div class="proc-chips">
        <span><b>${P.tab}</b> tab / window switches</span><span><b>${P.noface}</b> times out of frame</span>
        <span><b>${P.multi}</b> extra person alerts</span><span><b>${P.away}</b> look-aways</span><span><b>${P.paste}
</b> pasted answers</span>
        ${S.cfg.fullscreen ? `<span><b>${P.fullscreen}</b> full-screen exits</span>` : ''}
      </div>
      ${P.events.length ? `<ol class="proc-log">${P.events.map(ev => `<li><time>${fmtT(ev.t)}</time>${esc(ev.text)}
</li>`).join('')}</ol>` : '<p class="tiny">No alerts. Clean interview.</p>'}
      ${P.tracked ? '' : '<p class="tiny">Face tracking was not available, so only tab switches and pastes were checked.</p>'}`;
  }

  showScreen('report'); mountBot('#repStage'); setState('happy'); loopStep(null); bot.gesture('celebrate');
  document.body.style.setProperty('--state', `var(${overall >= 75 ? '--green' : overall >= 55 ? '--sky' : '--amber'})`);
  const ring = $('#ringFill'); ring.style.strokeDashoffset = 326.7;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    ring.style.strokeDashoffset = 326.7 * (1 - overall / 100);
    $$('.score-card .bar i').forEach(i => { i.style.width = i.dataset.w; });
  }));
  const n = $('#overall'); const t0 = performance.now();
  const count = () => { const p = Math.min(1, (performance.now() - t0) / 1400); n.textContent = Math.round(overall * (1 - (1 - p) ** 3)); if (p < 1) requestAnimationFrame(count); };
  count();
}

// ---------------------------------------------------------------- buttons + keys
$('#setupForm').addEventListener('submit', e => {
  e.preventDefault(); if ($('#start').disabled) return;
  S.audioCtx = S.audioCtx || new AudioContext(); S.audioCtx.resume(); // audio must start from a click
  if ($('#fullscreen').checked) document.documentElement.requestFullscreen?.().catch(() => {});
  startInterview(readConfig());
});
$('#done').addEventListener('click', () => S.listenCtl?.('done'));
$('#repeat').addEventListener('click', () => S.listenCtl?.('repeat'));
$('#skip').addEventListener('click', () => S.listenCtl?.('skip'));
$('#typeBtn').addEventListener('click', () => {
  S.typing = !S.typing; $('#typed').hidden = !S.typing; document.body.classList.toggle('typing', S.typing); 
$('#typeBtn').textContent = S.typing ? 'Speak instead' : 'Type instead';
  if (S.typing) $('#typed').focus();
});
$('#end').addEventListener('click', () => { if (S.history.some(h => h.eval)) finish(); else { S.stopSpeech?.(); S.listenCtl?.('end'); goSetup(); } });
$('#again').addEventListener('click', () => startInterview({ ...S.cfg, weak: (load('ira.sessions', []).at(-1)?.weak || []).slice(0, 3) }));
$('#newSetup').addEventListener('click', goSetup);
$('#print').addEventListener('click', () => window.print());
$('#json').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(S.lastReport, null, 2)], { type: 'application/json' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: `interview-report-${Date.now()}.json` });
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});
document.addEventListener('keydown', e => {
  if (document.body.dataset.screen !== 'room' || $('#done').disabled) return;
  const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  if ((e.code === 'Space' && !inField) || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); 
S.listenCtl?.('done'); }
});

checkServer();
updateStart();

// setup screen: first tap anywhere brings in the form and tucks KOORO + title into the top-left corner
addEventListener('click', e => { if (document.body.dataset.screen === 'setup' && !e.target.closest?.('#setupForm')) document.documentElement.classList.add('form-on'); });

// Live numbers while the candidate is answering (updated twice a second), so the chips are never stale.
function chip(id, text, good, warn) {
  const el = $(id); el.textContent = text;
  el.style.color = good ? 'var(--green)' : warn ? 'var(--amber)' : 'var(--red)';
}
setInterval(() => {
  if (!S.listening || S.typing) return;
  const live = $('#caption').dataset.text || '';
  const words = (live.match(/[A-Za-z0-9'+#]+/g) || []).length;
  const secs = (performance.now() - (S.listenT0 || performance.now())) / 1000;
  if (words >= 4 && secs > 3) { const wpm = Math.round(words / (secs / 60)); chip('#cPace', `${wpm} wpm`, wpm >= 110 && wpm <= 165, wpm >= 90 && wpm <= 190); }
  const f = (live.match(FILLER_RE) || []).length;
  if (words) chip('#cFill', String(f), f <= 2, f <= 4);
  const p = S.proctor?.live?.();
  if (p && S.proctor.status === 'ok') chip('#cEye', `${p.recentPct}%`, p.recentPct >= 70, p.recentPct >= 45);
}, 500);
