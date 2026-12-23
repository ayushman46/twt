#!/usr/bin/env node
/**
 * Original soundtrack for the twtdash launch video, synthesised from code
 * (no samples, nothing licensed): 124 BPM breaks in F minor.
 *   node video/launch/music.mjs [out.wav]
 * Structure (beats; see timeline.mjs): intro 0–12 with a riser, drop at 12,
 * main A 12–28, break 28–32 (wordmark), main B 32–48, final hit at 48 + tail.
 */
import { writeFileSync } from 'node:fs';
import { BEAT, DURATION, TYPING, CUTS } from './timeline.mjs';

const SR = 48000;
const N = Math.ceil(DURATION * SR);
const L = new Float32Array(N);
const R = new Float32Array(N);
const revL = new Float32Array(N); // reverb send
const revR = new Float32Array(N);
const duck = new Float32Array(N).fill(1); // sidechain gain from the kick

let seed = 0x2f6e2b1;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
const T = (beat) => beat * BEAT;
const idx = (t) => Math.round(t * SR);
const midi = (n) => 440 * 2 ** ((n - 69) / 12);

function add(buf, i, v) {
  if (i >= 0 && i < N) buf[i] += v;
}
function mix(t, mono, { gain = 1, pan = 0, send = 0 } = {}) {
  const i0 = idx(t);
  const gl = gain * Math.cos(((pan + 1) * Math.PI) / 4);
  const gr = gain * Math.sin(((pan + 1) * Math.PI) / 4);
  for (let i = 0; i < mono.length; i++) {
    add(L, i0 + i, mono[i] * gl);
    add(R, i0 + i, mono[i] * gr);
    if (send) {
      add(revL, i0 + i, mono[i] * gl * send);
      add(revR, i0 + i, mono[i] * gr * send);
    }
  }
}

/** One-pole filters (state kept per call). */
function lowpass(x, cutoff) {
  const out = new Float32Array(x.length);
  let y = 0;
  for (let i = 0; i < x.length; i++) {
    const c = typeof cutoff === 'function' ? cutoff(i / SR) : cutoff;
    const a = 1 - Math.exp((-2 * Math.PI * c) / SR);
    y += a * (x[i] - y);
    out[i] = y;
  }
  return out;
}
function highpass(x, cutoff) {
  const lp = lowpass(x, cutoff);
  return x.map((v, i) => v - lp[i]);
}
const lp2 = (x, c) => lowpass(lowpass(x, c), c);
const hp2 = (x, c) => highpass(highpass(x, c), c);

function kick(vel = 1, len = 0.42) {
  const o = new Float32Array(idx(len));
  let ph = 0;
  for (let i = 0; i < o.length; i++) {
    const t = i / SR;
    const f = 44 + 150 * Math.exp(-t * 34) + 60 * Math.exp(-t * 120);
    ph += (2 * Math.PI * f) / SR;
    const body = Math.sin(ph) * Math.exp(-t * 7.5);
    const click = rnd() * Math.exp(-t * 900) * 0.5;
    o[i] = Math.tanh((body * 1.5 + click) * 1.4) * vel * Math.min(1, t * 3000);
  }
  return o;
}
function snare(vel = 1, len = 0.26) {
  const n = new Float32Array(idx(len));
  for (let i = 0; i < n.length; i++) n[i] = rnd();
  const noise = hp2(lp2(n, 9000), 1400);
  const o = new Float32Array(n.length);
  let ph = 0;
  for (let i = 0; i < o.length; i++) {
    const t = i / SR;
    ph += (2 * Math.PI * (185 + 90 * Math.exp(-t * 40))) / SR;
    o[i] = Math.tanh((noise[i] * Math.exp(-t * 17) * 1.1 + Math.sin(ph) * Math.exp(-t * 26) * 0.7) * 1.6) * vel;
  }
  return o;
}
function hat(vel = 1, open = false) {
  const len = open ? 0.22 : 0.05;
  const n = new Float32Array(idx(len));
  for (let i = 0; i < n.length; i++) n[i] = rnd();
  const o = hp2(n, 7500);
  for (let i = 0; i < o.length; i++) o[i] *= Math.exp((-i / SR) * (open ? 16 : 85)) * vel * 0.5;
  return o;
}
function clap(vel = 1) {
  const n = new Float32Array(idx(0.3));
  for (let i = 0; i < n.length; i++) {
    const t = i / SR;
    const burst = Math.exp(-((t % 0.011) * 260)) * (t < 0.035 ? 1 : 0) + Math.exp(-(t - 0.035) * 22) * (t >= 0.035 ? 1 : 0);
    n[i] = rnd() * burst;
  }
  return hp2(lp2(n, 6500), 900).map((v) => v * vel * 0.9);
}

