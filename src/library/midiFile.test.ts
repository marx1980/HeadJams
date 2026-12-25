import { describe, expect, it } from 'vitest';
import { encodeMidi, laneForKey, midiSong, TICKS_PER_BEAT } from './midiFile';
import { addKitChannel, findDrumKit } from './drumKits';
import { createChannel, createProject, setLoopBars, updateChannel, type Project } from '../model/project';
import { buildSong, templateSections } from '../model/songBuilder';
import { setTempoChange } from '../model/tempo';

const BAR = TICKS_PER_BEAT * 4;
const note = (step: number, pitch: number, durationSteps: number, velocity?: number) => ({ id: `${step}-${pitch}`, step, pitch, durationSteps, ...(velocity === undefined ? {} : { velocity }) });

function band(): Project {
  let p: Project = { ...createProject('Tune'), loopBars: 1, bpm: 100, channels: [] };
  p = addKitChannel(p, findDrumKit('acoustic-kit')!);
  const kit = p.channels[0]!;
  p = updateChannel(p, kit.id, { lanes: kit.lanes!.map((lane) => ({ ...lane, steps: Array.from({ length: 16 }, (_, step) => lane.id === 'kick' ? step % 8 === 0 : lane.id === 'snare' && step === 4) })) });
  return { ...p, channels: [
    ...p.channels,
    { ...createChannel('mel', 'Melody', 'alto-sax', 16), volume: 0.81, pan: -0.5, notes: [note(0, 60, 4, 1), note(4, 64, 8)] },
    { ...createChannel('gtr', 'Guitar', 'nylon-chords', 16), chordEvents: [{ id: 'c', step: 8, root: 48, quality: 'major', articulation: 'down-strum', durationSteps: 8, velocity: 0.5 }] },
    { ...createChannel('bass', 'Bass', 'bass-1', 16), steps: Array.from({ length: 16 }, (_, step) => step === 2) },
  ] };
}

/** A small reader, to check the bytes and not the code that wrote them. */
function read(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer);
  const ascii = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  expect(ascii(0)).toBe('MThd');
  const [format, count, division] = [view.getUint16(8), view.getUint16(10), view.getUint16(12)];
  const tracks: { tick: number; data: number[] }[][] = [];
  let at = 14;
  for (let track = 0; track < count; track++) {
    expect(ascii(at)).toBe('MTrk');
    const end = at + 8 + view.getUint32(at + 4);
    at += 8;
    const events: { tick: number; data: number[] }[] = [];
    let tick = 0;
    const number = () => { let value = 0; let byte: number; do { byte = bytes[at++]!; value = value << 7 | byte & 0x7f; } while (byte & 0x80); return value; };
    while (at < end) {
      tick += number();
      const status = bytes[at]!;
      const start = at;
      if (status === 0xff) { at += 2; const length = number(); at += length; } else at += (status & 0xf0) === 0xc0 ? 2 : 3;
      events.push({ tick, data: [...bytes.subarray(start, at)] });
    }
    expect(at).toBe(end);
    expect(events.at(-1)!.data).toEqual([0xff, 0x2f, 0]);
    tracks.push(events);
  }
  expect(at).toBe(bytes.length);
  return { format, division, tracks };
}
const textOf = (event: { data: number[] }) => new TextDecoder().decode(Uint8Array.from(event.data.slice(3)));

