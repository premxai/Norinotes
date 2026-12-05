import { startCamera, grabFrame, capturePhoto, drawGrid, measure, deviceInfo, sensor, torch } from './camera.js';

const ANALYZE_EVERY = 1200;
const CUE_GAP = 3000;
const CLASS_GAP = 12000;
const NOW_AT = 0.8;
const NOW_GAP = 2500;
const CUE_HOLD = 2800;
const RECENT = 4;

const el = (id) => document.getElementById(id);
const ui = {
  cam: el('cam'), grid: el('grid'), cue: el('cue'), why: el('cue-why'), card: el('cue-card'),
  level: el('level'), reticle: el('reticle'), label: el('cue-label'),
  torch: el('torch'), gridBtn: el('grid-btn'),
  meter: el('meter'), shutter: el('shutter'), flash: el('flash'), nowWord: el('now-word'),
  start: el('start'), startBtn: el('start-btn'), voice: el('voice'), count: el('count'),
  error: el('error'), install: el('install'),
};

const state = {
  running: false,
  inFlight: false,
  voice: true,
  mode: 'auto',
  lastCueAt: 0,
  lastClassAt: {},
  lastClass: '',
  lastSay: '',
  recent: [],
  retired: new Set(),
  acted: {},
  pending: null,
  nowAt: 0,
  shots: 0,
  info: null,
  failures: 0,
};

boot();

function boot() {
  el('voice')?.addEventListener('click', toggleVoice);
  ui.startBtn?.addEventListener('click', start);
  ui.shutter?.addEventListener('click', shoot);
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    window.deferredInstall = event;
    if (ui.install) {
      ui.install.hidden = false;
      ui.install.addEventListener('click', install);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.code === 'Space' || event.code === 'Enter') shoot();
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/service-worker.js').catch(() => {});
  if (new URLSearchParams(location.search).has('debug')) setInterval(renderDebug, 300);
  warmVoice('now');
}

async function start() {
  if (state.running) return;
  try {
    await startCamera(ui.cam);
  } catch (err) {
    showError(err?.message ?? 'The camera did not open');
    return;
  }
  state.running = true;
  state.info = safe(deviceInfo) ?? {};
  if (ui.torch && state.info.torch) {
    ui.torch.hidden = false;
    ui.torch.addEventListener('click', toggleTorch);
  }
  ui.gridBtn?.addEventListener('click', () => {
    state.grid = state.grid === false;
    ui.gridBtn.setAttribute('aria-pressed', String(state.grid !== false));
    drawGridSafe(safe(() => sensor().level, null));
  });
  if (ui.start) ui.start.hidden = true;
  hide(el('error'));
  if (ui.shutter) ui.shutter.hidden = false;
  warmVoice('now');
  showHint();
  if (new URLSearchParams(location.search).has('caps')) showCaps();
  mountModes();
  setInterval(guideTick, 120);
  loopReflex();
  setInterval(analyze, ANALYZE_EVERY);
  analyze();
}

async function analyze() {
  if (!state.running || state.inFlight) return;
  state.inFlight = true;
  try {
    const scene = safe(measure, {}) ?? {};
    const image = grabFrame(640, 0.6);
    const res = await fetch('/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image, recentCues: state.recent.slice(-RECENT), scene, intent: state.mode === 'auto' ? '' : state.mode }),
      signal: AbortSignal.timeout(5200),
    });
    if (!res.ok) throw new Error(`analyze ${res.status}`);
    const cue = await res.json();
    state.failures = 0;
    apply(cue, scene);
  } catch (err) {
    state.failures += 1;
    if (state.failures === 3) console.warn('coach offline', err?.message ?? err);
  } finally {
    state.inFlight = false;
  }
}

