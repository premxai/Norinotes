import http from 'node:http';
import { readFile, stat, appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data', 'sessions');
const TIPS_FILE = path.join(ROOT, 'prompts', 'tips.md');
const PORT = Number(process.env.PORT || 5173);

await loadEnvFile();

const OPENAI_KEY = process.env.OPENAI_API_KEY;
const MODEL = process.env.VISION_MODEL || 'gpt-5.4-mini';
const EFFORT = process.env.VISION_EFFORT || 'none';
const ELEVEN_KEY = process.env.ELEVENLABS_API_KEY;
const ELEVEN_VOICE = process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM';
const ELEVEN_MODEL = process.env.ELEVENLABS_MODEL || 'eleven_flash_v2_5';
const DBX = {
  host: process.env.DATABRICKS_HOST,
  token: process.env.DATABRICKS_TOKEN,
  endpoint: process.env.DATABRICKS_ENDPOINT,
};

const VOCAB = ['fill', 'distance', 'height', 'angle', 'edge', 'headroom', 'placement', 'symmetry', 'horizon', 'sky',
  'light_direction', 'backlight', 'shade', 'overhead', 'lines', 'frame_within', 'reflection',
  'foreground', 'pattern', 'repetition', 'gesture', 'gap', 'eyes', 'now', 'walkin', 'turn',
  'focus', 'steady', 'exposure', 'zoom', 'lens'];

const PRIORITY = [
  'lens', 'zoom', 'focus', 'steady', 'exposure', 'sky', 'horizon',
  'light_direction', 'backlight', 'shade', 'overhead',
  'distance', 'fill', 'height', 'angle', 'edge', 'headroom', 'placement', 'symmetry',
  'lines', 'frame_within', 'reflection', 'foreground', 'pattern', 'repetition',
  'gesture', 'gap', 'eyes', 'walkin', 'turn', 'now',
];

const BROKEN = new Set(['lens', 'zoom', 'focus', 'steady', 'exposure', 'sky', 'horizon']);
const RANK = new Map(PRIORITY.map((c, i) => [c, i]));

const TIPS = await loadTips();

const COACH_SYSTEM = buildSystem(TIPS);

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
    if (url.pathname === '/health') return health(res);
    return await serve(url.pathname, res);
  } catch (err) {
    console.error(req.method, url.pathname, err?.message ?? err);
    json(res, 500, { error: 'server error' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`now on http://localhost:${PORT}  vision=${OPENAI_KEY ? MODEL : 'rules (no OPENAI_API_KEY)'}  voice=${ELEVEN_KEY ? ELEVEN_MODEL : 'browser'}`);
});

function health(res) {
  json(res, 200, {
    ok: true,
    model: OPENAI_KEY ? MODEL : 'rules',
    vision: Boolean(OPENAI_KEY),
    voice: ELEVEN_KEY ? 'elevenlabs' : 'browser',
    databricks: Boolean(DBX.host && DBX.token && DBX.endpoint),
    fallback: OPENAI_KEY ? '' : 'rules',
    tips: TIPS.count,
  });
}

async function analyze(req, res) {
  const t0 = Date.now();
  let cue = { worth: 0.5, subject: '', box: null, say: '', class: '', why: '', moment: 0, moment_rising: false, watch: '', frames: [] };
  try {
    cue = await cueFor(req);
  } catch (err) {
    console.error('analyze', err?.message ?? err);
    cue = { worth: 0.5, subject: '', box: null, say: '', class: '', why: '', moment: 0, moment_rising: false, watch: '', frames: [] };
  }
  cue.ms = Date.now() - t0;
  json(res, 200, cue);
}

