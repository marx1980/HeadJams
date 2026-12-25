import { describe, expect, it } from 'vitest';
import { detectOnsets } from './beatboxRecognition';
import { applyPerformanceMode, PERFORMANCE_MODES } from '../model/performanceModes';
import { createRecognitionTake } from '../model/recognitionProject';
import { localRecognitionAdapter } from './recognitionAdapter';
import { recognizePitch } from './pitchRecognition';
import { noteEventToSteps, quantiseRecognitionEvents } from './quantisation';
import { detectTempo } from './tempoDetection';

function tone(
  frequency: number, seconds: number, sampleRate = 11025, startSeconds = 0, amplitude = 0.35,
): Float32Array {
  const samples = new Float32Array(Math.round(seconds * sampleRate));
  const start = Math.round(startSeconds * sampleRate);
  for (let index = start; index < samples.length; index++) {
    samples[index] = amplitude * Math.sin(2 * Math.PI * frequency * (index - start) / sampleRate);
  }
  return samples;
}

/** A hum with a short breath between notes; pitches need not sit on a key. */
function hum(pitches: readonly number[], seconds = 0.45, sampleRate = 11025): Float32Array {
  return Float32Array.from(pitches.flatMap((pitch) => {
    const frequency = 440 * 2 ** ((pitch - 69) / 12);
    return Array.from({ length: Math.round((seconds + 0.1) * sampleRate) }, (_, index) => {
      const time = index / sampleRate;
      return time < seconds ? 0.4 * Math.min(1, time / 0.02, (seconds - time) / 0.04) * Math.sin(2 * Math.PI * frequency * time) : 0;
    });
  }));
}

describe('tuning to the singer', () => {
  const tune = [60, 62, 64, 67, 64, 62, 60];
  /** Nobody holds a pitch exactly: a few hundredths of a semitone to either side. */
  const wobble = [0.06, -0.12, 0.1, -0.05, 0.14, -0.1, 0.02];
  const sung = (offset: number) => hum(tune.map((pitch, index) => pitch + offset + wobble[index]));
  const heard = async (samples: Float32Array) => {
    const result = await localRecognitionAdapter.recognize(samples, 11025, 'melody');
    return { result, notes: result.events.filter((event) => 'pitch' in event) };
  };

  it('keeps the tune of a hum that sits between two keys', async () => {
    for (const offset of [-0.42, -0.2, 0, 0.2, 0.42]) {
      const { result, notes } = await heard(sung(offset));
      expect(notes.map((note) => note.pitch)).toEqual(tune);
      expect(Math.abs(result.tuning! - offset)).toBeLessThan(0.12);
      for (const mode of PERFORMANCE_MODES) {
        const take = applyPerformanceMode(createRecognitionTake('s', result, { enabled: true, strength: 0.5, subdivision: 'sixteenth' }, 100, 16), mode.id, 100, 16, 0, 'major');
        expect(take.quantisedEvents.map((event) => 'pitch' in event && event.pitch)).toEqual(tune);
      }
    }
    // Exactly halfway it may land on either key, but on the same one all the way.
    const halfway = (await heard(sung(0.5))).notes.map((note) => note.pitch);
    expect(new Set(halfway.map((pitch, index) => pitch - tune[index])).size).toBe(1);
  });

  it('does not bend the notes back to where they were sung', async () => {
    // An instrument plays these points: only where a note starts or ends, not all along it.
    const { notes } = await heard(sung(0.42));
    const during = notes.flatMap((note) => (note.pitchBend ?? []).filter(({ time }) => time > 0.1 && time < note.durationSeconds - 0.1));
    expect(during).toEqual([]);
  });

  it('is not moved by a few unsure notes, and finds the note of a single sound at concert pitch', async () => {
    expect((await heard(hum([60.3, 64.35]))).notes.map((note) => note.pitch)).toEqual([60, 64]);
    expect((await heard(hum([60, 64.4, 66.7]))).notes.map((note) => note.pitch)).toEqual([60, 64, 67]);
    expect(recognizePitch(hum([64.4]), 11025).map((note) => [note.pitch, Math.round(note.rawPitch! * 10) / 10])).toEqual([[64, 64.4]]);
  });
});

