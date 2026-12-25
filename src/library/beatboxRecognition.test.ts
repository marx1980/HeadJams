import { describe, expect, it } from 'vitest';
import { detectOnsets, soundsLikeBeat } from './beatboxRecognition';
import { guessCaptureKind } from './captureGuess';

/** Made-up mouth sounds: what a real kick, snare and hat share is where their energy lies and how fast it goes. */
const RATE = 48000;
type Sound = 'kick' | 'snare' | 'hat' | 'open' | 'clap';

function filtered(input: Float32Array, frequency: number, highpass: boolean, rate: number): Float32Array {
  const omega = 2 * Math.PI * frequency / rate;
  const cosine = Math.cos(omega);
  const alpha = Math.sin(omega) / Math.SQRT2;
  const sign = highpass ? -1 : 1;
  const b = (1 - sign * cosine) / 2;
  const out = new Float32Array(input.length);
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let i = 0; i < input.length; i++) {
    out[i] = (b * input[i] + 2 * sign * b * x1 + b * x2 + 2 * cosine * y1 - (1 - alpha) * y2) / (1 + alpha);
    x2 = x1; x1 = input[i]; y2 = y1; y1 = out[i];
  }
  return out;
}

function noise(length: number, seed = 5): Float32Array {
  let state = seed;
  return Float32Array.from({ length }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 31 - 1;
  });
}

function sound(kind: Sound, rate: number): Float32Array {
  const [seconds, decay] = { kick: [0.16, 0.035], snare: [0.14, 0.025], hat: [0.08, 0.015], open: [0.4, 0.12], clap: [0.35, 0.07] }[kind];
  const length = Math.round(rate * seconds);
  if (kind === 'kick') {
    return Float32Array.from({ length }, (_, i) => Math.exp(-i / rate / decay) * Math.min(1, i / 60) * Math.sin(2 * Math.PI * (110 + 60 * Math.exp(-i / rate / 0.02)) * i / rate));
  }
  const [low, high] = { snare: [900, 5000], hat: [6500, 14000], open: [6500, 14000], clap: [900, 1900] }[kind];
  const band = filtered(filtered(filtered(noise(length), low, true, rate), low, true, rate), Math.min(high, rate * 0.45), false, rate);
  return band.map((value, i) => value * Math.exp(-i / rate / decay));
}

/** A take with one sound every `gap` seconds, with the noise of a room under it. */
function take(sounds: readonly Sound[], { gap = 0.3, rate = RATE, hats = 0.4, level = 0.6 } = {}): Float32Array {
  const out = noise(Math.round(rate * (0.6 + sounds.length * gap)), 9).map((value) => value * 0.001);
  sounds.forEach((kind, index) => {
    const piece = sound(kind, rate);
    const top = piece.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    const at = Math.round(rate * (0.3 + index * gap));
    piece.forEach((value, i) => { out[at + i] += value / top * level * (kind === 'hat' || kind === 'open' ? hats : 1); });
  });
  return out;
}

const heard = (samples: Float32Array, rate = RATE) => detectOnsets(samples, rate).map((event) => event.type);
const groove: Sound[] = ['kick', 'hat', 'snare', 'hat', 'kick', 'kick', 'snare', 'open'];
const drums = ['kick', 'closed-hat', 'snare', 'closed-hat', 'kick', 'kick', 'snare', 'open-hat'];

describe('beatbox recognition', () => {
  it('hears kick, snare and hats, each once and in its place', () => {
    const events = detectOnsets(take(groove), RATE);
    expect(events.map((event) => event.type)).toEqual(drums);
    events.forEach((event, index) => expect(Math.abs(event.startSeconds - (0.3 + index * 0.3)), `${index}`).toBeLessThan(0.015));
  });
  it('hears them at every sample rate, soft hats, quiet takes and quick ones', () => {
    for (const rate of [44100, 24000]) expect(heard(take(groove, { rate }), rate)).toEqual(drums);
    expect(heard(take(groove, { hats: 0.15 }))).toEqual(drums);
    expect(heard(take(groove, { level: 0.05 }))).toEqual(drums);
    expect(heard(take(groove.slice(0, 7), { gap: 0.13 }))).toEqual(drums.slice(0, 7));
  });
  it('hears the kick of a phone, whose microphone takes the depth out of it', () => {
    const thin = filtered(filtered(take(groove), 220, true, RATE), 150, true, RATE);
    expect(heard(thin)).toEqual(drums);
  });
  it('tells a clap from a snare', () => {
    expect(heard(take(['kick', 'clap', 'kick', 'clap'], { gap: 0.6 }))).toEqual(['kick', 'clap', 'kick', 'clap']);
  });
  it('takes the deeper of two spoken sounds for the kick, with its vowel in one hit', () => {
    // "puh" and "kah": a short burst, and a vowel 80 ms later.
    const out = noise(RATE * 2.6, 3).map((value) => value * 0.001);
    const syllable = (at: number, burst: number, vowel: readonly [number, number][]) => {
      const start = Math.round(at * RATE);
      filtered(filtered(noise(2400), burst, true, RATE), burst * 2, false, RATE).forEach((value, i) => { out[start + i] += value * 0.25 * Math.exp(-i / 900); });
      for (let i = 0; i < RATE * 0.1; i++) {
        const shape = Math.min(1, i / 300, (RATE * 0.1 - i) / 1500);
        out[start + Math.round(RATE * 0.08) + i] += shape * vowel.reduce((sum, [hz, loud]) => sum + loud * Math.sin(2 * Math.PI * hz * i / RATE), 0);
      }
    };
    for (let beat = 0; beat < 4; beat++) {
      if (beat % 2) syllable(0.3 + beat * 0.5, 1800, [[130, 0.05], [780, 0.2], [1300, 0.2]]);
      else syllable(0.3 + beat * 0.5, 500, [[130, 0.2], [520, 0.2], [1040, 0.1]]);
    }
    expect(heard(out)).toEqual(['kick', 'snare', 'kick', 'snare']);
  });
  it('hears nothing in silence or in the noise of a room', () => {
    expect(heard(new Float32Array(RATE))).toEqual([]);
    expect(heard(noise(RATE).map((value) => value * 0.002))).toEqual([]);
  });
});

describe('beat or tune', () => {
  it('knows a beat by its short, noisy hits', () => {
    expect(soundsLikeBeat(take(groove), RATE)).toBe(true);
    expect(guessCaptureKind(take([...groove, ...groove]), RATE)).toBe('beat');
  });
  it('knows a tune by notes that last, also when its words hiss', () => {
    const tune = noise(RATE * 3, 2).map((value) => value * 0.001);
    [60, 62, 64, 65, 67].forEach((pitch, index) => {
      const hz = 440 * 2 ** ((pitch - 69) / 12);
      const start = Math.round(RATE * (0.2 + index * 0.55));
      if (index % 2) sound('hat', RATE).forEach((value, i) => { tune[start + i] += value; });
      for (let i = 0; i < RATE * 0.42; i++) tune[start + 3000 + i] += 0.3 * Math.min(1, i / 800, (RATE * 0.42 - i) / 1500) * (Math.sin(2 * Math.PI * hz * i / RATE) + 0.4 * Math.sin(4 * Math.PI * hz * i / RATE));
    });
    expect(soundsLikeBeat(tune, RATE)).toBe(false);
    expect(guessCaptureKind(tune, RATE)).toBe('melody');
  });
});
