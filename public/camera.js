const MEASURE_MS = 100;
const MEASURE_W = 160;
const SMOOTH = 0.45;
const NICE_LEVEL = 1.5;
const LEVEL_STALE_MS = 4000;

let stream = null;
let track = null;
let videoEl = null;
let levelBound = false;
let levelSeenAt = 0;
let levelValue = null;
let lastOrientation = null;
let lastGravity = null;
let smoothed = null;
let measuredAt = 0;
let luma = null;

const measureCanvas = document.createElement('canvas');
const measureCtx = measureCanvas.getContext('2d', { willReadFrequently: true });
const frameCanvas = document.createElement('canvas');
let colors = null;
let meterBars = null;

export async function startCamera(video) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('This browser cannot open a camera. Try Chrome on your phone.');
  }
  stopStream();
  let media;
  try {
    media = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 30 },
      },
    });
  } catch (error) {
    throw cameraError(error);
  }
  stream = media;
  track = media.getVideoTracks()[0] ?? null;
  videoEl = video;
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.srcObject = media;
  try {
    await video.play();
  } catch {
    await waitPlaying(video);
  }
  void requestLevel();
  bindTap(video);
  measure();
  return deviceInfo();
}

export function grabFrame(maxWidth = 640, quality = 0.6) {
  const { canvas } = drawFrame(maxWidth);
  return canvas.toDataURL('image/jpeg', quality);
}

export function capturePhoto(maxWidth = 1280) {
  const { canvas, width, height } = drawFrame(maxWidth);
  return { dataUrl: canvas.toDataURL('image/jpeg', 0.92), at: Date.now(), width, height };
}

export function drawGrid(canvasEl, state = {}) {
  if (!canvasEl?.getContext) return;
  const ctx = canvasEl.getContext('2d');
  if (!ctx) return;
  const width = Math.round(canvasEl.clientWidth || window.innerWidth);
  const height = Math.round(canvasEl.clientHeight || window.innerHeight);
  if (!width || !height) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const pixels = Math.round(width * ratio);
  const rows = Math.round(height * ratio);
  if (canvasEl.width !== pixels) canvasEl.width = pixels;
  if (canvasEl.height !== rows) canvasEl.height = rows;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);

  ctx.lineWidth = 1;
  if (state.grid === false) {
    ctx.setLineDash([]);
  }
  ctx.strokeStyle = color('--line', 'rgba(245,242,236,0.22)');
  ctx.beginPath();
  for (let i = 1; state.grid !== false && i <= 2; i += 1) {
    const x = Math.round((width * i) / 3) + 0.5;
    const y = Math.round((height * i) / 3) + 0.5;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();

  const level = Number.isFinite(state.level) ? state.level : null;

  if (state.guide && level !== null && Math.abs(level) > 0.6) {
    const rad = (clamp(level, -45, 45) * Math.PI) / 180;
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, Math.max(width, height) * 0.9, 0, -rad, rad > 0);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,77,0,0.12)';
    ctx.fill();
    ctx.beginPath();
    ctx.setLineDash([7, 9]);
    ctx.moveTo(-width * 0.46, 0.5);
    ctx.lineTo(width * 0.46, 0.5);
    ctx.strokeStyle = 'rgba(255,77,0,0.8)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  const place = Array.isArray(state.place) ? state.place : null;
  const at = Array.isArray(state.at) ? state.at : null;
  if (place || at) {
    const px = (pt) => [pt[0] * width, pt[1] * height];
    if (place && at) {
      const [x1, y1] = px(at);
      const [x2, y2] = px(place);
      ctx.save();
      ctx.setLineDash([4, 8]);
      ctx.strokeStyle = 'rgba(255,77,0,0.55)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.restore();
    }
    if (place) {
      const [x, y] = px(place);
      ctx.save();
      ctx.setLineDash([5, 7]);
      ctx.strokeStyle = 'rgba(255,77,0,0.9)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, Math.min(width, height) * 0.075, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(x - 10, y);
      ctx.lineTo(x + 10, y);
      ctx.moveTo(x, y - 10);
      ctx.lineTo(x, y + 10);
      ctx.stroke();
      ctx.restore();
    }
    if (at) {
      const [x, y] = px(at);
      ctx.beginPath();
      ctx.arc(x, y, Math.max(4, Math.min(width, height) * 0.012), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(245,242,236,0.92)';
      ctx.fill();
    }
  }

  if (level !== null && state.showLevel === false) return;
  const good = level !== null && Math.abs(level) <= NICE_LEVEL;
  const half = level === null ? width * 0.08 : width * 0.32;
  ctx.save();
  ctx.translate(width / 2, height / 2);
  if (level !== null) ctx.rotate((clamp(level, -45, 45) * Math.PI) / 180);
  ctx.strokeStyle = good ? color('--ok', '#7CFFB2') : color('--line', 'rgba(245,242,236,0.22)');
  ctx.lineWidth = good ? 2 : 1.5;
  ctx.beginPath();
  ctx.moveTo(-half, 0.5);
  ctx.lineTo(half, 0.5);
  ctx.moveTo(-half, -6);
  ctx.lineTo(-half, 7);
  ctx.moveTo(half, -6);
  ctx.lineTo(half, 7);
  ctx.stroke();
  ctx.restore();
}

