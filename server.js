// Mock Interview Agent: a tiny local server.
// It serves the web page and forwards three kinds of calls to Groq,
// so your API key stays on your laptop (in .env) and never reaches the browser.
// No `npm install` needed: Node 18+ has everything built in.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC = join(ROOT, 'public');

// ---- 1. Read .env (KEY=value lines) ----------------------------------------
const envFile = join(ROOT, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && !(m[1] in process.env)) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}

const PORT = Number(process.env.PORT || 3000);
// the placeholder from .env.example doesn't count as a key
const cleanKey = v => { v = String(v || '').trim().replace(/^["']|["']$/g, ''); return !v || /^paste_your_key/i.test(v) ? '' : v; }; let KEY = cleanKey(process.env.GROQ_API_KEY);
// If the key is added to .env while the server runs, pick it up: no restart needed.
function refreshKey() {
  if (KEY || !existsSync(envFile)) return KEY;
  const m = readFileSync(envFile, 'utf8').match(/^\s*GROQ_API_KEY\s*=\s*(.*?)\s*$/m);
  KEY = cleanKey(m?.[1]);
  if (KEY) console.log('  Groq key: found in .env');
  return KEY;
}
const GROQ = 'https://api.groq.com/openai/v1';

// The agent's "brain", "eyes", "ears" and "voice". Change them in .env.
const MODELS = {
  chat: process.env.CHAT_MODEL || 'openai/gpt-oss-120b',
  vision: process.env.VISION_MODEL || 'qwen/qwen3.8-27b',
  stt: process.env.STT_MODEL || 'whisper-large-v3-turbo',
  // voice: "pocket" = Kyutai Pocket TTS running on this laptop (free, natural, offline)
  //        "groq"   = Groq's Orpheus voice      "browser" = the browser's built-in voice
  voice: (process.env.VOICE_ENGINE || 'pocket').toLowerCase(),
  pocketVoice: process.env.POCKET_TTS_VOICE ?? 'alba',
  tts: process.env.TTS_MODEL || 'canopylabs/orpheus-v1-english',
  ttsVoice: process.env.TTS_VOICE || 'hannah',
};
const POCKET_URL = (process.env.POCKET_TTS_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');

// Is the Pocket TTS server up? (checked when the page loads)
async function pocketReady() {
  if (MODELS.voice !== 'pocket') return false;
  try { return (await fetch(POCKET_URL + '/health', { signal: AbortSignal.timeout(1200) })).ok; } catch { return false; }
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.bin': 'application/octet-stream',
};

// ---- 2. Small helpers --------------------------------------------------------
function readBody(req, limit = 20 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('Request too large'), { status: 413 })); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function send(res, status, data, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(data) : data);
}

async function groq(path, init) {
  const r = await fetch(GROQ + path, { ...init, headers: { Authorization: `Bearer ${KEY}`, ...(init.headers || {}) } });
  return r;
}

async function relay(res, r) {
  const type = r.headers.get('content-type') || 'application/json';
  const buf = Buffer.from(await r.arrayBuffer());
  const headers = { 'Content-Type': type, 'Cache-Control': 'no-store' };
  const wait = r.headers.get('retry-after');
  if (wait) headers['Retry-After'] = wait;
  res.writeHead(r.status, headers);
  res.end(buf);
}

// ---- 3. API routes -----------------------------------------------------------
async function api(req, res, path) {
  if (path === '/api/config' && req.method === 'GET') {
    return send(res, 200, { ready: Boolean(refreshKey()), mock: MOCK, models: MODELS, voiceReady: await pocketReady() });
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });

  // Voice: Pocket TTS runs on this laptop, so it needs no key. The audio streams straight through.
  if (path === '/api/speak' && MODELS.voice === 'pocket') {
    const { text } = JSON.parse((await readBody(req)).toString() || '{}');
    const form = new FormData();
    form.append('text', String(text || '').slice(0, 600));
    if (MODELS.pocketVoice) form.append('voice_url', MODELS.pocketVoice);
    let r;
    try { r = await fetch(POCKET_URL + '/tts', { method: 'POST', body: form }); }
    catch { return send(res, 502, { error: 'Pocket TTS is not running. Start it with: uvx pocket-tts serve' }); }
    if (!r.ok) return relay(res, r);
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' });
    for await (const chunk of r.body) res.write(chunk);
    return res.end();
  }

  if (MOCK) return mock(req, res, path);
  if (!refreshKey()) return send(res, 401, { error: 'GROQ_API_KEY is missing. Paste your key into the .env file and save it.' });
  // Brain (and eyes): chat completions. vision:true switches to the vision model.
  if (path === '/api/chat') {
    const body = JSON.parse((await readBody(req)).toString() || '{}');
    const payload = {
      model: body.vision ? MODELS.vision : MODELS.chat,
      messages: body.messages,
      temperature: body.temperature ?? 0.6,
      max_completion_tokens: body.max_tokens ?? 800,
    };
    // json: free-form JSON. schema: strict JSON Schema (the judge uses it, so scores always come back in the same shape)
    if (body.schema) payload.response_format = { type: 'json_schema', json_schema: { name: body.schema.name || 'result', strict: true, schema: body.schema.schema } };
    else if (body.json) payload.response_format = { type: 'json_object' };
    if (!body.vision && /gpt-oss/.test(payload.model)) payload.reasoning_effort = body.reasoning || 'low';
    return relay(res, await groq('/chat/completions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    }));
  }

  // Ears: speech to text. The browser sends the raw recording.
  if (path === '/api/transcribe') {
    const audio = await readBody(req);
    const type = (req.headers['content-type'] || 'audio/webm').split(';')[0];
    const ext = type.includes('mp4') ? 'mp4' : type.includes('ogg') ? 'ogg' : type.includes('wav') ? 'wav' : 'webm';
    const form = new FormData();
    form.append('file', new Blob([audio], { type }), `answer.${ext}`);
    form.append('model', MODELS.stt);
    form.append('response_format', 'verbose_json');
    form.append('language', 'en');
    form.append('temperature', '0');
    // This prompt nudges Whisper to keep filler words, so we can count them.
    form.append('prompt', 'Umm, let me think, like, hmm... Okay, so basically, uh, here is what I, you know, think.');
    return relay(res, await groq('/audio/transcriptions', { method: 'POST', body: form }));
  }

  // Voice via Groq (VOICE_ENGINE=groq): 200 characters per request, WAV out.
  if (path === '/api/speak') {
    if (MODELS.voice !== 'groq') return send(res, 400, { error: 'Server voice is off; the browser voice is used instead.' });
    const { text } = JSON.parse((await readBody(req)).toString() || '{}');
    return relay(res, await groq('/audio/speech', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODELS.tts, voice: MODELS.ttsVoice, input: String(text || '').slice(0, 200), response_format: 'wav' }),
    }));
  }

  return send(res, 404, { error: 'Unknown API route' });
}

