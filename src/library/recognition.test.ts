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
