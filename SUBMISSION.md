# Now — Sapiens hackathon submission

**Project name:** Now

**Short description**

Now is a camera coach that watches your phone's viewfinder and says one short instruction at a time, so the photo gets better while you are still holding the phone. It stays silent when the frame is already good, says "now" when the moment is about to pass, and stops repeating a tip once it has watched you act on it.

**Longer description**

Phone cameras have never been better and phone photographs have never been more timid. The software knows everything about the optics and says nothing about the picture: you get grids, levels, a settings sheet, and no sense of what your shot is missing. Tutorials have the opposite problem — advice, but only before and after the moment, never during it.

Now puts one voice in the gap. Look through the camera and it measures what a phone can measure — level, sharpness, blown highlights — and sends one small frame to a vision model that can see what those numbers cannot: that you are shooting a person from above, that the sky behind them is twice as bright as their face, that there is a better picture two steps to the left. It answers with a single line, six words at most. The interface says it in large type and speaks it once.

Two rules do most of the work. **Silence is the product**: when the frame is fine the coach says nothing, and the screen is just the camera. **The coach retires**: after you have acted on the same kind of tip twice — the phone checks whether the scene actually changed after you were told — that tip is never spoken again in the session. You are not being trained to obey a checklist; you are being given a smaller and smaller set of things you still need told. In a week the app should have less to say to you, and the photos should still be getting better.

There is a third thing, and it is the one people notice: **now**. A cheap frame-difference reflex runs on the phone at screen rate, and the model scores how decisive the instant is. When both agree, the screen flashes, the phone buzzes and a voice says one word. A good photographer does not tell you how to frame a moment; they tell you it is happening.

Most camera assistants stop at instruction. This one is aimed at the longer arc — eudaimonic relevance: attention you can trust on your own, and a tool that gets out of the way as you grow into it. Not a crutch that makes you dependent, but practice that makes itself unnecessary.

**Track:** Learning and Thinking (primary). Taste (second).

**How it's built, briefly**

Technical execution:

- One Node file, zero dependencies, no build step. `node server.js` and it runs. Plain ES modules in the browser.
- A 1.2 s coach loop: measure → grab a 640 px frame at low detail → one request → one cue. Client-side rate rules (3 s between cues, 12 s between the same class, retirement) keep it from nagging even when the model is eager.
- The phone measures itself cheaply: a 160 px copy of the frame every 100 ms for sharpness, brightness and clipping, gyroscope for level, and a 64×48 frame-difference reflex at screen rate so "now" does not wait for the network.
- Every failure is contained: request timeouts, falling back to the browser's own voice when the speech service is missing or slow, a service worker that caches the shell and never caches a cue.
- It runs with no API keys at all: with no vision key it coaches from the phone's own measurements in about 3 ms (crooked horizon, blown sky, soft frame, digital zoom, dark frame), and with no speech key the browser's voice reads the cue.

Design and creativity:

- The whole interface is the viewfinder. Black, bone text, one orange. No menus, no settings, no histogram nobody reads.
- One cue at a time, large enough to read at arm's length in sunlight, on a scrim so it survives any frame.
- The word that fires at the decisive moment is the name of the app.
- "Retirement" is a design idea as much as a feature: the product's measure of success is going quiet.

**Repo:** <https://github.com/premxai/Norinotes/tree/now>

**How to run**

```sh
git clone -b now https://github.com/premxai/Norinotes
cd Norinotes
node server.js          # http://localhost:5173
```

Node 22.12 or newer. No install step. Optionally `cp .env.example .env` and add `OPENAI_API_KEY` (cues) and `ELEVENLABS_API_KEY` (voice). For a phone, serve it over HTTPS and open it in Chrome on Android; the manifest and service worker give you "Add to Home screen", fullscreen, portrait. Details and limits are in [README.md](README.md); the 90-second demo script is in [DEMO.md](DEMO.md).

**Team**

1. [Name] — [role: coach loop, the vision prompt, the cues and their priority]
2. [Name] — [role: camera, meters, the now reflex, installability]
3. [Name] — [role: interface, type, the retirement rule, this submission]
4. [Name] — [role: demo, testing on real phones]
