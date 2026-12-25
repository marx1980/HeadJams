import { resampleSample } from './sampleStorage';
import type { DetectedNoteEvent, RecognitionMode } from '../model/recognition';

interface PitchFrame {
  time: number;
  startSeconds: number;
  pitch: number;
  confidence: number;
  rms: number;
}

export const ANALYSIS_RATE = 11025;
export const FRAME_SIZE = 1024;
const HOP_SIZE = 256;
/** What a voice reaches when it hums a melody, and when it hums a bass. */
export const PITCH_RANGE: Record<'melody' | 'bass', { min: number; max: number }> = {
  melody: { min: 70, max: 1200 },
  bass: { min: 32, max: 420 },
};
/** Quieter than this is silence, less sure than this is not a pitch. */
export const HEARD_RMS = 0.004;
export const PITCH_CONFIDENCE = 0.35;

export interface HeardNotes {
  events: DetectedNoteEvent[];
  /** Semitones the whole hum sat above (or below) concert pitch; the notes are measured from there. */
  tuning: number;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export function detectFramePitch(
  frame: Float32Array,
  sampleRate: number,
  minFrequency: number,
  maxFrequency: number,
): { pitch: number; confidence: number; rms: number } | undefined {
  let energy = 0;
  for (const sample of frame) energy += sample * sample;
  const rms = Math.sqrt(energy / frame.length);
  if (rms < HEARD_RMS) return undefined;

  const minLag = Math.max(2, Math.floor(sampleRate / maxFrequency));
  const maxLag = Math.min(Math.floor(sampleRate / minFrequency), Math.floor(frame.length / 2));
  const difference = new Float64Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0;
    for (let index = 0; index < frame.length - lag; index++) {
      const delta = frame[index] - frame[index + lag];
      sum += delta * delta;
    }
    difference[lag] = sum;
  }

  let running = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    running += difference[lag];
    difference[lag] = running > 0 ? difference[lag] * lag / running : 1;
  }
  let selected = 0;
  let selectedScore = Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (difference[lag] < 0.18) {
      while (lag < maxLag && difference[lag + 1] < difference[lag]) lag++;
      selected = lag;
      selectedScore = difference[lag];
      break;
    }
    if (difference[lag] < selectedScore) {
      selected = lag;
      selectedScore = difference[lag];
    }
  }
  if (!selected || selectedScore > 0.45) return undefined;

  const left = difference[Math.max(minLag, selected - 1)];
  const center = difference[selected];
  const right = difference[Math.min(maxLag, selected + 1)];
  const denominator = left - 2 * center + right;
  const offset = Math.abs(denominator) > 1e-8 ? 0.5 * (left - right) / denominator : 0;
  const period = selected + Math.max(-0.5, Math.min(0.5, offset));
  const frequency = sampleRate / period;
  const midiPitch = 69 + 12 * Math.log2(frequency / 440);
  return Number.isFinite(midiPitch)
    ? { pitch: midiPitch, confidence: Math.max(0, Math.min(1, 1 - selectedScore)), rms }
    : undefined;
}

/** Every other frame's pitch offset (semitones from the note's median) and level (relative to the median level). */
function sungContour(group: PitchFrame[], startSeconds: number): { pitch: { time: number; value: number }[]; level: { time: number; value: number }[] } {
  const center = median(group.map((frame) => frame.pitch));
  const level = Math.max(1e-6, median(group.map((frame) => frame.rms)));
  const round = (value: number) => Math.round(value * 1000) / 1000;
  const picked = group.filter((_, index) => index % 2 === 0);
  return {
    pitch: picked.map((frame) => ({ time: round(Math.max(0, frame.time - startSeconds)), value: round(frame.pitch - center) })),
    level: picked.map((frame) => ({ time: round(Math.max(0, frame.time - startSeconds)), value: round(frame.rms / level) })),
  };
}

interface HeardNote {
  frames: PitchFrame[];
  pitch: number;
  startSeconds: number;
  durationSeconds: number;
}

/**
 * The same pitch hummed twice shows only in the level: it falls between the two and comes back. A pitch frame is
 * longer than most of these gaps, so the level is measured over one or two waves of the voice instead.
 */
const START = {
  /** How far the level falls, against the loudest on either side. A trembling voice stays above it. */
  dip: 0.35,
  /** A new note is at its level within this; a swell takes longer. */
  attackSeconds: 0.2,
  /** Less than this belongs to the note before or after. */
  leastSeconds: 0.08,
  windowSeconds: 0.01,
  hopSeconds: 0.003,
};

interface Span { start: number; end: number }

