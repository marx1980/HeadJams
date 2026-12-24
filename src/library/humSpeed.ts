import type { RecognitionEvent } from '../model/recognition';

/**
 * How fast something was hummed, when it was not at the project's speed. Read at the project's speed, such a hum
 * lands between the beats; read at its own, every note finds its place.
 */
export interface HumSpeed {
  /** Exact, not rounded, so a long hum stays on the grid. */
  bpm: number;
  /** Seconds into the recording where its first beat falls. */
  startSeconds: number;
}

const SLOWEST = 60;
const FASTEST = 180;
/** Two speeds this close are the same hum, a hair faster. */
const SCAN_STEP = 1.003;
/** What the ear takes for the beat is near this. */
const USUAL_BPM = 100;
const USUAL_PULL = 0.12;
/** Shorter notes are slides between two others. */
const LEAST_SECONDS = 0.12;
const LEAST_NOTES = 5;
/** How much better the hum's own speed has to fit; with few notes, some speed always fits. */
const margin = (notes: number) => 0.05 + 1.5 / notes;

/** How well moments sit on a grid that may start anywhere (0 to 1), and where it starts. */
function onGrid(times: readonly number[], cell: number): { fit: number; at: number } {
  let along = 0;
  let across = 0;
  for (const time of times) {
    along += Math.cos(2 * Math.PI * time / cell);
    across += Math.sin(2 * Math.PI * time / cell);
  }
  return { fit: Math.hypot(along, across) / times.length, at: Math.atan2(across, along) / (2 * Math.PI) * cell };
}

/** On the beats, the halves and the quarters: most notes of a tune start on a beat, some between. */
const fitAt = (times: readonly number[], bpm: number) =>
  [1, 2, 4].reduce((sum, parts) => sum + onGrid(times, 60 / bpm / parts).fit, 0) / 3;

function speedAt(times: readonly number[], bpm: number): HumSpeed {
  const beat = 60 / bpm;
  const { at } = onGrid(times, beat);
  // The first note is on a beat or a little off it; when it is clearly after one, the bar starts before it.
  return { bpm, startSeconds: at + beat * Math.floor((times[0] - at) / beat + 0.25) };
}

/** The hum's own speed first, then the same one counted twice as fast or slow; empty when the project's speed fits. */
export function humSpeeds(events: readonly RecognitionEvent[], projectBpm: number): HumSpeed[] {
  const times = events.filter((event) => !('durationSeconds' in event) || event.durationSeconds >= LEAST_SECONDS)
    .map((event) => event.startSeconds).sort((a, b) => a - b);
  if (times.length < LEAST_NOTES) return [];
  let own = { bpm: projectBpm, fit: 0, score: -Infinity };
  for (let bpm = SLOWEST; bpm <= FASTEST; bpm *= SCAN_STEP) {
    const fit = fitAt(times, bpm);
    const score = fit - USUAL_PULL * Math.abs(Math.log2(bpm / USUAL_BPM));
    if (score > own.score) own = { bpm, fit, score };
  }
  if (Math.round(own.bpm) === projectBpm || own.fit <= fitAt(times, projectBpm) + margin(times.length)) return [];
  const other = own.bpm > USUAL_BPM ? own.bpm / 2 : own.bpm * 2;
  return [own.bpm, other].map((bpm) => speedAt(times, bpm));
}
