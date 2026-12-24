import type { CaptureResult } from '../audio/capture';
import { stepDuration } from '../audio/scheduler';
import { barPreview } from './bars';
import { applyPerformanceMode, type PerformanceMode } from './performanceModes';
import type { HumSpeed } from '../library/humSpeed';
import { isWritten, LOOP_BARS, setBpm, totalSteps, type Channel, type Project } from './project';
import type { RecognitionMode, RecognitionResult, RecognitionTake } from './recognition';
import { applyRecognitionTake, createRecognitionTake, takeBars } from './recognitionProject';
import { confineTakeToBar } from './takeStart';

/** The instrument choice that plays a hum with the voice that hummed it. */
export const MY_VOICE = 'my-voice';

/** What was chosen for a recording after humming: the same for hearing it and for adding it. */
export interface CaptureChoice {
  kind: RecognitionMode;
  mode: PerformanceMode;
  /** Existing track it goes into; its sound is used. */
  into?: string;
  /** The one bar it was recorded over. */
  bar?: number;
  /** Instrument of a new melody or bass track. */
  soundId?: string;
  /** Kit of a new beat track. */
  kitId?: string;
  /** The speed it was hummed at, when that is not the project's. */
  speed?: HumSpeed;
}

export function captureLabel(project: Pick<Project, 'recognitionTakes'>, kind: RecognitionMode): string {
  const name = kind === 'beat' ? 'Beat' : kind === 'bass' ? 'Bass' : 'Melody';
  return `${name} ${project.recognitionTakes.filter((take) => take.mode === kind).length + 1}`;
}

/** The take a recording becomes in this project, or undefined when it holds nothing for the grid. */
export function captureTake(
  project: Project, sampleId: string, result: RecognitionResult, offsetSeconds: number, choice: CaptureChoice,
): RecognitionTake | undefined {
  const { noteLength, scaleRoot, scaleId } = project;
  // At its own speed it did not follow the loop either: its first beat is the first beat.
  const bpm = choice.speed?.bpm ?? project.bpm;
  const created = createRecognitionTake(sampleId, result, { enabled: true, strength: 0.5, subdivision: 'sixteenth' },
    bpm, noteLength, undefined, 0.5, false, scaleRoot, scaleId, choice.speed ? -choice.speed.startSeconds : offsetSeconds);
  const placed = choice.bar === undefined ? created : confineTakeToBar(created, choice.bar, noteLength * stepDuration(bpm, noteLength));
  if (!placed.originalEvents.length) return undefined;
  return {
    ...applyPerformanceMode(placed, choice.mode, bpm, noteLength, scaleRoot, scaleId),
    source: 'mic', label: captureLabel(project, choice.kind),
    ...(choice.into ? { targetChannelId: choice.into } : {}),
    ...(choice.kitId ? { hearAs: choice.kitId === 'acoustic-kit' ? 'acoustic' as const : 'classic' as const } : {}),
  };
}

/** The first thing in a project sets its speed; what comes later is played at the speed of what is there. */
function atHumSpeed(project: Project, choice: CaptureChoice): Project {
  const written = project.channels.some(isWritten) || (project.patterns ?? []).some((pattern) => pattern.channels.some(isWritten));
  return choice.speed && !written ? setBpm(project, choice.speed.bpm) : project;
}

const put = (project: Project, take: RecognitionTake, choice: CaptureChoice) =>
  applyRecognitionTake(project, take, undefined, { soundId: choice.soundId, kitId: choice.kitId });

/** Put a take on the grid; undefined when there is no room for another track. */
export const placeTake = (project: Project, take: RecognitionTake, choice: CaptureChoice): Project | undefined =>
  put(atHumSpeed(project, choice), take, choice);

/** A track's sound with nothing on it, for hearing a take on it alone. */
function emptied(channel: Channel, steps: number): Channel {
  const { lengthSteps: _length, original: _original, playOriginal: _play, chordRow: _row, stepEventMetadata: _steps, ...rest } = channel;
  const blank = new Array<boolean>(steps).fill(false);
  return {
    ...rest, mute: false, solo: false, steps: blank, notes: [], chordEvents: [],
    ...(rest.lanes ? { lanes: rest.lanes.map(({ stepEventMetadata: _lane, ...lane }) => ({ ...lane, mute: false, steps: [...blank] })) } : {}),
  };
}

/** The take on its own as a loop, as it will sound once added: what the review draws and plays. */
export function takePreview(project: Project, take: RecognitionTake, choice: CaptureChoice): Project | undefined {
  const loopBars = LOOP_BARS.find((bars) => bars >= takeBars(project, take)) ?? LOOP_BARS[LOOP_BARS.length - 1];
  const alone: Project = { ...atHumSpeed(project, choice), loopBars, arrangement: [], patterns: [], recognitionTakes: [], tempoChanges: [], automation: [], channels: [] };
  const target = project.channels.find((channel) => channel.id === choice.into);
  const placed = put(target ? { ...alone, channels: [emptied(target, totalSteps(alone))] } : alone, take, choice);
  return placed && choice.bar !== undefined ? barPreview(placed, choice.bar) : placed;
}

/** A key of the voice instrument lasts this long at most; shorter sounds than the least are slides between notes. */
const VOICE_NOTE_SECONDS = 4;
const VOICE_LEAST_SECONDS = 0.15;
const VOICE_FADE_SECONDS = 0.02;

/** The hum cut into notes: the longest one at each pitch, so the track is sung by the voice that hummed it. */
export function voiceNotes(capture: Pick<CaptureResult, 'samples' | 'sampleRate'>, result: RecognitionResult): { samples: Float32Array; sampleRate: number; rootMidi: number }[] {
  // Read a touch slower or faster, a hum that sat between two keys is in tune with the other tracks.
  const sampleRate = Math.round(capture.sampleRate * 2 ** (-(result.tuning ?? 0) / 12));
  const longest = new Map<number, { start: number; seconds: number }>();
  const sung = result.events.filter((event) => 'pitch' in event);
  const held = sung.filter((event) => event.durationSeconds >= VOICE_LEAST_SECONDS);
  for (const event of held.length ? held : sung) {
    const rootMidi = Math.round(event.pitch);
    if (event.durationSeconds > (longest.get(rootMidi)?.seconds ?? 0)) longest.set(rootMidi, { start: event.startSeconds, seconds: event.durationSeconds });
  }
  return [...longest].sort(([a], [b]) => a - b).flatMap(([rootMidi, { start, seconds }]) => {
    const from = Math.max(0, Math.round(start * capture.sampleRate));
    const samples = capture.samples.slice(from, from + Math.round(Math.min(seconds, VOICE_NOTE_SECONDS) * capture.sampleRate));
    const fade = Math.min(samples.length >> 1, Math.round(VOICE_FADE_SECONDS * capture.sampleRate));
    for (let i = 0; i < fade; i++) {
      samples[i] *= i / fade;
      samples[samples.length - 1 - i] *= i / fade;
    }
    return samples.length ? [{ samples, sampleRate, rootMidi }] : [];
  });
}
