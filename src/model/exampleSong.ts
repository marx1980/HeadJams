import { bandVersions, type BandVersionId } from '../library/band';
import { addChannel, createProject, setLoopBars, totalSteps, updateChannel, type NoteEvent, type Project } from './project';
import { buildSong, type Density } from './songBuilder';

/** The song on the first screen: two four-bar tunes in C, each with a band under it, laid out as sections. */

/** Notes and their lengths in sixteenths; "-" is a rest. */
const VERSE = 'E4 4 G4 4 G4 2 A4 2 G4 4  E4 4 C5 6 B4 2 A4 4  A4 4 C5 4 A4 2 G4 2 F4 4  G4 6 A4 2 B4 4 - 4';
const CHORUS = 'C5 6 D5 2 E5 4 G4 4  D5 6 C5 2 B4 4 G4 4  C5 6 D5 2 E5 4 C5 4  A4 4 C5 4 A4 6 - 2';
const SECTIONS: ReadonlyArray<[name: string, pattern: 'verse' | 'chorus', density: Density]> = [
  ['Intro', 'verse', 'sparse'], ['Verse', 'verse', 'full'], ['Chorus', 'chorus', 'full'], ['Verse', 'verse', 'full'], ['Chorus', 'chorus', 'full'],
];

const WHITE_KEYS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function tune(text: string): NoteEvent[] {
  let step = 0;
  return [...text.matchAll(/([A-G-])(\d?) (\d+)/g)].flatMap(([, key, octave, length]) => {
    const at = step;
    step += Number(length);
    return key === '-' ? [] : [{
      id: `tune-${at}`, step: at, pitch: 12 * (Number(octave) + 1) + WHITE_KEYS[key!]!, durationSteps: Number(length), velocity: at % 16 ? 0.8 : 0.9,
    }];
  });
}

/** A tune with one version of the band. */
function withBand(text: string, version: BandVersionId): Project {
  const empty = setLoopBars({ ...createProject('Example song'), bpm: 108, channels: [] }, 4);
  const notes = tune(text);
  const project = updateChannel(addChannel(empty, 'Melody', 'flute'), 'ch1', { notes, phrasing: 'natural' });
  return bandVersions(project, { style: 'electronic', parts: ['drums', 'bass', 'chords'], sourceId: 'ch1', notes, key: { root: 0, scaleId: 'major' } })
    .find((option) => option.id === version)!.project;
}

export function exampleSong(): Project {
  const patterns = { verse: withBand(VERSE, 'simple'), chorus: withBand(CHORUS, 'full') };
  const project: Project = {
    ...patterns.verse, currentPatternId: 'verse',
    patterns: [
      { id: 'verse', name: 'Verse', channels: patterns.verse.channels, lengthSteps: totalSteps(patterns.verse) },
      { id: 'chorus', name: 'Chorus', channels: patterns.chorus.channels, lengthSteps: totalSteps(patterns.chorus) },
    ],
  };
  return buildSong(project, SECTIONS.map(([name, patternId, density]) => ({ name, patternId, density })));
}