describe('repeated notes', () => {
  const RATE = 11025;
  /** Notes of `seconds` each with `gap` seconds between them, where the voice falls to `floor` of its level. */
  const sing = (pitches: readonly number[], { seconds = 0.45, gap = 0.03, floor = 0, tremble = 0.1, fade = 0.025 } = {}) => {
    let phase = 0;
    return Float32Array.from(pitches.flatMap((pitch) => Array.from({ length: Math.round((seconds + gap) * RATE) }, (_, index) => {
      const time = index / RATE;
      const level = Math.max(floor, Math.min(1, time / fade, (seconds - time) / fade)) * (1 + tremble * Math.sin(2 * Math.PI * 5.8 * time));
      phase += 2 * Math.PI * 440 * 2 ** ((pitch + 0.15 * Math.sin(2 * Math.PI * 5.5 * time) - 69) / 12) / RATE;
      return 0.3 * level * (Math.sin(phase) + 0.4 * Math.sin(2 * phase) + 0.2 * Math.sin(3 * phase));
    })));
  };
  const heard = async (samples: Float32Array) => (await localRecognitionAdapter.recognize(samples, RATE, 'melody')).events
    .filter((event) => 'pitch' in event);
  const TUNE = [60, 60, 67, 67, 69, 69, 67];

  it('keeps equal notes apart, however short the gap, and starts them where they are sung', async () => {
    for (const low of [-14, 0, 7]) {
      for (const gap of [0, 0.02, 0.05, 0.1]) {
        const tune = TUNE.map((pitch) => pitch + low);
        const take = createRecognitionTake('s', await localRecognitionAdapter.recognize(sing(tune, { gap }), RATE, 'melody'),
          { enabled: true, strength: 0.5, subdivision: 'sixteenth' }, 100, 16);
        const notes = applyPerformanceMode(take, 'cleaned', 100, 16, 0, 'major').quantisedEvents.filter((event) => 'pitch' in event);
        expect(notes.map((note) => note.pitch)).toEqual(tune);
        const starts = take.originalEvents.filter((event) => 'pitch' in event && event.durationSeconds > 0.2).map((event) => event.startSeconds);
        starts.forEach((start, index) => expect(Math.abs(start - index * (0.45 + gap))).toBeLessThan(0.05));
      }
    }
  });

  it('hears a new syllable when the voice never quite stops', async () => {
    expect((await heard(sing([64, 64, 64, 64], { gap: 0.04, floor: 0.25 }))).map((note) => note.pitch)).toEqual([64, 64, 64, 64]);
  });

  it('leaves a held note whole while it trembles or swells', async () => {
    expect(await heard(sing([62], { seconds: 3, tremble: 0.35 }))).toHaveLength(1);
    const swell = sing([62], { seconds: 3, tremble: 0 }).map((value, index) => value * (0.6 + 0.4 * Math.cos(2 * Math.PI * index / RATE / 1.5)));
    expect(await heard(swell)).toHaveLength(1);
  });
});

describe('slides, octaves and fast notes', () => {
  const RATE = 11025;
  interface Voice { slide?: number; scoop?: number; vibrato?: number; gap?: number; harmonics?: readonly number[] }
  /** Joined notes of `seconds` each. `slide`: seconds from one to the next. `scoop`: semitones below, at the start and end of each. */
  const sing = (pitches: readonly number[], seconds: number, { slide = 0.04, scoop = 0, vibrato = 0.1, gap = 0, harmonics = [1, 0.4, 0.2] }: Voice = {}) => {
    let phase = 0;
    let at = 0;
    return Float32Array.from(pitches.flatMap((pitch, note) => Array.from({ length: Math.round(seconds * RATE) }, (_, index) => {
      const time = index / RATE;
      const left = seconds - gap - time;
      const before = gap || !note ? pitch : pitches[note - 1];
      const edge = Math.max(0, 1 - Math.min(time, Math.max(0, left)) / 0.15);
      const sung = (time < slide ? before + (pitch - before) * time / slide : pitch) - scoop * edge + vibrato * Math.sin(2 * Math.PI * 5.5 * at++ / RATE);
      phase += 2 * Math.PI * 440 * 2 ** ((sung - 69) / 12) / RATE;
      const level = gap ? Math.max(0, Math.min(1, time / 0.02, left / 0.02)) : 1;
      return 0.3 * level * harmonics.reduce((sum, size, harmonic) => sum + size * Math.sin((harmonic + 1) * phase + harmonic), 0);
    })));
  };
  const pitches = async (samples: Float32Array) => (await localRecognitionAdapter.recognize(samples, RATE, 'melody')).events
    .flatMap((event) => 'pitch' in event ? [event.pitch] : []);
  const TUNE = [60, 64, 67, 65, 62, 72, 60];

  it('makes no notes of a slide from one note to the next, or into and out of one', async () => {
    for (const low of [-12, 0, 5]) {
      const tune = TUNE.map((pitch) => pitch + low);
      for (const slide of [0.1, 0.2]) expect(await pitches(sing(tune, 0.5, { slide }))).toEqual(tune);
      expect(await pitches(sing(tune, 0.6, { scoop: 3, gap: 0.08 }))).toEqual(tune);
    }
  });

  it('hears a strong vibrato as one note', async () => {
    for (const vibrato of [0.3, 0.6, 0.9]) expect(await pitches(sing(TUNE, 0.6, { vibrato }))).toEqual(TUNE);
  });

  it('stays in the octave when an overtone is louder than the voice itself', async () => {
    for (const harmonics of [[0.3, 1, 0.3], [0.35, 0.3, 1], [0.3, 0.8, 0.8]]) {
      expect(await pitches(sing(TUNE, 0.4, { harmonics }))).toEqual(TUNE);
    }
  });

  it('keeps fast notes, also between their neighbours', async () => {
    const run = [60, 60, 62, 64, 65, 67, 69, 67, 65, 64, 62, 60, 60];
    const heard = await localRecognitionAdapter.recognize(sing(run, 0.16), RATE, 'melody');
    const take = applyPerformanceMode(createRecognitionTake('s', heard, { enabled: true, strength: 0.5, subdivision: 'sixteenth' }, 94, 16), 'cleaned', 94, 16, 0, 'major');
    expect(take.quantisedEvents.map((event) => 'pitch' in event && event.pitch)).toEqual([60, 62, 64, 65, 67, 69, 67, 65, 64, 62, 60]);
    expect(await pitches(sing([64, 63, 64, 63, 64, 59, 62, 60, 57], 0.22))).toEqual([64, 63, 64, 63, 64, 59, 62, 60, 57]);
  });
});

