import { describe, expect, it } from 'vitest';
import { renderProject } from '../audio/render';
import { instrumentNeeds } from '../audio/sampler/instrumentStore';
import { diskStore } from '../audio/sampler/testing';
import { recognizePitch } from '../library/pitchRecognition';
import { localRecognitionAdapter } from '../library/recognitionAdapter';
import { captureLabel, captureTake, placeTake, takePreview, voiceNotes, type CaptureChoice } from './captureTake';
import { addChannel, createProject, MAX_CHANNELS, setLoopBars, totalSteps, updateChannel, type Project } from './project';
import { addPersonalInstrument, personalAudio, personalManifest } from './personalInstrument';
import { shiftTakeStart } from './takeStart';
import type { DetectedNoteEvent, PercussionEvent, RecognitionResult } from './recognition';

const STEP = 0.15; // one sixteenth at 100 BPM
const project = (): Project => ({ ...setLoopBars(createProject('Test'), 4), bpm: 100 });

function hum(notes: [step: number, pitch: number, steps: number][]): RecognitionResult {
  const events: DetectedNoteEvent[] = notes.map(([step, pitch, steps], index) => ({
    id: `n${index}`, pitch, startSeconds: step * STEP, durationSeconds: steps * STEP, velocity: 0.8, confidence: 0.9,
  }));
  return { mode: 'melody', modelId: 'test', modelVersion: '1', events, tempoAlternatives: [] };
}
function beatbox(hits: [step: number, type: PercussionEvent['type']][]): RecognitionResult {
  const events: PercussionEvent[] = hits.map(([step, type], index) => ({ id: `h${index}`, type, startSeconds: step * STEP, velocity: 0.8, confidence: 0.9 }));
  return { mode: 'beat', modelId: 'test', modelVersion: '1', events, tempoAlternatives: [] };
}
const melody: CaptureChoice = { kind: 'melody', mode: 'cleaned', soundId: 'nylon-guitar' };
const notesOf = (p: Project | undefined, index = 0) => p!.channels.at(index)!.notes.map((note) => [note.step, note.pitch, note.durationSteps]);