export function measure(sceneHint) {
  const now = performance.now();
  if (smoothed && now - measuredAt < MEASURE_MS) return { ...smoothed, level: currentLevel() };
  measuredAt = now;
  const raw = readScene();
  const alpha = clamp(Number(sceneHint?.smooth) || SMOOTH, 0.05, 1);
  const next = {
    level: currentLevel(),
    sharpness: blend(smoothed?.sharpness, raw.sharpness, alpha),
    brightness: blend(smoothed?.brightness, raw.brightness, alpha),
    clipHigh: blend(smoothed?.clipHigh, raw.clipHigh, alpha),
    zoom: raw.zoom,
  };
  smoothed = next;
  paintMeter(next);
  return { ...next };
}

export async function torch(on) {
  const caps = capabilities();
  if (!caps?.torch) return false;
  try {
    await track.applyConstraints({ advanced: [{ torch: Boolean(on) }] });
    return true;
  } catch {
    return false;
  }
}

export function deviceInfo() {
  const caps = capabilities();
  const settings = currentSettings();
  return {
    torch: Boolean(caps?.torch),
    zoom: caps?.zoom != null,
    facing: settings.facingMode ?? 'environment',
  };
}

function readScene() {
  const zoom = currentZoom();
  const empty = { sharpness: 0, brightness: 0, clipHigh: 0, zoom };
  if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth || !measureCtx) return empty;
  const width = MEASURE_W;
  const height = Math.max(2, Math.round((width * videoEl.videoHeight) / videoEl.videoWidth));
  if (measureCanvas.width !== width || measureCanvas.height !== height) {
    measureCanvas.width = width;
    measureCanvas.height = height;
  }
  let data;
  try {
    measureCtx.drawImage(videoEl, 0, 0, width, height);
    data = measureCtx.getImageData(0, 0, width, height).data;
  } catch {
    return empty;
  }
  const count = width * height;
  if (!luma || luma.length !== count) luma = new Float32Array(count);
  let total = 0;
  let blown = 0;
  for (let i = 0, p = 0; p < count; i += 4, p += 1) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const value = r * 0.299 + g * 0.587 + b * 0.114;
    luma[p] = value;
    total += value;
    if (r > 249 && g > 249 && b > 249) blown += 1;
  }
  let edges = 0;
  const inner = (width - 2) * (height - 2);
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const here = luma[row + x];
      edges += Math.abs(here - luma[row + x + 1]) + Math.abs(here - luma[row + x + width]);
    }
  }
  const meanEdge = inner > 0 ? edges / (inner * 2) : 0;
  return {
    sharpness: clamp(1 - Math.exp(-meanEdge / 10), 0, 1),
    brightness: clamp(total / count / 255, 0, 1),
    clipHigh: clamp(blown / count, 0, 1),
    zoom,
  };
}

