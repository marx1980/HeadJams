import { performChord, voiceChordSequence } from './guitar/performer';
import { findSound } from './sounds';
import { guitarChordPitches } from '../model/music';
import { audibleChannels, channelsForPlaybackStep, type Channel, type ChordEvent, type KitLane, type Project, type SoundDef } from '../model/project';
import { bpmAtStep, songSteps } from '../model/tempo';
import { songParts } from '../model/songSections';
import { stepDuration, stepDurationWithSwing } from '../audio/scheduler';

/**
 * File › Export MIDI (plan.md F2): the song as a Standard MIDI File, one track per track that is heard, with its tempo
 * changes and section names. Notes are on the grid (with the song's swing), without strums and phrasing, so another
 * program gets clean notes to work with.
 */

/** Ticks per quarter note. */
export const TICKS_PER_BEAT = 480;
const DRUM_CHANNEL = 9;
const DEFAULT_VELOCITY = 100;

/** General MIDI instrument (0-based) for each built-in sound. */
const PROGRAMS: Readonly<Record<string, number>> = {
  'keys-1': 4, 'keys-2': 1, 'keys-3': 16, 'grand-piano': 0, 'electric-piano': 4, 'church-organ': 19,
  marimba: 12, glockenspiel: 9, xylophone: 13, 'tubular-bells': 14, timpani: 47,
  'strings-1': 48, 'strings-2': 45, 'strings-3': 50, strings: 48, harp: 46, 'pizzicato-strings': 45, viola: 41, contrabass: 43,
  'brass-1': 62, 'brass-2': 73, 'brass-3': 71, brass: 61, flute: 73, clarinet: 71, 'french-horn': 60, bassoon: 70, oboe: 68, piccolo: 72, tuba: 58,
  'soprano-sax': 64, 'alto-sax': 65, 'tenor-sax': 66, 'baritone-sax': 67,
  'guitar-acoustic-1': 24, 'guitar-acoustic-2': 25, 'guitar-electric-1': 27, 'guitar-electric-2': 28, 'guitar-electric-3': 31,
  'guitar-chord-acoustic': 25, 'guitar-chord-clean': 27, 'guitar-chord-crunch': 29, 'guitar-chord-power': 30,
  'nylon-guitar': 24, 'nylon-chords': 24, 'clean-guitar': 27, 'clean-chords': 27, 'clean-chords-tight': 27,
  'bass-1': 39, 'bass-2': 38, 'bass-3': 38, 'bass-4': 38, 'bass-5': 39, 'bass-6': 33, 'bass-7': 34, 'bass-8': 36, 'electric-bass': 33,
  'lead-1': 80, 'lead-2': 81, 'lead-3': 85, 'lead-4': 98, 'lead-6': 81, 'lead-7': 80, 'lead-8': 89, 'lead-9': 84,
};
/** For sounds of your own: by family, then piano. */
const FAMILY_PROGRAMS: Readonly<Record<string, number>> = { Keys: 0, Strings: 48, 'Brass & Winds': 61, Guitars: 24, Bass: 33, Synths: 81, FX: 98 };

/** General MIDI drum for each built-in drum sound. */
const DRUMS: Readonly<Record<string, number>> = {
  'snare-5': 37, 'acoustic-sidestick': 37, 'acoustic-hat-half': 46, 'hat-3': 46, 'hat-5': 44, 'tom-1': 45, 'tom-2': 47, 'tom-3': 50, 'cymbal-2': 51,
  'perc-1': 37, 'perc-2': 56, 'perc-3': 82, 'perc-4': 64, 'perc-5': 60, 'perc-6': 76, 'perc-7': 54, 'perc-8': 70,
};
const DRUM_GROUPS: Readonly<Record<string, number>> = {
  Kick: 36, Snare: 38, Clap: 39, 'Hi-Hat': 42, Toms: 47, Cymbal: 49, 'Hand Percussion': 63, Shakers: 70, Auxiliary: 56,
};

const isDrum = (sound: SoundDef) => (sound.category === 'Drums' || sound.category === 'Percussion') && sound.playbackMode !== 'notes';
const drumNote = (sound: SoundDef) => DRUMS[sound.id] ?? sound.instrumentNote ?? DRUM_GROUPS[sound.subcategory ?? ''] ?? 39;
/** Keys that stand for the same kind of drum. */
const SAME_DRUM: readonly (readonly number[])[] = [
  [35, 36], [38, 40], [42, 44], [37, 38, 39, 40], [42, 44, 46], [41, 43, 45, 47, 48, 50], [49, 51, 52, 53, 55, 57, 59],
];
const nearest = (notes: readonly number[], key: number) => notes.reduce((best, note) => Math.abs(note - key) < Math.abs(best - key) ? note : best, notes[0]!);
/**
 * The lane of a kit that a key plays: by its General MIDI drum, else the closest one the kit has. Keys above and below
 * the drums play them too, octave by octave (C kick, D snare, F sharp closed hat), so any keyboard reaches them.
 */
