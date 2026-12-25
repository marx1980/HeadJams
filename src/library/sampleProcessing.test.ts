import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SAMPLE_SETTINGS, detectSampleBpm, detectSamplePitch, detectSampleTone, detectSampleTrim,
  normalizeSampleSettings, processSample, tuneTo,
} from './sampleProcessing';

const tone = (length = 8000, rate = 8000) => Float32Array.from(
  { length },
  (_, index) => Math.sin(2 * Math.PI * 440 * index / rate) * 0.4,
);

describe('sample processing', () => {
  it('keeps processing non-destructive and normalizes a trimmed region', () => {
    const original = tone();
    const snapshot = original.slice();
    const output = processSample(original, 8000, { trimStart: 0.25, trimEnd: 0.75 });

    expect(output.length).toBe(4000);
    expect(Math.max(...output.slice(0, 1000).map(Math.abs))).toBeLessThanOrEqual(0.981);
    expect(original).toEqual(snapshot);
  });

  it('applies reverse, linked speed, pitch-preserving stretch, and musical fit', () => {
    const source = tone();
    const reversed = processSample(source, 8000, { normalize: false, reverse: true });
    expect(reversed[0]).toBeCloseTo(source[source.length - 1], 5);

    const fast = processSample(source, 8000, { normalize: false, speed: 2 });
    expect(fast.length).toBe(source.length / 2);

    const pitched = processSample(source, 8000, { normalize: false, pitchSemitones: 12 });
    expect(pitched.length).toBeCloseTo(source.length, -2);

    const fit = processSample(source, 8000, { normalize: false, fitBeats: 2 }, 120);
    expect(fit.length).toBe(8000);
    const targetFit = processSample(source, 8000, { normalize: false, fitBeats: 2, targetBpm: 60 }, 120);
    expect(targetFit.length).toBe(16000);
  });

  it('moves the pitch by exactly what is asked, and keeps it when only the length changes', () => {
    const rate = 24000;
    const voice = (hz: number) => Float32Array.from({ length: rate }, (_, i) =>
      [1, 0.6, 0.4].reduce((sum, level, k) => sum + 0.2 * level * Math.sin(2 * Math.PI * hz * (k + 1) * i / rate), 0));
    const loudness = (samples: Float32Array) => Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
    for (const note of [50, 57, 69]) {
      const source = voice(440 * 2 ** ((note - 69) / 12));
      for (const pitchSemitones of [-12, -7, -2, -1, 1, 2, 7, 12]) {
        const moved = processSample(source, rate, { normalize: false, pitchSemitones });
        expect(detectSampleTone(moved, rate), `${note} by ${pitchSemitones}`).toBeCloseTo(note + pitchSemitones, 1);
        expect(loudness(moved) / loudness(source)).toBeCloseTo(1, 1);
      }
      for (const settings of [{ stretch: 0.6 }, { stretch: 1.3 }, { stretch: 2 }, { fitBeats: 3, targetBpm: 97 }]) {
        const longer = processSample(source, rate, { normalize: false, ...settings });
        expect(detectSampleTone(longer, rate), JSON.stringify(settings)).toBeCloseTo(note, 1);
      }
    }
  });

  it('tunes a sound that is between two notes, at any speed', () => {
    const rate = 24000;
    const sharp = Float32Array.from({ length: rate }, (_, i) => 0.3 * Math.sin(2 * Math.PI * 453 * i / rate));
    const tone = detectSampleTone(sharp, rate)!;
    expect(tone).toBeCloseTo(69.5, 1);
    for (const speed of [1, 1.5]) {
      expect(detectSampleTone(processSample(sharp, rate, { speed, ...tuneTo(64, tone, speed) }), rate)).toBeCloseTo(64, 1);
    }
  });

  it('keeps the hits of a loop in their places when it is stretched, and takes any length', () => {
    const rate = 8000;
    const loop = new Float32Array(rate * 2);
    for (const second of [0, 0.5, 1, 1.5]) for (let i = 0; i < 200; i++) loop[second * rate + i] = Math.exp(-i / 40) * (i % 2 ? -0.8 : 0.8);
    const longer = processSample(loop, rate, { normalize: false, stretch: 1.25 });
    for (const second of [0, 0.625, 1.25, 1.875]) {
      const around = longer.slice(Math.max(0, (second - 0.03) * rate), (second + 0.03) * rate);
      expect(Math.max(...around.map(Math.abs)), `${second} s`).toBeGreaterThan(0.6);
    }
    for (const length of [1, 7, 10, 60, 500]) {
      const short = processSample(tone(length), rate, { pitchSemitones: 5, stretch: 1.7 });
      expect(short.length).toBeGreaterThan(0);
      expect(short.every(Number.isFinite)).toBe(true);
    }
  });

  it('applies manual gain after normalization and fades trimmed edges', () => {
    const source = tone(1000, 1000);
    const gained = processSample(source, 1000, { normalize: false, gainDb: 6 });
    const normalised = processSample(source, 1000, { gainDb: 6 });
    expect(Math.max(...gained.map(Math.abs))).toBeGreaterThan(Math.max(...source.map(Math.abs)));
    expect(Math.max(...normalised.map(Math.abs))).toBe(1);

    const trimmed = processSample(Float32Array.from([0, 0, 0.8, 0.8, 0.8, 0]), 1000, {
      trimStart: 1 / 6, trimEnd: 5 / 6, normalize: false,
    });
    expect(trimmed[0]).toBe(0);
    expect(trimmed.at(-1)).toBe(0);
  });

  it('bounds invalid settings and produces finite output for combined effects', () => {
    expect(normalizeSampleSettings({ speed: 0, targetBpm: 1000 }).speed).toBe(0.25);
    expect(normalizeSampleSettings({ speed: 0, targetBpm: 1000 }).targetBpm).toBe(240);
    const output = processSample(tone(), 8000, {
      ...DEFAULT_SAMPLE_SETTINGS, deClick: true, noiseReduction: 0.5, gateThreshold: 0.01,
      fadeIn: 0.02, fadeOut: 0.02, eqLow: 3, eqMid: -2, eqHigh: 1, highPass: 30,
      compression: 1, reverb: 0.5, delay: 0.5, distortion: 0.2, chorus: 0.3, loFi: 0.2,
    });
    expect(output.length).toBeGreaterThan(0);
    expect(output.every(Number.isFinite)).toBe(true);
    expect(Math.max(...output.map(Math.abs))).toBeLessThanOrEqual(0.981);
  });

  it('estimates BPM only for measurable audio', () => {
    const rate = 8000;
    const beat = new Float32Array(rate * 4);
    for (let second = 0; second < 4; second += 0.6) {
      const start = Math.round(second * rate);
      for (let i = 0; i < 80; i++) beat[start + i] = 0.9 * (1 - i / 80);
    }
    expect(detectSampleBpm(beat, rate)).toBe(100);
    expect(detectSampleBpm(new Float32Array(), rate)).toBeUndefined();
    expect(detectSamplePitch(tone(8000, rate), rate)).toBe(69);
    expect(detectSampleTrim(Float32Array.from([0, 0, 0.4, 0.6, 0, 0]))).toEqual([2 / 6, 4 / 6]);
    expect(detectSampleTrim(new Float32Array(10))).toEqual([0, 1]);
  });
});