describe('a recording after humming', () => {
  const tune = hum([[0, 60, 4], [4, 62, 4], [8, 64, 8], [16, 67, 4]]);

  it('is heard exactly as it will be added', () => {
    const p = project();
    const take = captureTake(p, 'recording', tune, 0, melody)!;
    const preview = takePreview(p, take, melody)!;
    const added = placeTake(p, take, melody)!;
    expect(preview.channels).toHaveLength(1);
    expect(preview.channels[0].soundId).toBe('nylon-guitar');
    expect(preview.loopBars).toBe(2); // its own length, not the project's four bars
    expect(added.channels).toHaveLength(p.channels.length + 1);
    expect(notesOf(preview)).toEqual([[0, 60, 4], [4, 62, 4], [8, 64, 8], [16, 67, 4]]);
    expect(notesOf(added, -1)).toEqual(notesOf(preview));
    expect(added.channels.at(-1)!.name).toBe('Melody 1');
    expect(captureLabel(added, 'melody')).toBe('Melody 2');
  });

  it('plays alone on the sound of the track it goes into, leaving that track as it was', () => {
    let p = addChannel(project(), 'Bass', 'electric-bass');
    const into = p.channels.at(-1)!.id;
    p = updateChannel(p, into, { mute: true, notes: [{ id: 'own', step: 2, pitch: 40, durationSteps: 2 }] });
    const choice: CaptureChoice = { kind: 'bass', mode: 'tight', into };
    const take = captureTake(p, 'recording', { ...tune, mode: 'bass' }, 0, choice)!;
    const preview = takePreview(p, take, choice)!;
    expect(preview.channels.map((channel) => [channel.id, channel.soundId, channel.mute, channel.notes.length])).toEqual([[into, 'electric-bass', false, 4]]);
    expect(placeTake(p, take, choice)!.channels.at(-1)!.notes).toHaveLength(5);
  });

  it('keeps to the bar it was recorded over', () => {
    const p = project();
    const choice = { ...melody, bar: 2 };
    const take = captureTake(p, 'recording', tune, 0, choice)!;
    expect(notesOf(placeTake(p, take, choice), -1).map(([step]) => step)).toEqual([32, 36, 40]);
    const preview = takePreview(p, take, choice)!;
    expect(totalSteps(preview)).toBe(16);
    expect(notesOf(preview).map(([step]) => step)).toEqual([0, 4, 8]);
  });

  describe('at its own speed', () => {
    // The same tune at 75 BPM, half a second into the recording: a sixteenth is 0.2 s.
    const slow = hum([[0, 60, 4], [4, 62, 4], [8, 64, 8], [16, 67, 4]].map(([step, pitch, steps]) => [(0.5 + step * 0.2) / STEP, pitch, steps * 0.2 / STEP]));
    const own: CaptureChoice = { ...melody, speed: { bpm: 75.2, startSeconds: 0.5 } };

    it('sets the speed of an empty project', () => {
      const p = project();
      const take = captureTake(p, 'recording', slow, 0.3, own)!;
      const added = placeTake(p, take, own)!;
      expect(added.bpm).toBe(75);
      expect(notesOf(added, -1)).toEqual([[0, 60, 4], [4, 62, 4], [8, 64, 8], [16, 67, 4]]);
      expect(takePreview(p, take, own)!.bpm).toBe(75);
      expect(notesOf(takePreview(p, take, own))).toEqual(notesOf(added, -1));
      expect(added.channels.at(-1)!.original!.offsetSec).toBeCloseTo(-0.5); // the recording starts with the notes
    });

    it('keeps to the speed of the tracks that are there', () => {
      const p = placeTake(project(), captureTake(project(), 'first', tune, 0, melody)!, melody)!;
      const take = captureTake(p, 'recording', slow, 0.3, own)!;
      expect(takePreview(p, take, own)!.bpm).toBe(100);
      const added = placeTake(p, take, own)!;
      expect(added.bpm).toBe(100);
      expect(notesOf(added, -1)).toEqual([[0, 60, 4], [4, 62, 4], [8, 64, 8], [16, 67, 4]]);
      // Moving it later still reads it at the speed it was hummed at.
      const moved = shiftTakeStart(added, added.recognitionTakes.at(-1)!.id, 2);
      expect(notesOf(moved, -1).map(([step]) => step)).toEqual([2, 6, 10, 18]);
    });
  });

  it('plays a beatbox on the chosen kit', () => {
    const p = project();
    const choice: CaptureChoice = { kind: 'beat', mode: 'tight', kitId: '808-kit' };
    const take = captureTake(p, 'recording', beatbox([[0, 'kick'], [4, 'snare'], [8, 'kick'], [12, 'snare']]), 0, choice)!;
    const kit = placeTake(p, take, choice)!.channels.at(-1)!;
    expect(kit.kitId).toBe('808-kit');
    expect(kit.lanes!.filter((lane) => lane.steps.some(Boolean)).map((lane) => [lane.id, lane.soundId])).toEqual([['kick', 'kick-6'], ['snare', 'snare-4']]);
    expect(takePreview(p, take, choice)!.channels[0].lanes!.map((lane) => lane.steps.filter(Boolean).length).reduce((a, b) => a + b)).toBe(4);
  });

  it('has nothing to place when no notes were found, and says when there is no room', () => {
    let p = project();
    expect(captureTake(p, 'recording', hum([]), 0, melody)).toBeUndefined();
    while (p.channels.length < MAX_CHANNELS) p = addChannel(p, 'Kick', 'kick-1');
    const take = captureTake(p, 'recording', tune, 0, melody)!;
    expect(placeTake(p, take, melody)).toBeUndefined();
    expect(takePreview(p, take, melody)!.channels).toHaveLength(1); // it can still be heard
  });
});

