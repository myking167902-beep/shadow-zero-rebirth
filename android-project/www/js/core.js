// SHADOW ZERO: REBIRTH - core helpers, audio, save, input
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const TAU = Math.PI * 2;
export const rand = (a, b) => a + Math.random() * (b - a);
export function angleDiff(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}
export function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const SAVE_KEY = 'szr3:save';
export const SETTINGS_KEY = 'szr3:settings';

export function readSave() {
  try {
    const r = localStorage.getItem(SAVE_KEY);
    if (!r) return null;
    const d = JSON.parse(r);
    if (!d || d.v !== 3 || typeof d.mission !== 'number') return null;
    return d;
  } catch (e) { return null; }
}
export function writeSave(s) {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ ...s, v: 3, at: Date.now() })); return true; }
  catch (e) { return false; }
}
export function clearSave() { try { localStorage.removeItem(SAVE_KEY); } catch (e) {} }

export function readSettings() {
  const def = { vol: 0.7, sens: 1, quality: 'high', invert: false };
  try {
    const r = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    return r && typeof r === 'object' ? { ...def, ...r } : def;
  } catch (e) { return def; }
}
export function writeSettings(s) { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch (e) {} }

// ------------------------------ Audio (synthesised, original) ------------------------------
export class GameAudio {
  constructor() {
    this.ctx = null; this.master = null; this.vol = 0.7; this.engineNode = null; this.musicTimer = 0;
  }
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.vol;
    this.master.connect(this.ctx.destination);
    this.noiseBuf = null;
  }
  setVolume(v) { this.vol = v; if (this.master) this.master.gain.value = v; }
  _tone(freq, dur, type = 'sine', gain = 0.2, slideTo = null, delay = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator(); const g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.02, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  }
  _noise(dur, gain = 0.25, freq = 1200, q = 1, delay = 0) {
    if (!this.ctx) return;
    if (!this.noiseBuf) {
      const len = this.ctx.sampleRate * 0.5;
      const b = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = b.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = b;
    }
    const t = this.ctx.currentTime + delay;
    const s = this.ctx.createBufferSource(); s.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master);
    s.start(t); s.stop(t + dur + 0.05);
  }
  ui() { this._tone(660, 0.07, 'square', 0.06, 880); }
  shoot() {
    this._noise(0.16, 0.5, 1500, 0.8);
    this._tone(180, 0.16, 'sawtooth', 0.28, 50);
    this._tone(900, 0.05, 'square', 0.1, 300);
  }
  hit() { this._tone(240, 0.08, 'square', 0.2, 120); this._noise(0.08, 0.25, 2400, 1.5); }
  kill() { this._tone(440, 0.12, 'triangle', 0.22, 220); this._tone(660, 0.18, 'triangle', 0.18, 330, 0.08); }
  punch() { this._noise(0.12, 0.4, 320, 0.9); this._tone(90, 0.14, 'sine', 0.35, 45); }
  pickup() { this._tone(660, 0.09, 'triangle', 0.2, 990); this._tone(990, 0.14, 'triangle', 0.2, 1320, 0.07); }
  success() {
    [523, 659, 784, 1047].forEach((f, i) => this._tone(f, 0.28, 'triangle', 0.2, null, i * 0.11));
  }
  fail() { [392, 330, 262].forEach((f, i) => this._tone(f, 0.3, 'sawtooth', 0.14, null, i * 0.14)); }
  damage() { this._tone(140, 0.18, 'sawtooth', 0.25, 70); this._noise(0.1, 0.3, 500, 1); }
  reload() { this._tone(520, 0.05, 'square', 0.1, 300); this._tone(720, 0.06, 'square', 0.1, 500, 0.12); }
  jump() { this._tone(320, 0.14, 'sine', 0.12, 560); }
  crash() { this._noise(0.3, 0.5, 260, 0.7); this._tone(70, 0.3, 'sawtooth', 0.3, 40); }
  engineOn() {
    if (!this.ctx || this.engineNode) return;
    const o = this.ctx.createOscillator(); const o2 = this.ctx.createOscillator();
    const f = this.ctx.createBiquadFilter(); const g = this.ctx.createGain();
    o.type = 'sawtooth'; o2.type = 'square'; o.frequency.value = 55; o2.frequency.value = 27.5;
    f.type = 'lowpass'; f.frequency.value = 380; f.Q.value = 2;
    g.gain.value = 0.0001;
    o.connect(f); o2.connect(f); f.connect(g); g.connect(this.master);
    o.start(); o2.start();
    this.engineNode = { o, o2, g, f };
  }
  engineSet(speedRatio, on) {
    if (!this.ctx) return;
    if (on && !this.engineNode) this.engineOn();
    if (!this.engineNode) return;
    const n = this.engineNode; const t = this.ctx.currentTime;
    const rpm = 48 + Math.abs(speedRatio) * 110;
    n.o.frequency.setTargetAtTime(rpm, t, 0.08);
    n.o2.frequency.setTargetAtTime(rpm * 0.5, t, 0.08);
    n.f.frequency.setTargetAtTime(300 + Math.abs(speedRatio) * 900, t, 0.1);
    n.g.gain.setTargetAtTime(on ? 0.07 + Math.abs(speedRatio) * 0.06 : 0.0001, t, 0.12);
  }
  engineOff() { if (this.engineNode) this.engineSet(0, false); }
}

// ------------------------------ Input ------------------------------
export const Input = {
  keys: Object.create(null),
  joy: { x: 0, y: 0, active: false },
  fire: false, run: false, attack: false,
  jumpReq: false, useReq: false,
  camDX: 0, camDY: 0,
  touchLookId: null,
  consumeJump() { const v = this.jumpReq; this.jumpReq = false; return v; },
  consumeUse() { const v = this.useReq; this.useReq = false; return v; },
  consumeCam() { const r = [this.camDX, this.camDY]; this.camDX = 0; this.camDY = 0; return r; },
  reset() { this.keys = Object.create(null); this.joy.x = 0; this.joy.y = 0; this.joy.active = false; this.fire = false; this.run = false; this.attack = false; this.jumpReq = false; this.useReq = false; this.camDX = 0; this.camDY = 0; },
};
