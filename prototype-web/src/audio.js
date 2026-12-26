// All sound is synthesized with Web Audio: positional effects with a shared room echo, and a generative
// score that follows the game. Starts from the first click (browsers require one).
//
// Effects take `at`: nothing for a sound at the player's own position, or { v, pan, muffle } from
// Game.loud(): volume 0..1, stereo position -1..1, muffle = there is a wall in between.
import { settings } from './settings.js';

const hz = (m) => 440 * 2 ** ((m - 69) / 12);
const rnd = (a, b) => a + Math.random() * (b - a);
const HERE = { v: 1, pan: 0, muffle: false };

// Score: D minor. One chord per bar (16 steps), bass note + chord tones as MIDI numbers.
const CHORDS = [
  { bass: 38, notes: [62, 65, 69, 72] },
  { bass: 34, notes: [62, 65, 70, 74] },
  { bass: 41, notes: [60, 65, 69, 72] },
  { bass: 36, notes: [60, 64, 67, 72] },
];
const TEMPO = { menu: 80, search: 104, hunt: 138, rest: 80 };
const BASS = [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 0];
const ARP = [0, 2, 1, 3, 2, 1, 3, 0, 2, 3, 1, 2, 0, 3, 2, 1];

export class Sfx {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.mode = '';
    this.level = 0;
    this.step16 = 0;
    this.nextAt = 0;
    this.beatAt = 0;
    // The system may stop the sound at any time (sleep, headphones unplugged): the next click brings it back.
    const wake = () => { if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); };
    addEventListener('pointerdown', wake);
    addEventListener('keydown', wake);
  }

  init() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        const c = (this.ctx = new AC());
        const gain = (to, v = 1) => { const g = c.createGain(); g.gain.value = v; g.connect(to); return g; };
        const comp = c.createDynamicsCompressor();
        comp.threshold.value = -16;
        comp.ratio.value = 5;
        comp.attack.value = 0.004;
        comp.release.value = 0.18;
        comp.connect(c.destination);
        this.master = gain(comp);
        this.sfxBus = gain(this.master);
        this.musicLP = c.createBiquadFilter(); // closes while paused
        this.musicLP.type = 'lowpass';
        this.musicLP.frequency.value = 16000;
        this.musicLP.connect(this.master);
        this.musicBus = gain(this.musicLP);
        this.noiseBuf = this.makeNoise(2);
        const room = c.createConvolver();
        room.buffer = this.makeRoom(1.7);
        room.connect(gain(this.sfxBus, 0.55));
        this.room = room;
        this.volumes();
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      this.ctx = null;
    }
  }

  makeNoise(sec) {
    const n = Math.floor(this.ctx.sampleRate * sec), b = this.ctx.createBuffer(1, n, this.ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  /** Echo of a hard concrete corridor: a few early slaps, then a tail that gets darker. */
  makeRoom(sec) {
    const sr = this.ctx.sampleRate, n = Math.floor(sr * sec), b = this.ctx.createBuffer(2, n, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < n; i++) {
        const u = i / n, k = 0.75 * (1 - u) ** 2 + 0.06;
        low += k * (Math.random() * 2 - 1 - low);
        d[i] = low * (1 - u) ** 3;
      }
      for (const ms of ch ? [13, 29, 47] : [9, 23, 41]) d[Math.floor((ms / 1000) * sr)] += 0.8;
    }
    return b;
  }

  volumes() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 1.4, t, 0.03);
    this.sfxBus.gain.setTargetAtTime(settings.sfx, t, 0.03);
    this.musicBus.gain.setTargetAtTime(settings.music * 0.6, t, 0.03);
  }

  toggle(muted = !this.muted) {
    this.muted = muted;
    this.volumes();
    document.getElementById('muted').hidden = !muted; // stays on screen as long as the sound is off
    return muted;
  }

  pause(on) {
    if (this.ctx) this.musicLP.frequency.setTargetAtTime(on ? 350 : 16000, this.ctx.currentTime, 0.12);
  }

  /* ---------- building blocks ---------- */

  /** Output for one effect: volume, wall muffling, stereo position and room echo. */
  out(at = HERE, echo = 0.3) {
    const c = this.ctx;
    if (!c || at.v <= 0.02) return null;
    const g = c.createGain(), p = c.createStereoPanner ? c.createStereoPanner() : c.createGain();
    g.gain.value = at.v;
    if (p.pan) p.pan.value = at.pan;
    if (at.muffle) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 850;
      g.connect(f).connect(p);
    } else g.connect(p);
    p.connect(this.sfxBus);
    if (echo > 0) {
      const s = c.createGain();
      s.gain.value = echo * (at.muffle ? 1.6 : 1);
      p.connect(s).connect(this.room);
    }
    return g;
  }

  env(g, t, vol, attack, dur) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, attack + 0.01));
  }

  tone(o, type, f0, f1, dur, vol, delay = 0, attack = 0.004) {
    if (!o) return;
    const t = this.ctx.currentTime + delay, s = this.ctx.createOscillator(), g = this.ctx.createGain();
    s.type = type;
    s.frequency.setValueAtTime(f0, t);
    s.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    this.env(g, t, vol, attack, dur);
    s.connect(g).connect(o);
    s.start(t);
    s.stop(t + dur + 0.05);
  }

  noise(o, dur, vol, type, f0, f1 = f0, delay = 0, attack = 0.002, q = 0.8) {
    if (!o) return;
    const t = this.ctx.currentTime + delay, s = this.ctx.createBufferSource();
    const f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    s.buffer = this.noiseBuf;
    s.loop = true;
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    this.env(g, t, vol, attack, dur);
    s.connect(f).connect(g).connect(o);
    s.start(t, Math.random() * 1.5);
    s.stop(t + dur + 0.05);
  }

  /* ---------- weapons ---------- */

  shot(at) {
    const o = this.out(at, 0.55);
    this.noise(o, 0.03, 0.9, 'highpass', 2500);                 // crack
    this.noise(o, 0.2, 0.9, 'lowpass', 5200, 500);              // blast
    this.tone(o, 'sine', 190, 48, 0.16, 0.9);                   // body
    this.tone(o, 'square', 2300, 1500, 0.025, 0.08, 0.07);      // slide
    this.tone(o, 'square', 1700, 1100, 0.03, 0.07, 0.12);
  }

  blast(at) {
    const o = this.out(at, 0.75);
    this.noise(o, 0.04, 1, 'highpass', 1600);
    this.noise(o, 0.42, 1.1, 'lowpass', 3800, 220);
    this.tone(o, 'sine', 130, 30, 0.34, 1.1);
    // pump
    this.noise(o, 0.07, 0.35, 'bandpass', 1500, 900, 0.5, 0.004, 3);
    this.noise(o, 0.08, 0.4, 'bandpass', 900, 1900, 0.68, 0.004, 3);
  }

  swing(at, hit = false) {
    const o = this.out(at, 0.2);
    this.noise(o, 0.2, 0.55, 'bandpass', 700, 3600, 0, 0.05, 1.6);
    if (hit) {
      this.noise(o, 0.1, 0.9, 'lowpass', 1100, 250, 0.07);
      this.tone(o, 'triangle', 170, 60, 0.13, 0.7, 0.07);
    }
  }

  thunk(at) {
    const o = this.out(at, 0.5);
    this.tone(o, 'triangle', 240, 70, 0.16, 0.8);
    this.tone(o, 'square', 940, 820, 0.09, 0.12);
    this.noise(o, 0.07, 0.6, 'bandpass', 2200, 1200, 0, 0.002, 2);
  }

  grab() {
    const o = this.out();
    this.noise(o, 0.05, 0.4, 'bandpass', 2600, 1700, 0, 0.002, 3);
    this.tone(o, 'triangle', 420, 640, 0.09, 0.4, 0.04);
  }

  empty() { this.tone(this.out(HERE, 0.1), 'square', 1300, 900, 0.03, 0.12); }

  /* ---------- runners ---------- */

  step(at, heavy = false) {
    const o = this.out(at, heavy ? 0.45 : 0.15);
    if (heavy) {
      this.tone(o, 'sine', rnd(92, 104), 42, 0.13, 0.95);
      this.noise(o, 0.07, 0.4, 'lowpass', rnd(900, 1200), 300);
      this.tone(o, 'square', rnd(640, 720), 520, 0.03, 0.05, 0.02);
    } else {
      this.noise(o, 0.055, 0.6, 'bandpass', rnd(650, 950), 400, 0, 0.003, 1.2);
      this.tone(o, 'sine', 120, 70, 0.05, 0.2);
    }
  }

  death(at) {
    const o = this.out(at, 0.6);
    this.tone(o, 'sawtooth', 420, 55, 0.5, 0.35);
    this.noise(o, 0.35, 0.5, 'lowpass', 2600, 200);
    this.tone(o, 'sine', 90, 34, 0.4, 0.8, 0.05);
  }

  /** Confirmation for the player's own kill. */
  hit() {
    const o = this.out(HERE, 0.2);
    this.tone(o, 'triangle', 1180, 1180, 0.07, 0.5);
    this.tone(o, 'triangle', 1770, 1770, 0.16, 0.45, 0.07);
  }

  block(at) {
    const o = this.out(at, 0.6);
    for (const [f, d] of [[1480, 0.5], [2217, 0.4], [3130, 0.28]]) this.tone(o, 'sine', f, f * 0.985, d, 0.28);
    this.noise(o, 0.12, 0.5, 'highpass', 4200);
  }

  orb() { const o = this.out(HERE, 0.35); [74, 77, 81].forEach((m, i) => this.tone(o, 'triangle', hz(m), hz(m), 0.18, 0.32, i * 0.055)); }

  skill(at, id) {
    const o = this.out(at, 0.35);
    if (id === 'dash') this.noise(o, 0.45, 0.8, 'bandpass', 500, 4200, 0, 0.04, 1.2);
    else if (id === 'smoke') { this.tone(o, 'sine', 210, 70, 0.12, 0.6); this.noise(o, 1.1, 0.6, 'lowpass', 2400, 350, 0.05, 0.08); }
    else if (id === 'trap') { this.noise(o, 0.05, 0.6, 'bandpass', 3000, 1800, 0, 0.002, 4); this.tone(o, 'square', 520, 260, 0.08, 0.2, 0.06); }
    else { this.tone(o, 'sine', 330, 990, 0.35, 0.35); this.tone(o, 'triangle', 660, 1980, 0.35, 0.14); }
  }

  hunterSkill(at = HERE, id) {
    const o = this.out(at, 0.6);
    if (id === 'rush') { this.noise(o, 0.55, 1, 'bandpass', 260, 2600, 0, 0.05, 0.9); this.tone(o, 'sawtooth', 70, 190, 0.45, 0.4); this.tone(o, 'sine', 58, 120, 0.4, 0.7); }
    else if (id === 'xray') { this.tone(o, 'sine', 420, 1680, 0.4, 0.3); this.tone(o, 'triangle', 1680, 1640, 0.9, 0.14, 0.3); this.noise(o, 0.5, 0.14, 'bandpass', 900, 5200, 0, 0.1, 4); }
    else if (id === 'breach') { this.noise(o, 0.05, 1, 'highpass', 1200); this.noise(o, 0.6, 1.2, 'lowpass', 3000, 140); this.tone(o, 'sine', 110, 26, 0.5, 1.2); }
    else { this.noise(o, 0.3, 0.8, 'bandpass', 420, 2400, 0, 0.05, 1.2); this.tone(o, 'triangle', 260, 520, 0.18, 0.35); }
  }

  /** A wall coming down during the hunt. */
  crumble(at) {
    const o = this.out(at, 0.6);
    this.noise(o, 0.12, 1, 'lowpass', 2800, 500);
    this.tone(o, 'sine', 120, 36, 0.32, 0.9);
    for (let i = 0; i < 7; i++) this.noise(o, rnd(0.05, 0.13), 0.5, 'bandpass', rnd(280, 1400), rnd(120, 400), 0.08 + Math.random() * 0.6, 0.002, 1.5);
  }

  snap(at) {
    const o = this.out(at, 0.6);
    this.noise(o, 0.05, 1, 'bandpass', 3400, 1600, 0, 0.001, 2);
    this.tone(o, 'square', 420, 130, 0.12, 0.5);
    this.tone(o, 'triangle', 1900, 1500, 0.35, 0.16, 0.02);
  }

  portal(at) {
    const o = this.out(at, 0.7);
    this.tone(o, 'sine', 180, 1500, 0.28, 0.4);
    this.tone(o, 'triangle', 1500, 240, 0.4, 0.28, 0.16);
    this.noise(o, 0.5, 0.3, 'bandpass', 400, 5000, 0, 0.1, 3);
  }

  heart(v) {
    const o = this.out({ v, pan: 0, muffle: false }, 0);
    this.tone(o, 'sine', 62, 42, 0.13, 0.95, 0, 0.012);
    this.tone(o, 'sine', 56, 38, 0.16, 0.7, 0.17, 0.012);
  }

  /* ---------- round ---------- */

  boom() {
    const o = this.out(HERE, 0.8);
    this.tone(o, 'sine', 120, 24, 2.1, 1.1);
    this.noise(o, 0.5, 1, 'lowpass', 2600, 300);
    this.noise(o, 2.3, 0.6, 'lowpass', 700, 90, 0.05, 0.1);
    for (let i = 0; i < 16; i++) { // falling rubble
      const p = this.out({ v: rnd(0.2, 0.6), pan: rnd(-0.9, 0.9), muffle: false }, 0.5);
      this.noise(p, rnd(0.05, 0.16), 0.7, 'bandpass', rnd(260, 1500), rnd(120, 400), 0.15 + Math.random() * 1.9, 0.002, 1.5);
    }
  }

  pickup() {
    const o = this.out(HERE, 0.5);
    [62, 69, 74, 77, 81].forEach((m, i) => { this.tone(o, 'triangle', hz(m), hz(m), 0.3, 0.32, i * 0.06); this.tone(o, 'sine', hz(m + 12), hz(m + 12), 0.2, 0.1, i * 0.06); });
  }

  win() { const o = this.out(HERE, 0.5); [62, 66, 69, 74, 78, 81].forEach((m, i) => this.tone(o, 'triangle', hz(m), hz(m), 0.55, 0.3, i * 0.09)); }
  lose() { const o = this.out(HERE, 0.5); [69, 65, 62, 57].forEach((m, i) => this.tone(o, 'triangle', hz(m), hz(m), 0.5, 0.28, i * 0.14)); }
  ping() { const o = this.out(HERE, 0.5); this.tone(o, 'sine', 880, 880, 0.4, 0.28); this.tone(o, 'sine', 1320, 1320, 0.5, 0.16, 0.08); }
  tick() { this.tone(this.out(HERE, 0.1), 'square', 1150, 1150, 0.035, 0.12); }
  count(go) { const o = this.out(HERE, 0.4); const f = go ? 1174 : 587; this.tone(o, 'triangle', f, f, go ? 0.5 : 0.16, 0.45); this.tone(o, 'square', f, f, go ? 0.3 : 0.08, 0.06); }
  click() { const o = this.out(HERE, 0.1); this.tone(o, 'triangle', 620, 880, 0.06, 0.3); }

  /* ---------- score ---------- */

  /** Called every frame. mode: 'menu' | 'search' | 'hunt' | 'rest'; level 0..1 adds layers. */
  music(mode, level = 0) {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    this.level += (level - this.level) * 0.04;
    const now = c.currentTime;
    if (mode !== this.mode) {
      this.mode = mode;
      this.step16 = 0;
      this.nextAt = now + 0.08;
    }
    if (this.nextAt < now - 0.2) this.nextAt = now + 0.05; // the tab was asleep: do not catch up
    const len = 15 / TEMPO[mode];
    while (this.nextAt < now + 0.16) {
      this.playStep(mode, this.step16, this.nextAt - now, len);
      this.step16 = (this.step16 + 1) % 64;
      this.nextAt += len;
    }
  }

  playStep(mode, i, at, len) {
    at = Math.max(0, at);
    const o = this.musicBus, s = i % 16, ch = CHORDS[Math.floor(i / 16)], L = this.level;
    if (mode === 'menu' || mode === 'rest') {
      if (s === 0) this.pad(ch, at, len * 17, 0.05);
      if (s % 4 === 2 || s === 9) this.pluck(ch.notes[ARP[s]] + 12, at, 0.1, 1400);
      if (s === 0 || s === 10) this.tone(o, 'sine', hz(ch.bass), hz(ch.bass), len * 6, 0.3, at, 0.02);
      return;
    }
    if (mode === 'search') {
      if (s === 0) this.pad(ch, at, len * 17, 0.03 + 0.03 * L);
      if (s % 2 === 0 || L > 0.6) this.pluck(ch.notes[ARP[s]], at, s % 4 === 0 ? 0.17 : 0.09, 900 + 2200 * L);
      if (s % 8 === 0) this.tone(o, 'sine', hz(ch.bass), hz(ch.bass) * 0.99, len * 5, 0.4, at, 0.01);
      if (s % 4 === 0) this.noise(o, 0.03, 0.05 + 0.08 * L, 'highpass', 7000, 7000, at);
      if (L > 0.45 && s % 8 === 4) this.noise(o, 0.12, 0.12, 'bandpass', 1900, 1200, at, 0.002, 1);
      return;
    }
    // hunt
    if (s % 4 === 0) { this.tone(o, 'sine', 150, 44, 0.2, 0.75, at, 0.002); this.noise(o, 0.012, 0.14, 'highpass', 3000, 3000, at); }
    if (s % 8 === 4) { this.noise(o, 0.16, 0.28, 'bandpass', 1900, 1100, at, 0.002, 0.7); this.tone(o, 'triangle', 220, 150, 0.09, 0.2, at); }
    if (s % 2 === 1 || L > 0.55) this.noise(o, s % 4 === 2 ? 0.07 : 0.025, 0.05 + 0.07 * L, 'highpass', 8200, 8200, at);
    if (BASS[s] || (L > 0.7 && s % 2 === 0)) this.bass(ch.bass + (s === 13 ? 12 : 0), at, len * 1.5, 0.26, 260 + 900 * L);
    if (s === 0) this.pad(ch, at, len * 17, 0.02 + 0.035 * L);
    if (L > 0.35 && s % 2 === 0) this.pluck(ch.notes[ARP[s]] + 12, at, 0.05 + 0.08 * L, 1500 + 3000 * L);
    if (L > 0.8 && s % 4 === 3) this.pluck(ch.notes[3] + 13, at, 0.05, 5000); // a half-step rub when it is close
  }

  filtered(type, f, dur, vol, at, cut, attack = 0.004, detune = 0) {
    const c = this.ctx, t = c.currentTime + Math.max(0, at), s = c.createOscillator(), lp = c.createBiquadFilter(), g = c.createGain();
    s.type = type;
    s.frequency.value = f;
    s.detune.value = detune;
    lp.type = 'lowpass';
    lp.Q.value = 2;
    lp.frequency.setValueAtTime(cut, t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(120, cut * 0.35), t + dur);
    this.env(g, t, vol, attack, dur);
    s.connect(lp).connect(g).connect(this.musicBus);
    s.start(t);
    s.stop(t + dur + 0.05);
  }

  pluck(m, at, vol, cut) { this.filtered('triangle', hz(m), 0.32, vol * 1.6, at, cut); this.filtered('square', hz(m), 0.16, vol * 0.25, at, cut); }
  bass(m, at, dur, vol, cut) { this.filtered('sawtooth', hz(m), dur, vol, at, cut); this.filtered('sine', hz(m), dur, vol, at, 2000); }
  pad(ch, at, dur, vol) { for (const m of ch.notes.slice(0, 3)) for (const d of [-7, 7]) this.filtered('sawtooth', hz(m), dur, vol, at, 750, dur * 0.35, d); }
}