function apply(cue, scene) {
  const now = performance.now();
  ui.modes?.setScene?.(cue.scene ?? '');
  if (cue.place && cue.at) state.place = { target: cue.place, at: cue.at, at_ms: now, text: cue.say || '' };
  else if (!cue.box) state.place = null;
  state.waiting = Boolean(cue.moment_rising) && (cue.worth ?? 0) >= 0.45;
  if (cue.box) showReticle(cue.box); else hide(ui.reticle);
  if (ui.reticle) ui.reticle.style.borderColor = state.waiting ? 'var(--accent)' : '';
  drawGridSafe(scene.level);

  if (cue.moment >= NOW_AT && now - state.nowAt > NOW_GAP) fireNow();

  const text = String(cue.say ?? '').trim();
  const cls = String(cue.class ?? '').trim();
  if (!text) {
    if (state.pending) settle(scene);
    if (confirmFixed(cue, scene)) return;
    if (now - (state.cueShownAt ?? 0) > CUE_HOLD) hideCue();
    return;
  }
  if (state.retired.has(cls)) return;
  if (now - state.lastCueAt < CUE_GAP) return;
  const seen = state.lastClassAt[cls];
  if (seen != null && now - seen < CLASS_GAP) return;
  if (cls && cls === state.lastClass && text === state.lastSay) return;

  if (state.pending) settle(scene);
  state.pending = { cls, scene };
  state.lastCueAt = now;
  state.lastClassAt[cls] = now;
  state.lastClass = cls;
  state.lastSay = text;
  state.recent.push(text);
  if (state.recent.length > 8) state.recent.shift();

  state.guide = { cls, text, at: now, done: false, startWorth: cue.worth ?? 0, scene };
  showCue(text, cue.why);
  speak(text);
  log({ type: 'cue', cls, say: text, moment: cue.moment, worth: cue.worth, ms: cue.ms, scene });
}

function placementTick(level) {
  const step = placementStep();
  if (!step) return;
  const guide = state.guide;
  const busy = guide && !guide.done && performance.now() - guide.at < 4500;
  if (busy) return;
  if (ui.card && step.dist > 0.055) {
    ui.card.style.opacity = '1';
    ui.card.style.transform = 'translateY(0)';
    ui.card.removeAttribute('data-ok');
    if (ui.label) ui.label.textContent = 'place it';
    if (ui.cue) ui.cue.textContent = step.parts.join(' · ') || 'frame the subject';
    if (ui.why) {
      ui.why.hidden = false;
      ui.why.textContent = `${Math.round(step.dist * 100)}% from where it sits best`;
    }
    state.cueShownAt = performance.now();
  } else if (ui.card && step.dist <= 0.055 && !state.place.done) {
    state.place.done = true;
    ui.card.setAttribute('data-ok', '');
    if (ui.label) ui.label.textContent = 'there';
    if (ui.cue) ui.cue.textContent = 'well framed';
    if (ui.why) { ui.why.textContent = 'shoot now'; ui.why.hidden = false; }
    vibrate(18);
  }
  drawGridSafe(level);
}

function confirmFixed(cue, scene) {
  const guide = state.guide;
  if (!guide || guide.done || guide.cls === 'horizon' || !guide.startWorth) return false;
  const better = (cue.worth ?? 0) >= guide.startWorth + 0.08;
  const changed = state.acted[guide.cls] > 0 || (now_delta(guide.at) < 12000 && scene && guide.scene && (
    Math.abs((scene.sharpness ?? 0) - (guide.scene.sharpness ?? 0)) > 0.06
    || Math.abs((scene.brightness ?? 0) - (guide.scene.brightness ?? 0)) > 0.05
    || Math.abs((scene.zoom ?? 1) - (guide.scene.zoom ?? 1)) > 0.08));
  if (!better && !changed) return false;
  guide.done = true;
  ui.card?.setAttribute('data-ok', '');
  if (ui.label) ui.label.textContent = 'better';
  if (ui.cue) ui.cue.textContent = 'shoot now';
  if (ui.why) { ui.why.textContent = guide.text ? `you fixed: ${guide.text}` : ''; ui.why.hidden = !guide.text; }
  vibrate(18);
  setTimeout(() => { if (state.guide === guide) hideCue(); state.guide = null; }, 2200);
  return true;
}

const now_delta = (at) => performance.now() - at;

function settle(scene) {
  const before = state.pending.scene;
  state.pending = null;
  if (!before || !scene) return;
  const moved = Math.abs((scene.level ?? 0) - (before.level ?? 0)) > 1.5
    || Math.abs((scene.sharpness ?? 0) - (before.sharpness ?? 0)) > 0.08
    || Math.abs((scene.brightness ?? 0) - (before.brightness ?? 0)) > 0.06
    || Math.abs((scene.zoom ?? 1) - (before.zoom ?? 1)) > 0.1;
  if (!moved || !state.lastClass) return;
  state.acted[state.lastClass] = (state.acted[state.lastClass] ?? 0) + 1;
  if (state.acted[state.lastClass] >= 2) state.retired.add(state.lastClass);
}

function showCue(text, why) {
  if (!ui.cue || !ui.card) return;
  state.cueShownAt = performance.now();
  ui.cue.textContent = text;
  ui.card.style.opacity = '1';
  ui.card.style.transform = 'translateY(0)';
  ui.card.removeAttribute('data-ok');
  if (ui.label) ui.label.textContent = 'do this';
  if (ui.why) {
    ui.why.textContent = why ?? '';
    ui.why.hidden = !why;
  }
}

