import { describe, expect, it } from 'vitest';
import { bandBass, bandKeys, bandOf, BAND_PARTS, BAND_STYLES, bandVersions, chordRowText, chordsBesideBand } from './band';
import { findDrumKit } from './drumKits';
import { layoutChordRow, STRUM_PATTERNS } from './guitar/patterns';
import type { ProgressionChord } from './progressions';
import { chordsOfTrack } from '../model/chordTrack';
import { findSound } from './sounds';
import { addChannel, createChannel, createProject, MAX_CHANNELS, setLoopBars, totalSteps, updateChannel, type LoopBars, type NoteLength, type Project } from '../model/project';
import { normalizeProject } from '../model/storage';

const C_MAJOR = { root: 0, scaleId: 'major' as const };
const hum = (bars: LoopBars = 4, noteLength: NoteLength = 16): Project => {
  const base = setLoopBars({ ...createProject('Hum'), noteLength, channels: [] }, bars);
  const beat = noteLength / 4;
  const notes = [60, 64, 67, 64, 57, 60, 64, 60, 53, 57, 60, 57, 55, 59, 62, 59].slice(0, bars * 4)
    .map((pitch, index) => ({ id: `n${index}`, step: index * beat, pitch, durationSteps: beat }));
  return { ...base, channels: [{ ...createChannel('mel', 'Melody 1', 'grand-piano', noteLength * bars), notes }] };
};
const ALL = BAND_PARTS.map((part) => part.id);
const make = (project: Project, style = 'pop', parts = ALL) =>
  bandVersions(project, { style, parts, sourceId: 'mel', notes: project.channels.find((channel) => channel.id === 'mel')?.notes ?? [], key: C_MAJOR });
const track = (project: Project, name: string) => project.channels.find((channel) => channel.name.endsWith(name))!;
const chord = (step: number, root: number, quality: ProgressionChord['quality'] = 'major', durationSteps = 16): ProgressionChord => ({ step, durationSteps, root, quality });

describe('band styles', () => {
  it('name real sounds, kit lanes and patterns of one bar', () => {
    const project = createProject();
    for (const style of BAND_STYLES) {
      const lanes = findDrumKit(style.kit)!.lanes.map((lane) => lane.id);
      expect(findSound(project, style.bass)?.playbackMode, style.id).toBe('notes');
      for (const version of Object.values(style.versions)) {
        for (const [lane, bar] of Object.entries(version.drums)) {
          expect(lanes, `${style.id} ${lane}`).toContain(lane);
          expect(bar, `${style.id} ${lane}`).toMatch(/^[x.]{16}$/);
        }
        expect(version.bass, style.id).toMatch(/^[RTFO.-]{16}$/);
        expect(findSound(project, version.sound ?? style.sound)?.playbackMode, style.id).toBe(style.guitar ? 'chord' : 'notes');
        if (style.guitar) expect(STRUM_PATTERNS.map((pattern) => pattern.id)).toContain(version.play);
        else expect(version.play, style.id).toMatch(/^[C1-6.-]{16}$/);
      }
    }
  });
});

