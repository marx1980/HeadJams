import { describe, expect, it } from 'vitest';
import { suggestProgressions } from '../library/progressions';
import { runCommand } from '../library/commands';
import { addProgressionTrack, ACCOMPANIMENTS, chordsInLoop, chordsOfTrack } from './chordTrack';
import { addNote, createProject, setLoopBars, updateChannel, type Project } from './project';

function sung(): Project {
  let p = setLoopBars(createProject('s'), 4);
  const id = p.channels[0]!.id;
  p = updateChannel(p, id, { soundId: 'grand-piano' });
  [60, 64, 67, 64, 65, 69, 67, 62].forEach((pitch, i) => { p = addNote(p, id, { id: `n${i}`, step: i * 8, pitch, durationSteps: 8 }); });
  return p;
}
const name = (chords: ReadonlyArray<{ step: number; root: number; quality: string }>) => chords.map((chord) => `${chord.step}:${chord.root % 12}${chord.quality}`);

describe('chords of a track', () => {
  it('reads back what a progression track plays, on every instrument', () => {
    const p = sung();
    const [simple] = suggestProgressions(p.channels[0]!.notes, { root: 0, scaleId: 'major' }, 16, 4);
    expect(simple!.chords.length).toBeGreaterThan(1);
    for (const { id } of ACCOMPANIMENTS) {
      const next = addProgressionTrack(p, p.channels[0]!.id, simple!, id);
      const read = chordsInLoop(next);
      const distinct = simple!.chords.filter((chord, i, all) => !i || chord.root % 12 !== all[i - 1]!.root % 12 || chord.quality !== all[i - 1]!.quality);
      expect(name(read), id).toEqual(name(distinct));
    }
  });

  it('joins repeated chords and skips what is no chord', () => {
    const at = (step: number, pitches: number[]) => pitches.map((pitch, i) => ({ id: `${step}-${i}`, step, pitch, durationSteps: 4 }));
    const chords = chordsOfTrack({ notes: [...at(0, [60, 64, 67]), ...at(4, [48, 52, 55]), ...at(8, [57, 60, 64]), ...at(12, [61])] });
    expect(chords).toEqual([{ step: 0, durationSteps: 8, root: 48, quality: 'major' }, { step: 8, durationSteps: 4, root: 57, quality: 'minor' }]);
  });

  it('finds none in a melody or in a silenced track', () => {
    const p = sung();
    expect(chordsInLoop(p)).toEqual([]);
    const [simple] = suggestProgressions(p.channels[0]!.notes, { root: 0, scaleId: 'major' }, 16, 4);
    const next = addProgressionTrack(p, p.channels[0]!.id, simple!, 'guitar');
    expect(chordsInLoop(updateChannel(next, next.channels.at(-1)!.id, { mute: true }))).toEqual([]);
  });

  it('gives a new bass the roots of the chords in the loop', () => {
    const p = sung();
    const chords = { id: 'x', label: 'x', fit: 1, chords: [{ step: 0, durationSteps: 32, root: 57, quality: 'minor' as const }, { step: 32, durationSteps: 32, root: 53, quality: 'major' as const }] };
    const next = addProgressionTrack(p, p.channels[0]!.id, chords as never, 'guitar');
    const result = runCommand(next, { id: 'bass' });
    if ('message' in result) throw new Error(result.message);
    const roots = result.options.find((option) => option.id === 'roots')!.project.channels.at(-1)!.notes;
    expect([0, 32].map((step) => roots.find((note) => note.step === step)!.pitch % 12)).toEqual([9, 5]);
  });
});
