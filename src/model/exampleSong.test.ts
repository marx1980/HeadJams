import { describe, expect, it } from 'vitest';
import { instrumentNeeds } from '../audio/sampler/instrumentStore';
import { exampleSong } from './exampleSong';
import { isWritten, totalSteps } from './project';
import { heardIn, songParts } from './songSections';
import { normalizeProject } from './storage';
import { songSeconds } from './tempo';

describe('example song', () => {
  const song = exampleSong();
  it('is a short song in sections, with a tune and a band in each pattern', () => {
    const parts = songParts(song);
    expect(parts.map((part) => part.name)).toEqual(['Intro', 'Verse', 'Chorus', 'Verse', 'Chorus']);
    expect(parts.map((part) => part.channels.filter((channel) => heardIn(part, channel.id)).length)).toEqual([2, 4, 4, 4, 4]);
    expect(songSeconds(song)).toBeGreaterThan(30);
    expect(songSeconds(song)).toBeLessThan(60);
    for (const pattern of song.patterns) {
      expect(pattern.channels.every(isWritten)).toBe(true);
      const tune = pattern.channels[0]!.notes;
      expect(tune.every((note, index) => note.step + note.durationSteps <= (tune[index + 1]?.step ?? totalSteps(song)))).toBe(true);
      expect(tune.every((note) => [0, 2, 4, 5, 7, 9, 11].includes(note.pitch % 12))).toBe(true);
    }
  });
  it('downloads only the flute, so it plays at once on a phone', () => {
    expect([...instrumentNeeds(song).keys()]).toEqual(['flute']);
  });
  it('is stored and opened unchanged', () => {
    expect(normalizeProject(JSON.stringify(song))).toMatchObject(JSON.parse(JSON.stringify(song)));
  });
});