// ---- Demo mode (npm run demo): canned answers, no AI, no key. For rehearsing the UI offline.
const MOCK = process.env.MOCK === '1' || process.argv.includes('--demo');
const DEMO_Q = [
  { topic: 'Core Java', q: 'What is the difference between an abstract class and an interface in Java?',
    points: [['A class can extend only one abstract class but implement many interfaces', ['many interface', 'multiple interface', 'only one', 'single']],
      ['Abstract classes can have constructors, state and concrete methods', ['constructor', 'concrete', 'variable', 'state', 'normal method']],
      ['Interface methods are abstract by default; Java 8+ adds default and static methods', ['default method', 'java 8', 'static method', 'abstract by default']],
      ['Use an interface for a capability, an abstract class for a shared base', ['capability', 'contract', 'common base', 'shared', 'is-a']]],
    ideal: 'An interface is a contract of what a class can do, and a class can implement many of them. An abstract class is a partial base class: it can have constructors, fields and concrete methods, but a class can extend only one. Since Java 8, interfaces can also have default and static methods. Use an interface for a capability and an abstract class for shared code.' },
  { topic: 'OOP', q: 'Can you explain polymorphism with a real-life example?',
    points: [['One interface or name, many forms', ['many forms', 'same name', 'one name', 'different forms']],
      ['Compile-time polymorphism is method overloading', ['overloading', 'compile time', 'compile-time']],
      ['Runtime polymorphism is method overriding with a parent reference', ['overriding', 'runtime', 'run time', 'parent reference']],
      ['A clear real-life or code example', ['example', 'like a', 'for instance', 'shape', 'animal', 'payment']]],
    ideal: 'Polymorphism means one name, many forms. Method overloading gives compile-time polymorphism, and method overriding gives runtime polymorphism, where a parent reference calls the child version. For example, a Payment reference can point to UPI, Card or Cash, and pay() does the right thing for each.' },
  { topic: 'SQL', q: 'What is the difference between WHERE and HAVING in SQL?',
    points: [['WHERE filters rows before grouping', ['before group', 'rows', 'individual']],
      ['HAVING filters groups after GROUP BY', ['after group', 'group by', 'groups']],
      ['HAVING can use aggregate functions like COUNT or SUM; WHERE cannot', ['aggregate', 'count', 'sum', 'avg']]],
    ideal: 'WHERE filters individual rows before any grouping happens. HAVING filters groups after GROUP BY, so it can use aggregates like COUNT or SUM. For example: WHERE salary > 30000 filters employees, HAVING COUNT(*) > 5 keeps only departments with more than five of them.' },
  { topic: 'Collections', q: 'How does a HashMap store data internally?',
    points: [['It stores key-value pairs in an array of buckets', ['bucket', 'array', 'key value', 'key-value']],
      ['hashCode decides the bucket index', ['hashcode', 'hash code', 'hash', 'index']],
      ['Collisions are stored as a linked list, which becomes a tree when large (Java 8+)', ['collision', 'linked list', 'tree', 'red black']],
      ['equals() finds the right key inside a bucket', ['equals']]],
    ideal: 'A HashMap keeps an array of buckets. It calls hashCode on the key to pick a bucket index, and stores the key-value pair there. If two keys land in the same bucket, that collision is kept in a linked list, which turns into a balanced tree when it grows large in Java 8+. equals() picks the right key inside the bucket.' },
  { topic: 'Projects', q: 'Tell me about a project you built and the hardest bug you fixed in it.',
    points: [['What the project does and who it is for', ['project', 'built', 'app', 'website', 'system']],
      ['Their own role and the tech stack', ['i used', 'i built', 'java', 'react', 'spring', 'python', 'sql', 'my role']],
      ['A specific bug, how they found it and how they fixed it', ['bug', 'error', 'issue', 'fixed', 'debug']],
      ['The result or what they learned', ['learned', 'result', 'improved', 'reduced']]],
    ideal: 'Name the project in one line, say who it helps and which stack you used, then describe one real bug: what broke, how you found it (logs, debugger, a test), the fix, and what you learned from it.' },
  { topic: 'DBMS', q: 'What is normalization and why do we need it?',
    points: [['Organising tables to remove redundancy', ['redundan', 'duplicate', 'repeat']],
      ['It avoids insert, update and delete anomalies', ['anomal', 'inconsisten']],
      ['Normal forms such as 1NF, 2NF and 3NF', ['1nf', '2nf', '3nf', 'normal form', 'first normal']]],
    ideal: 'Normalization organises data into related tables so the same fact is not stored twice. That avoids insert, update and delete anomalies and keeps data consistent. It is done in steps called normal forms: 1NF, 2NF, 3NF and BCNF.' }, ];