function blend(previous, value, alpha) {
  if (!Number.isFinite(previous) || !Number.isFinite(value)) return value;
  return previous + (value - previous) * alpha;
}

function drawFrame(maxWidth) {
  if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth) {
    throw new Error('The camera is not running yet.');
  }
  const sourceWidth = videoEl.videoWidth;
  const sourceHeight = videoEl.videoHeight;
  const width = Math.max(1, Math.round(Math.min(maxWidth, sourceWidth)));
  const height = Math.max(1, Math.round((width * sourceHeight) / sourceWidth));
  frameCanvas.width = width;
  frameCanvas.height = height;
  const ctx = frameCanvas.getContext('2d');
  ctx.drawImage(videoEl, 0, 0, width, height);
  return { canvas: frameCanvas, width, height };
}

function paintMeter(scene) {
  if (!meterBars) meterBars = Array.from(document.getElementById('meter')?.children ?? []);
  if (meterBars.length < 3) return;
  const level = Number.isFinite(scene.level) ? Math.abs(scene.level) : null;
  const exposure = clamp(scene.brightness, 0, 1);
  setBar(meterBars[0], level === null ? 0.5 : 1 - Math.min(level, 15) / 15, level !== null && level <= NICE_LEVEL);
  setBar(meterBars[1], scene.sharpness, scene.sharpness >= 0.55);
  setBar(meterBars[2], exposure, exposure >= 0.32 && exposure <= 0.74 && scene.clipHigh < 0.08);
}

function setBar(bar, value, good) {
  bar.style.setProperty('--v', clamp(value, 0, 1).toFixed(3));
  if (good) bar.dataset.ok = '';
  else delete bar.dataset.ok;
}

function currentLevel() {
  if (!levelBound || !Number.isFinite(levelValue)) return null;
  if (performance.now() - levelSeenAt > LEVEL_STALE_MS) return null;
  return Math.round(levelValue * 10) / 10;
}

function onOrientation(event) {
  lastOrientation = { beta: event.beta, gamma: event.gamma, at: performance.now() };
  if (typeof event.gamma !== 'number' || Number.isNaN(event.gamma)) return;
  if (lastGravity && performance.now() - lastGravity.at < 800) return;
  const turn = screenTurn();
  const beta = Number.isFinite(event.beta) ? event.beta : 0;
  const raw = turn === 90 ? beta - 90 : turn === 270 ? beta + 90 : event.gamma;
  pushLevel(clamp(raw, -90, 90));
}

function onMotion(event) {
  const a = event.accelerationIncludingGravity;
  if (!a || !Number.isFinite(a.x) || !Number.isFinite(a.y)) return;
  if (Math.hypot(a.x, a.y) < 3) return;
  lastGravity = { x: a.x, y: a.y, at: performance.now() };
  let roll = (Math.atan2(-a.x, a.y) * 180) / Math.PI;
  roll = (((roll - screenTurn()) % 360) + 540) % 360 - 180;
  if (roll > 90) roll -= 180;
  if (roll < -90) roll += 180;
  pushLevel(roll);
}

function pushLevel(value) {
  levelValue = Number.isFinite(levelValue) ? levelValue + (value - levelValue) * 0.35 : value;
  levelSeenAt = performance.now();
}

export function sensor() {
  return {
    level: currentLevel(),
    turn: screenTurn(),
    bound: levelBound,
    orientation: lastOrientation,
    gravity: lastGravity,
    now: performance.now(),
  };
}

function screenTurn() {
  const angle = window.screen?.orientation?.angle;
  if (Number.isFinite(angle)) return ((angle % 360) + 360) % 360;
  const legacy = window.orientation;
  if (Number.isFinite(legacy)) return ((legacy % 360) + 360) % 360;
  return 0;
}