export function laneForKey(project: Project, lanes: readonly KitLane[], pitch: number): KitLane | undefined {
  if (!lanes.length) return undefined;
  const notes = lanes.map((lane) => { const sound = findSound(project, lane.soundId); return sound ? drumNote(sound) : -1; });
  const key = pitch >= 35 && pitch <= 59 ? pitch : 36 + pitch % 12;
  for (const drums of [[pitch], [key], ...SAME_DRUM.filter((same) => same.includes(key))]) {
    const found = notes.filter((note) => drums.includes(note));
    if (found.length) return lanes[notes.indexOf(nearest(found, key))];
  }
  const closest = nearest(notes, key);
  // A kit of other drums (a cowbell, a shaker): its lanes in turn.
  return lanes[Math.abs(closest - key) <= 5 ? notes.indexOf(closest) : key % lanes.length];
}
const program = (sound: SoundDef | undefined) => (sound && (PROGRAMS[sound.id] ?? FAMILY_PROGRAMS[sound.category])) ?? 0;
/** The pitch a grid hit plays on a sound that has one. */
const hitPitch = (sound: SoundDef) => sound.instrumentNote ?? (sound.instrumentId ? 60 : Math.round(69 + 12 * Math.log2(Math.max(20, sound.params.freq) / 440)));

export interface MidiNote { tick: number; ticks: number; pitch: number; velocity: number }
export interface MidiTrack { name: string; channel: number; program?: number; volume: number; pan: number; notes: MidiNote[] }
export interface MidiSong { name: string; tempos: { tick: number; bpm: number }[]; markers: { tick: number; name: string }[]; ticks: number; tracks: MidiTrack[] }

function chordPitches(sound: SoundDef, channel: Channel, event: ChordEvent, seed: number): number[] {
  if (sound.instrumentId) {
    const voicing = voiceChordSequence(channel.chordEvents ?? []).get(event.id);
    return voicing ? [...new Set(performChord(event, voicing, `${seed}:${channel.id}:${event.id}`).map((stroke) => stroke.pitch))] : [];
  }
  const all = guitarChordPitches(event.root, event.quality, event.articulation);
  return event.strings?.length
    ? [...new Set(event.strings.map((index) => all[Math.max(1, Math.min(all.length, Math.round(index))) - 1]!))]
    : all;
}

/** Notes of one pitch never overlap: the later one takes over. */
function separate(notes: MidiNote[]): MidiNote[] {
  const sorted = [...notes].sort((a, b) => a.tick - b.tick || a.pitch - b.pitch || b.ticks - a.ticks);
  const last = new Map<number, MidiNote>();
  return sorted.filter((note) => {
    const before = last.get(note.pitch);
    if (before?.tick === note.tick) return false;
    if (before && before.tick + before.ticks > note.tick) before.ticks = note.tick - before.tick;
    last.set(note.pitch, note);
    return true;
  });
}