let demoTurn = 0;
// demo judge: a rough keyword check against each question's key points (no AI)
function demoJudge(question, answer) {
  const d = DEMO_Q.find(x => x.q === question);
  if (!d) return null;
  const text = String(answer || '').toLowerCase();
  const words = text.split(/\s+/).filter(Boolean).length;
  const key_points = d.points.map(([point, kws]) => {
    const hits = kws.filter(k => text.includes(k)).length;
    return { point, status: hits >= 2 ? 'covered' : hits === 1 ? 'partial' : 'missed' };
  });
  const cov = key_points.reduce((s, k) => s + (k.status === 'covered' ? 1 : k.status === 'partial' ? 0.5 : 0), 0) / key_points.length;
  const technical = words < 6 ? 0 : Math.round(cov * 9);
  const communication = words < 6 ? 1 : Math.min(technical + 3, words > 25 ? 6 : 4);
  const confidence = words < 6 ? 1 : Math.min(technical + 3, 6);
  const missed = key_points.filter(k => k.status !== 'covered').map(k => k.point);
  return { key_points, mistakes: [], technical, communication, confidence,
    verdict: technical >= 8 ? 'strong' : technical >= 6 ? 'good' : technical >= 4 ? 'okay' : technical >= 1 ? 'weak' : 'no_answer',
    feedback: missed.length ? `Demo check: you missed "${missed[0]}". Real AI judging needs a Groq key.` : 'Demo check: all key points were mentioned. Real AI judging needs a Groq key.',
    correction: missed.length ? `You missed this point: ${missed[0]}.` : '',
    ideal_answer: d.ideal, tip: 'Start with a one-line answer, then explain with an example.' };
}
async function mock(req, res, path) {
  const raw = await readBody(req);
  await new Promise(r => setTimeout(r, 600));
  const reply = obj => send(res, 200, { choices: [{ message: { content: JSON.stringify(obj) } }] });
  if (path === '/api/transcribe') {
    return send(res, 200, { text: 'Um, so basically an interface only has abstract methods, and a class can implement many interfaces.' });
  }
  if (path === '/api/chat') {
    const body = JSON.parse(raw.toString() || '{}');
    const sys = JSON.stringify(body.messages?.[0]?.content || '');
    const user = String(body.messages?.[1]?.content || '');
    if (body.vision) return reply({ face_visible: true, eye_contact: 'good', posture: 'upright', expression: 'calm', lighting: 'good', note: 'Demo: posture looks fine.' });
    if (sys.includes('grading ONE spoken answer')) {
      const q = (user.match(/Question \[[^\]]*\]: (.*)/) || [])[1] || '';
      const a = (user.match(/<answer>([\s\S]*?)<\/answer>/) || [])[1] || '';
      return reply(demoJudge(q.trim(), a) || { key_points: [], mistakes: [], technical: 3, communication: 3, confidence: 3, verdict: 'weak',
        feedback: 'Demo mode cannot judge this question. Add a Groq key for real judging.', correction: '', ideal_answer: '', tip: '' });
    }
    if (sys.includes('interview coach')) {
      return reply({ readiness: 'Needs practice', headline: 'Demo report: these notes are generic. Add a Groq key for a real coach.',
        strengths: ['You finished the interview'], improve: ['Cover every key point', 'Open with a one-line answer', 'Add one example per answer'],
        plan: ['Day 1: Revise the missed key points', 'Day 2: Practise answers out loud', 'Day 3: Take a real mock with a Groq key'], weak_topics: ['Core Java'] });
    }
    const d = DEMO_Q[demoTurn++ % DEMO_Q.length];
    return reply({ reaction: demoTurn > 1 ? 'Okay.' : '', question: d.q, topic: d.topic, type: 'concept', gesture: 'explain' });
  }
  return send(res, 400, { error: 'Demo mode has no Groq voice.' });
}

