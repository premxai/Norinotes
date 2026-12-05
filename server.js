import http from 'node:http';
import { readFile, stat, appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data', 'sessions');
const PORT = Number(process.env.PORT || 5173);

await loadEnvFile();

const OPENAI_KEY = process.env.OPENAI_API_KEY;
const MODEL = process.env.VISION_MODEL || 'gpt-5.4-mini';
const ELEVEN_KEY = process.env.ELEVENLABS_API_KEY;
const ELEVEN_VOICE = process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM';
const ELEVEN_MODEL = process.env.ELEVENLABS_MODEL || 'eleven_flash_v2_5';
const DBX = {
  host: process.env.DATABRICKS_HOST,
  token: process.env.DATABRICKS_TOKEN,
  endpoint: process.env.DATABRICKS_ENDPOINT,
};

const COACH_SYSTEM = `You are the eye of a photographer standing just behind someone holding a phone. You see one live frame from their camera, not a finished photo.

You speak the way a great photographer whispers: six words at most, no praise, no jargon, only what moves the shot forward.

Return only JSON:
{
  "worth": 0.0 to 1.0,
  "subject": "what this picture is of, 3 to 6 words",
  "box": [x, y, w, h],
  "say": "the one cue to speak right now, 6 words or fewer, or empty string",
  "why": "12 words or fewer",
  "moment": 0.0 to 1.0,
  "moment_rising": true or false,
  "watch": "what to wait for, 6 words or fewer",
  "hunt": "when worth is low, what to walk toward, 8 words or fewer",
  "frames": ["one alternate framing, 6 words or fewer"]
}

worth: is there a photograph here right now, or is this a doorway pointing at the floor.
box: the frame you would keep, normalized 0 to 1.
moment: how decisive this exact instant is. 0.8 and above means shoot now.
moment_rising: the instant is about to get better, so waiting is the right move.
say: empty string when the frame is already good. Restraint is the product: a great photographer says nothing when the shot is there.
hunt: only when the frame has no subject yet.
Never repeat anything in recent_cues.`;

const SCORE_SYSTEM = `You are a photography judge. Score this frame as a photograph, not as a picture of a subject: 1 to 10 for composition and light, 1 to 10 for the moment or story, and a one-line reason of 10 words or fewer.

Return only JSON: {"composition": 0, "moment": 0, "reason": ""}`;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.mp3': 'audio/mpeg',
  '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
  try {
    if (req.method === 'POST' && url.pathname === '/analyze') return await analyze(req, res);
    if (req.method === 'POST' && url.pathname === '/score') return await score(req, res);
    if (req.method === 'POST' && url.pathname === '/tts') return await tts(req, res);
    if (req.method === 'POST' && url.pathname === '/log') return await log(req, res);
    if (url.pathname === '/health') return json(res, 200, { ok: true, model: MODEL, vision: Boolean(OPENAI_KEY), voice: ELEVEN_KEY ? 'elevenlabs' : 'browser', databricks: Boolean(DBX.host && DBX.token && DBX.endpoint) });
    return await serve(url.pathname, res);
  } catch (err) {
    console.error(req.method, url.pathname, err);
    json(res, 500, { error: String(err?.message ?? err) });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`now on http://localhost:${PORT}  vision=${Boolean(OPENAI_KEY)} voice=${ELEVEN_KEY ? 'elevenlabs' : 'browser'}`);
});

async function analyze(req, res) {
  const { image, recentCues = [], intent = '', worth = null } = await readJson(req);
  if (!OPENAI_KEY) return json(res, 200, offlineCue(worth));
  const t0 = Date.now();
  const hint = [
    intent ? `The photographer is going for: ${intent}.` : '',
    recentCues.length ? `recent_cues: ${JSON.stringify(recentCues.slice(-4))}` : '',
  ].filter(Boolean).join('\n');

  const body = {
    model: MODEL,
    messages: [
      { role: 'system', content: COACH_SYSTEM },
      { role: 'user', content: [
        { type: 'text', text: hint ? `Live frame.\n${hint}` : 'Live frame.' },
        { type: 'image_url', image_url: { url: image, detail: 'low' } },
      ] },
    ],
    response_format: { type: 'json_object' },
  };
  const out = await openai(body);
  const cue = normalizeCue(out);
  cue.ms = Date.now() - t0;
  record({ type: 'cue', at: new Date().toISOString(), cue });
  json(res, 200, cue);
}

