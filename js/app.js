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
    calm:   { name: 'Calm',  kind: 'breath',  hint: 'Breathe in as the tone rises, out as it falls' },
    custom: { name: 'My pattern', kind: 'pattern', hint: 'Your own steps, repeating' }
  };

  const SOUNDS = [
    ['wood', 'Wood tick'], ['click', 'Click'], ['soft', 'Soft pulse'], ['bell', 'Bell'],
    ['in', 'Breathe in (rising tone)'], ['out', 'Breathe out (falling tone)'], ['rest', 'Silence']
  ];

  const DEFAULTS = {
    mode: 'focus',
    bpm: { focus: 60, read: 40, deep: 50 },
    breathRate: 6,
    custom: { bpm: 60, steps: [{ sound: 'wood', secs: 4 }, { sound: 'click', secs: 3 }] },
    settings: {
      volume: 0.7, tickSound: 'auto', accentEvery: 4, checkinMin: 10, stopAfterMin: 0,
      noise: 0.5, noiseAll: false, breathRatio: 0.5, keepAwake: true, vibrate: true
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
    engine.setVolume(s.volume);
    engine.accentEvery = s.accentEvery;
    engine.checkinMin = s.checkinMin;
    engine.stopAfterMin = s.stopAfterMin;
    const m = MODES[state.mode];
    engine.tickSound = s.tickSound === 'auto' ? (m.sound || 'wood') : s.tickSound;
    engine.setNoise(m.noise || s.noiseAll ? s.noise : 0);
  }

  function breathSegments() {
    const period = 60 / state.breathRate;
    const inn = period * state.settings.breathRatio;
    return [{ sound: 'in', secs: inn }, { sound: 'out', secs: period - inn }];
  }

  function currentPlan() {
    const m = MODES[state.mode];
    if (m.kind === 'tick') return { bpm: state.bpm[state.mode], segments: [{ sound: 'tick', secs: Infinity }] };
    if (m.kind === 'breath') return { bpm: 60, segments: breathSegments() };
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
    if (m.kind === 'breath') return state.breathRate + ' breaths/min';
    return (m.kind === 'pattern' ? state.custom.bpm : state.bpm[state.mode]) + ' bpm';
  }

  function renderPlay() {
    const m = MODES[state.mode];
    modesEl.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode));
    $('mode-hint').textContent = m.hint;
    const breath = m.kind === 'breath';
    $('metronome').style.display = breath ? 'none' : '';
    $('breath').hidden = !breath;
    if (breath) {
      $('tempo-value').textContent = formatRate(state.breathRate);
      $('tempo-unit').textContent = 'breaths / min';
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
      state.breathRate = clamp(Math.round((state.breathRate + dir * 0.5) * 2) / 2, 4, 8);
      if (engine.playing) engine.setSegments(breathSegments());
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
  let restAngle = 0, lastChecked = -1;
  const AMP = 26;

  function frame() {
    requestAnimationFrame(frame);
    if (!engine.playing) {
      restAngle *= 0.88;
      pend.setAttribute('transform', `rotate(${restAngle.toFixed(2)} 100 206)`);
      lamp.setAttribute('fill', '#3a2a1c');
      ring.style.transform = 'scale(.55)';
      if (MODES[state.mode].kind === 'breath') { $('breath-word').textContent = 'Ready'; $('breath-count').textContent = ''; }
      return;
    }
    const now = engine.now();
    let beat = null, breath = null;
    for (const ev of engine.events) {
      if (ev.t > now) break;
      if (ev.type === 'beat') beat = ev;
      else if (ev.type === 'breath') breath = ev;
      else if ((ev.type === 'checkin' || ev.type === 'end') && ev.t > lastChecked) { lastChecked = ev.t; notify(ev.type); }
    }

    if (beat) {
      const phase = Math.min(1, (now - beat.t) / beat.dur);
      const a = beat.side * AMP * Math.cos(Math.PI * phase);
      restAngle = a;
      pend.setAttribute('transform', `rotate(${a.toFixed(2)} 100 206)`);
      const glow = Math.max(0, 1 - (now - beat.t) / 0.15);
      lamp.setAttribute('fill', glow > 0 ? (beat.accent ? '#ffd98a' : `rgba(230,199,125,${0.35 + glow * 0.6})`) : '#3a2a1c');
    }

    if (breath) {
      const p = Math.min(1, (now - breath.t) / breath.dur);
      const ease = 0.5 - 0.5 * Math.cos(Math.PI * p);
      const s = breath.dir === 'in' ? 0.55 + 0.45 * ease : breath.dir === 'out' ? 1 - 0.45 * ease : 0.55;
      ring.style.transform = `scale(${s.toFixed(3)})`;
      if (MODES[state.mode].kind === 'breath') {
        $('breath-word').textContent = breath.dir === 'in' ? 'Breathe in' : breath.dir === 'out' ? 'Breathe out' : 'Hold';
        $('breath-count').textContent = Math.max(1, Math.ceil(breath.dur - (now - breath.t)));
      }
    }

    // status line, refreshed a few times a second is plenty
    if (!frame.t || performance.now() - frame.t > 250) {
      frame.t = performance.now();
      const el = engine.elapsed();
      let txt = fmt(el);
      const s = state.settings;
      if (s.checkinMin > 0) {
        const left = s.checkinMin * 60 - (el % (s.checkinMin * 60));
        txt += ' · check-in in ' + fmt(left);
      }
      if (s.stopAfterMin > 0) txt += ' · ends at ' + fmt(s.stopAfterMin * 60);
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
      if (engine.playing) {
        if (key === 'checkinMin' || key === 'stopAfterMin') start(); // restart timers cleanly
        else if (key === 'breathRatio' && MODES[state.mode].kind === 'breath') engine.setSegments(breathSegments());
        else applyEngineSettings();
      }
    });
  });
  $('vol').addEventListener('input', (e) => { state.settings.volume = Number(e.target.value); engine.setVolume(state.settings.volume); save(); });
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
