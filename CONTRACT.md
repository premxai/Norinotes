# CONTRACT — "Now" (hackathon build, 5 hours, three agents)

Read this fully before writing a line. Every file has exactly one owner. Do not edit a file you do not own. If the contract is wrong, message the captain instead of changing it.

Project: a phone camera coach. It watches the live viewfinder, says **one** short instruction at a time so the photo gets better, goes silent when the frame is fine, and fires **"now"** at the decisive moment. Installs to an Android home screen.

Track: Learning and Thinking (second: Taste).

## File ownership

| File | Owner | Notes |
|---|---|---|
| `server.js` | Subagent 2 | Node 24, no dependencies, hand-rolled static serve |
| `prompts/tips.md` | Subagent 2 | The coach's 40 tips as a spec, plus the priority order |
| `public/index.html` | Subagent 1 | Static shell, all element ids exactly as below |
| `public/style.css` | Subagent 1 | Uses the design tokens below, no others |
| `public/camera.js` | Subagent 1 | Camera, grid, capture, meters. No coach logic |
| `public/app.js` | **Captain only** | Coach loop, silence rule, voice, priority |
| `public/manifest.webmanifest` | Subagent 3 | |
| `public/service-worker.js` | Subagent 3 | |
| `public/icon-192.png`, `public/icon-512.png` | Subagent 3 | Black with the word "now" |
| `README.md`, `SUBMISSION.md`, `DEMO.md` | Subagent 3 | |
| `CONTRACT.md`, `package.json`, `.env.example`, `.gitignore` | Captain | Frozen |

## Run locally

```
node server.js          # http://localhost:5173
PORT=8080 node server.js
```

No build step, no framework, no npm install. ES modules in the browser (`<script type="module">`), ES modules on the server (`"type": "module"`).

## Server API

### `POST /analyze`

Request:
```json
{
  "image": "data:image/jpeg;base64,...",
  "recentCues": ["get low", "wait for the gap"],
  "scene": { "level": 3.2, "sharpness": 0.61, "brightness": 0.42, "clipHigh": 0.11, "zoom": 1.0 }
}
```
`scene` is what the phone measured itself: `level` degrees off horizontal, `sharpness` 0-1, `brightness` 0-1, `clipHigh` fraction of blown-out pixels, `zoom` digital zoom factor.

Response (always 200, always this shape):
```json
{
  "worth": 0.82,
  "subject": "woman crossing the light",
  "box": [0.12, 0.2, 0.5, 0.7],
  "say": "get low",
  "class": "height",
  "why": "You shoot down on her from standing height",
  "moment": 0.71,
  "moment_rising": true,
  "watch": "her turning toward the window",
  "frames": ["shoot through the door frame"],
  "ms": 1042
}
```

- `say` is `""` when the frame is already good. This is the most important behaviour in the product. Never fill it to seem useful.
- `class` is one of the fixed vocabulary below. The client uses it to stop repeating itself.
- `box` is the frame the coach would keep, normalized 0-1, or `null`.
- `ms` is the server's own timing.

### `POST /tts`

Request `{ "text": "get low" }` → `audio/mpeg` bytes, or `204` when no ElevenLabs key is configured. The client always falls back to the browser voice on 204 or network failure. Cache by text on the client.

### `POST /log`

Request: any JSON. Appends one line to `data/sessions/events.jsonl`. Responds `{ "ok": true }`. Never fails the caller.

### `GET /health`

`{ ok, model, vision, voice, databricks }` — `voice` is `"elevenlabs"` or `"browser"`.

### Static

Everything else serves from `public/`, `index.html` at `/`. Unknown paths 404 JSON. `Cache-Control: no-store` for `index.html`, `no-cache` otherwise.

## The tip vocabulary (fixed — do not invent new classes)

```
fill distance height angle edge headroom placement symmetry horizon sky
light_direction backlight shade overhead lines frame_within reflection
foreground pattern repetition gesture gap eyes now walkin turn
focus steady exposure zoom lens
```

## Priority order the coach follows

1. **Broken** — `lens`, `focus`, `steady`, `exposure`, `sky`, `horizon`
2. **Light** — `light_direction`, `backlight`, `shade`, `overhead`
3. **Framing** — `distance`, `fill`, `height`, `angle`, `edge`, `headroom`, `placement`, `symmetry`, `lines`, `frame_within`, `reflection`, `foreground`, `pattern`, `repetition`
4. **Moment** — `gesture`, `gap`, `eyes`, `walkin`, `turn`, then `now`

