import type { PercussionClass, PercussionEvent } from '../model/recognition';

/** Finding the hits of a beatboxed or tapped beat, and which drum each one stands for. */

/** How often the loudness is looked at, and over how long, in seconds. */
const HOP = 0.005;
const LOOK = 0.01;
/** Two hits are at least this far apart; the vowel of a spoken "puh" or "kah" comes up to this long after its consonant. */
const APART = 0.09;
const VOWEL = 0.115;
/** How much of a hit decides what it is. */
const HIT = 0.09;

/** Without the rumble of handling, wind and breath below the lowest kick (two poles at 60 Hz). */
function withoutRumble(samples: Float32Array, sampleRate: number): Float32Array {
  const omega = 2 * Math.PI * 60 / sampleRate;
  const cosine = Math.cos(omega);
  const alpha = Math.sin(omega) / Math.SQRT2;
  const out = new Float32Array(samples.length);
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = ((1 + cosine) / 2 * (x - 2 * x1 + x2) + 2 * cosine * y1 - (1 - alpha) * y2) / (1 + alpha);
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    out[i] = y;
  }
  return out;
}

/** Loudness in dB every HOP, and the same for what lies above 3 kHz: a hat is heard there over a kick that still rings. */
function loudness(samples: Float32Array, sampleRate: number): { all: number[]; high: number[] } {
  const hop = Math.max(1, Math.round(sampleRate * HOP));
  const look = Math.max(hop, Math.round(sampleRate * LOOK));
  const k = Math.exp(-2 * Math.PI * Math.min(3000, sampleRate * 0.4) / sampleRate);
  const high = new Float32Array(samples.length);
  // Two poles: a voice under the hat must not come through.
  let low = 0; let lower = 0;
  for (let i = 0; i < samples.length; i++) {
    low += (1 - k) * (samples[i] - low);
    const once = samples[i] - low;
    lower += (1 - k) * (once - lower);
    high[i] = once - lower;
  }
  const levels = (wave: Float32Array) => {
    const out: number[] = [];
    for (let start = 0; start < wave.length; start += hop) {
      const end = Math.min(wave.length, start + look);
      let energy = 0;
      for (let i = start; i < end; i++) energy += wave[i] * wave[i];
      out.push(10 * Math.log10(energy / (end - start) + 1e-12));
    }
    return out;
  };
  return { all: levels(samples), high: levels(high) };
}

/**
 * Where the loudness jumps up: by `rise` dB over the quietest moment since the hit before, to at least `least`.
 * The place is the steepest part of the jump, which is where a hit is heard.
 */
function jumps(levels: readonly number[], rise: number, least: number): number[] {
  const found: number[] = [];
  const ahead = Math.round(0.03 / HOP);
  const apart = Math.round(APART / HOP);
  let quiet = levels[0] ?? 0;
  let last = -Infinity;
  for (let i = 1; i < levels.length; i++) {
    quiet = Math.min(quiet, levels[i - 1]);
    if (levels[i] < least || levels[i] < quiet + rise || i - last < apart) continue;
    let steepest = i;
    for (let j = Math.max(1, i - 2); j <= Math.min(levels.length - 1, i + 2); j++) {
      if (levels[j] - levels[j - 1] > levels[steepest] - levels[steepest - 1]) steepest = j;
    }
    found.push(steepest);
    last = i;
    // On to the top of this hit; the next one has to rise out of what follows.
    let top = i;
    for (let j = i; j <= Math.min(levels.length - 1, i + ahead); j++) if (levels[j] > levels[top]) top = j;
    i = top;
    quiet = levels[top];
  }
  return found;
}

/** Power per frequency (radix-2 FFT). `real.length` is a power of two. */
function power(real: Float64Array): Float64Array {
  const n = real.length;
  const imaginary = new Float64Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [real[i], real[j]] = [real[j], real[i]];
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    for (let k = 0; k < half; k++) {
      const cos = Math.cos(-2 * Math.PI * k / size);
      const sin = Math.sin(-2 * Math.PI * k / size);
      for (let a = k; a < n; a += size) {
        const b = a + half;
        const re = real[b] * cos - imaginary[b] * sin;
        const im = real[b] * sin + imaginary[b] * cos;
        real[b] = real[a] - re; imaginary[b] = imaginary[a] - im;
        real[a] += re; imaginary[a] += im;
      }
    }
  }
  return Float64Array.from({ length: n / 2 }, (_, i) => real[i] ** 2 + imaginary[i] ** 2);
}

