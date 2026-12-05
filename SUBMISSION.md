# Now — Sapiens hackathon submission

**Project name:** Now

**Track:** Learning and Thinking (primary). Taste (second).

**One line:** A camera coach that says one instruction at a time, shows you how far you are from getting it right, and then teaches you to not need it.

## Short description

Now watches your phone's viewfinder and gives you a single instruction at a time — "hold it level", "get closer", "hold still" — in plain words, with the correction drawn on screen: a target line, a live degree count as you turn, and a green "there · shoot now" the moment you arrive. It knows what it's looking at — person, food, nature, street, night — and the advice changes with the subject. It stays silent when the frame is fine, says "now" when the moment is about to pass, and stops repeating any tip you've already acted on twice.

## Longer description

Phone cameras have never been better and phone photographs have never been more timid. The software knows everything about the optics and nothing about the picture: you get a grid, a level, a settings sheet, and no idea what your shot is missing. Tutorials have the opposite problem — advice, but only before and after the moment, never during it.

Now puts one voice in the gap, and it obeys three rules:

**It knows what it's shooting.** Every frame is named: person, group, food, nature, street, architecture, object, pet, night, text. The app shows you what it thinks it sees ("looks like: food") and the advice follows — fill the frame for food, nothing cut off for people, horizon and foreground for nature, hold still and don't zoom for night. A mode strip above the shutter — Auto, Person, Food, Nature, Night — lets you tell it instead of letting it guess.

**One thing at a time.** The coach measures what a phone can prove — level, sharpness, blown highlights, digital zoom, brightness — and sends one small frame to a vision model that can see what numbers cannot: that you're shooting a person from above, that the light behind them is twice as bright as their face, that there's a better picture two steps left. It answers with a single cue, six words at most.

**It shows where the subject belongs.** Where a face or an object sits in the frame is the difference between a snapshot and a photograph, and it is the one thing people cannot see while they're holding the phone. Now draws a target ring at the spot the subject should occupy — a third, or the centre when symmetry is right — with a dotted line from where it is now, a live percentage as you move, and a green "there · well framed" when it lands. It only speaks when you're in no man's land: between the centre and a third, or drifting out of the frame.

**Show the distance, don't just name it.** Every cue becomes a correction you can watch yourself close. The crooked-horizon case is the clearest: a dashed target line marks where level is, a wedge fills the error, the card counts `4.4° to go · tilt left` and falls to zero as you turn, then turns green — `there · level · shoot now`. For the other cues the coach re-reads the frame after you move and confirms it: `better · shoot now`.

**Plain words, and no promises.** The reason line is written for someone who has never thought about a photograph: "the photo is blurry — lean on something", not "sharpness 0.04". And the coach never forecasts: it sees one frame, so it cannot know a cloud is coming, and it doesn't say so.

**Silence is the product.** When the frame is fine, it says nothing. And after you've acted on the same kind of tip twice — the phone checks whether the scene actually changed after you were told — that tip is retired for the session. The app is designed to have less to say to you tomorrow, and the photographs are supposed to keep improving anyway.

There is a fourth thing people notice: **now**. A frame-difference reflex runs on the phone at screen rate, and the model scores how decisive the instant is. When they agree, the screen flashes, the phone buzzes, and a voice says one word. A good photographer doesn't tell you how to frame a moment; they tell you it's happening.

## Technical execution

- **One Node file, zero dependencies, no build step.** `node server.js` and it runs: static shell, `/analyze`, `/tts`, `/log`, `/health`. Plain ES modules in the browser.
- **A 1.2 s coach loop**: measure → grab a 640 px frame at low detail → one request → one cue. Measured p50 **0.86 s**, p90 1.01 s over 21 calls.
- **The phone measures itself** every 100 ms on a 160 px copy (edge-variance sharpness, histogram brightness and clipping), reads roll from the **gravity vector** rather than the compass, and runs a 64×48 frame-difference reflex at screen rate so "now" never waits for the network.
- **The numbers veto the model.** A "straighten the horizon" cue inside 2.5° is dropped; so is a soft-frame cue on a sharp frame or a blown-sky cue under 22% clipping. The coach doesn't cry wolf.
- **Priority is enforced server-side**: broken → light → framing → moment, one cue returned, the alternates demoted to suggestions.
- **Scene and mode**: the model names the kind of photograph each frame and the server briefs it on what matters for that scene; a user-chosen mode overrides the guess.
- **Every failure is contained**: 4.5 s model timeout falls back to the phone's own rules (~3 ms); speech falls back to the browser's voice; a service worker caches the shell and never caches a cue.
- **Runs with no API keys at all**: a narrow but real coach from the sensors alone.

## Design and creativity

- The interface is the viewfinder: black, bone, one orange. No menus, no settings, no histogram nobody reads.
- One cue at a time, in a card with a reason under it, low enough not to sit on the subject.
- The decisive-moment word is the name of the app.
- Retirement is a design idea as much as a feature: the product's measure of success is going quiet.

## Eudaimonic relevance

The track asks how AI can make you need it less over time, and whether it can sharpen judgement without making the judgement for you. That question is the product. Nothing here takes the photograph, edits it, or picks the subject. It measures whether you moved, confirms when you did, and forgets the tip you no longer need. The end state isn't a user who depends on it — it's a quieter app and a better eye.

## How to run

```sh
git clone -b now https://github.com/premxai/Norinotes
cd Norinotes
node server.js          # http://localhost:5173
```

Node 22.12 or newer. No install step. Optionally copy `.env.example` to `.env` and add `OPENAI_API_KEY` (vision cues) and `ELEVENLABS_API_KEY` (voice). On an Android phone, open the served HTTPS URL in Chrome and use **Add to Home screen**: fullscreen, portrait, no address bar. Details and limits in [README.md](README.md); the demo script is in [DEMO.md](DEMO.md).

## Demo video

`now-film.mp4` — 32 seconds, the real app: crooked → `4.4° to go · tilt left` → levelled → `there · level · shoot now` → a cue acted on → `better · shoot now`.

## Team

1. [Name] — coach loop, vision prompt, cue priority
2. [Name] — camera, sensors, the now reflex
3. [Name] — interface, type, the guided correction
4. [Name] — demo, phone testing, submission
