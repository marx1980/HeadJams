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

/** What one frame could be: a voice also repeats after two of its waves, and nearly after a half or a third of one. */
interface HeardFrame {
  rms: number;
  /** `miss`: how badly the waves repeat at this pitch, 0 when they are the same. */
  pitches: { pitch: number; miss: number }[];
}

/** The part of a frame that is compared with itself: short, so that fast notes don't run into each other. */
const COMPARED = 512;
/** Waves that repeat worse than this have no pitch. */
const MOST_MISS = 0.45;

function framePitches(frame: Float32Array, sampleRate: number, minFrequency: number, maxFrequency: number): HeardFrame | undefined {
  let energy = 0;
  for (const sample of frame) energy += sample * sample;
  const rms = Math.sqrt(energy / frame.length);
  if (rms < HEARD_RMS) return undefined;

  const minLag = Math.max(2, Math.floor(sampleRate / maxFrequency));
  const maxLag = Math.min(Math.floor(sampleRate / minFrequency), Math.floor(frame.length / 2));
  const difference = new Float64Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    const size = Math.min(COMPARED, frame.length - lag);
    const from = (frame.length - lag - size) >> 1;
    let sum = 0;
    for (let index = from; index < from + size; index++) {
      const delta = frame[index] - frame[index + lag];
      sum += delta * delta;
    }
    difference[lag] = sum / size;
  }
  let running = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    running += difference[lag];
    difference[lag] = running > 0 ? difference[lag] * lag / running : 1;
  }

  const pitches: HeardFrame['pitches'] = [];
  for (let lag = minLag; lag <= maxLag; lag++) {
    const miss = difference[lag];
    const left = difference[Math.max(minLag, lag - 1)];
    const right = difference[Math.min(maxLag, lag + 1)];
    if (miss > MOST_MISS || miss > left || (miss >= right && lag < maxLag)) continue;
    pitches.push({ pitch: midiPitch(sampleRate / (lag + dipOffset(left, miss, right))), miss });
  }
  return { rms, pitches };
}

const midiPitch = (frequency: number) => 69 + 12 * Math.log2(frequency / 440);
const waveSamples = (pitch: number, rate: number) => rate / (440 * 2 ** ((pitch - 69) / 12));

/** Where between three neighbours the lowest point lies, from the middle one. */
function dipOffset(left: number, center: number, right: number): number {
  const bend = left - 2 * center + right;
  return Math.abs(bend) > 1e-8 ? Math.max(-0.5, Math.min(0.5, 0.5 * (left - right) / bend)) : 0;
}

const FOLLOW = {
  /** Two waves repeat as well as one does: of equals, the higher pitch is the voice (per octave). */
  higher: 0.05,
  /** What a jump costs per semitone, and at most: a frame alone doesn't make the voice leap an octave and back. */
  jump: 0.02,
  leap: 0.35,
};
const unlikely = ({ pitch, miss }: HeardFrame['pitches'][number]) => miss - FOLLOW.higher * pitch / 12;

type FramePitch = { pitch: number; confidence: number; rms: number };

/** The pitch of a single frame. */
export function detectFramePitch(
  frame: Float32Array,
  sampleRate: number,
  minFrequency: number,
  maxFrequency: number,
): FramePitch | undefined {
  const heard = framePitches(frame, sampleRate, minFrequency, maxFrequency);
  if (!heard?.pitches.length) return undefined;
  const best = heard.pitches.reduce((a, b) => unlikely(b) < unlikely(a) ? b : a);
  return { pitch: best.pitch, confidence: 1 - best.miss, rms: heard.rms };
}