/** What a hit sounds like: the shares of its energy that are low, middle and high, and how long it lasts. */
export interface HitShape {
  /** 40–400 Hz: the thump of a kick. */
  low: number;
  /** 400–1000 Hz. */
  body: number;
  /** 1–2.5 kHz: a clap. */
  middle: number;
  /** 2.5–5 kHz: the crack of a snare. */
  crack: number;
  /** Above 5 kHz: the hiss of a hat. */
  hiss: number;
  /** Until it is 20 dB down, in seconds. */
  seconds: number;
}

export function hitShape(samples: Float32Array, sampleRate: number, start: number, end: number): HitShape {
  const length = Math.max(8, Math.min(Math.round(sampleRate * HIT), end - start));
  let size = 256;
  while (size < length) size *= 2;
  const piece = new Float64Array(size);
  // Full at the start, where the hit is, and fading out.
  for (let i = 0; i < length; i++) piece[i] = (samples[start + i] ?? 0) * (0.5 + 0.5 * Math.cos(Math.PI * i / length));
  const spectrum = power(piece);
  const share = (from: number, to: number) => {
    let sum = 0;
    for (let bin = Math.ceil(from * size / sampleRate); bin < Math.min(spectrum.length, to * size / sampleRate); bin++) sum += spectrum[bin];
    return sum;
  };
  const parts = [share(40, 400), share(400, 1000), share(1000, 2500), share(2500, 5000), share(5000, 16000)];
  const all = parts.reduce((sum, part) => sum + part, 0) || 1;
  const [low, body, middle, crack, hiss] = parts.map((part) => part / all);

  const hop = Math.max(1, Math.round(sampleRate * LOOK));
  let top = 0;
  let last = start;
  for (let at = start; at < end; at += hop) {
    let energy = 0;
    const until = Math.min(end, at + hop);
    for (let i = at; i < until; i++) energy += samples[i] * samples[i];
    energy /= until - at;
    top = Math.max(top, energy);
    if (energy > top / 100) last = until;
  }
  return { low, body, middle, crack, hiss, seconds: (last - start) / sampleRate };
}

const hissed = (shape: HitShape) => shape.hiss > 0.25 && shape.hiss > 1.3 * (shape.middle + shape.crack);
const noiseOf = (shape: HitShape) => shape.middle + shape.crack + shape.hiss;

/**
 * How much noise a kick of this take may have. A phone's microphone takes the depth out of every kick, so the deepest
 * hits of the take show what a kick sounds like in it; with clean ones among them, a noisy deep hit is a snare.
 */
export function kickNoise(shapes: readonly HitShape[]): number {
  const deep = shapes.filter((shape) => shape.low > 0.5 && shape.low > shape.body).map(noiseOf);
  return deep.length ? Math.min(0.25, Math.max(0.12, 2.5 * Math.min(...deep))) : 0.12;
}

/** The drum a hit stands for, and how sure that is (0–1). */
export function drumFor(shape: HitShape, mostNoise = 0.12): { type: PercussionClass; confidence: number } {
  const noise = noiseOf(shape);
  // Hissed ("ts"): a hat, open when it goes on; a long hiss is a crash.
  if (hissed(shape)) {
    const type = shape.seconds > 0.6 ? 'cymbal' : shape.seconds > 0.2 ? 'open-hat' : 'closed-hat';
    return { type, confidence: Math.min(0.95, 0.45 + shape.hiss / 2) };
  }
  // Nearly all of it deep ("b", "p", "boom"): a kick.
  if (shape.low > shape.body && noise < mostNoise) return { type: 'kick', confidence: Math.min(0.95, 0.6 + (mostNoise - noise) * 3) };
  // Claps ring in the middle and last longer than a spoken "ka".
  if (shape.middle > 0.45 && shape.low < 0.1 && shape.hiss < 0.15 && shape.seconds > 0.17) return { type: 'clap', confidence: 0.65 };
  return { type: 'snare', confidence: Math.min(0.9, 0.5 + Math.max(0, noise - mostNoise)) };
}

