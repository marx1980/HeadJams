import { isPitchInScale, type Scale } from './music';
import { MAX_PITCH, MIN_PITCH, totalSteps, updateChannel, type NoteEvent, type Project } from './project';

/** Editing single notes by hand (the Notes screen). */

type NotePlace = Pick<NoteEvent, 'step' | 'pitch' | 'durationSteps'>;

/** The nearest place that fits the loop: starts inside it, lasts a step or more, and ends by its end. */
export function fitNote(place: NotePlace, steps: number): NotePlace {
  const step = Math.max(0, Math.min(steps - 1, Math.round(place.step)));
  return {
    step,
    pitch: Math.max(MIN_PITCH, Math.min(MAX_PITCH, Math.round(place.pitch))),
    durationSteps: Math.max(1, Math.min(steps - step, Math.round(place.durationSteps))),
  };
}

/** Move or stretch one note. A corrected pitch is no longer a guess, so its recognition confidence goes. */
export function changeNote(p: Project, channelId: string, noteId: string, patch: Partial<NotePlace>): Project {
  const channel = p.channels.find((item) => item.id === channelId);
  const note = channel?.notes.find((item) => item.id === noteId);
  if (!channel || !note) return p;
  const place = fitNote({ step: note.step, pitch: note.pitch, durationSteps: note.durationSteps, ...patch }, totalSteps(p));
  if (place.step === note.step && place.pitch === note.pitch && place.durationSteps === note.durationSteps) return p;
  const { confidence, ...rest } = note;
  const changed: NoteEvent = { ...rest, ...place, ...(confidence !== undefined && place.pitch === note.pitch ? { confidence } : {}) };
  return updateChannel(p, channelId, { notes: channel.notes.map((item) => item.id === noteId ? changed : item) });
}

/** The next pitch up (1) or down (-1): a semitone, or the next note of the scale when there is one to keep to. */
export function nextPitch(pitch: number, direction: 1 | -1, key?: { root: number; scale: Scale }): number {
  let next = pitch + direction;
  while (key && next > MIN_PITCH && next < MAX_PITCH && !isPitchInScale(next, key.root, key.scale)) next += direction;
  return next < MIN_PITCH || next > MAX_PITCH ? pitch : next;
}

/** The step a note is heard to: its length, or the start of the next note on the same pitch. */
export function noteEnd(note: NoteEvent, notes: readonly NoteEvent[], steps: number): number {
  return notes.reduce((end, other) => other.pitch === note.pitch && other.step > note.step ? Math.min(end, other.step) : end,
    Math.min(steps, note.step + Math.max(1, Math.round(note.durationSteps))));
}

/** The note sounding at a step on a pitch. */
export function noteAt(notes: readonly NoteEvent[], step: number, pitch: number, steps: number): NoteEvent | undefined {
  return notes.find((note) => note.pitch === pitch && note.step <= step && step < noteEnd(note, notes, steps));
}

/** A length in steps as a note value: 4 steps of a 1/16 grid are 1/4. */
export function noteValue(steps: number, noteLength: number): string {
  let [top, bottom] = [Math.round(steps), noteLength];
  while (top % 2 === 0 && bottom % 2 === 0) { top /= 2; bottom /= 2; }
  return bottom === 1 ? String(top) : `${top}/${bottom}`;
}

/** The length most notes of a track have, for the next one drawn; a beat when there are none. */
export function usualLength(notes: readonly NoteEvent[], noteLength: number): number {
  const counts = new Map<number, number>();
  for (const note of notes) {
    const length = Math.max(1, Math.round(note.durationSteps));
    counts.set(length, (counts.get(length) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? Math.max(1, noteLength / 4);
}