/** The likeliest line through all frames, so one frame that sounds like another octave does not make a note. */
function followVoice(frames: readonly (HeardFrame | undefined)[]): (FramePitch | undefined)[] {
  const line: (FramePitch | undefined)[] = frames.map(() => undefined);
  const heard = frames.flatMap((frame, index) => frame?.pitches.length ? [{ ...frame, index }] : []);
  let costs: number[] = [];
  const cameFrom = heard.map(({ pitches, index }, at) => {
    const before = heard[at - 1];
    const from: number[] = [];
    costs = pitches.map((option) => {
      let least = before ? Infinity : 0;
      before?.pitches.forEach((other, which) => {
        const jump = Math.min(FOLLOW.leap, FOLLOW.jump * Math.abs(option.pitch - other.pitch) / (index - before.index));
        if (costs[which] + jump >= least) return;
        least = costs[which] + jump;
        from[pitches.indexOf(option)] = which;
      });
      return least + unlikely(option);
    });
    return from;
  });
  let which = costs.indexOf(Math.min(...costs));
  for (let at = heard.length - 1; at >= 0; at--) {
    const { pitch, miss } = heard[at].pitches[which];
    line[heard[at].index] = { pitch, confidence: 1 - miss, rms: heard[at].rms };
    which = cameFrom[at][which];
  }
  return line;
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

/** The pitch from moment to moment, over two waves: a frame is as long as a fast note and blurs it into a slide. */
const FINE = {
  hopSeconds: 0.006,
  waves: 2,
  leastSeconds: 0.012,
  /** How far from the frames' pitch it looks, in semitones. */
  reach: 1.5,
  /** Waves that differ more than this say nothing. */
  mostMiss: 0.15,
};

interface Moment {
  time: number;
  pitch: number;
  /** 0 when the pitch is only the frame's. */
  weight: number;
}

function finePitch(analysis: Float32Array, rate: number, at: number, near: readonly number[]): number | undefined {
  let found: number | undefined;
  let least = FINE.mostMiss;
  for (const pitch of near) {
    const wave = waveSamples(pitch, rate);
    const size = Math.round(Math.max(FINE.waves * wave, FINE.leastSeconds * rate));
    const low = Math.max(1, Math.floor(wave * 2 ** (-FINE.reach / 12)) - 1);
    const high = Math.ceil(wave * 2 ** (FINE.reach / 12)) + 1;
    const misses: number[] = [];
    for (let lag = low; lag <= high; lag++) {
      const from = Math.round(at * rate - (size + lag) / 2);
      if (from < 0 || from + size + lag > analysis.length) return undefined;
      let difference = 0;
      let energy = 1e-9;
      for (let index = from; index < from + size; index++) {
        difference += (analysis[index] - analysis[index + lag]) ** 2;
        energy += analysis[index] ** 2 + analysis[index + lag] ** 2;
      }
      misses.push(difference / energy);
    }
    for (let index = 1; index < misses.length - 1; index++) {
      const [left, miss, right] = misses.slice(index - 1, index + 2);
      if (miss > left || miss > right || miss >= least) continue;
      least = miss;
      found = midiPitch(rate / (low + index + dipOffset(left, miss, right)));
    }
  }
  return found;
}

function fineLine(analysis: Float32Array, rate: number, frames: readonly PitchFrame[], span: Span): Moment[] {
  const moments: Moment[] = [];
  for (let time = span.start + FINE.hopSeconds / 2, at = 0; time < span.end; time += FINE.hopSeconds) {
    const away = (frame: PitchFrame) => Math.abs(frame.time - time);
    while (at + 1 < frames.length && away(frames[at + 1]) <= away(frames[at])) at++;
    const around = frames.slice(Math.max(0, at - 2), at + 3).filter((frame) => away(frame) < 0.05).map((frame) => frame.pitch);
    const near = around.filter((pitch, index) => around.findIndex((other) => Math.abs(other - pitch) < FINE.reach / 2) === index);
    const fine = finePitch(analysis, rate, time, near);
    moments.push({ time, pitch: fine ?? frames[at].pitch, weight: fine === undefined ? 0 : 1 });
  }
  return moments.map((moment, at) => ({ ...moment, pitch: median(moments.slice(Math.max(0, at - 2), at + 3).map(({ pitch }) => pitch)) }));
}

/** Up and down in turns, each quicker than this and no wider, is a trembling voice and not notes. */
const VIBRATO = { turns: 3, seconds: 0.125, semitones: 3, least: 0.3 };

/** A trembling pitch replaced by the line through its middle. */
function withoutVibrato(moments: readonly Moment[]): Moment[] {
  const turns = [0];
  let far = 0;
  let way = 0;
  moments.forEach(({ pitch }, index) => {
    const moved = pitch - moments[far].pitch;
    if (way * moved > 0) far = index;
    else if (Math.abs(moved) >= VIBRATO.least) {
      if (way) turns.push(far);
      way = Math.sign(moved);
      far = index;
    }
  });
  turns.push(far);

  const steady = [...moments];
  const trembles = turns.slice(1).map((turn, index) => (turn - turns[index]) * FINE.hopSeconds < VIBRATO.seconds
    && Math.abs(moments[turn].pitch - moments[turns[index]].pitch) < VIBRATO.semitones);
  for (let first = 0; first < trembles.length; first++) {
    let last = first;
    while (trembles[last]) last++;
    if (last - first >= VIBRATO.turns) {
      const middles = turns.slice(first, last).map((turn, swing) => {
        const next = turns[first + swing + 1];
        return { at: (turn + next) / 2, pitch: (moments[turn].pitch + moments[next].pitch) / 2 };
      });
      for (let index = turns[first], near = 0; index <= turns[last]; index++) {
        while (near + 2 < middles.length && middles[near + 1].at < index) near++;
        const [before, after] = [middles[near], middles[near + 1]];
        const along = Math.max(0, Math.min(1, (index - before.at) / (after.at - before.at)));
        steady[index] = { ...moments[index], pitch: before.pitch + along * (after.pitch - before.pitch) };
      }
    }
    first = last;
  }
  return steady;
}

const SETTLE = {
  /** Semitones between the pitches that are tried. */
  grid: 0.25,
  /** This far off is as wrong as it gets, in semitones. */
  far: 1.4,
  /** A note has to explain this much of the voice that its neighbours don't. */
  noteSeconds: 0.05,
  /** A voice that moves this fast (semitones a second), and keeps going, is on its way and says little about a note. */
  slideSpeed: 10,
  slideSeconds: [0.012, 0.09],
};

/** Where a voice settles: the fewest steady pitches that explain the line. Slides fall to the note before or after. */
function settle(moments: readonly Moment[], span: Span): (Span & { pitch: number })[] {
  if (!moments.length) return [];
  const hop = FINE.hopSeconds;
  const speed = (index: number, seconds: number) => {
    const reach = Math.round(seconds / hop);
    const from = Math.max(0, index - reach);
    const to = Math.min(moments.length - 1, index + reach);
    return to > from ? Math.abs(moments[to].pitch - moments[from].pitch) / ((to - from) * hop) : 0;
  };
  const lowest = moments.reduce((low, { pitch }) => Math.min(low, pitch), Infinity);
  const highest = moments.reduce((high, { pitch }) => Math.max(high, pitch), -Infinity);
  let costs = new Float64Array(Math.ceil((highest - lowest) / SETTLE.grid) + 1);
  const cheapest = () => costs.indexOf(costs.reduce((least, cost) => Math.min(least, cost), Infinity));
  const cameFrom = moments.map(({ pitch, weight }, index) => {
    const slide = Math.min(...SETTLE.slideSeconds.map((seconds) => speed(index, seconds)));
    const seconds = weight * hop / (1 + (slide / SETTLE.slideSpeed) ** 2);
    const best = cheapest();
    const from = new Int16Array(costs.length);
    costs = costs.map((cost, level) => {
      const isNew = index > 0 && costs[best] + SETTLE.noteSeconds < cost;
      from[level] = isNew ? best : level;
      return (isNew ? costs[best] + SETTLE.noteSeconds : cost)
        + seconds * Math.min(1, Math.abs(pitch - lowest - level * SETTLE.grid) / SETTLE.far);
    });
    return from;
  });

  const notes: (Span & { pitch: number })[] = [];
  let level = cheapest();
  let end = moments.length;
  for (let index = moments.length - 1; index >= 0; index--) {
    if (index && cameFrom[index][level] === level) continue;
    const pitch = lowest + level * SETTLE.grid;
    const held = moments.slice(index, end).map((moment) => moment.pitch).filter((value) => Math.abs(value - pitch) <= NOTE_WIDTH);
    notes.unshift({
      start: index ? moments[index].time - hop / 2 : span.start,
      end: end < moments.length ? moments[end].time - hop / 2 : span.end,
      pitch: held.length ? median(held) : pitch,
    });
    end = index;
    level = cameFrom[index][level];
  }
  return notes;
}

/** What is sung within this many semitones of a note belongs to it; the rest is on its way to another. */
const NOTE_WIDTH = 0.8;
const LEAST_NOTE_SECONDS = 0.065;
/** A sound this short and this much quieter than the note beside it is that note dying away, or a breath. */
const FAINT = { seconds: 0.15, level: 0.25 };

function makeEvents(
  frames: Array<PitchFrame | undefined>, analysis: Float32Array, analysisRate: number, peakRms: number, tune: boolean,
): HeardNotes {
  const heard: (HeardNote & { rms: number })[] = [];
  let voiced: PitchFrame[] = [];
  const flush = () => {
    if (!voiced.length) return;
    const whole = { start: voiced[0].startSeconds, end: voiced[voiced.length - 1].time + FRAME_SIZE / analysisRate / 2 };
    for (const span of voiceStarts(analysis, analysisRate, voiced, whole)) {
      for (const { start, end, pitch } of settle(withoutVibrato(fineLine(analysis, analysisRate, voiced, span)), span)) {
        if (end - start < LEAST_NOTE_SECONDS) continue;
        const inside = voiced.filter((frame) => frame.time >= start && frame.time < end);
        const own = inside.filter((frame) => Math.abs(frame.pitch - pitch) <= NOTE_WIDTH);
        const group = own.length ? own : inside.length ? inside : [voiced[0]];
        heard.push({ frames: group, pitch, startSeconds: start, durationSeconds: end - start, rms: median(group.map((frame) => frame.rms)) });
      }
    }
    voiced = [];
  };
  for (const frame of frames) {
    if (frame) voiced.push(frame);
    else flush();
  }
  flush();
  const notes = heard.filter((note, index) => note.durationSeconds >= FAINT.seconds
    || note.rms >= FAINT.level * Math.max(heard[index - 1]?.rms ?? 0, heard[index + 1]?.rms ?? 0));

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
      velocity: Math.max(0.05, Math.min(1, note.rms / Math.max(peakRms, 0.01))),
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
  heard: readonly (HeardFrame | undefined)[],
  tune: boolean,
): HeardNotes {
  const rawFrames = followVoice(heard);
  const peakRms = rawFrames.reduce((peak, frame) => Math.max(peak, frame?.rms ?? 0), 0);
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
  const heard: (HeardFrame | undefined)[] = [];
  for (let index = 0; index < count; index++) {
    const start = index * HOP_SIZE;
    heard.push(framePitches(analysis.subarray(start, start + FRAME_SIZE), analysisRate, min, max));
  }
  return analyseFrames(analysis, analysisRate, mode, heard, false).events;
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
  const heard: (HeardFrame | undefined)[] = [];
  for (let index = 0; index < count; index++) {
    if (signal?.aborted) throw new DOMException('Recognition cancelled.', 'AbortError');
    const start = index * HOP_SIZE;
    heard.push(framePitches(analysis.subarray(start, start + FRAME_SIZE), analysisRate, min, max));
    if (index % 32 === 0) {
      onProgress?.(count ? index / count : 1);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  return analyseFrames(analysis, analysisRate, mode, heard, true);
}