async function score(req, res) {
  const { images = [] } = await readJson(req);
  if (!OPENAI_KEY) return json(res, 200, { scores: images.map(() => null) });
  const scores = await Promise.all(images.slice(0, 6).map(async (image) => {
    try {
      const out = await openai({
        model: MODEL,
        messages: [
          { role: 'system', content: SCORE_SYSTEM },
          { role: 'user', content: [
            { type: 'text', text: 'Score this photograph.' },
            { type: 'image_url', image_url: { url: image, detail: 'low' } },
          ] },
        ],
        response_format: { type: 'json_object' },
      });
      const composition = clamp(Number(out.composition), 1, 10);
      const moment = clamp(Number(out.moment), 1, 10);
      return { composition, moment, total: round((composition + moment) / 2), reason: String(out.reason ?? '').slice(0, 80) };
    } catch {
      return null;
    }
  }));
  record({ type: 'score', at: new Date().toISOString(), scores });
  json(res, 200, { scores });
}

async function tts(req, res) {
  const { text } = await readJson(req);
  if (!ELEVEN_KEY || !text) {
    res.writeHead(204);
    return res.end();
  }
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${ELEVEN_VOICE}?optimize_streaming_latency=4&output_format=mp3_22050_32`, {
    method: 'POST',
    headers: { 'xi-api-key': ELEVEN_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: String(text).slice(0, 200), model_id: ELEVEN_MODEL, voice_settings: { stability: 0.4, similarity_boost: 0.6, speed: 1.05 } }),
  });
  if (!r.ok) {
    console.error('tts', r.status, (await r.text()).slice(0, 200));
    res.writeHead(204);
    return res.end();
  }
  const buf = Buffer.from(await r.arrayBuffer());
  res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'public, max-age=86400' });
  res.end(buf);
}

async function log(req, res) {
  const body = await readJson(req);
  record(body);
  json(res, 200, { ok: true });
}

async function serve(pathname, res) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC)) return json(res, 403, { error: 'forbidden' });
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not a file');
    const buf = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
      'Cache-Control': rel === 'index.html' ? 'no-store' : 'no-cache',
    });
    res.end(buf);
  } catch {
    json(res, 404, { error: 'not found' });
  }
}

async function openai(body) {
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${OPENAI_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`openai ${r.status} ${text.slice(0, 200)}`);
  const payload = JSON.parse(text);
  const content = payload.choices?.[0]?.message?.content ?? '{}';
  try {
    return JSON.parse(content);
  } catch {
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) throw new Error('unparseable model output');
    return JSON.parse(match[0]);
  }
}

function normalizeCue(out) {
  const box = Array.isArray(out.box) && out.box.length === 4
    ? out.box.map((n) => clamp(Number(n), 0, 1))
    : null;
  return {
    worth: clamp(Number(out.worth), 0, 1),
    subject: str(out.subject, 60),
    box: box && box[2] > 0.02 && box[3] > 0.02 ? box : null,
    say: str(out.say, 40),
    why: str(out.why, 90),
    moment: clamp(Number(out.moment), 0, 1),
    moment_rising: Boolean(out.moment_rising),
    watch: str(out.watch, 40),
    hunt: str(out.hunt, 50),
    frames: Array.isArray(out.frames) ? out.frames.slice(0, 2).map((f) => str(f, 40)).filter(Boolean) : [],
  };
}

function offlineCue(worth) {
  return { worth: worth ?? 0.5, subject: '', box: null, say: 'AI is off — set OPENAI_API_KEY', why: '', moment: 0, moment_rising: false, watch: '', hunt: '', frames: [], offline: true };
}

let recordQueue = Promise.resolve();
function record(entry) {
  recordQueue = recordQueue.then(async () => {
    try {
      await mkdir(DATA, { recursive: true });
      await appendFile(path.join(DATA, 'events.jsonl'), JSON.stringify(entry) + '\n');
    } catch (err) {
      console.error('log', err.message);
    }
  });
  return recordQueue;
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 12 * 1024 * 1024) throw new Error('payload too large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function json(res, status, body) {
  const buf = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': buf.length });
  res.end(buf);
}

const clamp = (n, lo, hi) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo);
const round = (n) => Math.round(n * 100) / 100;
const str = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

async function loadEnvFile() {
  try {
    const raw = await readFile(path.join(ROOT, '.env'), 'utf8');
    for (const line of raw.split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      const value = m[2].replace(/^['"]|['"]$/g, '');
      if (value && !process.env[m[1]]) process.env[m[1]] = value;
    }
  } catch {}
}
