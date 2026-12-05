# now

A camera coach for your phone. It says one short thing at a time so the photo gets better, says nothing when the frame is already good, and fires **now** at the moment worth keeping.

Installs to an Android home screen. No app store, no framework, no build step, no dependencies.

![now](public/icon-192.png)

## Why it exists

Every camera app tells you what it can do. None of them tell you what to do next, and the ones that do are in love with their own voice: grids, hints, badges, a settings panel of things you will never touch.

**Now** takes the other position. A good photographer standing behind you says three words and then shuts up. So the app:

- says **one** thing, six words or fewer, chosen from a fixed vocabulary of photographic ideas;
- says **nothing** when the frame is fine — silence is the product, not a bug;
- says **now** when the moment is about to pass: a flash, a buzz, one word, press;
- and then **retires the tip**. Once you have acted on the same kind of cue twice — the phone watches whether the scene actually changed after you were told — that cue is never spoken again.

That last part is the point. The coach is designed to make itself unnecessary. A week of use should leave you with a phone that says less and photos that are your own.

## Run it

```sh
node server.js          # http://localhost:5173
PORT=8080 node server.js
```

Node 22.12 or newer. No `npm install`: there is nothing to install. The browser gets plain ES modules; the server is one file of Node's standard library.

Open `http://localhost:5173` on your laptop to see it. To use it as intended, open it on your phone.

The camera needs a secure context. `localhost` counts. A phone on your network does not, so for a phone you need HTTPS — put the server behind any tunnel or reverse proxy you already trust (`ngrok http 5173`, a Tailscale address, a small box with Caddy). That is the one piece of setup the project does not do for you.

## Put it on your Android home screen

1. Serve the app over HTTPS and open it in **Chrome** on Android.
2. Tap the **Put it on your home screen** button when it appears, or Chrome's ⋮ menu → *Add to Home screen* → *Install*.
3. It launches fullscreen, portrait, no URL bar, with the black-on-black icon.

The button only appears when the browser offers an install prompt, which needs the manifest, the service worker, and HTTPS. If you don't see it, the browser is still showing a shortcut instead of an install — check the padlock first.

After the first load the shell is cached, so the app opens instantly and still opens with no signal. It is not a full offline app: the coach's words come from the server (see below).

## With keys and without

Nothing in the repo requires a key. Copy `.env.example` to `.env` and fill in what you have; the server reads it on start and `/health` tells you what is live.

| | No keys at all | `OPENAI_API_KEY` | `+ ELEVENLABS_API_KEY` |
|---|---|---|---|
| Camera, grid, level line | yes | yes | yes |
| Meters (level, sharpness, exposure) | yes | yes | yes |
| Shutter, flash, vibration | yes | yes | yes |
| The **now** reflex | yes, runs on the phone | yes, plus the model's own moment score | yes |
| One-at-a-time cues, silence rule | yes, from the phone's own numbers: level, sharpness, clipped highlights, digital zoom, brightness (~3 ms) | full: the model sees the frame too | full |
| Voice | the browser's own voice | the browser's own voice | ElevenLabs, ~200 ms |

So: with no keys you get a real but narrow coach — it can only say what a sensor can prove, so it catches crooked horizons, blown skies, soft frames, digital zoom and darkness, and nothing about what is in the picture. With a vision model you get the rest: subject, light, framing, and the "now" call, because it can see what a level sensor cannot.

## How it works

```
phone                         server.js                     outside
─────                         ─────────                     ───────
public/index.html   ──GET──▶   static files from public/
public/service-worker.js ───▶  caches the shell on install
public/camera.js    ──POST─▶   /analyze  ──▶ vision model ──▶ OpenAI
  camera, grid, meters         /tts      ──▶ speech        ──▶ ElevenLabs
public/app.js       ──POST─▶   /score    ──▶ photo judge   ──▶ OpenAI
  coach loop, silence          /log      ──▶ data/sessions/events.jsonl
  rule, retirement
```

Two halves, and the split is deliberate:

**The phone measures itself.** `camera.js` owns the media stream and nothing else: it reads a 160 px copy of each frame every 100 ms for sharpness, brightness and blown highlights, and the gyroscope for how far off level you are. `app.js` adds a cheap frame-difference reflex on top of that, at screen rate — when the picture suddenly changes, that is usually something happening, and the reflex can fire **now** before any network round trip returns.

**The server is the eye.** `app.js` sends one downscaled frame (640 px, low detail) to `/analyze` every 1.2 s along with what the phone measured and the last few cues it has said. The server returns exactly one `say` — or an empty string. The client decides whether to speak: never twice within 3 s, never the same class of tip within 12 s, never a class it has retired. The vocabulary of cues is fixed — it is written out in [CONTRACT.md](CONTRACT.md) — and so is their order: broken things first (lens, focus, steady, exposure), then light, then framing, then moment. One cue, never two, and never one that contradicts a more basic problem.

Everything else is a circuit breaker. Every request has a timeout; every failure is caught; the camera never blocks on the network; the voice falls back from ElevenLabs to the browser; the app still works when the server does not answer. The service worker never caches `/analyze`, `/tts`, `/score` or any POST — a stale cue is worse than no cue.

Files, and who they are for:

```
server.js                 the whole backend: static files and five routes
public/index.html         the shell
public/style.css          black, bone, one orange
public/camera.js          device: stream, frame grab, meters, torch, zoom
public/app.js             coach: the loop, silence, priority, retirement, voice, now reflex
public/manifest.webmanifest, service-worker.js, icon-*.png
```

## Limits, honestly

- **The eye needs the network.** The model that says *get low* runs on the server. Offline you keep the camera, the meters, the shutter and the reflex; you lose the words.
- **Torch and zoom are best-effort.** The torch needs Chrome on Android with a rear camera that exposes a torch, and it is off on most front cameras. "Zoom" is the browser's digital crop where a zoom range exists at all — on many devices it is `1x` or nothing. Neither is reliable enough to build a cue on, so the app does not.
- **There is no ISO, shutter or aperture control.** No browser exposes them. Exposure is nudged by you, measured by the app, and nothing more.
- **It judges one frame at a time.** It does not know what you are trying to say, who these people are, or what happened before. It can be wrong confidently, and it will sometimes miss a small, good thing.
- **Small model, small frame.** 640 px, low detail, a cheap fast model: enough for posture, light and placement, not enough for a face or a detail.
- **Latency is real.** A look takes roughly a second on a good connection; that is why the reflex exists. On a slow link you will feel the gap between the scene and the cue.
- **Screen space.** On Android the installed app runs fullscreen with no URL bar. iOS Safari ignores `display: fullscreen`, so on an iPhone you get the home-screen web app with a status bar, or a browser tab.
- **It is a viewfinder, not a camera app.** The shutter flashes, buzzes and keeps the frame in the page, but there is no gallery, no download and no editing. Whatever you shoot here, take it again with your real camera app — this is the coach standing next to you while you do.
- **The retiring is simple.** Two accepted cues of the same kind and a cue is gone for the session. That is a heuristic about learning, not a measurement of it.

## Hackathon

Built in five hours for the Sapiens hackathon, Learning and Thinking track. The submission text is in [SUBMISSION.md](SUBMISSION.md), the demo script in [DEMO.md](DEMO.md), the contract the three builders worked to in [CONTRACT.md](CONTRACT.md).

Source: <https://github.com/premxai/Norinotes/tree/now>
