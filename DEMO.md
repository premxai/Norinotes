# Now — 90 second demo

Vertical (9:16), 1080×1920. Screen capture of the phone for the app shots, one over-the-shoulder camera for the human shots, voice recorded separately at a desk and laid under it. No music under the coach's voice; a quiet low bed is fine everywhere else.

## The opening line

Say it before anything else, over black, in the first three seconds:

> "Google's Camera Coach tells you how to frame. This tells you when to press — then teaches you to not need it."

That is the objection answered at the start instead of the end. Everything after it is proof.

## Shot by shot

| # | Time | On screen | What you say |
|---|---|---|---|
| 1 | 0:00–0:09 | Black. The word **now** appears in bone, an orange dot under it. Cut on the dot. | "Google's Camera Coach tells you how to frame. This tells you when to press — then teaches you to not need it." |
| 2 | 0:09–0:22 | Over-the-shoulder: a friend standing in a doorway, light behind them, phone held at chest height, the picture clearly worse than the scene. | "Every phone can take this photo. None of them will tell you it's wrong — you find out at home." |
| 3 | 0:22–0:32 | Phone screen: thumb taps the black icon on the Android home screen. It opens straight into fullscreen, portrait, no browser chrome: a viewfinder with a thirds grid and three small bars. | "It installs to the home screen like an app. No account, no store, nothing to set up." |
| 4 | 0:32–0:47 | Screen capture: the person lowers the phone to chest height. The cue **get low** appears, large, at the bottom, and is spoken once. They crouch. The cue fades on its own. | "It measures the phone, and looks at one frame about once a second. One instruction at a time. Six words, and then it waits." |
| 5 | 0:47–0:59 | Screen capture, held on a good frame: no text, no badges, no advice. Just the camera and the grid. Hold the silence for two full beats. | "This is the part other apps can't do. The frame is fine. It says nothing. Silence is the product." |
| 6 | 0:59–1:12 | The friend walks through the doorway and turns into the light. Screen flashes orange, **NOW** fills the frame, phone buzzes, thumb presses. Cut to the photo. | "And when the moment actually comes — one word. Now." |
| 7 | 1:12–1:26 | Screen capture: same mistake again, frame tilted. The coach stays quiet where it used to speak; small caption, *retired after two*. Then the `?why=1` view, one dim line: *you shoot down on her from standing height.* | "The part that matters: it tracks whether the shot changed after a tip. Take the same correction twice, and that tip is gone for good. The coach is trying to lose its job." |
| 8 | 1:26–1:30 | Black. **now** and the repo link. | "One frame at a time. Fewer words every day." |

If the demo runs long, cut shot 3 to four seconds and trim the silence beat to one breath. Never cut shot 5: the silence is the whole argument.

## Voice

Keep it flat and unhurried — documentary, not advert. Do not read the app's cues yourself; let the phone speak them. Record the voice-over in one take at a desk, then trim the breaths; the whole script is under 90 words.

Words to avoid on camera: "AI-powered", "revolutionary", "magic", "seamlessly". If a sentence would embarrass you on a devlog, cut it.

## Shot list for the phone recording

Shoot in this order. Takes 2, 4, 5, 6 are the ones that must be real — do not fake a cue in an editor.

**Setup**

1. Two phones: the **demo phone** (Chrome on Android, app installed and open once beforehand so the service worker is warmed) and a **camera phone** on a tripod or propped on books.
2. A person to photograph, and a doorway or window with light behind it. Late afternoon sun through a corridor is the easiest version. Shoot the same scene for every take so the cuts hold.
3. Demo phone: max brightness, Do Not Disturb on, notifications off, auto-rotate off, a clean home screen with only the app icon on it.
4. Server running on a laptop on the same Wi-Fi, tunneled over HTTPS. Check `/health` shows `vision: true` before you start, and do one warm-up cue off camera to confirm the network is behaving.

**Takes**

| Take | What | How |
|---|---|---|
| A | The bad frame | Camera phone over the shoulder of the person holding the demo phone; their phone at chest height, the doorway and the light behind the subject. Eight seconds, steady. |
| B | The icon | Demo phone on a table, screen recording on, thumb entering the home screen and tapping the icon. |
| C | The cue | Screen recording plus the camera phone running: the person lowers the phone, the cue lands, they crouch, the cue clears. This is the take that will take longest — the vision model takes about a second, so leave a beat before reacting. |
| D | The silence | Screen recording of a frame that is simply good. Record thirty seconds and use the calmest four. |
| E | The now | A friend walks through the doorway and turns toward the window. Run it four or five times; keep the take where the flash fires as they turn, not after. |
| F | The retirement | Do the same correction twice on camera with a visible change in between, then hold the third attempt where the cue does not return. |
| G | The why line | Load the app with `?why=1`, catch one cue with its dim second line, crop to it in the edit. |

**Audio**

Record the phone's own voice on its microphone in takes C and E — the spoken cue and the "now" are part of the proof. If it is muddy, use the screen recording's audio and duck everything else.

**Edit**

Cut on the app's own sounds: the cue arriving, the flash and buzz. Keep the in-app silence in shot 5 untouched — no music swell over it.