// ---- 4. Static files from /public --------------------------------------------
async function serveStatic(res, path) {
const file = normalize(join(PUBLIC, path === '/' ? 'index.html' : decodeURIComponent(path).replace(/\/$/, '/index.html')));
  if (!file.startsWith(PUBLIC + sep) && file !== PUBLIC) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  } catch {
    send(res, 404, 'Not found', 'text/plain');
  }
}

http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  try {
    if (path.startsWith('/api/')) await api(req, res, path);
    else await serveStatic(res, path);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, err.status || 500, { error: err.message || 'Server error' });
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`\n  Mock Interview Agent is running →  http://localhost:${PORT}\n`);
  if (MOCK) console.log('  DEMO MODE: canned questions and scores, no AI calls.');
  else console.log(KEY ? '  Groq key: found in .env' : '  Groq key: MISSING. Paste your key into .env and save it (no restart needed).');
  const voice = MODELS.voice === 'pocket' ? `Pocket TTS (${MODELS.pocketVoice || 'server default'}) at ${POCKET_URL}` : MODELS.voice === 'groq' ? MODELS.tts : 'browser (free)';
  console.log(`  Brain: ${MODELS.chat}\n  Eyes:  ${MODELS.vision}\n  Ears:  ${MODELS.stt}\n  Voice: ${voice}\n`);
  if (MODELS.voice === 'pocket') pocketReady().then(ok => console.log(ok ? '  Pocket TTS: running ✓\n' : '  Pocket TTS: not running yet. Start it in another terminal:  uvx pocket-tts serve\n'));
});