describe('band', () => {
  it('adds drums, bass and chords under a melody, three versions in every style', () => {
    for (const bars of [1, 2, 4] as const) {
      for (const per of [4, 8, 16] as const) {
        const project = hum(bars, per);
        for (const style of BAND_STYLES) {
          const versions = make(project, style.id);
          expect(versions.map((version) => version.label)).toEqual(['Simple', 'Different', 'Full']);
          for (const version of versions) {
            expect(version.project.channels.map((channel) => channel.name)).toEqual(['Melody 1', `${style.label} drums`, `${style.label} bass`, `${style.label} chords`]);
            expect(version.project.channels[0]).toEqual(project.channels[0]);
            const [, drums, bass, chords] = version.project.channels;
            expect(drums!.lanes!.some((lane) => lane.steps[0])).toBe(true);
            expect(drums!.lanes!.every((lane) => lane.steps.length === totalSteps(project))).toBe(true);
            for (const event of [...bass!.notes, ...chords!.notes, ...(chords!.chordEvents ?? [])]) {
              expect(Number.isInteger(event.step) && event.step >= 0).toBe(true);
              expect(event.durationSteps).toBeGreaterThanOrEqual(1);
              expect(event.step + event.durationSteps).toBeLessThanOrEqual(totalSteps(project));
            }
            expect(new Set(bass!.notes.map((note) => note.id)).size).toBe(bass!.notes.length);
            expect(new Set(chords!.notes.map((note) => note.id)).size).toBe(chords!.notes.length);
            // Other parts can read the chords back from the band.
            expect(chordsOfTrack(chords!), `${style.id} ${version.id} ${bars}×${per}`).toEqual(version.chords);
          }
          // Three different bands.
          expect(new Set(versions.map((version) => JSON.stringify(version.project.channels.slice(1)))).size).toBe(3);
        }
      }
    }
  });

  it('plays the bass on the root of every chord, low, and its fifth', () => {
    const bass = bandBass([chord(0, 48), chord(16, 57, 'minor'), chord(32, 59, 'diminished')], 'R-------F-------', 16);
    expect(bass.map((note) => [note.step, note.pitch, note.durationSteps])).toEqual([[0, 36, 8], [8, 43, 8], [16, 33, 8], [24, 40, 8], [32, 35, 8], [40, 41, 8]]);
    // Offbeats stay offbeats; a chord that would wait longer than a beat starts at once.
    expect(bandBass([chord(0, 48)], '..R-..R-..R-..R-', 16).map((note) => note.step)).toEqual([2, 6, 10, 14]);
    expect(bandBass([chord(8, 48, 'major', 8)], 'R---------------', 16).map((note) => [note.step, note.durationSteps])).toEqual([[8, 8]]);
  });

  it('strikes or breaks the chords on keys over a held root', () => {
    const struck = bandKeys([chord(0, 48)], 'C-------C-------', 16);
    expect(struck[0]).toMatchObject({ step: 0, pitch: 36, durationSteps: 16 });
    expect(struck.slice(1).map((note) => note.step)).toEqual([0, 0, 0, 8, 8, 8]);
    const broken = bandKeys([chord(0, 48)], '1.2.3.4.3.2.3.2.', 16).slice(1);
    expect(broken.map((note) => note.step)).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
    expect(broken[3]!.pitch).toBe(broken[0]!.pitch + 12);
    expect(broken.every((note) => note.step + note.durationSteps === 16)).toBe(true);
  });

  it('writes the chords into a guitar chord row, or straight as strums when a row cannot hold them', () => {
    const chords = [chord(0, 48, 'major', 24), chord(24, 57, 'minor7', 8)];
    const text = chordRowText(chords, 16, 2)!;
    expect(text).toBe('C | C Am7');
    expect(layoutChordRow(text, 16, 2).chords.map((item) => [item.step, item.root, item.quality])).toEqual([[0, 48, 'major'], [16, 48, 'major'], [24, 57, 'minor7']]);
    expect(layoutChordRow(chordRowText([chord(0, 48, 'major', 8), chord(8, 50, 'minor', 8)], 16, 1)!, 16, 1).chords.map((item) => item.step)).toEqual([0, 8]);
    expect(chordRowText([chord(0, 48, 'major', 12), chord(12, 50, 'minor', 20)], 16, 2)).toBeUndefined();

    const odd = { ...addChannel(hum(2), 'Own chords', 'nylon-chords') };
    const own = updateChannel(odd, odd.channels.at(-1)!.id, { chordEvents: [
      { id: 'a', step: 0, root: 48, quality: 'major', articulation: 'down-strum', durationSteps: 12 },
      { id: 'b', step: 12, root: 53, quality: 'major', articulation: 'down-strum', durationSteps: 20 },
    ] });
    const guitar = track(make(own, 'rock')[0]!.project, 'Rock chords');
    expect(guitar.chordRow).toBeUndefined();
    // The second chord carries on over the bar line.
    expect(guitar.chordEvents!.map((event) => [event.step, event.root])).toEqual([[0, 48], [4, 48], [8, 48], [12, 53], [16, 53], [20, 53], [24, 53], [28, 53]]);
  });

  it('follows the chords the loop already has', () => {
    const base = addChannel(hum(1), 'Own chords', 'nylon-chords');
    const project = updateChannel(base, base.channels.at(-1)!.id, { chordEvents: [{ id: 'a', step: 0, root: 50, quality: 'minor', articulation: 'down-strum', durationSteps: 16 }] });
    expect(bandOf(project).parts).toEqual(['drums', 'bass']);
    const versions = make(project, 'pop', ['drums', 'bass']);
    expect(versions.every((version) => !version.chords.length)).toBe(true);
    expect(versions.every((version) => track(version.project, 'Pop bass').notes[0]!.pitch === 38)).toBe(true);
    // Without a melody too.
    const alone = { ...project, channels: project.channels.slice(1) };
    expect(make(alone, 'pop', ['bass'])).toHaveLength(3);
    expect(make({ ...project, channels: [] })).toEqual([]);
  });

  it('swaps the band for another style in place, keeps a changed volume and drops parts that were left out', () => {
    const pop = make(hum(), 'pop')[0]!.project;
    const popBass = track(pop, 'Pop bass');
    const mixed = updateChannel(pop, popBass.id, { volume: 0.33 });
    expect(bandOf(mixed)).toEqual({ style: 'pop', parts: ['drums', 'bass', 'chords'] });
    expect(chordsBesideBand(mixed)).toEqual([]);
    const rock = make(mixed, 'rock', ['bass', 'chords'])[2]!.project;
    expect(rock.channels.map((channel) => channel.name)).toEqual(['Melody 1', 'Rock bass', 'Rock chords']);
    expect(rock.channels[1]).toMatchObject({ id: popBass.id, volume: 0.33 });
    expect(rock.channels[2]).toMatchObject({ volume: BAND_STYLES.find((style) => style.id === 'rock')!.level.chords });
    expect(bandOf(rock)).toEqual({ style: 'rock', parts: ['bass', 'chords'] });
    expect(rock.channels[2]!.chordRow).toMatchObject({ pattern: 'power' });
  });

  it('needs room for every part, and only the parts that are missing', () => {
    let full = hum();
    while (full.channels.length < MAX_CHANNELS - 2) full = addChannel(full, 'Extra', 'grand-piano');
    expect(make(full)).toEqual([]);
    expect(make(full, 'pop', ['drums', 'bass'])).toHaveLength(3);
    const drummed = make(hum(), 'pop', ['drums'])[0]!.project;
    expect(bandOf(updateChannel(drummed, 'mel', { mute: true })).parts).toEqual(['drums']);
    expect(bandOf(hum()).parts).toEqual(['drums', 'bass', 'chords']);
  });

  it('leads round with a fill and a crash in the Full version of a longer loop', () => {
    const drums = track(make(hum(4), 'rock')[2]!.project, 'Rock drums');
    const lane = (id: string) => drums.lanes!.find((item) => item.id === id)!.steps.flatMap((on, step) => (on ? [step] : []));
    expect(lane('crash')).toEqual([0]);
    expect(lane('tom-low')).toEqual([63]);
    expect(lane('hat-open').at(-1)).toBe(56);
    expect(track(make(hum(1), 'rock')[2]!.project, 'Rock drums').lanes!.find((item) => item.id === 'tom-low')!.steps).not.toContain(true);
  });

  it('stays a band after it was saved', () => {
    const band = make(hum(), 'ballad')[1]!.project;
    expect(bandOf(normalizeProject(JSON.stringify(band))!)).toEqual({ style: 'ballad', parts: ['drums', 'bass', 'chords'] });
  });
});
