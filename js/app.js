/*
 * Laya UI
 * -------
 * Owns state (saved to localStorage), the four pages and the drawing loop.
 * All audio work lives in engine.js.
 */
(function () {
  'use strict';

  const STORE_KEY = 'laya.v1';

  const MODES = {
    focus:  { name: 'Focus', kind: 'tick',    bpm: 60, sound: 'wood', noise: false, hint: 'Steady wood tick for revision' },
    read:   { name: 'Read',  kind: 'tick',    bpm: 40, sound: 'soft', noise: false, hint: 'Slow, gentle pulse for long reading' },
    deep:   { name: 'Deep',  kind: 'tick',    bpm: 50, sound: 'soft', noise: true,  hint: 'Soft pulse over brown noise' },
    calm:   { name: 'Breathe', kind: 'breath', hint: 'Follow the ring. A soft chime marks each hold.' },
    custom: { name: 'My pattern', kind: 'pattern', hint: 'Your own steps, repeating' }
  };

  const SOUNDS = [
    ['wood', 'Wood tick'], ['click', 'Click'], ['soft', 'Soft pulse'], ['bell', 'Bell'],
    ['metro', 'Metronome click (real)'], ['woodblock', 'Wood block (real)'], ['tabla', 'Tabla (real)'],
    ['snap', 'Finger snap (real)'], ['tap', 'Soft tap (real)'], ['tick', 'Tiny tick (real)'],
    ['cowbell', 'Cowbell (real)'], ['smallbell', 'Small bell (real)'],
    ['in', 'Breathe in (rising tone)'], ['out', 'Breathe out (falling tone)'],
    ['hold', 'Hold (soft chime, then still)'], ['rest', 'Silence']
  ];

  // Breathing presets: seconds for inhale, top-up inhale, hold full, exhale, hold empty.
  // Evidence grade shown in the Guide. 0 = phase skipped.
  const BREATH_PRESETS = {
    box:      { name: 'Box 4-4-4-4',      in: 4,   topup: 0, holdIn: 4, out: 4,   holdOut: 4 },
    b478:     { name: '4-7-8',            in: 4,   topup: 0, holdIn: 7, out: 8,   holdOut: 0 },
    coherent: { name: 'Coherent 5-5',     in: 5,   topup: 0, holdIn: 0, out: 5,   holdOut: 0 },
    coh55:    { name: 'Coherent 5.5-5.5', in: 5.5, topup: 0, holdIn: 0, out: 5.5, holdOut: 0 },
    exhale:   { name: 'Long exhale 4-6',  in: 4,   topup: 0, holdIn: 0, out: 6,   holdOut: 0 },
    sigh:     { name: 'Cyclic sigh',      in: 2,   topup: 1, holdIn: 0, out: 6,   holdOut: 0 }
  };
  const PHASES = [
    ['in', 'Breathe in', 1], ['topup', 'Top-up in', 0], ['holdIn', 'Hold (full)', 0],
    ['out', 'Breathe out', 1], ['holdOut', 'Hold (empty)', 0]
  ];

  const DEFAULTS = {
    mode: 'focus',
    bpm: { focus: 60, read: 40, deep: 50 },
    breath: { preset: 'coherent', in: 5, topup: 0, holdIn: 0, out: 5, holdOut: 0, minutes: 3 },
    custom: { bpm: 60, steps: [{ sound: 'wood', secs: 4 }, { sound: 'click', secs: 3 }] },
    settings: {
      volume: 0.7, tickSound: 'auto', accentEvery: 4, checkinMin: 10, stopAfterMin: 0,
      noise: 0.5, noiseAll: false, keepAwake: true, vibrate: true,
      visualOnly: false, vibratePhase: false
    }
  };

  // ---------- state ----------
  let state;
  try { state = JSON.parse(localStorage.getItem(STORE_KEY)); } catch (e) { state = null; }
  state = merge(structuredClone(DEFAULTS), state || {});
  if (!MODES[state.mode]) state.mode = 'focus';

  function merge(base, saved) {
    for (const k in saved) {
      if (saved[k] && typeof saved[k] === 'object' && !Array.isArray(saved[k]) && base[k]) merge(base[k], saved[k]);
      else if (saved[k] !== undefined) base[k] = saved[k];
    }
    return base;
  }
  const save = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) {} };

  // ---------- engine ----------
  const engine = new window.LayaEngine();
  const $ = (id) => document.getElementById(id);
  let wakeLock = null;

  function applyEngineSettings() {
    const s = state.settings;
    engine.setVolume(s.visualOnly ? 0 : s.volume);
    engine.accentEvery = s.accentEvery;
    engine.checkinMin = s.checkinMin;
    engine.stopAfterMin = s.stopAfterMin;
    const m = MODES[state.mode];
    engine.tickSound = s.tickSound === 'auto' ? (m.sound || 'wood') : s.tickSound;
    engine.setNoise(m.noise || s.noiseAll ? s.noise : 0);
  }

  // Four-phase breathing: in, (top-up), hold full, out, hold empty. A phase set to 0 is skipped.
  // The ring grows on in, stays still on holds and shrinks on out.
  function breathSegments() {
    const b = state.breath, segs = [];
    const inTo = b.topup > 0 ? 0.9 : 1;
    segs.push({ sound: 'in', secs: b.in, label: 'Breathe in', from: 0.55, to: inTo });
    if (b.topup > 0) segs.push({ sound: 'topup', secs: b.topup, label: 'Top-up in', from: inTo, to: 1 });
    if (b.holdIn > 0) segs.push({ sound: 'hold', secs: b.holdIn, label: 'Hold', from: 1, to: 1 });
    segs.push({ sound: 'out', secs: b.out, label: 'Breathe out', from: 1, to: 0.55 });
    if (b.holdOut > 0) segs.push({ sound: 'hold', secs: b.holdOut, label: 'Hold', from: 0.55, to: 0.55 });
    return segs;
  }
  const cycleSecs = () => { const b = state.breath; return b.in + b.topup + b.holdIn + b.out + b.holdOut; };

  function currentPlan() {
    const m = MODES[state.mode];
    if (m.kind === 'tick') return { bpm: state.bpm[state.mode], segments: [{ sound: 'tick', secs: Infinity }] };
    if (m.kind === 'breath') return { bpm: 60, segments: breathSegments(), leadIn: 3, checkinMin: 0, stopAfterMin: state.breath.minutes };
    const steps = state.custom.steps.length ? state.custom.steps : DEFAULTS.custom.steps;
    return { bpm: state.custom.bpm, segments: steps.map((s) => ({ sound: s.sound, secs: s.secs })) };
  }

  async function start() {
    applyEngineSettings();
    await engine.start(currentPlan());
    setMediaSession();
    if (state.settings.keepAwake) requestWake();
    renderGo();
  }
  function stop() { engine.stop(); }
  function toggle() { engine.playing ? stop() : start(); }

  engine.onStop = () => { releaseWake(); renderGo(); lastChecked = -1; };

  async function requestWake() {
    try { if ('wakeLock' in navigator && engine.playing) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {}
  }
  function releaseWake() { try { wakeLock && wakeLock.release(); } catch (e) {} wakeLock = null; }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && engine.playing && state.settings.keepAwake) requestWake();
  });

  function setMediaSession() {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: 'Laya · ' + MODES[state.mode].name, artist: tempoText(),
      artwork: [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }]
    });
    try {
      navigator.mediaSession.setActionHandler('play', () => start());
      navigator.mediaSession.setActionHandler('pause', () => stop());
      navigator.mediaSession.setActionHandler('stop', () => stop());
    } catch (e) {}
  }

  // ---------- play page ----------
  const modesEl = $('modes');
  for (const id in MODES) {
    const b = document.createElement('button');
    b.textContent = MODES[id].name;
    b.dataset.mode = id;
    b.addEventListener('click', () => setMode(id));
    modesEl.appendChild(b);
  }

  function setMode(id) {
    const wasPlaying = engine.playing;
    state.mode = id; save();
    renderPlay();
    if (wasPlaying) start();
  }

  function tempoText() {
    const m = MODES[state.mode];
    if (m.kind === 'breath') return breathName();
    return (m.kind === 'pattern' ? state.custom.bpm : state.bpm[state.mode]) + ' bpm';
  }

  function renderPlay() {
    const m = MODES[state.mode];
    modesEl.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode));
    $('mode-hint').textContent = m.hint;
    const breath = m.kind === 'breath';
    $('metronome').style.display = breath ? 'none' : '';
    $('breath').hidden = !breath;
    $('breath-panel').hidden = !breath;
    $('tempo-row').hidden = breath;
    if (breath) {
      renderBreathPanel();
    } else {
      const bpm = m.kind === 'pattern' ? state.custom.bpm : state.bpm[state.mode];
      $('tempo-value').textContent = bpm;
      $('tempo-unit').textContent = m.kind === 'pattern' ? 'tick tempo · bpm' : 'beats / min';
      positionWeight(bpm);
    }
    renderGo();
  }

  const formatRate = (r) => (Number.isInteger(r) ? r : r.toFixed(1));

  function renderGo() {
    $('go').setAttribute('aria-label', engine.playing ? 'Stop' : 'Start');
    $('go-icon').innerHTML = engine.playing
      ? '<rect x="7" y="6" width="3.6" height="12" rx="1"/><rect x="13.4" y="6" width="3.6" height="12" rx="1"/>'
      : '<path d="M8 5v14l11-7z"/>';
    if (!engine.playing) $('status').textContent = 'Tap to start';
  }

  function changeTempo(dir) {
    const m = MODES[state.mode];
    if (m.kind === 'breath') {
      return; // breathing is set phase by phase in the breath panel
    } else if (m.kind === 'pattern') {
      state.custom.bpm = clamp(state.custom.bpm + dir, 20, 208);
      engine.setTempo(state.custom.bpm);
      $('pat-bpm').textContent = state.custom.bpm;
    } else {
      state.bpm[state.mode] = clamp(state.bpm[state.mode] + dir, 20, 208);
      if (engine.playing) engine.setTempo(state.bpm[state.mode]);
    }
    save();
    renderPlay();
  }
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // Press and hold to keep changing; it speeds up the longer you hold.
  function holdRepeat(el, fn) {
    let t = null, delay;
    const go = () => { fn(); delay = Math.max(40, delay * 0.82); t = setTimeout(go, delay); };
    const down = (e) => { e.preventDefault(); delay = 380; fn(); t = setTimeout(go, delay); };
    const up = () => { clearTimeout(t); t = null; };
    el.addEventListener('pointerdown', down);
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => el.addEventListener(ev, up));
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
  }
  holdRepeat($('tempo-down'), () => changeTempo(-1));
  holdRepeat($('tempo-up'), () => changeTempo(1));

  // Drag up or down on the number to change tempo quickly.
  (function dragTempo() {
    const el = document.querySelector('.tempo-read');
    let y0 = null, acc = 0;
    el.addEventListener('pointerdown', (e) => { y0 = e.clientY; acc = 0; el.setPointerCapture(e.pointerId); });
    el.addEventListener('pointermove', (e) => {
      if (y0 === null) return;
      acc += y0 - e.clientY; y0 = e.clientY;
      while (acc > 12) { changeTempo(1); acc -= 12; }
      while (acc < -12) { changeTempo(-1); acc += 12; }
    });
    el.addEventListener('pointerup', () => { y0 = null; });
  })();

  $('go').addEventListener('click', toggle);
  $('stage').addEventListener('click', toggle);
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && e.target.tagName !== 'SELECT' && e.target.tagName !== 'INPUT') { e.preventDefault(); toggle(); }
  });

  // Metronome scale marks and sliding weight (higher = slower, like the real thing).
  (function drawScale() {
    const g = $('scale');
    for (let i = 0; i <= 14; i++) {
      const y = 48 + i * 11;
      const half = 6 + i * 0.9;
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', 100 - half); line.setAttribute('x2', 100 - half + (i % 2 ? 4 : 7));
      line.setAttribute('y1', y); line.setAttribute('y2', y);
      g.appendChild(line);
    }
  })();
  function positionWeight(bpm) {
    const y = 48 + ((bpm - 20) / (208 - 20)) * 128;
    $('weight').setAttribute('y', y.toFixed(1));
  }

  // ---------- drawing loop ----------
  const pend = $('pendulum'), lamp = $('lamp'), ring = $('ring');
  let restAngle = 0, lastChecked = -1, ringScale = 0.55, lastBreathT = -1;
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const AMP = 26;

  function frame() {
    requestAnimationFrame(frame);
    if (!engine.playing) {
      restAngle *= 0.88;
      pend.setAttribute('transform', `rotate(${restAngle.toFixed(2)} 100 206)`);
      lamp.setAttribute('fill', '#3a2a1c');
      ring.style.transform = 'scale(.55)'; ringScale = 0.55; lastBreathT = -1;
      if (MODES[state.mode].kind === 'breath') { $('breath-word').textContent = 'Ready'; $('breath-count').textContent = ''; }
      return;
    }
    const now = engine.now();
    let beat = null, breath = null, lead = null;
    for (const ev of engine.events) {
      if (ev.t > now) break;
      if (ev.type === 'beat') beat = ev;
      else if (ev.type === 'breath') breath = ev;
      else if (ev.type === 'lead') lead = ev;
      else if ((ev.type === 'checkin' || ev.type === 'end') && ev.t > lastChecked) { lastChecked = ev.t; notify(ev.type); }
    }

    if (beat) {
      const phase = Math.min(1, (now - beat.t) / beat.dur);
      const a = reduceMotion ? 0 : beat.side * AMP * Math.cos(Math.PI * phase);
      restAngle = a;
      pend.setAttribute('transform', `rotate(${a.toFixed(2)} 100 206)`);
      const glow = Math.max(0, 1 - (now - beat.t) / 0.15);
      lamp.setAttribute('fill', glow > 0 ? (beat.accent ? '#ffd98a' : `rgba(230,199,125,${0.35 + glow * 0.6})`) : '#3a2a1c');
    }

    if (!breath && lead && MODES[state.mode].kind === 'breath') {
      $('breath-word').textContent = 'Get ready';
      $('breath-count').textContent = lead.n;
      ring.classList.remove('hold');
    }
    if (breath) {
      if (breath.t !== lastBreathT) {
        // New phase: remember where the ring starts, buzz on Android if asked.
        lastBreathT = breath.t;
        breath.start = breath.from != null ? breath.from : ringScale;
        if (state.settings.vibratePhase && navigator.vibrate && MODES[state.mode].kind === 'breath') {
          try { navigator.vibrate(breath.dir === 'hold' ? [30, 70, 30] : breath.dir === 'out' ? 110 : 60); } catch (e) {}
        }
      }
      const p = Math.min(1, (now - breath.t) / breath.dur);
      const ease = 0.5 - 0.5 * Math.cos(Math.PI * p);
      const from = breath.start;
      const to = breath.to != null ? breath.to
        : breath.dir === 'in' || breath.dir === 'topup' ? 1 : breath.dir === 'out' ? 0.55 : from;
      ringScale = from + (to - from) * ease;
      ring.style.transform = `scale(${ringScale.toFixed(3)})`;
      ring.classList.toggle('hold', breath.dir === 'hold' || breath.dir === 'rest');
      if (MODES[state.mode].kind === 'breath') {
        $('breath-word').textContent = breath.label ||
          (breath.dir === 'in' ? 'Breathe in' : breath.dir === 'out' ? 'Breathe out' : 'Hold');
        $('breath-count').textContent = Math.max(1, Math.ceil(breath.dur - (now - breath.t)));
      }
    }

    // status line, refreshed a few times a second is plenty
    if (!frame.t || performance.now() - frame.t > 250) {
      frame.t = performance.now();
      const el = engine.elapsed();
      let txt = fmt(el);
      const ci = engine.runCheckin, sa = engine.runStopAfter;
      if (ci > 0) {
        const left = ci * 60 - (el % (ci * 60));
        txt += ' · check-in in ' + fmt(left);
      }
      if (sa > 0) txt += ' · ends at ' + fmt(sa * 60);
      $('status').textContent = txt;
    }
  }
  requestAnimationFrame(frame);

  const fmt = (sec) => {
    sec = Math.floor(sec);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
  };

  function notify(type) {
    toast(type === 'end' ? 'Session complete. Well done.' : 'Check-in: are you still on the page?');
    if (state.settings.vibrate && navigator.vibrate) navigator.vibrate(type === 'end' ? [120, 80, 120] : 90);
  }
  let toastT;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 4500);
  }

  // ---------- pattern page ----------
  function renderPattern() {
    $('pat-bpm').textContent = state.custom.bpm;
    const ol = $('steps');
    ol.innerHTML = '';
    state.custom.steps.forEach((st, i) => {
      const li = document.createElement('li');
      const sel = document.createElement('select');
      sel.setAttribute('aria-label', 'Sound for step ' + (i + 1));
      SOUNDS.forEach(([v, label]) => { const o = new Option(label, v); if (v === st.sound) o.selected = true; sel.add(o); });
      sel.addEventListener('change', () => { st.sound = sel.value; commitPattern(); });
      const down = btn('−', 'Shorter'), up = btn('+', 'Longer');
      const secs = document.createElement('span'); secs.className = 'secs'; secs.textContent = fmtSecs(st.secs);
      holdRepeat(down, () => { st.secs = clamp(Math.round((st.secs - 0.5) * 2) / 2, 0.5, 120); secs.textContent = fmtSecs(st.secs); commitPattern(); });
      holdRepeat(up, () => { st.secs = clamp(Math.round((st.secs + 0.5) * 2) / 2, 0.5, 120); secs.textContent = fmtSecs(st.secs); commitPattern(); });
      const del = document.createElement('button'); del.className = 'del'; del.textContent = '×'; del.setAttribute('aria-label', 'Remove step ' + (i + 1));
      del.addEventListener('click', () => { if (state.custom.steps.length > 1) { state.custom.steps.splice(i, 1); commitPattern(); renderPattern(); } });
      li.append(sel, down, secs, up, del);
      ol.appendChild(li);
    });
    renderCycle();
  }
  const btn = (txt, label) => { const b = document.createElement('button'); b.className = 'step sm'; b.textContent = txt; b.setAttribute('aria-label', label); return b; };
  const fmtSecs = (s) => (Number.isInteger(s) ? s : s.toFixed(1)) + ' s';
  function renderCycle() {
    const total = state.custom.steps.reduce((a, s) => a + s.secs, 0);
    $('cycle-len').textContent = 'One cycle: ' + fmtSecs(total) + '. Repeats until you stop.';
  }
  function commitPattern() {
    save(); renderCycle();
    if (engine.playing && state.mode === 'custom') engine.setSegments(currentPlan().segments);
  }
  $('add-step').addEventListener('click', () => {
    const last = state.custom.steps[state.custom.steps.length - 1] || { sound: 'wood', secs: 4 };
    state.custom.steps.push({ sound: last.sound === 'wood' ? 'click' : 'wood', secs: last.secs });
    commitPattern(); renderPattern();
  });
  holdRepeat($('pat-bpm-down'), () => { state.custom.bpm = clamp(state.custom.bpm - 1, 20, 208); $('pat-bpm').textContent = state.custom.bpm; if (state.mode === 'custom') engine.setTempo(state.custom.bpm); save(); });
  holdRepeat($('pat-bpm-up'), () => { state.custom.bpm = clamp(state.custom.bpm + 1, 20, 208); $('pat-bpm').textContent = state.custom.bpm; if (state.mode === 'custom') engine.setTempo(state.custom.bpm); save(); });
  $('use-pattern').addEventListener('click', () => { showPage('play'); state.mode = 'custom'; save(); renderPlay(); start(); });

  // ---------- settings page ----------
  function renderSettings() {
    const s = state.settings;
    $('vol').value = s.volume;
    $('noise').value = s.noise;
    $('noise-all').checked = s.noiseAll;
    $('keep-awake').checked = s.keepAwake;
    $('vibrate').checked = s.vibrate;
    $('visual-only').checked = s.visualOnly;
    $('vibrate-phase').checked = s.vibratePhase;
    document.querySelectorAll('.seg').forEach((seg) => {
      const key = seg.dataset.key;
      seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', String(s[key]) === b.dataset.v));
    });
  }
  document.querySelectorAll('.seg').forEach((seg) => {
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const key = seg.dataset.key;
      const v = b.dataset.v;
      state.settings[key] = isNaN(Number(v)) ? v : Number(v);
      save(); renderSettings();
      if (key === 'tickSound') engine.preview(v === 'auto' ? (MODES[state.mode].sound || 'wood') : v);
      if (engine.playing) {
        if (key === 'checkinMin' || key === 'stopAfterMin') start(); // restart timers cleanly
        else applyEngineSettings();
      }
    });
  });
  $('vol').addEventListener('input', (e) => { state.settings.volume = Number(e.target.value); applyEngineSettings(); save(); });
  $('visual-only').addEventListener('change', (e) => { state.settings.visualOnly = e.target.checked; applyEngineSettings(); save(); });
  $('vibrate-phase').addEventListener('change', (e) => { state.settings.vibratePhase = e.target.checked; save(); });
  // Web pages cannot vibrate on iPhone (Safari has no Vibration API), so hide those switches there.
  if (!('vibrate' in navigator)) document.querySelectorAll('.needs-vibrate').forEach((el) => { el.hidden = true; });
  $('noise').addEventListener('input', (e) => { state.settings.noise = Number(e.target.value); if (engine.playing) applyEngineSettings(); save(); });
  $('noise-all').addEventListener('change', (e) => { state.settings.noiseAll = e.target.checked; if (engine.playing) applyEngineSettings(); save(); });
  $('keep-awake').addEventListener('change', (e) => { state.settings.keepAwake = e.target.checked; e.target.checked && engine.playing ? requestWake() : releaseWake(); save(); });
  $('vibrate').addEventListener('change', (e) => { state.settings.vibrate = e.target.checked; save(); });
  $('reset').addEventListener('click', () => {
    if (!confirmReset()) return;
    stop();
    state = structuredClone(DEFAULTS); save();
    renderAll();
  });
  // A two-tap confirm avoids a blocking browser dialog.
  let resetArmed = 0;
  function confirmReset() {
    const b = $('reset');
    if (Date.now() - resetArmed < 3000) { b.textContent = 'Reset everything to defaults'; resetArmed = 0; return true; }
    resetArmed = Date.now(); b.textContent = 'Tap again to confirm';
    setTimeout(() => { if (resetArmed) b.textContent = 'Reset everything to defaults'; }, 3000);
    return false;
  }

  // ---------- breath panel (Play page, Breathe mode) ----------
  function breathName() {
    const p = BREATH_PRESETS[state.breath.preset];
    return p ? p.name : 'Custom ' + [state.breath.in, state.breath.holdIn, state.breath.out, state.breath.holdOut].map(fmtNum).join('-');
  }
  const fmtNum = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

  (function buildBreathPanel() {
    const chips = $('breath-presets');
    for (const id in BREATH_PRESETS) {
      const b = document.createElement('button');
      b.textContent = BREATH_PRESETS[id].name; b.dataset.p = id;
      b.addEventListener('click', () => {
        const pr = BREATH_PRESETS[id];
        Object.assign(state.breath, { preset: id, in: pr.in, topup: pr.topup, holdIn: pr.holdIn, out: pr.out, holdOut: pr.holdOut });
        commitBreath();
      });
      chips.appendChild(b);
    }
    const rows = $('breath-phases');
    PHASES.forEach(([key, label, min]) => {
      const row = document.createElement('div');
      row.className = 'phase'; row.dataset.key = key;
      const name = document.createElement('span'); name.className = 'pname'; name.textContent = label;
      const down = btn('−', 'Shorter ' + label), up = btn('+', 'Longer ' + label);
      const val = document.createElement('output'); val.className = 'pval';
      const set = (d) => {
        state.breath[key] = clamp(Math.round((state.breath[key] + d) * 2) / 2, min, 20);
        state.breath.preset = 'custom';
        commitBreath();
      };
      holdRepeat(down, () => set(-0.5));
      holdRepeat(up, () => set(0.5));
      row.append(name, down, val, up);
      rows.appendChild(row);
    });
    const mins = $('breath-minutes');
    [[0, 'Until stop'], [1, '1 min'], [2, '2'], [3, '3'], [5, '5'], [10, '10 min']].forEach(([v, t]) => {
      const b = document.createElement('button'); b.textContent = t; b.dataset.v = v;
      b.addEventListener('click', () => { state.breath.minutes = v; save(); renderBreathPanel(); if (engine.playing && MODES[state.mode].kind === 'breath') start(); });
      mins.appendChild(b);
    });
  })();

  function renderBreathPanel() {
    const b = state.breath;
    $('breath-presets').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.p === b.preset));
    $('breath-phases').querySelectorAll('.phase').forEach((row) => {
      const k = row.dataset.key, v = b[k];
      row.querySelector('.pval').textContent = v > 0 ? fmtNum(v) + ' s' : 'Off';
      row.classList.toggle('off', v === 0);
      // Top-up is only for the cyclic sigh; keep it out of the way otherwise.
      if (k === 'topup') row.hidden = v === 0 && b.preset !== 'sigh';
    });
    $('breath-minutes').querySelectorAll('button').forEach((x) => x.classList.toggle('on', Number(x.dataset.v) === b.minutes));
    const c = cycleSecs();
    $('breath-cycle').textContent = 'One breath: ' + fmtNum(c) + ' s · ' + fmtNum(Math.round((60 / c) * 100) / 100) + ' breaths/min';
  }

  function commitBreath() {
    save(); renderBreathPanel();
    if (engine.playing && MODES[state.mode].kind === 'breath') engine.setSegments(breathSegments());
  }

  // ---------- navigation ----------
  function showPage(name) {
    document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === 'page-' + name));
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.page === name));
    window.scrollTo(0, 0);
  }
  $('tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) showPage(b.dataset.page); });

  function renderAll() { renderPlay(); renderPattern(); renderSettings(); }
  renderAll();

  // ---------- offline ----------
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // updateViaCache:'none' makes the phone always check for a new sw.js.
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
    // When a new version takes over, reload once so the fix shows straight away.
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloaded || engine.playing) return;
      reloaded = true; location.reload();
    });
  }

  window.__laya = { engine, state: () => state, setMode, start, stop }; // for debugging and tests
})();
