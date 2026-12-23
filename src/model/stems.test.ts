import { describe, expect, it } from 'vitest';
import { renderProject } from '../audio/render';
import { buildSong, templateSections } from './songBuilder';
import { heardTracks, trackAlone, trackFileName } from './stems';
import { createChannel, createProject, updateChannel, type Project } from './project';

function song(): Project {
  const p = createProject('s');
  const hits = (every: number) => Array.from({ length: 16 }, (_, step) => step % every === 0);
  const band: Project = {
    ...p, loopBars: 1, effects: { ...p.effects, reverb: 0.3, eqLow: 3 },
    channels: [
      { ...createChannel('kick', 'Kick', 'kick-1', 16), steps: hits(4), volume: 0.7 },
      { ...createChannel('mel', 'Melody', 'keys-1', 16), notes: [{ id: 'm', step: 0, pitch: 60, durationSteps: 8 }], pan: -0.4 },
      { ...createChannel('empty', 'Empty', 'keys-1', 16) },
      { ...createChannel('bass', 'Bass', 'bass-1', 16), notes: [{ id: 'b', step: 4, pitch: 36, durationSteps: 4 }], room: 0.5 },
    ],
  };
  return buildSong(band, templateSections(band, 'full'));
}

describe('tracks as files', () => {
  it('lists the tracks that are heard', () => {
    expect(heardTracks(song()).map((track) => track.name)).toEqual(['Kick', 'Melody', 'Bass']);
    expect(heardTracks(updateChannel(song(), 'mel', { mute: true })).map((track) => track.id)).toEqual(['kick', 'bass']);
    expect(heardTracks(updateChannel(song(), 'mel', { solo: true })).map((track) => track.id)).toEqual(['mel']);
  });

  it('adds up to the mix, with every track at its place in the song', () => {
    const p = song();
    const mix = renderProject(p, 8000);
    const stems = heardTracks(p).map(({ id }) => renderProject(trackAlone(p, id), 8000));
    for (const side of ['left', 'right'] as const) {
      let worst = 0;
      mix[side].forEach((value, i) => { worst = Math.max(worst, Math.abs(value - stems.reduce((sum, stem) => sum + (stem[side][i] ?? 0), 0))); });
      expect(worst).toBeLessThan(1e-4);
    }
  });

  it('names files so that every system can store them', () => {
    expect(trackFileName(0, 'Different chords · Guitar')).toBe('01 Different chords · Guitar.wav');
    expect(trackFileName(11, 'A/B: "x"?')).toBe('12 A B x.wav');
    expect(trackFileName(1, '//')).toBe('02 Track.wav');
  });
});