describe('My voice', () => {
  const sampleRate = 22050;
  /** Sung-like tones with a short breath between them. */
  const sing = (tones: [midi: number, seconds: number][]) => Float32Array.from(tones.flatMap(([midi, seconds]) => {
    const f = 440 * 2 ** ((midi - 69) / 12);
    return Array.from({ length: Math.round((seconds + 0.05) * sampleRate) }, (_, i) => {
      const t = i / sampleRate;
      return t < seconds ? 0.5 * Math.min(1, t / 0.02) * Math.min(1, (seconds - t) / 0.04) * (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t)) : 0;
    });
  }));
  const pitches = async (samples: Float32Array, rate = sampleRate) =>
    (await localRecognitionAdapter.recognize(samples, rate, 'melody')).events.map((event) => 'pitch' in event && Math.round(event.pitch));

  it('is a key for each hummed pitch, cut from the longest note at it', async () => {
    const samples = sing([[60, 0.4], [64, 0.5], [60, 0.7]]);
    const keys = voiceNotes({ samples, sampleRate }, await localRecognitionAdapter.recognize(samples, sampleRate, 'melody'));
    expect(keys.map((key) => key.rootMidi)).toEqual([60, 64]);
    expect(keys[0].samples.length / sampleRate).toBeGreaterThan(0.5); // the longer C, not the first
    for (const key of keys) {
      expect([Math.abs(key.samples[0]), Math.abs(key.samples.at(-1)!)]).toEqual([0, 0]); // no click at either end
      expect(await pitches(key.samples)).toEqual([key.rootMidi]);
    }
  });

  it('sings the tune that was hummed', async () => {
    const samples = sing([60, 62, 64, 67, 64, 62, 60].map((midi) => [midi, 0.55]));
    const result = await localRecognitionAdapter.recognize(samples, sampleRate, 'melody');
    const keys = voiceNotes({ samples, sampleRate }, result);
    const { project: own, sound } = addPersonalInstrument({ ...project(), channels: [] }, 'My voice', keys.map((key) => ({ sampleId: `${key.rootMidi}`, rootMidi: key.rootMidi })));
    const choice = { ...melody, soundId: sound!.id };
    const preview = takePreview(own, captureTake(own, 'recording', result, 0, choice)!, choice)!;
    const instrument = own.personalInstruments![0];
    const store = diskStore();
    store.register(personalManifest(instrument), personalAudio(instrument, new Map(keys.map((key) => [`${key.rootMidi}`, { samples: key.samples, sampleRate }]))));
    await store.prepare(instrumentNeeds(preview));
    const audio = store.exportAudio(instrumentNeeds(preview).keys());
    const heard = renderProject(preview, 44100, new Map(), {
      manifests: new Map(audio.manifests.map((manifest) => [manifest.id, manifest])), regions: new Map(audio.regions.map((region) => [region.key, region])),
    });
    expect(await pitches(heard.left, 44100)).toEqual([60, 62, 64, 67, 64, 62, 60]);
  });

  it('is in tune with the other tracks when the hum was not', async () => {
    const samples = sing([[60.4, 0.5], [64.4, 0.5], [67.4, 0.5], [64.4, 0.5], [60.4, 0.5]]);
    const keys = voiceNotes({ samples, sampleRate }, await localRecognitionAdapter.recognize(samples, sampleRate, 'melody'));
    expect(keys.map((key) => key.rootMidi)).toEqual([60, 64, 67]);
    for (const key of keys) {
      const [note] = recognizePitch(key.samples, key.sampleRate);
      expect(Math.abs(note.rawPitch! - key.rootMidi)).toBeLessThan(0.12);
    }
  });

  it('leaves out the slides between notes', () => {
    const slide = hum([[0, 60, 4], [4, 62, 4]]);
    slide.events.push({ id: 's', pitch: 61, startSeconds: 0.55, durationSeconds: 0.06, velocity: 0.5, confidence: 0.6 });
    expect(voiceNotes({ samples: new Float32Array(48000).fill(0.1), sampleRate: 40000 }, slide).map((key) => key.rootMidi)).toEqual([60, 62]);
  });
});