/** A stretch of voice without silence, cut where the voice starts anew. */
function voiceStarts(analysis: Float32Array, rate: number, frames: readonly PitchFrame[], whole: Span): Span[] {
  const hop = Math.max(1, Math.round(START.hopSeconds * rate));
  const seconds = (index: number) => whole.start + index * hop / rate;
  const levels: number[] = [];
  for (let index = 0, near = 0; seconds(index) < whole.end; index++) {
    while (near + 1 < frames.length && frames[near + 1].time <= seconds(index)) near++;
    const wave = rate / (440 * 2 ** ((frames[near].pitch - 69) / 12));
    const size = Math.round(wave * Math.ceil(START.windowSeconds * rate / wave));
    const from = Math.max(0, Math.round(seconds(index) * rate - size / 2));
    const to = Math.min(analysis.length, from + size);
    let energy = 0;
    for (let at = from; at < to; at++) energy += analysis[at] * analysis[at];
    levels.push(Math.sqrt(energy / Math.max(1, to - from)));
  }

  const attack = Math.round(START.attackSeconds * rate / hop);
  const spans: Span[] = [];
  let start = whole.start;
  let peak = 0;
  for (let index = 0; index < levels.length; index++) {
    peak = Math.max(peak, levels[index]);
    if (levels[index] >= peak * START.dip) continue;
    let low = index;
    let back = index;
    while (back < levels.length && back - low <= attack && levels[back] * START.dip <= levels[low]) {
      if (levels[back] < levels[low]) low = back;
      back++;
    }
    if (back === levels.length) break;
    if (back - low > attack) continue;
    const next = Math.max(...levels.slice(back, low + attack + 1));
    const quiet = Math.min(peak, next) * START.dip;
    let [first, last] = [low, low];
    while (first > 0 && levels[first - 1] < quiet) first--;
    while (levels[last + 1] < quiet) last++;
    spans.push({ start, end: seconds(first) });
    start = seconds(last);
    peak = next;
    index = back;
  }
  spans.push({ start, end: whole.end });
  const notes = spans.filter((span) => span.end - span.start >= START.leastSeconds);
  return notes.length ? notes : [whole];
}

/** Shorter than this is mostly a slide, longer than this says no more about the tuning. */
const TUNING_SECONDS = { least: 0.15, full: 0.4 };
/** How many notes' worth of evidence it takes to move a hum away from concert pitch: a few wobbly notes do not. */
const TUNING_PULL = 2;

/**
 * How far a hum sits from concert pitch, from -0.5 to 0.5 semitones. People sing in tune with themselves, not with
 * a piano: halfway between two keys, rounding each note on its own would send some up and some down.
 */
function singerTuning(notes: readonly Pick<HeardNote, 'pitch' | 'durationSeconds'>[]): number {
  let across = 0;
  let along = TUNING_PULL;
  for (const { pitch, durationSeconds } of notes) {
    if (durationSeconds < TUNING_SECONDS.least) continue;
    const weight = Math.min(1, durationSeconds / TUNING_SECONDS.full);
    across += weight * Math.sin(2 * Math.PI * pitch);
    along += weight * Math.cos(2 * Math.PI * pitch);
  }
  return Math.atan2(across, along) / (2 * Math.PI);
}

function makeEvents(
  frames: Array<PitchFrame | undefined>, analysis: Float32Array, analysisRate: number, peakRms: number, tune: boolean,
): HeardNotes {
  const notes: HeardNote[] = [];
  const add = (group: PitchFrame[], span: Span) => {
    if (!group.length) return;
    const startSeconds = Math.max(span.start, group[0].startSeconds);
    const durationSeconds = Math.min(span.end, endOf(group)) - startSeconds;
    if (durationSeconds >= 0.065) notes.push({ frames: group, pitch: median(group.map((frame) => frame.pitch)), startSeconds, durationSeconds });
  };
  const endOf = (group: PitchFrame[]) => group[group.length - 1].time + FRAME_SIZE / analysisRate / 2;
  let voiced: PitchFrame[] = [];
  const flush = () => {
    if (!voiced.length) return;
    for (const span of voiceStarts(analysis, analysisRate, voiced, { start: voiced[0].startSeconds, end: endOf(voiced) })) {
      let group: PitchFrame[] = [];
      for (const frame of voiced) {
        if (frame.time < span.start || frame.time >= span.end) continue;
        if (group.length && Math.abs(frame.pitch - median(group.map((item) => item.pitch))) > 0.8) { add(group, span); group = []; }
        group.push(frame);
      }
      add(group, span);
    }
    voiced = [];
  };
  for (const frame of frames) {
    if (frame) voiced.push(frame);
    else flush();
  }
  flush();

  const tuning = tune ? singerTuning(notes) : 0;
  const events = notes.map((note, index): DetectedNoteEvent => {
    const rawPitch = note.pitch - tuning;
    const pitch = Math.round(rawPitch);
    const pitchBend = note.frames
      .map((frame) => ({ time: Math.max(0, frame.time - note.startSeconds), value: frame.pitch - tuning - pitch }))
      .filter((point, at) => at % 3 === 0 && Math.abs(point.value) >= 0.2);
    return {
      id: `note-${index + 1}`,
      pitch: Math.max(0, Math.min(127, pitch)),
      rawPitch: Math.max(0, Math.min(127, rawPitch)),
      startSeconds: note.startSeconds,
      durationSeconds: note.durationSeconds,
      velocity: Math.max(0.05, Math.min(1, median(note.frames.map((frame) => frame.rms)) / Math.max(peakRms, 0.01))),
      confidence: median(note.frames.map((frame) => frame.confidence)),
      ...(pitchBend.length ? { pitchBend } : {}),
      ...(note.frames.length >= 4 ? { sung: sungContour(note.frames, note.startSeconds) } : {}),
    };
  });
  return { events, tuning };
}

