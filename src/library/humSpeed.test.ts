import { describe, expect, it } from 'vitest';
import type { DetectedNoteEvent } from '../model/recognition';
import { humSpeeds } from './humSpeed';

/** Quarter notes and pairs of eighths, with a held note at the end of each line. */
const BEATS = [1, 1, 0.5, 0.5, 1, 1, 1, 0.5, 0.5, 2, 1, 1, 0.5, 0.5, 1, 1, 1, 3];
/** How far off each note is, in seconds: a voice is never exact. */
const LATE = [0, 0.02, -0.03, 0.01, -0.01, 0.03, 0, -0.02, 0.02, 0.01, -0.03, 0, 0.02, -0.01, 0.03, -0.02, 0, 0.01];

function hummed(bpm: number, beats = BEATS, startSeconds = 0.4): DetectedNoteEvent[] {
  let beat = 0;
  return beats.map((length, index) => {
    const event = { id: `n${index}`, pitch: 60, startSeconds: startSeconds + beat * 60 / bpm + LATE[index % LATE.length], durationSeconds: length * 50 / bpm, velocity: 0.8, confidence: 0.9 };
    beat += length;
    return event;
  });
}
const step = (event: DetectedNoteEvent, speed: { bpm: number; startSeconds: number }) => Math.round((event.startSeconds - speed.startSeconds) / (15 / speed.bpm)) + 0;
const steps = (beats: number[]) => beats.map((_, index) => beats.slice(0, index).reduce((sum, length) => sum + length * 4, 0));

describe('the speed of a hum', () => {
  it('is found when it is not the project\'s, with every note on the grid', () => {
    for (const bpm of [72, 78, 88, 97, 112, 126, 140]) {
      const events = hummed(bpm);
      const [own] = humSpeeds(events, 100);
      expect(Math.abs(own.bpm / bpm - 1)).toBeLessThan(0.01);
      expect(events.map((event) => step(event, own))).toEqual(steps(BEATS));
    }
  });

  it('can also be counted twice as fast or slow', () => {
    const [slow, double] = humSpeeds(hummed(78), 100);
    expect(double.bpm).toBeCloseTo(slow.bpm * 2);
    const [fast, half] = humSpeeds(hummed(126), 100);
    expect(half.bpm).toBeCloseTo(fast.bpm / 2);
    expect(half.bpm).toBeGreaterThanOrEqual(40);
    expect(double.bpm).toBeLessThanOrEqual(200);
  });

  it('starts the bar before a note that comes between beats', () => {
    const [own] = humSpeeds(hummed(80, [0.5, ...BEATS]), 100);
    expect(step(hummed(80, [0.5, ...BEATS])[0], own)).toBe(2);
  });

  it('is the project\'s when the hum kept to it, wherever it started', () => {
    for (const bpm of [70, 100, 133]) for (const start of [0.1, 0.33, 0.52]) expect(humSpeeds(hummed(bpm, BEATS, start), bpm)).toEqual([]);
  });

  it('needs a few notes, not counting slides', () => {
    expect(humSpeeds(hummed(78, [1, 1, 1, 1]), 100)).toEqual([]);
    const slides = hummed(78, [1, 1, 1, 1]).flatMap((event) => [event, { ...event, id: `${event.id}s`, startSeconds: event.startSeconds + 0.4, durationSeconds: 0.08 }]);
    expect(humSpeeds(slides, 100)).toEqual([]);
    expect(humSpeeds([], 100)).toEqual([]);
  });
});