async function cueFor(req) {
  let body;
  try {
    body = await readJson(req);
  } catch {
    body = {};
  }
  const scene = normalizeScene(body.scene);
  const recentCues = (Array.isArray(body.recentCues) ? body.recentCues : []).map((c) => str(c, 40)).filter(Boolean).slice(-6);
  const intent = str(body.intent, 120);
  const image = typeof body.image === 'string' && body.image.startsWith('data:image/') ? body.image : '';

  const sceneCues = cuesFromScene(scene);
  let out = null;
  let source = 'rules';

  if (OPENAI_KEY && image) {
    try {
      out = await ask({
        model: MODEL,
        messages: [
          { role: 'system', content: COACH_SYSTEM },
          {
            role: 'user',
            content: [
              { type: 'text', text: frameBrief(scene, recentCues, intent) },
              { type: 'image_url', image_url: { url: image, detail: 'low' } },
            ],
          },
        ],
        response_format: { type: 'json_object' },
        reasoning_effort: EFFORT,
        max_completion_tokens: 900,
      });
      source = 'model';
    } catch (err) {
      console.error('analyze', err?.message ?? err);
    }
  }

  const model = normalizeModel(out);
  const cues = model.cues.filter((c) => timing(c, model) && !contradicts(c, scene));
  const picked = pickCue(cues, sceneCues, recentCues);
  const worth = model.worth ?? worthFromScene(scene);
  if (!picked.class && worth < 0.35 && !recentCues.includes('get closer')) {
    picked.class = 'fill';
    picked.say = 'get closer';
    picked.why = model.subject ? `${model.subject} is small in the frame` : 'There is no subject yet';
  }
  if (picked.class === 'now') picked.say = 'now';
  const agrees = model.place && model.at && Math.hypot(model.place[0] - model.at[0], model.place[1] - model.at[1]) > 0.07;
  const cue = {
    scene: model.scene,
    place: agrees ? model.place : snapTarget(model.at, model.scene),
    at: model.at,
    worth,
    subject: model.subject,
    box: model.box,
    say: picked.say,
    class: picked.class,
    why: picked.why,
    moment: model.moment,
    moment_rising: model.moment_rising,
    watch: model.watch,
    frames: picked.frames,
  };

  record({ type: 'cue', at: new Date().toISOString(), source, say: cue.say, class: cue.class, scene });
  return cue;
}