function analyseFrames(
  analysis: Float32Array,
  analysisRate: number,
  mode: Extract<RecognitionMode, 'melody' | 'bass'>,
  rawFrames: Array<ReturnType<typeof detectFramePitch> | undefined>,
  tune: boolean,
): HeardNotes {
  const peakRms = Math.max(0, ...rawFrames.flatMap((frame) => frame ? [frame.rms] : []));
  const threshold = Math.max(HEARD_RMS, peakRms * 0.015);
  const frames = rawFrames.map((frame, index): PitchFrame | undefined => {
    if (!frame || frame.rms < threshold || frame.confidence < PITCH_CONFIDENCE) return undefined;
    const frameStart = index * HOP_SIZE;
    const onsetThreshold = Math.max(0.0001, Math.min(peakRms * 0.08, frame.rms * 0.2));
    let onsetSample = frameStart;
    const frameEnd = Math.min(analysis.length, frameStart + FRAME_SIZE);
    while (onsetSample < frameEnd && Math.abs(analysis[onsetSample]) < onsetThreshold) onsetSample++;
    if (onsetSample === frameEnd) onsetSample = frameStart;
    return {
      ...frame,
      time: (frameStart + FRAME_SIZE / 2) / analysisRate,
      startSeconds: onsetSample / analysisRate,
    };
  });
  return makeEvents(frames, analysis, analysisRate, peakRms, tune);
}

function prepareAnalysis(
  samples: Float32Array,
  sampleRate: number,
): { analysis: Float32Array; analysisRate: number } | undefined {
  if (sampleRate <= 0 || samples.length < 64 || !samples.some((value) => Number.isFinite(value) && value !== 0)) return undefined;
  const analysisRate = Math.min(ANALYSIS_RATE, sampleRate);
  const analysis = analysisRate === sampleRate ? samples : resampleSample(samples, sampleRate, analysisRate);
  return analysis.length < FRAME_SIZE ? undefined : { analysis, analysisRate };
}

/** The notes at concert pitch, for finding what note a sound is. A hum is heard with `recognizePitchAsync`. */
export function recognizePitch(
  samples: Float32Array,
  sampleRate: number,
  mode: Extract<RecognitionMode, 'melody' | 'bass'> = 'melody',
): DetectedNoteEvent[] {
  const prepared = prepareAnalysis(samples, sampleRate);
  if (!prepared) return [];
  const { analysis, analysisRate } = prepared;
  const { min, max } = PITCH_RANGE[mode];
  const count = Math.floor((analysis.length - FRAME_SIZE) / HOP_SIZE) + 1;
  const rawFrames: Array<ReturnType<typeof detectFramePitch> | undefined> = [];
  for (let index = 0; index < count; index++) {
    const start = index * HOP_SIZE;
    const frame = analysis.subarray(start, start + FRAME_SIZE);
    const detected = detectFramePitch(frame, analysisRate, min, max);
    rawFrames.push(detected);
  }
  return analyseFrames(analysis, analysisRate, mode, rawFrames, false).events;
}

/** The notes of a hum, tuned to whoever hummed it. */
export async function recognizePitchAsync(
  samples: Float32Array,
  sampleRate: number,
  mode: Extract<RecognitionMode, 'melody' | 'bass'>,
  signal?: AbortSignal,
  onProgress?: (progress: number) => void,
): Promise<HeardNotes> {
  const prepared = prepareAnalysis(samples, sampleRate);
  if (!prepared) return { events: [], tuning: 0 };
  const { analysis, analysisRate } = prepared;
  const { min, max } = PITCH_RANGE[mode];
  const count = Math.floor((analysis.length - FRAME_SIZE) / HOP_SIZE) + 1;
  const rawFrames: Array<ReturnType<typeof detectFramePitch> | undefined> = [];
  for (let index = 0; index < count; index++) {
    if (signal?.aborted) throw new DOMException('Recognition cancelled.', 'AbortError');
    const start = index * HOP_SIZE;
    rawFrames.push(detectFramePitch(analysis.subarray(start, start + FRAME_SIZE), analysisRate, min, max));
    if (index % 32 === 0) {
      onProgress?.(count ? index / count : 1);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  return analyseFrames(analysis, analysisRate, mode, rawFrames, true);
}
