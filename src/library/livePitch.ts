import { ANALYSIS_RATE, detectFramePitch, FRAME_SIZE, HEARD_RMS, PITCH_CONFIDENCE, PITCH_RANGE } from './pitchRecognition';
import { resampleSample } from './sampleStorage';

/** What the microphone hears while it records: a pitch line and a level (plan.md F1). Recognition starts after Stop. */
export interface LivePoint {
  /** Seconds, on the clock of whoever asks. */
  at: number;
  /** 0 (silence) to 1 (as loud as it gets). */
  level: number;
  /** MIDI pitch, when one is heard. */
  pitch?: number;
  /** Too loud: the recording is cut off. */
  clipped?: boolean;
}

/** The level looks at the newest part only, so it follows the voice. */
const LEVEL_SECONDS = 0.04;
/** The quietest sound that shows. */
const FLOOR_DB = -56;
/** Farther apart than this, two points are two notes, not a glide. */
const JOIN_SEMITONES = 1.6;
const JOIN_SECONDS = 0.12;
/** The view shows an octave at least. */
const MIN_RANGE = 12;

/** Listen once. `mode` is what is hummed, or no pitch for a beat. */
export function livePoint(samples: Float32Array, sampleRate: number, at: number, mode?: 'melody' | 'bass'): LivePoint {
  let energy = 0;
  let peak = 0;
  const newest = samples.subarray(Math.max(0, samples.length - Math.round(sampleRate * LEVEL_SECONDS)));
  for (const sample of newest) { energy += sample * sample; peak = Math.max(peak, Math.abs(sample)); }
  const rms = Math.sqrt(energy / Math.max(1, newest.length));
  const level = rms > 0 ? Math.max(0, Math.min(1, 1 - 20 * Math.log10(rms) / FLOOR_DB)) : 0;
  const point: LivePoint = { at, level, ...(peak >= 0.99 ? { clipped: true } : {}) };
  if (!mode || rms < HEARD_RMS) return point;
  const span = Math.ceil(FRAME_SIZE * sampleRate / ANALYSIS_RATE);
  if (samples.length < span) return point;
  const frame = resampleSample(samples.subarray(samples.length - span), sampleRate, ANALYSIS_RATE).subarray(0, FRAME_SIZE);
  const { min, max } = PITCH_RANGE[mode];
  const heard = detectFramePitch(frame, ANALYSIS_RATE, min, max);
  return heard && heard.confidence >= PITCH_CONFIDENCE ? { ...point, pitch: heard.pitch } : point;
}

/** Whether the microphone hears anything at all: the same limit as recognition. */
export const LIVE_HEARD = 1 - 20 * Math.log10(HEARD_RMS) / FLOOR_DB;

const middle = (a: number, b: number, c: number) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));

/** The pitch as lines, one per note or glide. A single stray point (an octave slip, a click) is left out. */
export function pitchLines(points: readonly LivePoint[]): { at: number; pitch: number }[][] {
  const voiced = points.filter((point): point is LivePoint & { pitch: number } => point.pitch !== undefined);
  const lines: { at: number; pitch: number }[][] = [];
  voiced.forEach(({ at, pitch }, index) => {
    const before = voiced[index - 1];
    const after = voiced[index + 1];
    const near = (other?: { at: number }) => Boolean(other && Math.abs(other.at - at) <= JOIN_SECONDS);
    const smooth = near(before) && near(after) ? middle(before!.pitch, pitch, after!.pitch) : pitch;
    const line = lines.at(-1);
    const last = line?.at(-1);
    if (last && at - last.at <= JOIN_SECONDS && Math.abs(smooth - last.pitch) <= JOIN_SEMITONES) line!.push({ at, pitch: smooth });
    else lines.push([{ at, pitch: smooth }]);
  });
  return lines.filter((line) => line.length > 1);
}

/** Lowest and highest pitch to show, with the lines in the middle; nothing heard keeps the view as it was. */
export function pitchRange(lines: readonly (readonly { pitch: number }[])[], before = { low: 54, high: 66 }): { low: number; high: number } {
  const pitches = lines.flatMap((line) => line.map((point) => point.pitch));
  if (!pitches.length) return before;
  const low = Math.min(...pitches);
  const high = Math.max(...pitches);
  const pad = Math.max(1, (MIN_RANGE - (high - low)) / 2);
  return { low: low - pad, high: high + pad };
}
