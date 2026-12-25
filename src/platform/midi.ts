import type { NoteEvent } from '../model/project';
import { Capacitor } from '@capacitor/core';

export type MidiMessage =
  | { type: 'note-on'; channel: number; pitch: number; velocity: number }
  | { type: 'note-off'; channel: number; pitch: number }
  | { type: 'all-notes-off'; channel: number };

export interface RecordedMidiNote {
  pitch: number;
  velocity: number;
  startedAt: number;
  /** The step of the pattern it was played on. */
  step: number;
  /** The tempo at that moment. */
  bpm: number;
}

export function parseMidiMessage(data: ArrayLike<number>): MidiMessage | undefined {
  if (data.length < 2) return undefined;
  const command = data[0] & 0xf0;
  const channel = data[0] & 0x0f;
  if (command === 0xb0 && (data[1] === 120 || data[1] === 123)) return { type: 'all-notes-off', channel };
  if (data.length < 3) return undefined;
  const pitch = data[1];
  if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) return undefined;
  if (command === 0x80 || (command === 0x90 && data[2] === 0)) return { type: 'note-off', channel, pitch };
  if (command === 0x90) {
    const rawVelocity = data[2];
    if (!Number.isFinite(rawVelocity) || rawVelocity < 0 || rawVelocity > 127) return undefined;
    return { type: 'note-on', channel, pitch, velocity: rawVelocity / 127 };
  }
  return undefined;
}

export function recordedMidiEvent(
  note: RecordedMidiNote,
  endedAt: number,
  stepsPerBar: number,
  totalSteps: number,
): Omit<NoteEvent, 'id'> | undefined {
  if (![note.pitch, note.velocity, note.startedAt, note.step, note.bpm, endedAt, stepsPerBar, totalSteps]
    .every(Number.isFinite) || note.bpm <= 0 || stepsPerBar <= 0 || totalSteps <= 0) return undefined;
  const stepMs = 60000 / note.bpm * 4 / stepsPerBar;
  const step = ((Math.round(note.step) % totalSteps) + totalSteps) % totalSteps;
  const durationSteps = Math.max(1, Math.min(totalSteps - step, Math.round((endedAt - note.startedAt) / stepMs)));
  return {
    step,
    pitch: Math.max(0, Math.min(127, Math.round(note.pitch))),
    durationSteps,
    velocity: Math.max(0, Math.min(1, note.velocity)),
  };
}

export function supportsMidiInput(): boolean {
  if (Capacitor.isNativePlatform()) return true;
  if (typeof navigator === 'undefined') return false;
  const midiNavigator = navigator as Navigator & { requestMIDIAccess?: unknown };
  const hostname = typeof location === 'undefined' ? '' : location.hostname;
  const secure = typeof globalThis.isSecureContext === 'undefined' || globalThis.isSecureContext
    || hostname === 'localhost' || hostname === '127.0.0.1';
  return secure && typeof midiNavigator.requestMIDIAccess === 'function';
}