/** Detuned saw voice through a moving low-pass. */
function saws(freq, len, { voices = 3, detune = 0.012, cutoff = 1200, attack = 0.004, decay = 6, sub = 0 } = {}) {
  const raw = new Float32Array(idx(len));
  for (let v = 0; v < voices; v++) {
    const f = freq * (1 + detune * (v - (voices - 1) / 2));
    let ph = (v * 0.37) % 1;
    for (let i = 0; i < raw.length; i++) {
      ph += f / SR;
      if (ph >= 1) ph -= 1;
      raw[i] += (ph * 2 - 1) / voices;
    }
  }
  const o = lp2(raw, cutoff);
  let ph = 0;
  for (let i = 0; i < o.length; i++) {
    const t = i / SR;
    ph += (2 * Math.PI * freq * 0.5) / SR;
    const env = Math.min(1, t / attack) * Math.exp(-t * decay) * Math.min(1, (len - t) * 200);
    o[i] = (o[i] + Math.sin(ph) * sub) * env;
  }
  return o;
}

function noiseSweep(len, from, to, { rise = true, gain = 1 } = {}) {
  const n = new Float32Array(idx(len));
  for (let i = 0; i < n.length; i++) n[i] = rnd();
  const lo = lowpass(n, (t) => from * (to / from) ** (t / len));
  const o = highpass(lo, (t) => from * 0.35 * (to / from) ** (t / len));
  for (let i = 0; i < o.length; i++) {
    const p = i / o.length;
    o[i] *= (rise ? p * p : (1 - p) ** 2) * gain * Math.min(1, (o.length - i) / 300);
  }
  return o;
}

function impact(gain = 1) {
  const o = new Float32Array(idx(2.2));
  let ph = 0;
  for (let i = 0; i < o.length; i++) {
    const t = i / SR;
    ph += (2 * Math.PI * (38 + 70 * Math.exp(-t * 9))) / SR;
    o[i] = Math.tanh(Math.sin(ph) * Math.exp(-t * 2.6) * 2.2) * 0.9;
  }
  const crash = noiseSweep(1.4, 7000, 1800, { rise: false, gain: 0.24 });
  for (let i = 0; i < crash.length; i++) o[i] += crash[i];
  return o.map((v) => v * gain);
}

/* ------------------------------------------------------------- Sequence */

const hits = (bar, steps, fn) => steps.forEach(([s, v = 1, extra]) => fn(T(bar * 4 + s / 4), v, extra));

function drums(bar, { fill = false, lift = false } = {}) {
  hits(bar, [[0], [5, 0.75], [10, 0.95]].concat(lift ? [[13, 0.6]] : []), (t, v) => {
    mix(t, kick(v), { gain: 0.95 });
    const i0 = idx(t);
    for (let i = 0; i < idx(0.26); i++) if (i0 + i < N) duck[i0 + i] = Math.min(duck[i0 + i], 0.28 + 0.72 * Math.min(1, i / idx(0.24)) ** 1.6);
  });
  hits(bar, [[4], [12]], (t, v) => {
    mix(t, snare(v), { gain: 0.62, send: 0.22 });
    mix(t, clap(0.6), { gain: 0.5, send: 0.3 });
  });
  hits(bar, [[7, 0.28], [9, 0.22], [15, 0.34]], (t, v) => mix(t, snare(v, 0.12), { gain: 0.5, pan: 0.15 }));
  for (let s = 0; s < 16; s++) {
    const open = s % 4 === 2;
    const v = open ? 0.8 : s % 2 ? 0.42 + (s % 4 === 3 ? 0.18 : 0) : 0.62;
    mix(T(bar * 4 + s / 4) + (s % 2 ? 0.012 : 0), hat(v, open && lift), { gain: 0.5, pan: s % 2 ? 0.35 : -0.25 });
  }
  if (fill) for (let s = 12; s < 16; s += 0.5) mix(T(bar * 4 + s / 4), snare(0.35 + (s - 12) * 0.14, 0.1), { gain: 0.55, send: 0.15 });
}

// F minor: F Ab C Eb G
const BASS = [29, 29, 29, 32, 29, 29, 27, 24]; // per 8th note, F1-based
function bass(bar, gain = 0.62) {
  for (let s = 0; s < 8; s++) {
    if (s === 2 || s === 5) continue;
    const t = T(bar * 4 + s / 2);
    const note = BASS[(s + (bar % 2 ? 4 : 0)) % 8] + (bar % 4 === 3 && s > 5 ? 3 : 0);
    const o = saws(midi(note + 12), BEAT * 0.48, { voices: 2, detune: 0.018, cutoff: (tt) => 240 + 1500 * Math.exp(-tt * 14), decay: 3.2, sub: 0.9 });
    const i0 = idx(t);
    for (let i = 0; i < o.length; i++) {
      const g = gain * (duck[i0 + i] ?? 1);
      add(L, i0 + i, Math.tanh(o[i] * 2.2) * g);
      add(R, i0 + i, Math.tanh(o[i] * 2.2) * g);
    }
  }
}

