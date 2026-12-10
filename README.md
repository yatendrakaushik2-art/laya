# Laya · लय

A simple study metronome. Laya gives your mind one steady thing to stay connected to while you read and revise, and a soft bell that brings you back when it drifts.

Open it, pick a mode, press play. That is all.

---

## Modes

| Mode | What you hear | Default | Use it for |
|---|---|---|---|
| **Focus** | Wood tick, accent every 4 beats | 60 bpm | Revision, MCQs |
| **Read** | Soft low pulse | 40 bpm | Long reading |
| **Deep** | Soft pulse over brown noise | 50 bpm | Noisy home, masking sounds |
| **Calm** | Rising tone (breathe in), falling tone (breathe out) | 6 breaths/min | 2 to 3 minutes before studying |
| **My pattern** | Your own timed steps, looping | e.g. 4 s wood → 3 s click | Anything custom |

**Check-in bell** (default every 10 min): a soft bell with an on-screen prompt, "are you still on the page?" It is meant to catch mind-wandering early.

**Stop after** (optional): ends the session with two bells.

## Pages

- **Play**: modes, metronome, tempo, start/stop. Tap the metronome or press space to start and stop. Hold − / + to change tempo quickly, or drag up and down on the number.
- **Pattern**: build a looping sequence of steps (sound + seconds). Sounds: wood, click, soft, bell, breathe in, breathe out, silence.
- **Settings**: volume, tick sound, accent, check-in bell, stop-after, brown noise, breathing ratio, keep screen on, vibration.
- **Guide**: how to use it and what the evidence says.

## Evidence behind the choices

| Claim | Grade | Source |
|---|---|---|
| Breathing near 6/min raises HRV and gives short-term calm | Likely | Lehrer & Gevirtz (resonance breathing); *Appl Psychophysiol Biofeedback* 2025 (6/min vs square vs 4-7-8) |
| White/pink noise gives a small attention benefit in ADHD-type attention problems and may distract others | Likely | Nigg et al., *JAACAP* 2024 meta-analysis |
| Noticing mind-wandering and returning to the task helps sustained attention | Likely | Thought-probe and metronome response task research (Seli et al.; replication by Anderson et al. 2020) |
| A ticking metronome by itself improves study focus | Uncertain, no direct trial | — |
| A specific "best" tempo for study | Uncertain | — |
| Binaural beats for sustained attention | Uncertain, mixed results, left out | *Psychol Res* 2019 meta-analysis vs *Psychol Res* 2022 null result |

## How it works

```
index.html            four pages + bottom tab bar
css/style.css         walnut-and-brass theme, mobile first
js/engine.js          audio engine (Web Audio, no files, no network)
js/app.js             state, pages, drawing loop, wake lock, media session
sw.js                 network-first service worker; cache is only the offline fallback (bump VERSION on each release)
manifest.webmanifest  installable app (Add to Home screen)
icons/                app icons
```

### Timing

- Sounds are booked on the `AudioContext` clock, not with `setTimeout`, so the beat does not drift.
- A Web Worker wakes the scheduler every 25 ms. When the page is hidden it wakes every 1 s and books 4 s ahead, so Android timer throttling does not break the beat.
- Every mode becomes a list of **segments** `{ sound, secs }`. A plain metronome is one infinite segment. In a pattern the beat grid restarts at each segment, so a segment that is not a whole number of beats ends cleanly and never drifts. The first beat of each segment is accented.
- Breath tones cross-fade for 0.3 s, so in and out join smoothly with no jump in volume or pitch.

### Sound

All sounds are synthesised at runtime: wood (sine pair + filtered noise transient), click (triangle), soft pulse (low sine), bell (four inharmonic partials), breath swell (sine + fifth + octave through a low-pass). Brown noise is a 12 s generated loop, de-trended so the loop point has no click.

### Phone behaviour

- **Keep screen on** (Wake Lock API) is on by default and is the most reliable way to keep the beat steady.
- A silent looping `<audio>` element plus Media Session gives Android a media notification with play/pause, which helps playback continue with the screen off. This depends on the browser and is not guaranteed on every phone.

## Run locally

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

No build step and no dependencies.

## Deploy

GitHub Pages: **Settings → Pages → Build and deployment → Deploy from a branch → `main` / root**. The app is then live at `https://<user>.github.io/laya/`.

## Changelog

- **1.0.0** (11 Dec 2026): first release. Five modes, pattern builder, check-in bell, stop-after, brown noise, offline PWA.
- **1.0.1** (11 Dec 2026): pendulum swings from its fixed hinge. A CSS `transform-origin` was stacking on the SVG `rotate(a 100 206)`, so the pivot applied twice and the rod slid sideways.
- **1.0.2** (11 Dec 2026): updates reach the phone on their own. Service worker switched from cache-first to network-first, registered with `updateViaCache: 'none'`, and the page reloads once when a new version takes over.
