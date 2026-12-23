import { describe, expect, it } from 'vitest';
import { addArrangementClip, addPattern, createChannel, createProject, updateChannel, type Project } from './project';
import { buildSong, templateSections } from './songBuilder';
import {
  addSection, changeSection, copySection, heardIn, keepSectionSizes, moveSection, nextSectionName, partProgress, removeSection, sectionDensity, songParts,
} from './songSections';
import { normalizeProject } from './storage';

const note = (id: string, pitch = 60) => ({ id, step: 0, pitch, durationSteps: 4 });

/** One bar: a melody, a bass and a made harmony. */
function band(): Project {
  const p = createProject('s');
  return {
    ...p, channels: [
      { ...createChannel('mel', 'Melody', 'grand-piano', 16), notes: [note('m')] },
      { ...createChannel('bass', 'Bass', 'electric-bass', 16), notes: [note('b', 36)] },
      { ...createChannel('har', 'Harmony', 'strings', 16), notes: [note('h', 64)], generatedMetadata: { generatedBy: 'arrangement-assistant', kind: 'harmony-generation', sourceChannelId: 'mel', confidence: 1 } },
    ],
  };
}
const fullSong = () => buildSong(band(), templateSections(band(), 'full'));
/** name:first bar+bars of every part, in the order they play. */
const plan = (p: Project) => songParts(p).map((part) => `${part.name || '-'}:${part.from / 16}+${part.steps / 16}`).join(' ');
const clipOf = (p: Project, index: number) => songParts(p)[index]!.clip!;