/** One pass of the song (or the loop) as notes in ticks. */
export function midiSong(p: Project): MidiSong {
  const steps = songSteps(p);
  const stepTicks = TICKS_PER_BEAT * 4 / p.noteLength;
  const straight = stepDuration(p.bpm, p.noteLength);
  // Off steps move with the swing; every pair of steps still fills its place.
  const late = (stepDurationWithSwing(p.bpm, p.noteLength, p.swingTemplate, 0) / straight - 1) * stepTicks;
  const tickOf = (step: number) => Math.round(step * stepTicks + (Math.floor(step) % 2 ? late : 0));
  const tracks = new Map<string, { channel: Channel; sound?: SoundDef; notes: MidiNote[] }>();
  const tempos: MidiSong['tempos'] = [];
  for (let step = 0; step < steps; step++) {
    const bpm = bpmAtStep(p, step);
    if (tempos.at(-1)?.bpm !== bpm) tempos.push({ tick: Math.round(step * stepTicks), bpm });
    for (const { channels, localStep } of channelsForPlaybackStep(p, step)) {
      for (const channel of audibleChannels({ ...p, channels })) {
        const sound = findSound(p, channel.soundId);
        const track = tracks.get(channel.id) ?? { channel, sound, notes: [] };
        const add = (pitch: number, length: number, velocity = DEFAULT_VELOCITY / 127) => {
          const end = Math.min(steps, step + Math.max(0.25, length));
          track.notes.push({
            tick: tickOf(step), ticks: Math.max(1, tickOf(end) - tickOf(step)), pitch: Math.max(0, Math.min(127, Math.round(pitch))),
            velocity: Math.max(1, Math.min(127, Math.round(velocity * 127))),
          });
        };
        const gridStep = channel.lengthSteps ? localStep % channel.lengthSteps : localStep;
        if (sound && channel.steps[gridStep]) add(isDrum(sound) ? drumNote(sound) : hitPitch(sound), 1, sound.instrumentVelocity === undefined ? undefined : sound.instrumentVelocity / 127);
        for (const lane of channel.lanes ?? []) {
          const laneSound = lane.mute || !lane.steps[gridStep] ? undefined : findSound(p, lane.soundId);
          if (laneSound) add(drumNote(laneSound), 1);
        }
        for (const note of channel.notes) if (note.step === localStep) add(sound && isDrum(sound) ? drumNote(sound) : note.pitch, note.durationSteps, note.velocity);
        if (sound?.playbackMode === 'chord') {
          for (const event of channel.chordEvents ?? []) {
            if (event.step === localStep) chordPitches(sound, channel, event, p.seed ?? 1).forEach((pitch) => add(pitch, event.articulation === 'muted' ? 0.5 : event.durationSteps, event.velocity));
          }
        }
        if (track.notes.length) tracks.set(channel.id, track);
      }
    }
  }
  let melodic = 0;
  const order = new Map(p.channels.map((channel, index) => [channel.id, index]));
  const found = [...tracks.values()].sort((a, b) => (order.get(a.channel.id) ?? 99) - (order.get(b.channel.id) ?? 99));
  return {
    name: p.name,
    tempos,
    markers: p.arrangement.length ? songParts(p).filter((part) => part.name).map((part) => ({ tick: Math.round(part.from * stepTicks), name: part.name })) : [],
    ticks: Math.round(steps * stepTicks),
    tracks: found.map(({ channel, sound, notes }) => {
      const drums = Boolean(channel.lanes) || Boolean(sound && isDrum(sound));
      // Channel 10 is for drums; the other fifteen are shared out in turn.
      const midiChannel = drums ? DRUM_CHANNEL : melodic % 15 < DRUM_CHANNEL ? melodic % 15 : melodic % 15 + 1;
      if (!drums) melodic++;
      return { name: channel.name, channel: midiChannel, ...(drums ? {} : { program: program(sound) }), volume: channel.volume, pan: channel.pan, notes: separate(notes) };
    }),
  };
}

function variable(value: number): number[] {
  const bytes = [value & 0x7f];
  for (let rest = value >>> 7; rest > 0; rest >>>= 7) bytes.unshift((rest & 0x7f) | 0x80);
  return bytes;
}

const text = (type: number, value: string): number[] => {
  const bytes = [...new TextEncoder().encode(value)];
  return [0xff, type, ...variable(bytes.length), ...bytes];
};

/** A track chunk; at the same tick notes end before others start. */
function chunk(events: { tick: number; order?: number; data: number[] }[], end: number): number[] {
  const body: number[] = [];
  let at = 0;
  for (const event of [...events].sort((a, b) => a.tick - b.tick || (a.order ?? 0) - (b.order ?? 0))) {
    body.push(...variable(event.tick - at), ...event.data);
    at = event.tick;
  }
  body.push(...variable(Math.max(0, end - at)), 0xff, 0x2f, 0);
  const { length } = body;
  return [0x4d, 0x54, 0x72, 0x6b, length >>> 24, (length >>> 16) & 0xff, (length >>> 8) & 0xff, length & 0xff, ...body];
}

/** The song as a type 1 Standard MIDI File. */
export function encodeMidi(song: MidiSong): Uint8Array {
  const conductor = chunk([
    { tick: 0, data: text(0x03, song.name) },
    { tick: 0, data: [0xff, 0x58, 4, 4, 2, 24, 8] },
    ...song.tempos.map(({ tick, bpm }) => {
      const beat = Math.round(60_000_000 / bpm);
      return { tick, data: [0xff, 0x51, 3, beat >>> 16, (beat >>> 8) & 0xff, beat & 0xff] };
    }),
    ...song.markers.map(({ tick, name }) => ({ tick, data: text(0x06, name) })),
  ], song.ticks);
  const tracks = song.tracks.map((track) => chunk([
    { tick: 0, data: text(0x03, track.name) },
    ...(track.program === undefined ? [] : [{ tick: 0, data: [0xc0 | track.channel, track.program] }]),
    // General MIDI hears the volume control squared.
    { tick: 0, data: [0xb0 | track.channel, 7, Math.round(127 * Math.sqrt(Math.max(0, Math.min(1, track.volume))))] },
    { tick: 0, data: [0xb0 | track.channel, 10, Math.max(0, Math.min(127, Math.round(64 + 63 * track.pan)))] },
    ...track.notes.flatMap((note) => [
      { tick: note.tick, order: 2, data: [0x90 | track.channel, note.pitch, note.velocity] },
      { tick: note.tick + note.ticks, order: 1, data: [0x80 | track.channel, note.pitch, 64] },
    ]),
  ], song.ticks));
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length + 1, TICKS_PER_BEAT >>> 8, TICKS_PER_BEAT & 0xff];
  return Uint8Array.from([header, conductor, ...tracks].flat());
}