const CHORDS = [
  [53, 56, 60, 63, 67], // Fm9
  [49, 53, 56, 60, 63], // Dbmaj9
  [51, 55, 58, 62, 65], // Ebmaj9-ish
  [48, 51, 55, 58, 63], // Cm7
];
function stabs(bar, gain = 0.26) {
  const chord = CHORDS[bar % 4];
  for (const s of [3, 6, 11, 14]) {
    const t = T(bar * 4 + s / 4);
    chord.forEach((n, k) => {
      const o = saws(midi(n + 12), 0.34, { voices: 3, detune: 0.014, cutoff: (tt) => 700 + 5200 * Math.exp(-tt * 20), decay: 11 });
      mix(t, o, { gain: gain * (s === 6 || s === 14 ? 1 : 0.75), pan: (k - 2) * 0.3, send: 0.5 });
      mix(t + BEAT * 0.75, o, { gain: gain * 0.28, pan: -(k - 2) * 0.4, send: 0.5 }); // echo
    });
  }
}
function arp(bar, gain = 0.2) {
  const chord = CHORDS[bar % 4];
  for (let s = 0; s < 16; s++) {
    const n = chord[[0, 2, 4, 3, 1, 4, 2, 3][s % 8]] + 24;
    const o = saws(midi(n), 0.16, { voices: 2, detune: 0.008, cutoff: (tt) => 1400 + 5000 * Math.exp(-tt * 30), decay: 18 });
    mix(T(bar * 4 + s / 4), o, { gain: gain * (s % 4 === 0 ? 1 : 0.7), pan: s % 2 ? 0.5 : -0.5, send: 0.45 });
  }
}
function pad(fromBeat, beats, chord, { gain = 0.2, open = [300, 2200] } = {}) {
  const len = beats * BEAT;
  chord.forEach((n, k) => {
    const raw = saws(midi(n), len, { voices: 4, detune: 0.016, cutoff: (tt) => open[0] + (open[1] - open[0]) * (tt / len) ** 2, attack: len * 0.35, decay: 0 });
    mix(T(fromBeat), raw, { gain, pan: (k - 2) * 0.35, send: 0.6 });
  });
}

// Intro (bars 0–2): pad, muffled heartbeat kick, rim ticks, then a riser into the drop.
pad(0, 8, CHORDS[0], { gain: 0.2, open: [260, 1500] });
pad(8, 4, CHORDS[1], { gain: 0.22, open: [600, 4200] });
mix(0, impact(0.55), { send: 0.3 });
for (let b = 0; b < 8; b++) mix(T(b), lp2(kick(0.9), 180), { gain: 0.9 });
for (let s = 2; s < 32; s += 4) mix(T(s / 4) + BEAT / 2, hat(0.5), { gain: 0.4, pan: 0.2 });
for (let b = 8; b < 12; b += 0.5) mix(T(b), lp2(kick(0.8), 300 + (b - 8) * 400), { gain: 0.8 });
// accelerating snare roll in the last bar
for (let b = 8, step = 0.5; b < 11.85; b += step, step = Math.max(0.0625, step * 0.86)) mix(T(b), snare(0.25 + ((b - 8) / 4) * 0.6, 0.09), { gain: 0.5, send: 0.2 });
mix(T(8), noiseSweep(4 * BEAT - 0.09, 400, 9000, { gain: 0.3 }), { send: 0.15 });
{
  // pitch riser
  const len = 4 * BEAT - 0.09;
  const o = new Float32Array(idx(len));
  let ph = 0;
  for (let i = 0; i < o.length; i++) {
    const p = i / o.length;
    ph += (2 * Math.PI * (220 * 2 ** (p * p * 2.6))) / SR;
    o[i] = (Math.sin(ph) + 0.4 * Math.sin(ph * 2.01)) * p * p * 0.22 * Math.min(1, (o.length - i) / 400);
  }
  mix(T(8), o, { send: 0.4 });
}

// Main A (bars 3–6): drop.
mix(T(12), impact(0.9), { send: 0.35 });
for (let bar = 3; bar < 7; bar++) {
  drums(bar, { fill: bar === 6 });
  bass(bar);
  stabs(bar);
}