describe('MIDI file', () => {
  it('writes one track per instrument with its name, instrument and notes', () => {
    const song = midiSong(band());
    expect(song.tracks.map((track) => [track.name, track.channel, track.program])).toEqual([
      ['Acoustic Kit', 9, undefined], ['Melody', 0, 65], ['Guitar', 1, 24], ['Bass', 2, 39],
    ]);
    const [kit, melody, guitar, bass] = song.tracks;
    expect(kit!.notes.map((item) => [item.tick, item.pitch])).toEqual([[0, 36], [480, 38], [960, 36]]);
    expect(melody!.notes).toEqual([{ tick: 0, ticks: 480, pitch: 60, velocity: 127 }, { tick: 480, ticks: 960, pitch: 64, velocity: 100 }]);
    expect(new Set(guitar!.notes.map((item) => item.pitch % 12))).toEqual(new Set([0, 4, 7]));
    expect(guitar!.notes.every((item) => item.tick === 960 && item.ticks === 960 && item.velocity === 64)).toBe(true);
    expect(bass!.notes).toEqual([{ tick: 240, ticks: 120, pitch: 33, velocity: 100 }]);
  });

  it('is a file that others can read', () => {
    const { format, division, tracks } = read(encodeMidi(midiSong({ ...band(), name: 'Pjesma · šum' })));
    expect([format, division, tracks.length]).toEqual([1, 480, 5]);
    expect(textOf(tracks[0]![0]!)).toBe('Pjesma · šum');
    expect(tracks[0]!.find((event) => event.data[1] === 0x51)!.data.slice(3)).toEqual([0x09, 0x27, 0xc0]); // 600 000 µs
    const melody = tracks[2]!;
    expect(textOf(melody[0]!)).toBe('Melody');
    expect(melody.slice(1, 4).map((event) => event.data)).toEqual([[0xc0, 65], [0xb0, 7, 114], [0xb0, 10, 33]]);
    // The first note ends before the next begins, at the same tick.
    expect(melody.slice(4, 8).map((event) => [event.tick, event.data[0], event.data[1]])).toEqual([[0, 0x90, 60], [480, 0x80, 60], [480, 0x90, 64], [1440, 0x80, 64]]);
    for (const track of tracks) expect(track.at(-1)!.tick).toBe(BAR);
  });

  it('follows the song: sections, silent tracks and tempo changes', () => {
    let p = band();
    p = buildSong(p, templateSections(p, 'full'));
    p = setTempoChange(p, 2, 140);
    const song = midiSong(p);
    expect(song.markers.slice(0, 3)).toEqual([{ tick: 0, name: 'Intro' }, { tick: BAR, name: 'Verse' }, { tick: 2 * BAR, name: 'Chorus' }]);
    expect(song.tempos).toEqual([{ tick: 0, bpm: 100 }, { tick: 2 * BAR, bpm: 140 }]);
    expect(song.ticks).toBe(6 * BAR);
    // The Intro leaves out the drums and the bass.
    expect(song.tracks.find((track) => track.name === 'Bass')!.notes[0]!.tick).toBe(BAR + 240);
    expect(midiSong(updateChannel(p, 'mel', { mute: true })).tracks.map((track) => track.name)).not.toContain('Melody');
    const glide = setTempoChange(setLoopBars(band(), 4), 1, 120, 1);
    expect(midiSong(glide).tempos).toHaveLength(17);
  });

  it('keeps the swing, and never overlaps notes of one pitch', () => {
    const offbeats = updateChannel(band(), 'mel', { notes: [note(2, 60, 1), note(3, 62, 1)] });
    const swung = midiSong({ ...offbeats, swingTemplate: 'triplet' });
    expect(swung.tracks[1]!.notes.map((item) => [item.tick, item.ticks])).toEqual([[240, 160], [400, 80]]);
    expect(swung.ticks).toBe(BAR);
    const p = updateChannel(band(), 'mel', { notes: [note(0, 60, 8), note(3, 60, 2), { ...note(3, 60, 1), id: 'twin' }, note(15, 62, 9)] });
    expect(midiSong(p).tracks[1]!.notes.map((item) => [item.tick, item.ticks])).toEqual([[0, 360], [360, 240], [1800, 120]]);
  });

  it('gives more than nine instruments a channel each, and none the one for drums', () => {
    const p: Project = { ...band(), channels: Array.from({ length: 12 }, (_, i) => ({ ...createChannel(`c${i}`, `T${i}`, 'grand-piano', 16), notes: [note(0, 60, 1)] })) };
    expect(midiSong(p).tracks.map((track) => track.channel)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12]);
  });
});

describe('playing a kit from the keys', () => {
  const played = (kitId: string, ...keys: number[]) => {
    const p = addKitChannel({ ...createProject('k'), channels: [] }, findDrumKit(kitId)!);
    return keys.map((key) => laneForKey(p, p.channels[0]!.lanes!, key)?.id);
  };
  it('puts General MIDI drums on their lanes', () => {
    expect(played('acoustic-kit', 36, 37, 38, 42, 44, 46, 45, 47, 50, 49, 51)).toEqual([
      'kick', 'sidestick', 'snare', 'hat-closed', 'hat-pedal', 'hat-open', 'tom-low', 'tom-mid', 'tom-high', 'crash', 'ride',
    ]);
  });
  it('uses the closest drum a smaller kit has', () => {
    expect(played('808-kit', 35, 40, 44, 50)).toEqual(['kick', 'snare', 'hat-closed', 'tom-mid']);
  });
  it('reaches the drums from any octave of a small keyboard', () => {
    expect(played('studio-kit', 24, 60, 62, 66, 72)).toEqual(['kick', 'kick', 'snare', 'hat-closed', 'kick']);
  });
  it('reaches every lane of a kit of other drums', () => {
    expect(new Set(played('percussion-kit', 60, 61, 62, 63, 64, 65))).toEqual(new Set(['hand-percussion', 'shaker', 'cowbell']));
  });
});