describe('local recognition', () => {
  it('segments a monophonic melody and tracks low bass pitches', () => {
    const melody = tone(440, 0.7, 11025, 0.1);
    const note = recognizePitch(melody, 11025, 'melody')[0];
    expect(note?.pitch).toBe(69);
    expect(note?.startSeconds).toBeGreaterThanOrEqual(0.05);
    expect(note?.durationSeconds).toBeGreaterThan(0.4);
    expect(note?.confidence).toBeGreaterThan(0.5);

    const bass = recognizePitch(tone(110, 0.7), 11025, 'bass')[0];
    expect(bass?.pitch).toBe(45);
  });

  it('does not delay a quiet note because the previous note was louder', () => {
    const sampleRate = 11025;
    const samples = new Float32Array(sampleRate);
    for (const [frequency, start, end, amplitude] of [[440, 0.1, 0.4, 0.35], [523.25, 0.65, 0.95, 0.015]]) {
      for (let index = Math.round(start * sampleRate); index < Math.round(end * sampleRate); index++) {
        samples[index] = amplitude * Math.sin(2 * Math.PI * frequency * (index - Math.round(start * sampleRate)) / sampleRate);
      }
    }
    const quietNote = recognizePitch(samples, sampleRate).find((event) => event.pitch === 72);
    expect(quietNote).toBeDefined();
    expect(quietNote!.startSeconds).toBeGreaterThan(0.6);
    expect(quietNote!.startSeconds).toBeLessThan(0.75);
  });

  it('detects percussion attacks, estimates tempo and leaves empty audio empty', () => {
    const sampleRate = 11025;
    const samples = new Float32Array(sampleRate * 2);
    for (const second of [0.1, 0.6, 1.1, 1.6]) {
      const start = Math.round(second * sampleRate);
      for (let offset = 0; offset < 500; offset++) {
        samples[start + offset] = 0.7 * Math.sin(2 * Math.PI * 120 * offset / sampleRate)
          * (1 - offset / 500);
      }
    }
    const events = detectOnsets(samples, sampleRate);
    expect(events.length).toBeGreaterThanOrEqual(3);
    expect(events[0].startSeconds).toBeCloseTo(0.1, 1);
    expect(detectOnsets(new Float32Array(500), sampleRate)).toEqual([]);
    expect(detectTempo(samples, sampleRate, events).bpm).toBe(120);
  });

  it('quantises timing by adjustable strength and converts note duration to project steps', () => {
    const events = [{
      id: 'note-1', pitch: 60, startSeconds: 0.14, durationSeconds: 0.48,
      velocity: 0.8, confidence: 0.6,
    }];
    const light = quantiseRecognitionEvents(events, 120, 16, 'sixteenth', 0.25);
    const strong = quantiseRecognitionEvents(events, 120, 16, 'sixteenth', 1);
    expect(light[0].startSeconds).toBeGreaterThan(0);
    expect(strong[0].startSeconds).toBeCloseTo(0.125);
    expect(strong[0].confidence).toBe(0.6);
    expect(noteEventToSteps(strong[0], 120, 16)).toEqual({ step: 1, durationSteps: 4 });
  });

  it('uses a replaceable local adapter and supports cancellation', async () => {
    const result = await localRecognitionAdapter.recognize(tone(440, 0.5), 11025, 'melody');
    expect(result.modelId).toBe('local-yin-pitch-tracker');
    expect(result.events).toHaveLength(1);

    const controller = new AbortController();
    controller.abort();
    await expect(localRecognitionAdapter.recognize(tone(440, 0.5), 11025, 'melody', {
      signal: controller.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });
  });
});
