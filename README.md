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
| **Breathe** | Rising tone (in), soft chime then stillness (hold), falling tone (out) | Coherent 5-5, 3 min | 2 to 3 minutes before studying and in breaks |
| **My pattern** | Your own timed steps, looping | e.g. 4 s wood → 3 s click | Anything custom |

**Check-in bell** (default every 10 min): a soft bell with an on-screen prompt, "are you still on the page?" It is meant to catch mind-wandering early.

**Stop after** (optional): ends the session with two bells.

## Pages

- **Play**: modes, metronome, tempo, start/stop. Tap the metronome or press space to start and stop. Hold − / + to change tempo quickly, or drag up and down on the number.
- **Breathe panel** (Play page, Breathe mode): presets Box 4-4-4-4, 4-7-8, Coherent 5-5, Coherent 5.5-5.5, Long exhale 4-6, Cyclic sigh (2 in + 1 top-up, 6 out). Each phase (in, hold full, out, hold empty) is 0 to 20 s in 0.5 s steps; 0 skips it. Shows seconds per breath and breaths/min. 3 s count-in, session of 1 to 10 min or until stop.
- **Pattern**: build a looping sequence of steps (sound + seconds). Sounds: wood, click, soft, bell, the real recordings below, breathe in, breathe out, hold, silence.
- **Settings**: volume, tick sound, accent, check-in bell, stop-after, brown noise, keep screen on, visual only, vibration (Android only).
- **Guide**: how to use it and what the evidence says.

## Evidence behind the choices

| Claim | Grade | Source |
|---|---|---|
| Slow breathing (<10/min) shifts autonomic markers such as HRV | Likely | Zaccaro et al., *Front Hum Neurosci* 2018 |
| 6/min (5-5, 4-6) raises HRV more than box or 4-7-8; box and 4-7-8 have little empirical support | Likely | Marchant et al., *Appl Psychophysiol Biofeedback* 2025 |
| Breathwork modestly lowers self-reported stress (g = −0.35, 12 RCTs) | Likely | Fincham et al., *Sci Rep* 2023 |
| Cyclic sighing gives the biggest gain in positive affect | Likely (one RCT) | Balban et al., *Cell Rep Med* 2023 |
| Background sound slightly impairs reading | Likely | Kämpfe et al., *Psychol Music* 2011 |
| Fixed study breaks lower fatigue, not output | Likely | Biwer et al., *Br J Educ Psychol* 2023 |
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

Synthesised at runtime: wood (sine pair + filtered noise transient), click (triangle), soft pulse (low sine), bell (four inharmonic partials), breath swell (sine + fifth + octave through a low-pass). Brown noise is a 12 s generated loop, de-trended so the loop point has no click.

Real recordings (in `sounds/`, mono 16-bit WAV, trimmed and loudness-matched, all CC0 / public domain, so no credit is legally required):

| Setting | File | Source |
|---|---|---|
| Metronome | `metro.wav`, `metro-accent.wav` | Ardour's built-in click by Paul Davis, also used in MuseScore; samples public domain, packaged as a CC0 soundfont by mirabilos |
| Wood block | `woodblock.wav` | Sonic Pi sample `elec_wood` (freesound user looppool, CC0) |
| Tabla | `tabla.wav`, `tabla-accent.wav` | Sonic Pi samples `tabla_na_s`, `tabla_na` (freesound user dio_333, CC0) |
| Snap | `snap.wav` | Sonic Pi `perc_snap` (freesound user SoundCollectah, CC0) |
| Tap | `tap.wav` | Sonic Pi `tbd_perc_tap_1` (CC0) |
| Tiny tick | `tick.wav` | Kenney Interface Sounds `tick_002` (kenney.nl, CC0) |
| Cowbell | `cowbell.wav` | Sonic Pi `drum_cowbell` (freesound user Neotone, CC0) |
| Small bell | `bell-real.wav` | Sonic Pi `perc_bell` (freesound user AlaskaRobotics, CC0), cut to 3 s with a fade |

Sonic Pi sample list and licences: https://github.com/sonic-pi-net/sonic-pi/blob/main/etc/samples/README.md. Kenney pack: https://github.com/Calinou/kenney-interface-sounds.

The recordings load once into AudioBuffers. If one has not loaded yet, the synthesised wood tick plays instead so the beat never drops. Picking a sound in Settings plays one tick as a preview.

### Breathing phases

Breathe mode builds segments in, (top-up), hold, out, hold. A phase set to 0 s is left out. Each breath segment carries a label and a ring scale (from → to) that the engine passes to the drawing loop, so the ring grows on in, stays still on holds (green tint) and shrinks on out. Holds ring a soft low chime (392 Hz), distinct from the breath swell.

Why there was no hold before 1.1.0: Calm mode was built from breaths/min and an in:out ratio, so it only ever had two phases, and the pattern builder had silence but no hold that kept the ring still.

### Phone behaviour

- **iPhone silent switch**: `navigator.audioSession.type = 'playback'` (iOS 17+) so sound plays with the switch on. It pauses other apps' music while Laya plays.
- **Vibration** (Vibration API) is Android Chrome only; the switches are hidden where it is missing.
- `prefers-reduced-motion` keeps the pendulum still (the lamp still flashes).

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
- **1.1.0** (11 Dec 2026): breathing holds. Calm becomes **Breathe** with a four-phase editor (in, hold, out, hold; 0 to 20 s each), six evidence-based presets, top-up inhale for the cyclic sigh, still ring and soft chime on holds, 3 s count-in, session length, safety line. Pattern builder gets a Hold step. Visual-only mode, per-phase vibration (Android), iPhone silent-switch fix, reduced-motion support, Guide evidence updated.
- **1.0.2** (11 Dec 2026): updates reach the phone on their own. Service worker switched from cache-first to network-first, registered with `updateViaCache: 'none'`, and the page reloads once when a new version takes over.