async function requestLevel() {
  if (typeof DeviceOrientationEvent === 'undefined') return;
  try {
    if (typeof DeviceOrientationEvent.requestPermission === 'function') {
      const answer = await DeviceOrientationEvent.requestPermission();
      if (answer !== 'granted') return;
    }
  } catch {
    return;
  }
  if (levelBound) return;
  levelBound = true;
  window.addEventListener('deviceorientation', onOrientation, { passive: true });
  window.addEventListener('devicemotion', onMotion, { passive: true });
}

function bindTap(video) {
  if (video.dataset.focusBound) return;
  video.dataset.focusBound = '1';
  video.addEventListener('pointerdown', (event) => void focusAt(event.clientX, event.clientY), { passive: true });
}

async function focusAt(x, y) {
  focusRing(x, y);
  const caps = capabilities();
  const rect = videoEl?.getBoundingClientRect();
  if (!caps || !rect?.width || !rect?.height) return;
  const sourceWidth = videoEl.videoWidth || rect.width;
  const sourceHeight = videoEl.videoHeight || rect.height;
  const scale = Math.max(rect.width / sourceWidth, rect.height / sourceHeight);
  const shownWidth = sourceWidth * scale;
  const shownHeight = sourceHeight * scale;
  const left = (rect.width - shownWidth) / 2;
  const top = (rect.height - shownHeight) / 2;
  let px = (x - rect.left - left) / shownWidth;
  let py = (y - rect.top - top) / shownHeight;
  if ((currentSettings().facingMode ?? 'environment') === 'user') px = 1 - px;
  const advanced = [];
  if (Array.isArray(caps.focusMode) && caps.focusMode.includes('single-shot')) advanced.push({ focusMode: 'single-shot' });
  if (caps.pointsOfInterest) advanced.push({ pointsOfInterest: [{ x: clamp(px, 0, 1), y: clamp(py, 0, 1) }] });
  if (!advanced.length) return;
  try {
    await track.applyConstraints({ advanced });
  } catch {
    return;
  }
  if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
    setTimeout(() => {
      track?.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
    }, 1200);
  }
}

function focusRing(x, y) {
  const ring = document.createElement('div');
  ring.className = 'tap-focus';
  ring.style.left = `${x}px`;
  ring.style.top = `${y}px`;
  document.body.appendChild(ring);
  ring.addEventListener('animationend', () => ring.remove(), { once: true });
  setTimeout(() => ring.remove(), 1200);
}

function capabilities() {
  if (!track) return null;
  try {
    return track.getCapabilities?.() ?? null;
  } catch {
    return null;
  }
}

function currentSettings() {
  if (!track) return {};
  try {
    return track.getSettings?.() ?? {};
  } catch {
    return {};
  }
}

function currentZoom() {
  const zoom = currentSettings().zoom;
  return Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
}

function cameraError(error) {
  const name = error?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new Error('The camera stayed off. Allow camera access in your browser, then tap again.');
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return new Error('No camera this browser can open was found.');
  }
  if (name === 'NotReadableError') {
    return new Error('Another app is holding the camera. Close it and try again.');
  }
  if (name === 'AbortError') {
    return new Error('The camera stopped while starting. Tap again.');
  }
  return new Error(error?.message ? `The camera did not open: ${error.message}` : 'The camera did not open.');
}

function waitPlaying(video) {
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      video.removeEventListener('playing', done);
      resolve();
    };
    const timer = setTimeout(() => {
      video.removeEventListener('playing', done);
      reject(new Error('The camera opened but no picture came through.'));
    }, 6000);
    video.addEventListener('playing', done, { once: true });
  });
}

function stopStream() {
  track = null;
  if (!stream) return;
  for (const part of stream.getTracks()) {
    try {
      part.stop();
    } catch {}
  }
  stream = null;
  if (videoEl) videoEl.srcObject = null;
}

function color(name, fallback) {
  if (!colors) colors = getComputedStyle(document.documentElement);
  const value = colors.getPropertyValue(name).trim();
  return value || fallback;
}

function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}