// Break (bar 7): the wordmark lands on a sub hit, pad swells back in.
mix(T(28), impact(1), { send: 0.5 });
pad(28, 4, CHORDS[3], { gain: 0.24, open: [350, 3200] });
mix(T(30), noiseSweep(2 * BEAT - 0.05, 500, 8000, { gain: 0.24 }), { send: 0.15 });
for (let b = 31; b < 31.95; b += 0.125) mix(T(b), snare(0.3 + (b - 31) * 0.6, 0.08), { gain: 0.5, send: 0.2 });
mix(T(28) + BEAT, hat(0.5, true), { gain: 0.4 });

// Main B (bars 8–11): everything, plus the arp and open hats.
mix(T(32), impact(0.9), { send: 0.35 });
for (let bar = 8; bar < 12; bar++) {
  drums(bar, { lift: true, fill: bar === 11 });
  bass(bar, 0.66);
  stabs(bar, 0.24);
  arp(bar, 0.17);
}

// Outro: final hit and a soft chord ringing out.
mix(T(48), impact(1.1), { send: 0.6 });
CHORDS[0].forEach((n, k) => mix(T(48), saws(midi(n + 12), 2.2, { voices: 4, detune: 0.014, cutoff: (tt) => 4200 * Math.exp(-tt * 1.6) + 300, decay: 1.4 }), { gain: 0.16, pan: (k - 2) * 0.35, send: 0.7 }));

// Picture-synced details: a soft tick per typed character, a whoosh on hard cuts.
for (const [from, to, chars] of TYPING) {
  for (let c = 0; c < chars; c++) {
    const t = from + ((to - from) * c) / chars;
    const o = new Float32Array(idx(0.012));
    for (let i = 0; i < o.length; i++) o[i] = (rnd() * 0.5 + Math.sin(i * 0.9)) * Math.exp(-i / 60);
    mix(t, hp2(o, 2500), { gain: 0.16, pan: rnd() * 0.5 });
  }
}
for (const t of CUTS) mix(t - 0.11, noiseSweep(0.16, 1200, 6500, { gain: 0.13 }), { pan: rnd() * 0.6, send: 0.1 });

/* ---------------------------------------------------------- Reverb + master */

function reverb(input) {
  const out = new Float32Array(N);
  for (const [delay, fb] of [[1557, 0.8], [1617, 0.79], [1491, 0.81], [1422, 0.8], [1277, 0.78], [1356, 0.79]]) {
    const d = Math.round((delay * SR) / 44100) * 2;
    const buf = new Float32Array(d);
    let p = 0;
    let lpState = 0;
    for (let i = 0; i < N; i++) {
      const y = buf[p];
      lpState += 0.35 * (y - lpState);
      buf[p] = input[i] + lpState * fb;
      out[i] += y / 6;
      p = (p + 1) % d;
    }
  }
  for (const delay of [225, 556]) {
    const d = Math.round((delay * SR) / 44100);
    const buf = new Float32Array(d);
    let p = 0;
    for (let i = 0; i < N; i++) {
      const b = buf[p];
      const x = out[i];
      buf[p] = x + b * 0.5;
      out[i] = b - x * 0.5;
      p = (p + 1) % d;
    }
  }
  return out;
}
const wetL = lp2(hp2(reverb(revL), 180), 5200);
const wetR = lp2(hp2(reverb(revR.map((v, i) => revR[Math.max(0, i - 211)])), 180), 5200);

let peak = 0;
for (let i = 0; i < N; i++) {
  const t = i / SR;
  const fade = Math.min(1, (DURATION - t) / 1.2);
  L[i] = Math.tanh((L[i] + wetL[i] * 0.6) * 0.95) * fade;
  R[i] = Math.tanh((R[i] + wetR[i] * 0.6) * 0.95) * fade;
  peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
}
// Gentle top-end roll-off so nothing is brittle on phone speakers.
const FL = lp2(L, 15000);
const FR = lp2(R, 15000);
L.set(FL);
R.set(FR);
const norm = 0.89 / peak;
const pcm = Buffer.alloc(44 + N * 4);
pcm.write('RIFF', 0);
pcm.writeUInt32LE(36 + N * 4, 4);
pcm.write('WAVEfmt ', 8);
pcm.writeUInt32LE(16, 16);
pcm.writeUInt16LE(1, 20);
pcm.writeUInt16LE(2, 22);
pcm.writeUInt32LE(SR, 24);
pcm.writeUInt32LE(SR * 4, 28);
pcm.writeUInt16LE(4, 32);
pcm.writeUInt16LE(16, 34);
pcm.write('data', 36);
pcm.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) {
  pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i] * norm)) * 32767), 44 + i * 4);
  pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i] * norm)) * 32767), 46 + i * 4);
}
const out = process.argv[2] ?? new URL('./out/music.wav', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
writeFileSync(out, pcm);
console.log(`wrote ${out} (${DURATION}s, peak ${peak.toFixed(2)})`);
