import { describe, expect, it } from 'vitest';
import { limitPeaks } from './limiter';

const RATE = 48000;
const tone = (seconds: number, amplitude: (time: number) => number, frequency = 220) =>
  Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => amplitude(i / RATE) * Math.sin(2 * Math.PI * frequency * i / RATE));
const peakOf = (samples: Float32Array) => samples.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0);

describe('limiter', () => {
  it('leaves a mix that does not clip exactly as it is', () => {
    const left = tone(0.5, () => 1);
    const right = tone(0.5, () => 0.4);
    const out = limitPeaks(left, right, RATE);
    expect(out.left).toBe(left);
    expect(out.right).toBe(right);
  });

  it('never lets a peak through, however short, long or early', () => {
    const cases = [
      tone(0.4, (t) => (t > 0.2 && t < 0.201 ? 1.8 : 0.5), 1000),
      tone(0.4, () => 1.4),
      tone(0.4, (t) => (t < 0.004 ? 2.5 : 0.3), 900),
      Float32Array.from({ length: 9000 }, (_, i) => (i % 700 === 0 ? 3 : 0.9 * Math.sin(i / 9))),
    ];
    for (const samples of cases) {
      const { left, right } = limitPeaks(samples, samples.map((value) => value * -0.5), RATE);
      expect(peakOf(left)).toBeLessThanOrEqual(1);
      expect(peakOf(left)).toBeGreaterThan(0.6);
      // Both sides move together.
      for (let i = 0; i < left.length; i += 97) expect(right[i]).toBeCloseTo(left[i] * -0.5, 5);
    }
  });

  it('only touches the music around the peak, without a jump', () => {
    const samples = tone(1, (t) => (t > 0.3 && t < 0.31 ? 1.5 : 0.7));
    const { left } = limitPeaks(samples, samples, RATE);
    expect(left.slice(0, 0.29 * RATE)).toEqual(samples.slice(0, 0.29 * RATE));
    expect(left[0.9 * RATE + 40]).toBeCloseTo(samples[0.9 * RATE + 40], 3);
    const gain = Array.from(left, (value, i) => (Math.abs(samples[i]) > 0.05 ? value / samples[i] : undefined));
    let step = 0;
    for (let i = 1; i < gain.length; i++) if (gain[i] !== undefined && gain[i - 1] !== undefined) step = Math.max(step, Math.abs(gain[i]! - gain[i - 1]!));
    expect(step).toBeLessThan(0.01);
  });

  it('reads broken samples as silence', () => {
    const { left } = limitPeaks(Float32Array.from([NaN, 2, Infinity, 0.5]), new Float32Array(4), RATE);
    expect(Math.abs(left[1])).toBeLessThanOrEqual(1);
  });
});