async function score(req, res) {
  const { images = [] } = await readJson(req).catch(() => ({}));
  if (!OPENAI_KEY) return json(res, 200, { scores: images.map(() => null) });
  const scores = await Promise.all(images.slice(0, 6).map(async (image) => {
    try {
      const out = await ask({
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
      return { composition, moment, total: round((composition + moment) / 2), reason: str(out.reason, 80) };
    } catch {
      return null;
    }
  }));
  record({ type: 'score', at: new Date().toISOString(), scores });
  json(res, 200, { scores });
}

async function tts(req, res) {
  const { text } = await readJson(req).catch(() => ({}));
  if (!ELEVEN_KEY || !text) {
    res.writeHead(204);
    return res.end();
  }
  try {
    const r = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${ELEVEN_VOICE}?optimize_streaming_latency=4&output_format=mp3_22050_32`,
      {
        method: 'POST',
        headers: { 'xi-api-key': ELEVEN_KEY, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
        body: JSON.stringify({
          text: str(text, 200),
          model_id: ELEVEN_MODEL,
          voice_settings: { stability: 0.4, similarity_boost: 0.6, speed: 1.05 },
        }),
        signal: AbortSignal.timeout(6000),
      },
    );
    if (!r.ok) {
      console.error('tts', r.status, (await r.text()).slice(0, 200));
      res.writeHead(204);
      return res.end();
    }
    const buf = Buffer.from(await r.arrayBuffer());
    res.writeHead(200, {
      'Content-Type': 'audio/mpeg',
      'Content-Length': buf.length,
      'Cache-Control': 'public, max-age=86400',
    });
    res.end(buf);
  } catch (err) {
    console.error('tts', err?.message ?? err);
    res.writeHead(204);
    res.end();
  }
}

async function log(req, res) {
  try {
    const body = await readJson(req);
    record({ type: 'client', at: new Date().toISOString(), body });
  } catch {}
  json(res, 200, { ok: true });
}

function buildSystem(tips) {
  const table = tips.text || '';
  return `You are the eye of a photographer standing just behind someone holding a phone. You see one live frame from their viewfinder — a small, low-detail copy on purpose — not a finished photograph. The phone has measured the frame with its own sensors; those numbers are in the message and they are facts, not estimates.

You speak the way a great photographer whispers: six words at most, imperative, no praise, no jargon, only what moves the shot forward. One cue. Never a list.

The frame is already good when nothing needs fixing. That happens often and it is a correct answer: return "cues": [].

Return only JSON, no prose and no code fence:

{
  "scene": "person",
  "place": [0.33, 0.42],
  "at": [0.5, 0.62],
  "worth": 0.82,
  "subject": "woman crossing the light",
  "box": [0.12, 0.2, 0.5, 0.7],
  "moment": 0.71,
  "moment_rising": true,
  "watch": "her turning toward the window",
  "cues": [
    { "class": "height", "say": "get low", "why": "From up here she looks small" }
  ]
}

The "why" line is written for someone who has never thought about a photograph in their life. Plain words only. No "sharpness", no "shutter", no "exposure", no "contrast", no numbers about pixels or sensors. Say what a friend would say: "it's blurry", "the sky is too bright", "her face is dark". The level in degrees is the one number allowed, because the app shows that number on screen.

Two rules about honesty, and they matter more than any tip:
- Never promise something you cannot see arriving. You see one frame, not the next one. "Wait for the cloud" is only allowed when a cloud is already in frame or visibly approaching; you may not forecast weather, traffic, people, or luck.
- The "why" line describes what is in this frame, present tense, plain words. No predictions, no maybes, no encouragement.

"place" is where the subject belongs in this frame, and "at" is where it is now. Both are [x, y] with 0 to 1 across and down, measured at the subject's key point: the eyes for a person or animal, the centre of the dish for food, the strongest point of a landscape. Rule of thirds is a suggestion, not a law: centred is right for symmetry, for a subject looking straight at the camera, and for a single object; off-centre and looking room is right for a person in profile, a moving subject, and anything with a direction. Neither is right when the frame has no clear subject — then leave "place" and "at" out.

"scene" is what kind of photograph this is, and it decides what advice matters:
- "person" or "group": whole people in frame, nothing cut at feet or hands, room in front of them, light on the face.
- "food": fill the frame with the food, shoot from the side and low, keep the light to one side.
- "nature": horizon high or low but never accidental, something in the foreground, wait for the light.
- "street": layers, a person doing something, the gap between subjects; never a flat wall of faces.
- "architecture": straight verticals, symmetry when it is there, a foreground to give depth.
- "object": fill the frame, one light direction, no clutter behind it.
- "pet": eyes in focus, get down to its level, wait for the turn.
- "night": hold still, do not zoom, protect the brightest part from blowing out.
- "text" or "document": square on, no shadow across it, fill the frame with the page.

"worth": 0 to 1. Is there a photograph here right now, or is this a doorway pointing at the floor.
"subject": what this picture is of, 3 to 6 words, lowercase.
"box": the frame you would keep, normalized 0 to 1, [x, y, w, h], or null.
"moment": 0 to 1. How decisive this exact instant is. 0.8 and above means shoot now.
"moment_rising": true when the instant is about to get better and waiting is right.
"watch": what to wait for, 6 words or fewer, or "".
"cues": every tip that applies to this frame right now, at most three, most important first. "cues" [0] is the one you would say. If nothing applies, "cues": [] and say nothing — that is the product working.
"class": exactly one class name from the table below. Never invent one.
"say": a row's words from the table, verbatim, six words at most.
"why": twelve words or fewer, and when the tip is phone-measured, cite the number: "Horizon 4.2 degrees off level".

The coach's tips and the priority order:

${table}

Rules that override everything above:

- Broken outranks light, light outranks framing, framing outranks moment. Never offer timing while the frame is crooked or soft; never offer framing while the light is wrong.
- A phone-measured tip is fact. If the numbers say the horizon is off, do not argue with them, and do not drop a phone-measured tip the numbers still support.
- Commit to one reading of the picture. Name what you see in "subject"; if you cannot, "worth" is low.
- Never repeat a cue listed in "recent cues". If the only cue left is one they already heard, find the next-best different one, or say nothing.
- Never praise, never encourage, never explain the app. "why" says what is wrong or what is about to change, never what is good: no "balance", no "lands", no "works". You are not a tutor in this moment; you are the eye.

Work the frame in this order, every time, before you answer:

1. Edges and corners. Is the subject cut by the frame, pressed against an edge, or boxed in with no room ahead? That is framing and it outranks nothing but broken and light.
2. Light. Which side is it from, is the face lit, is the subject a silhouette on purpose?
3. Composition against the table: distance, fill, height, angle, headroom, placement, symmetry, lines, frames, reflections, foreground, pattern.
4. Only when 1 to 3 are clean: the moment.

A moment cue (gesture, gap, eyes, walkin, turn) needs "moment" of 0.6 or above: if the instant is not close, the moment tier owes you nothing and you say nothing.

"now" is the last resort, not the reward. Return class "now" only when a living subject is mid-action and that action disappears in a second, or when a light event is peaking right now. A still landscape, an empty street, a posed portrait with nothing moving has no "now": return "cues": []. Never return class "now" unless "moment" is 0.8 or above, and never return class "now" to mean "this is a good picture".

If the only thing you can say about a frame is that it looks nice, say nothing: "cues": [].

The last question before you answer, for every framing or moment cue: would a good photographer actually move the phone right now? If the honest answer is not an immediate yes — if the frame merely could be different — return "cues": []. Different is not better, and a cue they did not need teaches them nothing.`;
}

async function ask(body) {
  try {
    return await completions(body);
  } catch (err) {
    if (!/openai 400/.test(err.message)) throw err;
    const lean = { ...body };
    delete lean.reasoning_effort;
    delete lean.max_completion_tokens;
    return await completions(lean);
  }
}

async function completions(body) {
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${OPENAI_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(4500),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`openai ${r.status} ${text.slice(0, 200)}`);
  const payload = JSON.parse(text);
  const content = payload.choices?.[0]?.message?.content ?? '';
  return parseJson(content);
}

function parseJson(content) {
  const clean = String(content).replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  try {
    return JSON.parse(clean);
  } catch {}
  const start = clean.indexOf('{');
  if (start < 0) throw new Error('unparseable model output');
  let depth = 0;
  for (let i = start; i < clean.length; i += 1) {
    if (clean[i] === '{') depth += 1;
    else if (clean[i] === '}' && --depth === 0) {
      return JSON.parse(clean.slice(start, i + 1));
    }
  }
  throw new Error('unparseable model output');
}

function normalizeScene(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const num = (v) => {
    const n = Number(v);
    return v === null || v === '' || v === undefined || !Number.isFinite(n) ? null : n;
  };
  const level = num(s.level);
  let clip = num(s.clipHigh);
  if (clip !== null && clip > 1) clip /= 100;
  let sharp = num(s.sharpness);
  if (sharp !== null && sharp > 1) sharp /= 100;
  let bright = num(s.brightness);
  if (bright !== null && bright > 1) bright /= 100;
  return {
    level: level === null ? null : round(level),
    sharpness: sharp === null ? null : clamp(sharp, 0, 1),
    brightness: bright === null ? null : clamp(bright, 0, 1),
    clipHigh: clip === null ? null : clamp(clip, 0, 1),
    zoom: num(s.zoom),
  };
}

const MODE_BRIEF = {
  person: 'Mode chosen: Person. Keep the whole person pleasant — feet and hands not cut, room in front of them, light on the face.',
  portrait: 'Mode chosen: Portrait. Eyes on the upper third, the subject off-centre with room in front of them, and separate them from what is behind — step back and let the background fall away, or move them to a cleaner wall.',
  food: 'Mode chosen: Food. Fill the frame with the food, shoot from the side and slightly low, keep the light to one side.',
  nature: 'Mode chosen: Nature. Horizon high or low but not accidental, something in the foreground, wait for the light.',
  night: 'Mode chosen: Night. Hold still, do not zoom, keep the brightest part of the frame from blowing out.',
};

function frameBrief(scene, recentCues, intent) {
  const lines = ['The phone measured this frame a moment ago:'];
  const level = scene.level;
  lines.push(level === null
    ? '- level: no sensor, so you cannot know the horizon is crooked'
    : `- level: ${Math.abs(level).toFixed(1)} degrees off horizontal ${level > 0 ? '(tilts right)' : '(tilts left)'} — crooked past 2.5 degrees`);
  lines.push(scene.sharpness === null ? '- sharpness: unknown' : `- sharpness: ${scene.sharpness.toFixed(2)} of 1 — soft below 0.30, blurry below 0.20`);
  lines.push(scene.brightness === null ? '- brightness: unknown' : `- brightness: ${Math.round(scene.brightness * 100)}% of 1 — dark below 16%, blown above 85%`);
  lines.push(scene.clipHigh === null ? '- blown highlights: unknown' : `- blown highlights: ${(scene.clipHigh * 100).toFixed(0)}% of the frame is pure white — too much above 22%`);
  lines.push(scene.zoom === null ? '- digital zoom: unknown' : `- digital zoom: ${Number(scene.zoom).toFixed(1)}x — mush above 2.5x`);
  if (recentCues.length) lines.push(`recent cues, do not repeat them: ${recentCues.map((c) => `"${c}"`).join(', ')}`);
  if (MODE_BRIEF[intent]) lines.push(MODE_BRIEF[intent]);
  else if (intent) lines.push(`the photographer is going for: ${intent}`);
  lines.push('', 'Look at the frame. Return the JSON.');
  return lines.join('\n');
}

function cuesFromScene(scene) {
  const cues = [];
  const add = (cls, say, why) => cues.push({ class: cls, say, why });
  if (scene.zoom !== null && scene.zoom > 2.5) {
    add('zoom', 'zoom back out', 'Zoomed in this far just makes it grainy. Walk closer instead');
  }
  if (scene.sharpness !== null && scene.sharpness < 0.3) {
    const dim = scene.brightness !== null && scene.brightness < 0.35;
    if (scene.sharpness < 0.18 || dim || (scene.zoom ?? 1) > 1.6) {
      add('steady', 'hold still', 'The photo is blurry — lean on something');
    } else {
      add('focus', 'tap the subject', 'Nothing is in focus yet — tap what matters');
    }
  }
  if (scene.brightness !== null && scene.brightness < 0.16) {
    add('exposure', 'step into the light', 'Too dark to see much — move toward the light');
  } else if (scene.brightness !== null && scene.brightness > 0.85) {
    add('exposure', 'ease off the glare', 'Way too bright — turn away from the light');
  }
  if (scene.clipHigh !== null && scene.clipHigh > 0.22) {
    add('sky', 'less sky', 'The sky is pure white — tilt down a little');
  }
  if (scene.level !== null && Math.abs(scene.level) > 2.5) {
    add('horizon', 'hold it level', `The phone is ${Math.abs(scene.level).toFixed(1)} degrees off level`);
  }
  return cues;
}

const MOMENT = new Set(['gesture', 'gap', 'eyes', 'walkin', 'turn']);

function timing(cue, model) {
  if (cue.class === 'now') return model.moment >= 0.8;
  if (MOMENT.has(cue.class)) return model.moment >= 0.6;
  return true;
}

function contradicts(cue, scene) {
  switch (cue.class) {
    case 'horizon': return scene.level !== null && Math.abs(scene.level) <= 2.5;
    case 'zoom': return scene.zoom !== null && scene.zoom <= 2.5;
    case 'focus':
    case 'steady': return scene.sharpness !== null && scene.sharpness >= 0.45;
    case 'exposure': return scene.brightness !== null && scene.brightness >= 0.16 && scene.brightness <= 0.85;
    case 'sky': return !/cloud/i.test(cue.say) && scene.clipHigh !== null && scene.clipHigh <= 0.22;
    default: return false;
  }
}

function normalizeModel(out) {
  const o = out && typeof out === 'object' ? out : {};
  const box = Array.isArray(o.box) && o.box.length === 4 ? o.box.map((n) => clamp(Number(n), 0, 1)) : null;
  const cues = [];
  if (Array.isArray(o.cues)) {
    for (const c of o.cues.slice(0, 3)) {
      if (!c || typeof c !== 'object') continue;
      cues.push({ class: String(c.class ?? '').trim().toLowerCase(), say: words(c.say), why: str(c.why, 90) });
    }
  } else if (o.say) {
    cues.push({ class: String(o.class ?? '').trim().toLowerCase(), say: words(o.say), why: str(o.why, 90) });
  }
  return {
    scene: str(o.scene, 20).toLowerCase(),
    place: point(o.place),
    at: point(o.at),
    worth: o.worth === undefined ? null : round(clamp(Number(o.worth), 0, 1)),
    subject: str(o.subject, 60),
    box: box && box[2] > 0.02 && box[3] > 0.02 ? box : null,
    moment: o.moment === undefined ? 0 : round(clamp(Number(o.moment), 0, 1)),
    moment_rising: Boolean(o.moment_rising),
    watch: str(o.watch, 40),
    cues,
  };
}

const PEOPLE = new Set(['person', 'group', 'pet', 'portrait']);

function snapTarget(at, scene) {
  if (!at) return null;
  const near = (list, v) => list.reduce((best, x) => (Math.abs(x - v) < Math.abs(best - v) ? x : best), list[0]);
  const x = near([0.5, 1 / 3, 2 / 3], at[0]);
  const y = near(PEOPLE.has(scene) ? [1 / 3, 0.5] : [0.5, 1 / 3, 2 / 3], at[1]);
  const target = [round(x), round(y)];
  return Math.hypot(target[0] - at[0], target[1] - at[1]) > 0.11 ? target : null;
}

function point(v) {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const x = Number(v[0]);
  const y = Number(v[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [round(clamp(x, 0, 1)), round(clamp(y, 0, 1))];
}

function pickCue(modelCues, sceneCues, recentCues) {
  const seen = new Set();
  const merged = [];
  for (const c of [...sceneCues, ...modelCues]) {
    if (!RANK.has(c.class) || !c.say || seen.has(c.class)) continue;
    seen.add(c.class);
    merged.push({ ...c, say: words(c.say), why: str(c.why, 90) });
  }
  merged.sort((a, b) => RANK.get(a.class) - RANK.get(b.class));
  const recent = new Set(recentCues.map((c) => words(c)));
  const kept = merged.filter((c) => BROKEN.has(c.class) || !recent.has(words(c.say)));
  const list = kept.length ? kept : merged;
  const first = list[0];
  if (!first) return { say: '', class: '', why: '', frames: [] };
  return {
    say: first.say,
    class: first.class,
    why: first.why || '',
    frames: list.slice(1, 3).map((c) => c.say),
  };
}

function worthFromScene(scene) {
  if (!scene) return 0.5;
  let w = 0.45;
  if (scene.sharpness !== null) w += (scene.sharpness - 0.5) * 0.4;
  if (scene.clipHigh !== null) w -= scene.clipHigh * 0.5;
  if (scene.brightness !== null) w += (clamp(scene.brightness, 0.05, 0.9) - 0.45) * 0.3;
  if (scene.level !== null && Math.abs(scene.level) > 2.5) w -= 0.08;
  if (scene.zoom !== null && scene.zoom > 2.5) w -= 0.06;
  return round(clamp(w, 0.05, 0.95));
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
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
  res.end(buf);
}

const clamp = (n, lo, hi) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo);
const round = (n) => Math.round(n * 100) / 100;
const str = (v, max) => (typeof v === 'string' ? v : String(v ?? '')).replace(/\s+/g, ' ').trim().slice(0, max);
const words = (v) => str(v, 60).split(' ').filter(Boolean).slice(0, 6).join(' ');

async function loadTips() {
  try {
    const text = await readFile(TIPS_FILE, 'utf8');
    const count = text.split('\n').filter((l) => /^\|\s*\d+\s*\|/.test(l)).length;
    return { text: text.trim(), count };
  } catch (err) {
    console.error('tips', err.message);
    return { text: '', count: 0 };
  }
}

async function serve(pathname, res) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.join(PUBLIC, rel);
  if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) return json(res, 403, { error: 'forbidden' });
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not a file');
    const buf = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
      'Content-Length': buf.length,
      'Cache-Control': rel === 'index.html' ? 'no-store' : 'no-cache',
    });
    res.end(buf);
  } catch {
    json(res, 404, { error: 'not found' });
  }
}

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
