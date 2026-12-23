import { describe, expect, it } from 'vitest';
import { LIVE_HEARD, livePoint, pitchLines, pitchRange, type LivePoint } from './livePitch';

const sine = (frequency: number, level: number, sampleRate: number, length = 8192) =>
  Float32Array.from({ length }, (_, i) => level * Math.sin(2 * Math.PI * frequency * i / sampleRate));

describe('live pitch', () => {
  it('follows a hummed note at the rates microphones use', () => {
    for (const [rate, length] of [[44100, 4096], [48000, 8192], [96000, 16384], [16000, 2048]] as const) {
      expect(livePoint(sine(220, 0.2, rate, length), rate, 1, 'melody').pitch, String(rate)).toBeCloseTo(57, 0);
    }
    expect(livePoint(sine(55, 0.2, 48000), 48000, 1, 'bass').pitch).toBeCloseTo(33, 0);
  });

  it('shows the level, silence and a sound that is too loud', () => {
    const level = (volume: number) => livePoint(sine(220, volume, 48000), 48000, 0).level;
    expect(level(0)).toBe(0);
    expect(level(0.004)).toBeLessThan(LIVE_HEARD);
    expect(level(0.02)).toBeGreaterThan(LIVE_HEARD);
    expect(level(0.5)).toBeGreaterThan(level(0.05));
    expect(level(1)).toBeLessThanOrEqual(1);
    expect(livePoint(sine(220, 0.5, 48000), 48000, 0).clipped).toBeUndefined();
    expect(livePoint(sine(220, 1, 48000), 48000, 0).clipped).toBe(true);
  });

  it('has no pitch for silence, noise, or a beat', () => {
    expect(livePoint(new Float32Array(8192), 48000, 0, 'melody').pitch).toBeUndefined();
    expect(livePoint(sine(220, 0.2, 48000), 48000, 0).pitch).toBeUndefined();
    let seed = 1;
    const noise = Float32Array.from({ length: 8192 }, () => { seed = seed * 16807 % 2147483647; return seed / 2147483647 - 0.5; });
    expect(livePoint(noise, 48000, 0, 'melody').pitch).toBeUndefined();
  });

  it('draws one line per note and leaves out a stray octave slip', () => {
    const at = (pitches: (number | undefined)[]): LivePoint[] => pitches.map((pitch, i) => ({ at: i * 0.033, level: 0.5, ...(pitch === undefined ? {} : { pitch }) }));
    const lines = pitchLines(at([60, 60.2, 72, 60.1, 60, 64, 64.1, 64, undefined, undefined, undefined, undefined, 64, 64]));
    expect(lines.map((line) => Math.round(line[0]!.pitch))).toEqual([60, 64, 64]);
    expect(Math.max(...lines[0]!.map((point) => point.pitch))).toBeLessThan(61);
    // A glide stays one line.
    expect(pitchLines(at([60, 60.7, 61.4, 62.1, 62.8]))).toHaveLength(1);
  });

  it('keeps an octave in view, with the tune in the middle', () => {
    expect(pitchRange([[{ pitch: 60 }, { pitch: 62 }]])).toEqual({ low: 55, high: 67 });
    expect(pitchRange([[{ pitch: 50 }, { pitch: 74 }]])).toEqual({ low: 49, high: 75 });
    expect(pitchRange([], { low: 1, high: 2 })).toEqual({ low: 1, high: 2 });
  });
});
