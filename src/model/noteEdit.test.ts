import { describe, expect, it } from 'vitest';
import { SCALES } from './music';
import { changeNote, fitNote, nextPitch, noteAt, noteEnd, noteValue, usualLength } from './noteEdit';
import { addNote, createProject, setLoopBars, type NoteEvent } from './project';

const note = (id: string, step: number, pitch: number, durationSteps: number): NoteEvent => ({ id, step, pitch, durationSteps });

describe('note editing', () => {
  it('keeps a note inside the loop', () => {
    expect(fitNote({ step: -3, pitch: 60, durationSteps: 4 }, 16)).toEqual({ step: 0, pitch: 60, durationSteps: 4 });
    expect(fitNote({ step: 14, pitch: 200, durationSteps: 4 }, 16)).toEqual({ step: 14, pitch: 127, durationSteps: 2 });
    expect(fitNote({ step: 40, pitch: 60, durationSteps: 0 }, 16)).toEqual({ step: 15, pitch: 60, durationSteps: 1 });
  });

  it('moves and stretches one note in its place in the list', () => {
    let p = setLoopBars(createProject('Test'), 1);
    const id = p.channels[0]!.id;
    p = addNote(p, id, { ...note('a', 0, 60, 4), confidence: 0.4 });
    p = addNote(p, id, note('b', 4, 62, 4));
    const notes = (project: typeof p) => project.channels[0]!.notes;
    expect(notes(changeNote(p, id, 'a', { step: 2, durationSteps: 3 }))).toEqual([
      { id: 'a', step: 2, pitch: 60, durationSteps: 3, confidence: 0.4 }, note('b', 4, 62, 4),
    ]);
    // A pitch set by hand is no longer a guess.
    expect(notes(changeNote(p, id, 'a', { pitch: 64 }))[0]).toEqual(note('a', 0, 64, 4));
    expect(changeNote(p, id, 'a', { step: 0 })).toBe(p);
    expect(changeNote(p, id, 'gone', { step: 3 })).toBe(p);
  });

  it('steps by semitone, or through the scale', () => {
    const major = SCALES.find((scale) => scale.id === 'major')!;
    expect(nextPitch(60, 1)).toBe(61);
    expect(nextPitch(60, 1, { root: 0, scale: major })).toBe(62);
    expect(nextPitch(65, -1, { root: 0, scale: major })).toBe(64);
    expect(nextPitch(127, 1)).toBe(127);
    expect(nextPitch(0, -1)).toBe(0);
  });

  it('ends a note where the same pitch starts again', () => {
    const notes = [note('a', 0, 60, 8), note('b', 4, 60, 4), note('c', 2, 62, 20)];
    expect(noteEnd(notes[0]!, notes, 16)).toBe(4);
    expect(noteEnd(notes[2]!, notes, 16)).toBe(16);
    expect(noteAt(notes, 5, 60, 16)?.id).toBe('b');
    expect(noteAt(notes, 5, 61, 16)).toBeUndefined();
  });

  it('names lengths as note values', () => {
    expect([1, 2, 3, 4, 6, 16, 32].map((steps) => noteValue(steps, 16))).toEqual(['1/16', '1/8', '3/16', '1/4', '3/8', '1', '2']);
    expect(noteValue(1, 8)).toBe('1/8');
  });

  it('starts from the length most notes have', () => {
    expect(usualLength([], 16)).toBe(4);
    expect(usualLength([note('a', 0, 60, 2), note('b', 2, 60, 2), note('c', 4, 60, 8)], 16)).toBe(2);
  });
});
