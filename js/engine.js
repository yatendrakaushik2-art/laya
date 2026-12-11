/*
 * Laya audio engine
 * -----------------
 * Sample-accurate metronome built on the Web Audio clock.
 *
 * Design notes
 *  - Timing never relies on setTimeout accuracy. A Web Worker wakes the
 *    scheduler; the scheduler books every sound ahead of time on
 *    AudioContext.currentTime (the "two clocks" pattern).
 *  - Look-ahead grows from 0.2 s to 4 s when the page is hidden, so sound
 *    keeps going even when Android throttles background timers.
 *  - Every mode is reduced to a list of segments. A plain metronome is one
 *    segment of infinite length; a pattern is several timed segments that
 *    loop. The beat grid restarts at the start of each segment, so a
 *    segment that is not a whole number of beats simply ends early and
 *    never drifts.
 *  - Wood, click, soft, bell and breath sounds are synthesised. The other tick
 *    sounds are real CC0 recordings in sounds/ (credits in README), decoded once
 *    into AudioBuffers. Until a recording has loaded, the wood tick stands in.
 */
(function () {
  'use strict';

  const WORKER_SRC =
    'let id=null;' +
    'onmessage=e=>{const d=e.data;' +
    "if(d.cmd==='start'){clearInterval(id);id=setInterval(()=>postMessage(0),d.iv);}" +
    "else if(d.cmd==='stop'){clearInterval(id);id=null;}};";

  const BREATH_PEAK = 0.32;
  // Segment sounds that are breath phases (one cue at the start, no beat grid).
  const BREATH_SOUNDS = new Set(['in', 'topup', 'out', 'hold', 'rest']);
  const BREATH_XFADE = 0.3; // seconds of overlap between in and out swells

  function makeBrownNoise(ctx, seconds) {
    const sr = ctx.sampleRate;
    const n = Math.floor(sr * seconds);
    const buf = ctx.createBuffer(2, n, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < n; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        d[i] = last;
      }
      // Remove drift so the loop point joins without a click.
      const drift = d[n - 1] - d[0];
      let mean = 0;
      for (let i = 0; i < n; i++) { d[i] -= (drift * i) / (n - 1); mean += d[i]; }
      mean /= n;
      let max = 0;
      for (let i = 0; i < n; i++) { d[i] -= mean; max = Math.max(max, Math.abs(d[i])); }
      for (let i = 0; i < n; i++) d[i] = (d[i] / max) * 0.9;
    }
    return buf;
  }

  function makeClickNoise(ctx) {
    const n = Math.floor(ctx.sampleRate * 0.03);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  // A tiny silent WAV. Looping it in an <audio> element gives Android a
  // media session, which helps keep the tab alive with the screen off.
  function silentWavUrl() {
    const sr = 8000, n = sr; // 1 s
    const buf = new ArrayBuffer(44 + n);
    const v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr, true); v.setUint16(32, 1, true);
    v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true);
    for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
    return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  }

  // Recorded tick sounds: [normal file, accent file]. With one file the accent
  // is the same recording, a little louder and higher.
  const SAMPLES = {
    metro:     ['metro', 'metro-accent'],
    woodblock: ['woodblock'],
    tabla:     ['tabla', 'tabla-accent'],
    snap:      ['snap'],
    tap:       ['tap'],
    tick:      ['tick'],
    cowbell:   ['cowbell'],
    smallbell: ['bell-real']
  };

  class Engine {
    constructor() {
      this.ctx = null;
      this.playing = false;
      this.events = [];          // scheduled visual events, sorted by time
      this.beatCount = 0;        // global beat counter, used for pendulum side
      this.volume = 0.8;
      this.noiseLevel = 0;       // 0..1, applied live
      this.tickSound = 'wood';
      this.accentEvery = 4;
      this.checkinMin = 0;
      this.stopAfterMin = 0;
      this.onStop = null;
      this.hidden = document.visibilityState === 'hidden';
      document.addEventListener('visibilitychange', () => {
        this.hidden = document.visibilityState === 'hidden';
        if (this.playing) this._startWorker();
      });
    }

    _ensureContext() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      // iPhone: Web Audio defaults to the "ambient" session, which the silent
      // switch mutes. 'playback' keeps Laya audible (iOS 17+, ignored elsewhere).
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
      const ctx = this.ctx = new AC({ latencyHint: 'interactive' });
      this.comp = ctx.createDynamicsCompressor();
      this.comp.threshold.value = -10;
      this.comp.ratio.value = 4;
      this.comp.connect(ctx.destination);
      this.master = ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.comp);
      this.noiseBuf = makeBrownNoise(ctx, 12);
      this.clickBuf = makeClickNoise(ctx);
      this.samples = {};
      this._loadSamples();
      this.worker = new Worker(URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' })));
      this.worker.onmessage = () => this._schedule();
      this.keepAlive = new Audio(silentWavUrl());
      this.keepAlive.loop = true;
      this.keepAlive.volume = 0.01;
    }

    _loadSamples() {
      const files = [...new Set(Object.values(SAMPLES).flat())];
      this.samplesReady = Promise.all(files.map((name) =>
        fetch('sounds/' + name + '.wav')
          .then((r) => r.arrayBuffer())
          .then((ab) => new Promise((ok, bad) => this.ctx.decodeAudioData(ab, ok, bad)))
          .then((buf) => { this.samples[name] = buf; })
          .catch(() => {})
      ));
    }

    /** Play one tick of a sound when it is picked in Settings (not while playing). */
    async preview(kind) {
      if (this.playing || kind === 'auto') return;
      this._ensureContext();
      if (this.ctx.state !== 'running') await this.ctx.resume();
      await this.samplesReady;
      if (this.playing) return;
      const bus = this.ctx.createGain();
      bus.connect(this.master);
      const keep = this.session;
      this.session = bus;
      this._tick(kind, this.ctx.currentTime + 0.03, false);
      this.session = keep;
    }

    _sample(kind, t, accent) {
      const files = SAMPLES[kind];
      const name = accent && files[1] ? files[1] : files[0];
      const buf = this.samples[name];
      if (!buf) return false;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const g = this.ctx.createGain();
      g.gain.value = accent && !files[1] ? 1.3 : 1;
      if (accent && !files[1]) src.playbackRate.value = 1.06;
      src.connect(g).connect(this.session);
      src.start(t);
      return true;
    }

    /** Current time as heard through the speaker (for drawing). */
    now() {
      if (!this.ctx) return 0;
      const lat = this.ctx.outputLatency || this.ctx.baseLatency || 0;
      return this.ctx.currentTime - lat;
    }

    setVolume(v) {
      this.volume = v;
      if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
    }

    setNoise(level) {
      this.noiseLevel = level;
      if (this.noiseGain) this.noiseGain.gain.setTargetAtTime(level * 0.55, this.ctx.currentTime, 0.4);
    }

    setTempo(bpm) { this.bpm = bpm; }

    /** Replace the pattern while playing (e.g. after editing breath rate). */
    setSegments(segments) {
      this.segs = segments;
      if (this.segIdx >= segments.length) this.segIdx = 0;
    }

    /**
     * start({ bpm, segments, leadIn?, checkinMin?, stopAfterMin? })
     * segments: [{ sound: 'wood'|'click'|'soft'|'bell'|<recorded name>|'in'|'topup'|'out'|'hold'|'rest',
     *              secs: number|Infinity, label?, from?, to? }]
     * Breath segments carry an optional label and ring scale (from -> to) that
     * are passed straight through to the drawing loop. 'hold' rings a soft
     * chime and then stays silent; 'rest' is plain silence.
     * leadIn: seconds of soft count-in ticks before the first segment.
     */
    async start(opts) {
      this._ensureContext();
      if (this.ctx.state !== 'running') await this.ctx.resume();
      if (this.playing) this._teardown();
      const ctx = this.ctx;

      this.bpm = opts.bpm;
      this.segs = opts.segments;
      this.multi = this.segs.length > 1;

      this.session = ctx.createGain();
      this.session.gain.value = 1;
      this.session.connect(this.master);

      this.noiseGain = ctx.createGain();
      this.noiseGain.gain.value = 0;
      this.noiseGain.connect(this.comp);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 700;
      lp.connect(this.noiseGain);
      this.noiseSrc = ctx.createBufferSource();
      this.noiseSrc.buffer = this.noiseBuf;
      this.noiseSrc.loop = true;
      this.noiseSrc.connect(lp);
      this.noiseSrc.start();
      this.setNoise(this.noiseLevel);

      const lead = Math.max(0, Math.round(opts.leadIn || 0));
      const tStart = ctx.currentTime + 0.08;
      this.events = [];
      for (let i = 0; i < lead; i++) {
        this._tick('soft', tStart + i, false);
        this._push({ type: 'lead', t: tStart + i, dur: 1, n: lead - i });
      }
      const t0 = tStart + lead;
      this.t0 = t0;
      this.segIdx = 0;
      this.segStart = t0;
      this.segFired = false;
      this.nextBeat = t0;
      this.beatInSeg = 0;
      const checkin = opts.checkinMin != null ? opts.checkinMin : this.checkinMin;
      const stopAfter = opts.stopAfterMin != null ? opts.stopAfterMin : this.stopAfterMin;
      this.runCheckin = checkin;
      this.runStopAfter = stopAfter;
      this.nextCheckin = checkin > 0 ? t0 + checkin * 60 : null;
      this.stopAt = stopAfter > 0 ? t0 + stopAfter * 60 : null;
      this.endBellBooked = false;

      this.playing = true;
      this.keepAlive.play().catch(() => {});
      this._startWorker();
      this._schedule();
    }

    stop() {
      if (!this.playing) return;
      this._teardown();
      this.keepAlive && this.keepAlive.pause();
      if (this.onStop) this.onStop();
    }

    _teardown() {
      this.playing = false;
      this.worker.postMessage({ cmd: 'stop' });
      const ctx = this.ctx, t = ctx.currentTime;
      // Fade out the session (cancels anything booked ahead).
      const s = this.session, ng = this.noiseGain, ns = this.noiseSrc;
      s.gain.cancelScheduledValues(t);
      s.gain.setValueAtTime(s.gain.value, t);
      s.gain.linearRampToValueAtTime(0, t + 0.08);
      ng.gain.cancelScheduledValues(t);
      ng.gain.setValueAtTime(ng.gain.value, t);
      ng.gain.linearRampToValueAtTime(0, t + 0.5);
      setTimeout(() => { try { s.disconnect(); ns.stop(); ng.disconnect(); } catch (e) {} }, 700);
      this.events = [];
    }

    elapsed() { return this.playing ? Math.max(0, this.ctx.currentTime - this.t0) : 0; }

    _startWorker() {
      this.worker.postMessage({ cmd: 'start', iv: this.hidden ? 1000 : 25 });
    }

    _schedule() {
      if (!this.playing) return;
      const ctx = this.ctx;
      const horizon = ctx.currentTime + (this.hidden ? 4 : 0.2);
      let guard = 0;

      while (guard++ < 2000) {
        const seg = this.segs[this.segIdx];
        const segEnd = this.segStart + seg.secs;

        if (BREATH_SOUNDS.has(seg.sound)) {
          if (!this.segFired) {
            if (this.segStart > horizon) break;
            if (seg.sound === 'in' || seg.sound === 'out') this._breath(seg.sound, this.segStart, seg.secs, 1);
            else if (seg.sound === 'topup') this._breath('in', this.segStart, seg.secs, 1.19);
            else if (seg.sound === 'hold') this._holdCue(this.segStart);
            this._push({ type: 'breath', dir: seg.sound, t: this.segStart, dur: seg.secs,
                         label: seg.label, from: seg.from, to: seg.to });
            this.segFired = true;
          }
          if (segEnd > horizon) break;
          this._nextSegment(segEnd);
          continue;
        }

        if (this.nextBeat >= segEnd - 1e-4) { this._nextSegment(segEnd); continue; }
        if (this.nextBeat > horizon) break;

        const accent = this.multi
          ? this.beatInSeg === 0
          : this.accentEvery > 1 && this.beatInSeg % this.accentEvery === 0;
        const dur = 60 / this.bpm;
        const sound = seg.sound === 'tick' ? this.tickSound : seg.sound;
        this._tick(sound, this.nextBeat, accent);
        this._push({ type: 'beat', t: this.nextBeat, dur, accent, side: this.beatCount % 2 ? 1 : -1 });
        this.beatCount++;
        this.beatInSeg++;
        this.nextBeat += dur;
      }

      while (this.nextCheckin && this.nextCheckin <= horizon &&
             (!this.stopAt || this.nextCheckin < this.stopAt - 1)) {
        this._bell(this.nextCheckin, 0.45);
        this._push({ type: 'checkin', t: this.nextCheckin });
        this.nextCheckin += this.runCheckin * 60;
      }

      if (this.stopAt && !this.endBellBooked && this.stopAt <= horizon) {
        // End bells go straight to the master bus so stopping cannot cut them.
        this._bell(this.stopAt, 0.6, this.master);
        this._bell(this.stopAt + 1.2, 0.45, this.master);
        this._push({ type: 'end', t: this.stopAt });
        this.endBellBooked = true;
      }
      if (this.stopAt && ctx.currentTime >= this.stopAt + 0.1) {
        this.stop();
      }

      // Drop visual events that are long past.
      const old = ctx.currentTime - 5;
      while (this.events.length && this.events[0].t + (this.events[0].dur || 0) < old) this.events.shift();
    }

    _nextSegment(t) {
      this.segIdx = (this.segIdx + 1) % this.segs.length;
      this.segStart = t;
      this.segFired = false;
      this.nextBeat = t;
      this.beatInSeg = 0;
    }

    _push(ev) { this.events.push(ev); }

    // ---------- sounds ----------

    _tick(kind, t, accent) {
      if (SAMPLES[kind]) {
        if (this._sample(kind, t, accent)) return;
        kind = 'wood';
      }
      const ctx = this.ctx, out = this.session;
      const g = ctx.createGain();
      g.connect(out);
      const env = (peak, attack, decay) => {
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(peak, t + attack);
        g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
      };
      const osc = (type, f, f2, len) => {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.setValueAtTime(f, t);
        if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + len);
        o.connect(g); o.start(t); o.stop(t + len + 0.02);
      };

      if (kind === 'wood') {
        const f = accent ? 1650 : 1150;
        env(accent ? 0.9 : 0.6, 0.002, 0.07);
        osc('sine', f, f * 0.93, 0.08);
        osc('sine', f * 2.6, f * 2.4, 0.03);
        this._noiseHit(t, accent ? 0.25 : 0.16, 2800, 0.012);
      } else if (kind === 'click') {
        env(accent ? 0.55 : 0.38, 0.001, 0.025);
        osc('triangle', accent ? 3200 : 2400, null, 0.03);
        this._noiseHit(t, 0.12, 5000, 0.006);
      } else if (kind === 'soft') {
        env(accent ? 0.6 : 0.42, 0.008, 0.2);
        osc('sine', accent ? 660 : 494, accent ? 640 : 480, 0.22);
      } else if (kind === 'bell') {
        g.disconnect();
        this._bell(t, accent ? 0.5 : 0.35);
      }
    }

    _noiseHit(t, peak, freq, decay) {
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      src.buffer = this.clickBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 1.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(peak, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      src.connect(bp).connect(g).connect(this.session);
      src.start(t); src.stop(t + 0.03);
    }

    _bell(t, peak, dest) {
      const ctx = this.ctx;
      const base = 784; // G5
      const partials = [[1, 1, 3.2], [2.01, 0.45, 2.2], [2.76, 0.3, 1.6], [5.4, 0.12, 0.8]];
      for (const [ratio, amp, decay] of partials) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = base * ratio;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(peak * amp, t + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
        o.connect(g).connect(dest || this.session);
        o.start(t); o.stop(t + decay + 0.05);
      }
    }

    _holdCue(t) {
      // Hold: one soft, low chime, then stillness. Distinct from the breath swell.
      const ctx = this.ctx;
      for (const [f, amp] of [[392, 0.16], [588, 0.05]]) {
        const o = ctx.createOscillator();
        o.type = 'sine'; o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(amp, t + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
        o.connect(g).connect(this.session);
        o.start(t); o.stop(t + 1.3);
      }
    }

    _breath(dir, t, dur, pitch) {
      // A warm swell: rises (and lifts in pitch) on "in", falls on "out".
      const ctx = this.ctx;
      const lo = 196 * pitch, hi = 233 * pitch; // G3 -> A#3
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 900;
      const g = ctx.createGain();
      lp.connect(g).connect(this.session);
      const make = (mult, amp) => {
        const o = ctx.createOscillator();
        o.type = 'sine';
        const og = ctx.createGain();
        og.gain.value = amp;
        o.connect(og).connect(lp);
        if (dir === 'in') {
          o.frequency.setValueAtTime(lo * mult, t);
          o.frequency.linearRampToValueAtTime(hi * mult, t + dur);
        } else {
          o.frequency.setValueAtTime(hi * mult, t);
          o.frequency.linearRampToValueAtTime(lo * mult, t + dur);
        }
        o.start(t);
        o.stop(t + dur + BREATH_XFADE + 0.05);
      };
      make(1, 1);
      make(1.5, 0.28);
      make(2, 0.12);
      g.gain.setValueAtTime(0, t);
      if (dir === 'in') {
        g.gain.linearRampToValueAtTime(BREATH_PEAK, t + dur);
        g.gain.linearRampToValueAtTime(0, t + dur + BREATH_XFADE);
      } else {
        g.gain.linearRampToValueAtTime(BREATH_PEAK, t + BREATH_XFADE);
        g.gain.linearRampToValueAtTime(0, t + dur);
      }
    }
  }

  window.LayaEngine = Engine;
})();