function hideCue() {
  if (!ui.card) return;
  ui.card.style.opacity = '0';
  ui.card.style.transform = 'translateY(12px)';
}

function updateLevel(level) {
  if (!ui.level) return;
  if (!Number.isFinite(level)) {
    ui.level.hidden = true;
    return;
  }
  ui.level.hidden = false;
  const marker = ui.level.firstElementChild;
  const clamped = Math.max(-8, Math.min(8, level));
  if (marker) marker.style.transform = `translateX(${(clamped / 8) * 68}px)`;
  if (Math.abs(level) < 1.5) ui.level.dataset.ok = '1';
  else delete ui.level.dataset.ok;
}

function showReticle(box) {
  if (!ui.reticle) return;
  ui.reticle.hidden = false;
  const [x, y, w, h] = box;
  Object.assign(ui.reticle.style, {
    left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%`, opacity: '0.85',
  });
}

const PLACEMENT = new Set(['placement', 'fill', 'height', 'angle', 'headroom', 'edge', 'distance', 'symmetry']);

function drawGridSafe(level) {
  if (!ui.grid) return;
  const place = state.place && performance.now() - state.place.at_ms < 6000 ? state.place : null;
  try {
    drawGrid(ui.grid, {
      level,
      showLevel: Number.isFinite(level),
      guide: state.guide?.cls === 'horizon' && !state.guide.done,
      grid: state.grid !== false,
      place: place?.target ?? null,
      at: place?.at ?? null,
    });
  } catch {}
}

function placementStep() {
  const p = state.place;
  if (!p || performance.now() - p.at_ms > 6000) return null;
  const [tx, ty] = p.target;
  const [ax, ay] = p.at;
  const dx = tx - ax;
  const dy = ty - ay;
  const dist = Math.hypot(dx, dy);
  const parts = [];
  if (dx < -0.05) parts.push('step right');
  if (dx > 0.05) parts.push('step left');
  if (dy < -0.05) parts.push('aim down');
  if (dy > 0.05) parts.push('aim up');
  return { dist, parts };
}

function guideTick() {
  const level = safe(() => sensor().level, null);
  updateLevel(level);
  const guide = state.guide;
  if (!guide || guide.cls !== 'horizon') {
    placementTick(level);
    return;
  }
  if (!Number.isFinite(level)) return;
  const magnitude = Math.abs(level);
  if (magnitude <= 1) {
    if (!guide.done) {
      guide.done = true;
      ui.card?.setAttribute('data-ok', '');
      if (ui.label) ui.label.textContent = 'there';
      if (ui.cue) ui.cue.textContent = 'level';
      if (ui.why) { ui.why.textContent = 'shoot now'; ui.why.hidden = false; }
      vibrate(20);
      drawGridSafe(level);
    }
    return;
  }
  if (guide.done) {
    guide.done = false;
    ui.card?.removeAttribute('data-ok');
    if (ui.label) ui.label.textContent = 'do this';
  }
  if (ui.cue) ui.cue.textContent = 'hold it level';
  if (ui.why) {
    ui.why.hidden = false;
    ui.why.textContent = `${magnitude.toFixed(1)}° to go · tilt ${level > 0 ? 'left' : 'right'}`;
  }
  drawGridSafe(level);
}

function fireNow() {
  state.nowAt = performance.now();
  vibrate([50, 40, 90]);
  if (ui.flash) {
    Object.assign(ui.flash.style, { opacity: '1', transition: 'opacity 90ms ease' });
    setTimeout(() => {
      ui.flash.style.transition = 'opacity 520ms ease';
      ui.flash.style.opacity = '0';
    }, 140);
  }
  if (ui.nowWord) {
    ui.nowWord.style.opacity = '1';
    setTimeout(() => { ui.nowWord.style.opacity = '0'; }, 420);
  }
  speak('now', true);
  log({ type: 'now', scene: safe(measure, {}) });
}

async function shoot() {
  if (!state.running) return;
  try {
    const shot = capturePhoto(1280);
    state.shots += 1;
    if (ui.count) ui.count.textContent = String(state.shots);
    vibrate(12);
    flashShutter();
    log({ type: 'shot', at: shot.at, width: shot.width, height: shot.height, cue: state.lastSay, afterNow: performance.now() - state.nowAt < 1600 });
    store(shot);
  } catch (err) {
    showError('The shutter missed. Try again.');
  }
}

const shots = [];
function store(shot) {
  shots.push(shot);
  if (shots.length > 12) shots.shift();
  try { localStorage.setItem('now:shots', JSON.stringify(shots.slice(-6))); } catch {}
}

function flashShutter() {
  if (!ui.flash) return;
  ui.flash.style.background = '#000';
  Object.assign(ui.flash.style, { opacity: '0.55', transition: 'opacity 60ms ease' });
  setTimeout(() => {
    ui.flash.style.background = '';
    ui.flash.style.transition = 'opacity 260ms ease';
    ui.flash.style.opacity = '0';
  }, 70);
}

function toggleVoice() {
  state.voice = !state.voice;
  if (ui.voice) ui.voice.setAttribute('aria-pressed', String(state.voice));
  if (!state.voice) stopVoice();
  else speak('voice on');
}

const ttsCache = new Map();
async function speak(text, priority = false) {
  if (!state.voice || !text) return;
  const clean = String(text).slice(0, 120);
  if (priority) stopVoice();
  try {
    const audio = await audioFor(clean);
    if (!state.voice) return;
    if (audio) {
      audio.currentTime = 0;
      await audio.play();
      return;
    }
  } catch {}
  browserVoice(clean, priority);
}

let currentAudio = null;
async function audioFor(text) {
  if (ttsCache.has(text)) return ttsCache.get(text);
  const res = await fetch('/tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
  if (res.status !== 200) {
    ttsCache.set(text, null);
    return null;
  }
  const blob = await res.blob();
  const audio = new Audio(URL.createObjectURL(blob));
  audio.preload = 'auto';
  ttsCache.set(text, audio);
  return audio;
}

function warmVoice(text) {
  audioFor(text).catch(() => {});
}

function stopVoice() {
  if (currentAudio) {
    try { currentAudio.pause(); } catch {}
    currentAudio = null;
  }
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}

function browserVoice(text, priority) {
  if (!('speechSynthesis' in window)) return;
  const utter = new SpeechSynthesisUtterance(text);
  utter.rate = priority ? 1.15 : 1.02;
  utter.pitch = 0.95;
  utter.volume = 1;
  const voice = pickVoice();
  if (voice) utter.voice = voice;
  if (priority) window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utter);
}

function pickVoice() {
  const voices = window.speechSynthesis.getVoices?.() ?? [];
  return voices.find((v) => /en-US/i.test(v.lang) && /google|samantha|daniel|natural/i.test(v.name))
    ?? voices.find((v) => /^en/i.test(v.lang))
    ?? null;
}

const reflex = { prev: null, history: [], lastFire: 0, scene: null };
function loopReflex() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 48;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const tick = () => {
    if (!state.running) return;
    requestAnimationFrame(tick);
    if (ui.cam.readyState < 2) return;
    try {
      ctx.drawImage(ui.cam, 0, 0, canvas.width, canvas.height);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let energy = 0;
      if (reflex.prev) {
        for (let i = 0; i < data.length; i += 4) energy += Math.abs(data[i] - reflex.prev[i]);
        energy /= data.length / 4;
      } else {
        reflex.prev = new Uint8ClampedArray(data.length);
      }
      reflex.prev.set(data);

      reflex.history.push(energy);
      if (reflex.history.length > 24) reflex.history.shift();
      if (!state.waiting || reflex.history.length < 10) return;
      const recent = reflex.history.slice(-10);
      const average = recent.reduce((a, b) => a + b, 0) / recent.length;
      const peak = Math.max(...recent);
      const now = performance.now();
      const settled = now - (state.cueShownAt ?? 0) > 2000;
      const sharp = (reflex.scene?.sharpness ?? 1) > 0.25;
      const spike = energy >= peak - 0.001 && energy > Math.max(12, average * 3) && settled && sharp;
      if (spike && now - state.nowAt > 6000 && now - reflex.lastFire > 6000) {
        reflex.lastFire = now;
        state.waiting = false;
        fireNow();
      }
    } catch {}
  };
  requestAnimationFrame(tick);
}

async function toggleTorch() {
  const on = ui.torch.getAttribute('aria-pressed') !== 'true';
  const ok = await safe(() => torch(on), false);
  if (!ok) {
    ui.torch.hidden = true;
    return;
  }
  ui.torch.setAttribute('aria-pressed', String(on));
  vibrate(12);
}

async function showCaps() {
  const track = ui.cam?.srcObject?.getVideoTracks?.()[0];
  const lines = [];
  const add = (k, v) => lines.push(`${k}: ${v}`);
  add('secure context', String(window.isSecureContext));
  add('getUserMedia', String(Boolean(navigator.mediaDevices?.getUserMedia)));
  add('tilt sensor', String('DeviceOrientationEvent' in window));
  add('torch', String(safe(() => Boolean(track.getCapabilities().torch), false)));
  add('zoom', safe(() => { const z = track.getCapabilities().zoom; return z ? `${z.min}-${z.max} step ${z.step}` : 'none'; }, 'none'));
  add('focus modes', safe(() => (track.getCapabilities().focusMode ?? []).join('/') || 'none', 'none'));
  add('exposure modes', safe(() => (track.getCapabilities().exposureMode ?? []).join('/') || 'none', 'none'));
  add('isf', safe(() => (track.getCapabilities().iso ? `${track.getCapabilities().iso.min}-${track.getCapabilities().iso.max}` : 'none'), 'none'));
  add('size', safe(() => { const set = track.getSettings(); return `${set.width}x${set.height} @${Math.round(set.frameRate ?? 0)}fps`; }, '?'));
  add('facing', safe(() => track.getSettings().facingMode ?? '?', '?'));
  const devices = await safe(() => navigator.mediaDevices.enumerateDevices?.(), []) ?? [];
  const cams = devices.filter((d) => d.kind === 'videoinput');
  add('cameras', String(cams.length));
  cams.forEach((c, i) => add(`  camera ${i + 1}`, c.label || '(label hidden until permission)'));
  const panel = document.createElement('pre');
  panel.textContent = lines.join('\n');
  Object.assign(panel.style, {
    position: 'fixed', inset: 'auto 8px 8px 8px', zIndex: 20, margin: 0,
    background: 'rgba(0,0,0,0.86)', color: '#F5F2EC', font: '12px/1.45 ui-monospace, monospace',
    padding: '10px 12px', borderRadius: '10px', whiteSpace: 'pre-wrap', pointerEvents: 'none',
  });
  document.body.appendChild(panel);
}

function renderDebug() {
  let node = document.getElementById('debug');
  if (!node) {
    node = document.createElement('pre');
    node.id = 'debug';
    Object.assign(node.style, {
      position: 'fixed', left: '8px', top: 'calc(env(safe-area-inset-top) + 64px)', zIndex: 30, margin: 0,
      background: 'rgba(0,0,0,0.88)', color: '#F5F2EC', font: '11px/1.4 ui-monospace, monospace',
      padding: '8px 10px', borderRadius: '8px', pointerEvents: 'none', whiteSpace: 'pre',
    });
    document.body.appendChild(node);
  }
  const raw = safe(sensor, {}) ?? {};
  const scene = safe(measure, {}) ?? {};
  const g = raw.gravity ?? {};
  const o = raw.orientation ?? {};
  node.textContent = [
    `level   ${raw.level ?? 'none'}  (turn ${raw.turn ?? '?'})`,
    `gravity ${(g.x ?? 0).toFixed(1)} / ${(g.y ?? 0).toFixed(1)}  ${raw.now && g.at ? Math.round(raw.now - g.at) + 'ms ago' : 'none'}`,
    `gamma   ${o.gamma?.toFixed?.(1) ?? 'none'}  beta ${o.beta?.toFixed?.(1) ?? 'none'}`,
    `sharp   ${(scene.sharpness ?? 0).toFixed(2)}  light ${(scene.brightness ?? 0).toFixed(2)}  clip ${(scene.clipHigh ?? 0).toFixed(2)}`,
    `zoom    ${(scene.zoom ?? 1).toFixed(1)}x`,
  ].join('\n');
}

function showHint() {
  const hint = el('hint');
  if (!hint) return;
  hint.hidden = false;
  requestAnimationFrame(() => hint.setAttribute('data-on', ''));
  setTimeout(() => {
    hint.removeAttribute('data-on');
    setTimeout(() => { hint.hidden = true; }, 700);
  }, 5200);
}

async function mountModes() {
  const host = el('modes');
  if (!host) return;
  try {
    const { mountModes: mount } = await import('/modes.js');
    ui.modes = mount(host, {
      value: state.mode,
      onChange: (mode) => {
        state.mode = mode;
        state.recent = [];
        if (mode !== 'auto') speak(mode);
      },
    });
  } catch (err) {
    console.warn('modes unavailable', err?.message ?? err);
  }
}

function log(entry) {
  try {
    fetch('/log', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...entry, at: new Date().toISOString() }) });
  } catch {}
}

function vibrate(pattern) {
  try { navigator.vibrate?.(pattern); } catch {}
}

function install() {
  window.deferredInstall?.prompt();
  if (ui.install) ui.install.hidden = true;
}

function showError(message) {
  if (!ui.error) return;
  ui.error.textContent = message;
  ui.error.hidden = false;
}

function hide(node) {
  if (node) node.hidden = true;
}

function safe(fn, fallback) {
  try { return fn(); } catch { return fallback; }
}

window.Now = { state, speak, shoot, fireNow };