describe('song sections', () => {
  it('shows the loop as one part, and gaps between sections as empty ones', () => {
    expect(plan(band())).toBe('Loop:0+1');
    let p = addPattern(band(), 'A');
    p = addArrangementClip(p, p.currentPatternId!, 16, 16);
    expect(plan(p)).toBe('-:0+1 A:1+1');
    expect(songParts(p)[0]!.channels).toEqual([]);
  });

  it('knows which tracks are heard in a part', () => {
    const [part] = songParts(band());
    expect(['mel', 'bass', 'har', 'none'].map((id) => heardIn(part!, id))).toEqual([true, true, true, false]);
    expect(heardIn({ ...part!, muted: ['bass'] }, 'bass')).toBe(false);
    const solo = updateChannel(band(), 'mel', { solo: true });
    expect(['mel', 'bass'].map((id) => heardIn(songParts(solo)[0]!, id))).toEqual([true, false]);
    const muted = updateChannel(band(), 'mel', { mute: true });
    expect(heardIn(songParts(muted)[0]!, 'mel')).toBe(false);
    const empty = updateChannel(band(), 'mel', { notes: [] });
    expect(heardIn(songParts(empty)[0]!, 'mel')).toBe(false);
  });

  it('says how far a part has played', () => {
    const p = fullSong();
    const [intro, verse] = songParts(p);
    expect(partProgress(p, intro!, 4)).toBe(0.25);
    expect(partProgress(p, verse!, 4)).toBeUndefined();
    expect(partProgress(p, verse!, 24)).toBe(0.5);
    expect(partProgress(p, intro!, null)).toBeUndefined();
    expect(partProgress(p, intro!, 6 * 16)).toBe(0); // the song starts over
  });

  it('adds what usually follows', () => {
    let p = band();
    const names: string[] = [];
    for (let i = 0; i < 6; i += 1) { names.push(nextSectionName(p)); p = addSection(p).project; }
    expect(names).toEqual(['Verse', 'Chorus', 'Verse', 'Chorus', 'Outro', 'Verse']);
    expect(plan(p)).toBe('Verse:0+1 Chorus:1+1 Verse:2+1 Chorus:3+1 Outro:4+1 Verse:5+1');
    expect(p.patterns).toHaveLength(1);
  });

  it('gives a new section the pattern on the grid first, then what its name played before', () => {
    let p = addSection(band()).project;
    const verse = p.currentPatternId!;
    p = addPattern(p, 'B');
    const second = addSection(p);
    p = second.project;
    expect(p.arrangement.find((clip) => clip.id === second.id)).toMatchObject({ section: 'Chorus', patternId: p.currentPatternId });
    p = addSection(p).project;
    expect(p.arrangement.at(-1)).toMatchObject({ section: 'Verse', patternId: verse });
  });

  it('sizes a section by leaving tracks out, and keeps the size when tracks are added', () => {
    let p = fullSong();
    expect(songParts(p).map((part) => sectionDensity(p, part.clip!))).toEqual(['sparse', 'medium', 'full', 'medium', 'full', 'sparse']);
    expect(clipOf(p, 0).mutedChannelIds).toEqual(['bass', 'har']);
    p = changeSection(p, clipOf(p, 0).id, { density: 'full' });
    expect(clipOf(p, 0).mutedChannelIds).toBeUndefined();
    p = changeSection(p, clipOf(p, 0).id, { density: 'sparse' });
    const later = { ...createChannel('sub', 'Bass 2', 'electric-bass', 16), notes: [note('s', 36)] };
    p = keepSectionSizes({ ...p, channels: [...p.channels, later] });
    expect(clipOf(p, 0).mutedChannelIds).toEqual(['bass', 'har', 'sub']);
    expect(clipOf(p, 2).mutedChannelIds).toBeUndefined();
    expect(normalizeProject(JSON.stringify(p))!.arrangement).toEqual(p.arrangement);
  });

  it('reads the size of a song saved before sizes were', () => {
    const p = fullSong();
    const old = { ...p, arrangement: p.arrangement.map(({ density: _density, ...clip }) => clip) };
    expect(songParts(old).map((part) => sectionDensity(old, part.clip!))).toEqual(['sparse', 'medium', 'full', 'medium', 'full', 'sparse']);
    expect(keepSectionSizes(old)).toBe(old);
  });

  it('names a section and gives it another pattern, moving what follows', () => {
    let p = fullSong();
    p = changeSection(p, clipOf(p, 1).id, { name: 'Bridge' });
    expect(songParts(p)[1]!.name).toBe('Bridge');
    p = addPattern(p, 'Long');
    p = { ...p, patterns: p.patterns.map((item) => item.name === 'Long' ? { ...item, lengthSteps: 32 } : item) };
    const long = p.patterns.at(-1)!;
    p = selectAway(p);
    p = changeSection(p, clipOf(p, 1).id, { patternId: long.id });
    expect(plan(p)).toBe('Intro:0+1 Bridge:1+2 Chorus:3+1 Verse:4+1 Chorus:5+1 Outro:6+1');
    expect(changeSection(p, 'none', { name: 'Verse' })).toBe(p);
  });

  it('moves, copies and removes sections without gaps', () => {
    let p = fullSong();
    p = changeSection(p, clipOf(p, 1).id, { name: 'Bridge' });
    const bridge = clipOf(p, 1).id;
    p = moveSection(p, bridge, 1);
    expect(plan(p)).toBe('Intro:0+1 Chorus:1+1 Bridge:2+1 Verse:3+1 Chorus:4+1 Outro:5+1');
    p = moveSection(moveSection(p, bridge, -1), bridge, -1);
    expect(plan(p)).toBe('Bridge:0+1 Intro:1+1 Chorus:2+1 Verse:3+1 Chorus:4+1 Outro:5+1');
    expect(moveSection(p, bridge, -1)).toBe(p);
    const copied = copySection(p, clipOf(p, 1).id);
    p = copied.project;
    expect(clipOf(p, 2).id).toBe(copied.id);
    expect(clipOf(p, 2)).toMatchObject({ section: 'Intro', density: 'sparse', mutedChannelIds: ['bass', 'har'] });
    expect(new Set(p.arrangement.map((clip) => clip.id)).size).toBe(7);
    p = removeSection(p, bridge);
    expect(plan(p)).toBe('Intro:0+1 Intro:1+1 Chorus:2+1 Verse:3+1 Chorus:4+1 Outro:5+1');
    for (const clip of p.arrangement) p = removeSection(p, clip.id);
    expect(plan(p)).toBe('Loop:0+1');
  });
});

/** Back to the first pattern, as a tap on it does. */
function selectAway(p: Project): Project {
  const first = p.patterns[0]!;
  return { ...p, currentPatternId: first.id, channels: first.channels };
}