/** The drums of a take: what its hits are next to each other. */
export function drumsFor(shapes: readonly HitShape[]): ReturnType<typeof drumFor>[] {
  const mostNoise = kickNoise(shapes);
  const drums = shapes.map((shape) => drumFor(shape, mostNoise));
  if (drums.some((drum) => drum.type === 'kick')) return drums;
  // Spoken beats ("puh", "kah") can have no clean kick. When their hits are of two kinds, the deeper one is it.
  const depth = (shape: HitShape) => shape.low + shape.body / 2 - shape.middle / 2 - shape.crack - shape.hiss;
  const depths = shapes.filter((_, index) => drums[index].type === 'snare').map(depth).sort((a, b) => a - b);
  const gaps = depths.slice(1).map((value, index) => value - depths[index]);
  const widest = Math.max(0, ...gaps);
  if (widest < 0.2) return drums;
  const border = depths[gaps.indexOf(widest)] + widest / 2;
  return drums.map((drum, index) => drum.type === 'snare' && depth(shapes[index]) > border ? { type: 'kick', confidence: 0.5 } : drum);
}

interface Hit {
  /** Its first sample. */
  from: number;
  /** Loudness at its top, in dB. */
  level: number;
  shape: HitShape;
}

function findHits(recording: Float32Array, sampleRate: number, sensitivity: number): Hit[] {
  if (sampleRate <= 0 || recording.length < 8) return [];
  const samples = withoutRumble(recording, sampleRate);
  const { all, high } = loudness(samples, sampleRate);
  if (!all.some((level) => level > -46)) return [];
  // The room is as loud as the quiet moments; a hit stands out from it, and is not much weaker than the loudest one.
  const eager = 12 * (Math.max(0, Math.min(1, sensitivity)) - 0.5);
  const least = (levels: readonly number[]) =>
    Math.max(-60, [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.1)] + 9, levels.reduce((a, b) => Math.max(a, b), -Infinity) - 22 - eager);
  const hits = [
    ...jumps(all, 9 - eager / 2, least(all)),
    ...jumps(high, 12 - eager / 2, least(high)),
  ].sort((a, b) => a - b);
  const starts: number[] = [];
  for (const hit of hits) if (!starts.length || (hit - starts.at(-1)!) * HOP >= APART) starts.push(hit);

  const hop = Math.max(1, Math.round(sampleRate * HOP));
  const levelAt = (start: number) => Math.max(...all.slice(start, start + Math.round(0.05 / HOP)));
  // The loudness of a moment reaches a hop further than its start, so that is where the jump is.
  const place = (start: number) => Math.min(samples.length - 1, (start + 1) * hop);
  const shapeOf = (index: number) =>
    hitShape(samples, sampleRate, place(starts[index]), starts[index + 1] === undefined ? samples.length : place(starts[index + 1]));
  for (let index = starts.length - 1; index > 0; index--) {
    if ((starts[index] - starts[index - 1]) * HOP > VOWEL || levelAt(starts[index]) < levelAt(starts[index - 1])) continue;
    const { crack, hiss } = shapeOf(index);
    // A deep sound right after a hat is the next kick.
    if (crack + hiss < 0.15 && !hissed(shapeOf(index - 1))) starts.splice(index, 1);
  }
  return starts.map((start, index) => ({ from: place(start), level: levelAt(start), shape: shapeOf(index) }));
}

/**
 * Whether a take is beatboxed or tapped, not sung: it has noisy hits, and hardly any of its sound goes on like a note.
 * Words sung to a tune are noisy too, but their vowels last.
 */
export function soundsLikeBeat(samples: Float32Array, sampleRate: number): boolean {
  const shapes = findHits(samples, sampleRate, 0.5).map((hit) => hit.shape);
  const bright = ({ crack, hiss }: HitShape) => crack + hiss > 0.4;
  if (shapes.length < 3 || shapes.filter((shape) => bright(shape) || noiseOf(shape) > 0.5).length < shapes.length * 0.15) return false;
  const time = (some: readonly HitShape[]) => some.reduce((sum, shape) => sum + shape.seconds, 0);
  return time(shapes.filter((shape) => shape.seconds >= 0.18 && !bright(shape))) < time(shapes) * 0.25;
}

/** The hits of a beatboxed or tapped beat. `sensitivity` (0–1) decides how weak a hit still counts. */
export function detectOnsets(samples: Float32Array, sampleRate: number, sensitivity = 0.5): PercussionEvent[] {
  const hits = findHits(samples, sampleRate, sensitivity);
  const drums = drumsFor(hits.map((hit) => hit.shape));
  return hits.map(({ from, level }, index) => ({
    id: `percussion-${index + 1}`,
    type: drums[index].type,
    startSeconds: from / sampleRate,
    velocity: Math.max(0.05, Math.min(1, 10 ** (level / 20) / 0.35)),
    confidence: drums[index].confidence,
  }));
}