The server must never return two cues. If several apply, return the highest-priority one and put the rest in `frames`.

## Design tokens (use these, nothing else)

```
--bg: #0A0A0A;        page and overlay background
--ink: #F5F2EC;       primary text
--dim: rgba(245,242,236,0.55);
--line: rgba(245,242,236,0.22);
--accent: #FF4D00;    the "now" flash, the active cue
--ok: #7CFFB2;        level-good indicator
```

Type: system font stack, `font-weight: 600`, letter-spacing `-0.02em`. Cue text: `clamp(28px, 8vw, 56px)`, one or two lines maximum, centered near the bottom. All text over the camera sits on a `linear-gradient(to top, rgba(0,0,0,0.72), transparent)` scrim so it reads in any light.

Safe areas: `padding-bottom: calc(env(safe-area-inset-bottom) + 24px)`. No scrollbars anywhere. `overscroll-behavior: none`.

## DOM ids (exact — `app.js` depends on these)

**Subagent 1 must provide all of these:**

| id | element | purpose |
|---|---|---|
| `cam` | `<video>` | live preview, `playsinline muted autoplay` |
| `grid` | `<canvas>` | thirds grid + level line, sized to video |
| `cue` | `<div>` | the one instruction, large type, hidden when empty |
| `cue-why` | `<div>` | small dim second line, hidden unless `?why=1` |
| `reticle` | `<div>` | the coach's keep-box, absolutely positioned, hidden when no box |
| `meter` | `<div>` | three tiny bars: level, sharpness, exposure |
| `shutter` | `<button>` | capture |
| `flash` | `<div>` | full-screen flash for "now", `opacity: 0` at rest |
| `now-word` | `<div>` | giant "NOW" inside `flash` |
| `start` | `<div>` | pre-permission screen with the app name and a start button |
| `start-btn` | `<button>` | requests camera permission, hides `start` |
| `voice` | `<button>` | speaker toggle, `aria-pressed` reflects state |
| `count` | `<div>` | small photo count, bottom corner |
| `error` | `<div>` | permission or camera failure message, hidden by default |
| `install` | `<button>` | "Put it on your home screen", hidden unless the browser offers it |

**Camera module API** (`public/camera.js`, owned by Subagent 1):

```js
export async function startCamera(videoEl)   // resolves when video is playing; throws a readable Error
export function grabFrame(maxWidth = 640, quality = 0.6)  // -> data:image/jpeg;base64,...
export function capturePhoto(maxWidth = 1280)             // -> { dataUrl, at, width, height }
export function drawGrid(canvasEl, state)                 // thirds + level line; state = { level, showLevel }
export function measure(sceneHint)                        // -> { level, sharpness, brightness, clipHigh, zoom }
export function torch(on)                                 // resolves true if the phone supports it
export function deviceInfo()                              // -> { torch: bool, zoom: bool, facing }
```

`measure()` runs on a small offscreen canvas (160 px wide), at most every 100 ms, and must be cheap. `level` comes from `DeviceOrientationEvent` gamma in portrait, and returns `null` when no sensor is available.

## Coach loop (Captain's `app.js`, for your reference)

Every 1200 ms, if no request is in flight: `measure()` → `grabFrame()` → `/analyze`. Apply the response:

- If `say` is non-empty, differs from the last cue, and no cue was spoken in the last 3000 ms → show it and speak it.
- Never show the same `class` twice within 12 s, and never a `class` twice in a row.
- If `say` is empty → clear the cue and show nothing. Silence is the product.
- If `moment >= 0.8` or the local reflex spikes while `moment_rising` → fire "now": flash, vibrate, speak "now", set a 2.5 s cooldown.
- After a `class` has been accepted twice (cue shown and the scene changed within 4 s), put it in `retired` and stop saying it.

## Rules

- No dependencies. No build step. No frameworks in the browser.
- No inline comments in code; the README explains the design.
- Everything must work with **no keys at all**: no OpenAI key → `/analyze` returns a local rule-based cue; no ElevenLabs key → `/tts` returns 204 and the browser speaks.
- Nothing in the UI may block the camera view for more than 1 s.
- Keep `/analyze` under 1.5 s p50. Downscale to 640 px and use `detail: "low"`.
- Your branch: push to `now-<yournumber>`. Never push to `now`.
