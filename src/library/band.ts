import { chordsInLoop, voice } from '../model/chordTrack';
import { putInTrack } from '../model/arrangement';
import { chordPitches, formatChordSymbol } from '../model/music';
import {
  addChannel, MAX_CHANNELS, removeChannel, updateChannel, type Channel, type NoteEvent, type Project,
} from '../model/project';
import { setChordRow } from '../model/chordRow';
import { channelRole } from '../model/songBuilder';
import { addKitChannel, findDrumKit } from './drumKits';
import { DEFAULT_CHORD_ROW, strumChords } from './guitar/patterns';
import { suggestProgressions, type DetectedKey, type ProgressionChord, type ProgressionStyle } from './progressions';

/**
 * One-tap band: drums, bass and chords in a style, made for a melody in one go. A style is data: what each part
 * plays, one character per sixteenth of a 4/4 bar, in three versions.
 *   Drums  x a hit
 *   Bass   R root, T third, F fifth, O octave; "-" holds the note
 *   Keys   C the whole chord, "-" holds it; 1–6 one tone from the lowest, ringing to the end of the chord
 *   Guitar a strum pattern from guitar/patterns.ts, by its id
 */

export type BandPart = 'drums' | 'bass' | 'chords';
export const BAND_PARTS: ReadonlyArray<{ id: BandPart; label: string }> = [
  { id: 'drums', label: 'Drums' },
  { id: 'bass', label: 'Bass' },
  { id: 'chords', label: 'Chords' },
];

export type BandVersionId = 'simple' | 'different' | 'full';

interface BandVersion {
  /** Which of the melody's progressions it plays. */
  chords: ProgressionStyle;
  drums: Record<string, string>;
  bass: string;
  /** Keys pattern, or a strum pattern's id when the style's chords are on a guitar. */
  play: string;
  /** Another sound for the chords than the style's. */
  sound?: string;
}

export interface BandStyle {
  id: string;
  label: string;
  kit: string;
  bass: string;
  sound: string;
  guitar?: boolean;
  /** Track volumes that keep the band a little under a melody at the default volume (measured, the kits and sounds differ a lot). */
  level: Record<BandPart, number>;
  versions: Record<BandVersionId, BandVersion>;
}

const BACKBEAT = '....x.......x...';
const EIGHTHS = 'x.x.x.x.x.x.x.x.';
const FOUR = 'x...x...x...x...';
const OFFBEATS = '..x...x...x...x.';
const HOLD = 'C---------------';

export const BAND_STYLES: readonly BandStyle[] = [
  {
    id: 'pop', label: 'Pop', kit: 'acoustic-kit', bass: 'electric-bass', sound: 'grand-piano',
    level: { drums: 0.9, bass: 0.65, chords: 0.4 },
    versions: {
      simple: { chords: 'simple', drums: { kick: 'x.......x.......', snare: BACKBEAT, 'hat-closed': EIGHTHS }, bass: 'R-------R-------', play: HOLD },
      different: { chords: 'different', drums: { kick: 'x.....x.x.......', snare: BACKBEAT, 'hat-closed': EIGHTHS }, bass: 'R-----R-----F---', play: 'C-----C-----C---' },
      full: { chords: 'simple', drums: { kick: 'x.....x.x.x.....', snare: BACKBEAT, 'hat-closed': 'x.x.x.x.x.x.x...', 'hat-open': '..............x.' }, bass: 'R-R-R-R-R-R-F-O-', play: 'C---C---C---C---' },
    },
  },
  {
    id: 'rock', label: 'Rock', kit: 'acoustic-kit', bass: 'electric-bass', sound: 'clean-chords', guitar: true,
    level: { drums: 1, bass: 0.65, chords: 0.45 },
    versions: {
      simple: { chords: 'simple', drums: { kick: 'x.......x.......', snare: BACKBEAT, 'hat-closed': EIGHTHS }, bass: 'R---R---R---R---', play: 'quarters' },
      different: { chords: 'different', drums: { kick: 'x.......x.x.....', snare: BACKBEAT, ride: FOUR }, bass: 'R-R-R-R-R-R-F-F-', play: 'rock' },
      full: { chords: 'simple', drums: { kick: 'x.x.....x.x.....', snare: BACKBEAT, 'hat-open': FOUR }, bass: 'R-R-R-R-R-R-R-O-', play: 'power' },
    },
  },
  {
    id: 'acoustic', label: 'Acoustic', kit: 'acoustic-kit', bass: 'electric-bass', sound: 'nylon-chords', guitar: true,
    level: { drums: 0.8, bass: 0.7, chords: 0.42 },
    versions: {
      simple: { chords: 'simple', drums: { kick: 'x.......x.......', sidestick: BACKBEAT }, bass: 'R-------F-------', play: 'folk' },
      different: { chords: 'different', drums: { kick: 'x.....x.x.......', sidestick: BACKBEAT, 'hat-pedal': OFFBEATS }, bass: 'R-----R-F-------', play: 'arp-updown' },
      full: { chords: 'colour', drums: { kick: 'x.....x.x.....x.', sidestick: BACKBEAT, 'hat-closed': EIGHTHS }, bass: 'R---F---R---F-O-', play: 'pop' },
    },
  },
  {
    id: 'hip-hop', label: 'Hip-hop', kit: '808-kit', bass: 'electric-bass', sound: 'electric-piano',
    level: { drums: 0.28, bass: 0.7, chords: 0.28 },
    versions: {
      simple: { chords: 'simple', drums: { kick: 'x......x..x.....', snare: BACKBEAT, 'hat-closed': EIGHTHS }, bass: 'R------R--R-----', play: HOLD },
      different: { chords: 'different', drums: { kick: 'x.....x...x.....', snare: BACKBEAT, 'hat-closed': 'x.x.x.x.x.x.x.xx' }, bass: 'R-----R---R---F-', play: 'C-----C---------' },
      full: { chords: 'colour', drums: { kick: 'x..x..x...x.....', snare: BACKBEAT, clap: BACKBEAT, 'hat-closed': 'x.xxx.x.x.xxx...', 'hat-open': '..............x.' }, bass: 'R--R--R---R-F-O-', play: 'C-----C---C-----' },
    },
  },
  {
    id: 'electronic', label: 'Electronic', kit: '808-kit', bass: 'bass-2', sound: 'lead-8',
    level: { drums: 0.27, bass: 0.45, chords: 0.18 },
    versions: {
      simple: { chords: 'simple', drums: { kick: FOUR, 'hat-open': OFFBEATS }, bass: '..R-..R-..R-..R-', play: HOLD },
      different: { chords: 'different', drums: { kick: FOUR, clap: BACKBEAT, 'hat-closed': OFFBEATS }, bass: 'R-R-R-R-R-R-R-R-', play: '..C-..C-..C-..C-', sound: 'lead-9' },
      full: { chords: 'colour', drums: { kick: FOUR, clap: BACKBEAT, 'hat-closed': 'xx.xxx.xxx.xxx.x', 'hat-open': OFFBEATS }, bass: '..RR..RR..RR..RO', play: 'C-.C-.C-.C-.C-C-', sound: 'lead-9' },
    },
  },
  {
    id: 'ballad', label: 'Ballad', kit: 'acoustic-kit', bass: 'electric-bass', sound: 'grand-piano',
    level: { drums: 0.8, bass: 0.75, chords: 0.38 },
    versions: {
      simple: { chords: 'simple', drums: { kick: 'x...............', sidestick: '........x.......', 'hat-closed': FOUR }, bass: 'R---------------', play: 'C-------C-------' },
      different: { chords: 'different', drums: { kick: 'x.........x.....', sidestick: '........x.......', 'hat-closed': EIGHTHS }, bass: 'R---------F-----', play: '1.2.3.4.3.2.3.2.' },
      full: { chords: 'colour', drums: { kick: 'x.....x...x.....', snare: '........x.......', ride: EIGHTHS }, bass: 'R-----R-R---F---', play: 'C---C---C---C---' },
    },
  },
];

export const BAND_VERSIONS: ReadonlyArray<{ id: BandVersionId; label: string }> = [
  { id: 'simple', label: 'Simple' },
  { id: 'different', label: 'Different' },
  { id: 'full', label: 'Full' },
];

/** Full plays these on the last beat of every fourth bar and of the loop. */
const FILLS: Record<string, Record<string, string>> = {
  'acoustic-kit': { snare: 'xx..', 'tom-mid': '..x.', 'tom-low': '...x' },
  '808-kit': { snare: 'x.xx', 'tom-mid': '.x..' },
};

const pc = (pitch: number) => ((Math.round(pitch) % 12) + 12) % 12;
const styleOf = (id?: string) => BAND_STYLES.find((style) => style.id === id) ?? BAND_STYLES[0]!;

interface Hit { symbol: string; step: number; steps: number }

/** Where a one-bar pattern sounds under a chord, on the loop's own grid (sixteenths between its steps are skipped). */
function hitsUnder(chord: ProgressionChord, pattern: string, per: number, opening: string): Hit[] {
  const scale = per / 16;
  const end = chord.step + chord.durationSteps;
  const hits: Hit[] = [];
  // Patterns follow the bar; a broken chord starts from its lowest tone.
  for (let bar = opening === '1' ? chord.step : Math.floor(chord.step / per) * per; bar < end; bar += per) {
    for (const match of pattern.matchAll(/([^.-])-*/g)) {
      const step = bar + match.index * scale;
      if (!Number.isInteger(step) || step < chord.step || step >= end) continue;
      hits.push({ symbol: match[1]!, step, steps: Math.min(end - step, Math.max(1, Math.round(match[0].length * scale))) });
    }
  }
  // A new chord is heard within its first beat.
  const first = hits[0]?.step ?? end;
  if (first >= Math.min(end, chord.step + per / 4)) hits.unshift({ symbol: opening, step: chord.step, steps: first - chord.step });
  return hits;
}

/** The bass under the chords: a pattern of roots, fifths and octaves between G♯1 and G2, with its high notes above. */
export function bandBass(chords: readonly ProgressionChord[], pattern: string, per: number): NoteEvent[] {
  return chords.flatMap((chord) => {
    const root = (pc(chord.root) > 7 ? 24 : 36) + pc(chord.root);
    const [, third, fifth] = chordPitches(root, chord.quality);
    const pitches: Record<string, number> = { R: root, T: third!, F: fifth!, O: root + 12 };
    return hitsUnder(chord, pattern, per, 'R').map(({ symbol, step, steps }) => ({
      id: `band-bass-${step}`, step, pitch: pitches[symbol] ?? root, durationSteps: steps, velocity: step === chord.step ? 0.9 : 0.8,
    }));
  });
}

/** The chords on keys: the root held low, and the voiced chord over it, struck or broken. */
export function bandKeys(chords: readonly ProgressionChord[], pattern: string, per: number): NoteEvent[] {
  // A broken chord needs eighths to be heard whole.
  const shape = /\d/.test(pattern) && per < 8 ? HOLD : pattern;
  let previous: number[] | undefined;
  return chords.flatMap((chord) => {
    const voiced = voice(chord, previous);
    previous = voiced;
    const tones = [...voiced, ...voiced.map((pitch) => pitch + 12)];
    const end = chord.step + chord.durationSteps;
    const hits = hitsUnder(chord, shape, per, /\d/.test(shape) ? '1' : 'C');
    return [
      { id: `band-root-${chord.step}`, step: chord.step, pitch: 36 + pc(chord.root), durationSteps: chord.durationSteps, velocity: 0.6 },
      ...hits.flatMap(({ symbol, step, steps }) => symbol === 'C'
        ? voiced.map((pitch, index) => ({ id: `band-keys-${step}-${index}`, step, pitch, durationSteps: steps, velocity: step === chord.step ? 0.7 : 0.6 }))
        : [{ id: `band-keys-${step}`, step, pitch: tones[Number(symbol) - 1]!, durationSteps: end - step, velocity: 0.65 }]),
    ];
  });
}

/** Chords as a chord row's text, when every bar holds one chord or two halves. */
export function chordRowText(chords: readonly ProgressionChord[], per: number, bars: number): string | undefined {
  const half = per / 2;
  if (chords.some((chord) => chord.step % half || chord.durationSteps % half)) return undefined;
  const at = (step: number) => chords.find((chord) => chord.step <= step && step < chord.step + chord.durationSteps);
  const text: string[] = [];
  for (let bar = 0; bar < bars; bar++) {
    const first = at(bar * per);
    const second = at(bar * per + half);
    if (!first || !second) return undefined;
    const symbols = [first, second].map((chord) => formatChordSymbol(chord.root, chord.quality));
    text.push(symbols[0] === symbols[1] ? symbols[0]! : symbols.join(' '));
  }
  return text.some((bar) => bar.includes(' ')) ? `${text.join(' | ')}${bars === 1 ? ' |' : ''}` : text.join(' ');
}

/** Chords cut at the bar lines, as strum patterns play them. */
const inBars = (chords: readonly ProgressionChord[], per: number) => chords.flatMap((chord) => {
  const end = chord.step + chord.durationSteps;
  const starts = [chord.step];
  for (let bar = (Math.floor(chord.step / per) + 1) * per; bar < end; bar += per) starts.push(bar);
  return starts.map((step, index) => ({ ...chord, step, durationSteps: (starts[index + 1] ?? end) - step, power: false }));
});

function drumSteps(style: BandStyle, version: BandVersionId, laneId: string, per: number, bars: number): boolean[] {
  const groove = style.versions[version].drums[laneId] ?? '';
  const fill = version === 'full' && bars > 1 ? FILLS[style.kit] : undefined;
  return Array.from({ length: per * bars }, (_, step) => {
    const bar = Math.floor(step / per);
    const sixteenth = ((step % per) * 16) / per;
    if (!Number.isInteger(sixteenth)) return false;
    if (fill && sixteenth >= 12 && (bar === bars - 1 || bar % 4 === 3)) return fill[laneId]?.[sixteenth - 12] === 'x';
    if (fill && laneId === 'crash') return bars > 2 && sixteenth === 0 && bar % 4 === 0;
    return groove[sixteenth] === 'x';
  });
}

const KINDS = { drums: 'drum-generation', bass: 'bass-generation', chords: 'chord-suggestions' } as const;
const bandTrack = (project: Pick<Project, 'channels'>, part: BandPart) =>
  project.channels.find((channel) => channel.generatedMetadata?.band && channel.generatedMetadata.kind === KINDS[part]);
const written = (channel: Channel) => channel.steps.some(Boolean) || channel.notes.length > 0 || (channel.chordEvents?.length ?? 0) > 0
  || Boolean(channel.lanes?.some((lane) => lane.steps.some(Boolean)));

/** The band in the loop: its style and what it plays; for a new one, the parts the loop doesn't have yet. */
export function bandOf(project: Project): { style?: string; parts: BandPart[] } {
  const made = BAND_PARTS.map((part) => part.id).filter((part) => bandTrack(project, part));
  if (made.length) return { style: bandTrack(project, made[0]!)!.generatedMetadata!.band, parts: made };
  const roles = new Set(project.channels.filter((channel) => !channel.mute && written(channel)).map((channel) => channelRole(project, channel)));
  return { parts: BAND_PARTS.map((part) => part.id).filter((part) => !roles.has(part)) };
}

const withoutBand = (project: Project): Project => ({ ...project, channels: project.channels.filter((channel) => !channel.generatedMetadata?.band) });

/** The chords the loop has without the band; the band plays these when there are any. */
export const chordsBesideBand = (project: Project) => chordsInLoop(withoutBand(project));

/** How many tracks are missing for these parts, next to everything that isn't the band. */
export const bandTracksShort = (project: Project, parts: readonly BandPart[]) =>
  Math.max(0, withoutBand(project).channels.length + parts.length - MAX_CHANNELS);

export interface BandOption {
  id: BandVersionId;
  label: string;
  /** Its own chords; empty when it plays the ones in the loop. */
  chords: ProgressionChord[];
  project: Project;
}

/**
 * The band in three versions, each as the project with it. A band that is already there is replaced, track for track;
 * parts that are left out go. Every other track stays as it is.
 */
export function bandVersions(project: Project, { style: styleId, parts, sourceId, notes, key }: {
  style?: string;
  parts: readonly BandPart[];
  /** The track the band is made for. */
  sourceId: string;
  notes: readonly NoteEvent[];
  key: Pick<DetectedKey, 'root' | 'scaleId'>;
}): BandOption[] {
  const style = styleOf(styleId);
  const per = project.noteLength;
  const bars = project.loopBars;
  const played = chordsBesideBand(project);
  const progressions = played.length ? [] : suggestProgressions(notes, key, per, bars, { halfBar: bars <= 2 });
  if (!parts.length || (!played.length && !progressions.length) || bandTracksShort(project, parts)) return [];
  return BAND_VERSIONS.map(({ id, label }) => {
    const version = style.versions[id];
    const progression = progressions.find((item) => item.id === version.chords);
    const chords = progression?.chords ?? played;
    const add = (part: BandPart) => (p: Project): Project => {
      const fill = (next: Project, patch: Partial<Channel>) => next === p ? p : updateChannel(next, next.channels.at(-1)!.id, {
        ...patch, name: `${style.label} ${part}`, volume: style.level[part],
        generatedMetadata: { generatedBy: 'arrangement-assistant', kind: KINDS[part], sourceChannelId: sourceId, confidence: progression?.fit ?? 1, band: style.id },
      });
      if (part === 'drums') {
        const next = addKitChannel(p, findDrumKit(style.kit)!);
        return fill(next, { lanes: next.channels.at(-1)!.lanes?.map((lane) => ({ ...lane, steps: drumSteps(style, id, lane.id, per, bars) })) });
      }
      if (part === 'bass') return fill(addChannel(p, 'Bass', style.bass), { notes: bandBass(chords, version.bass, per) });
      const next = addChannel(p, 'Chords', version.sound ?? style.sound);
      if (!style.guitar) return fill(next, { notes: bandKeys(chords, version.play, per) });
      const row = { ...DEFAULT_CHORD_ROW, pattern: version.play };
      const text = chordRowText(chords, per, bars);
      return text ? setChordRow(fill(next, {}), next.channels.at(-1)!.id, { ...row, chords: text })
        : fill(next, { chordEvents: strumChords(inBars(chords, per), row, per, 'band') });
    };
    const next = BAND_PARTS.reduce((p, { id: part }) => {
      const old = bandTrack(p, part);
      if (!parts.includes(part)) return old ? removeChannel(p, old.id) : p;
      if (!old) return p;
      const swapped = putInTrack(p, old.id, add(part));
      // A volume that was changed by hand stays; the old style's own makes way for the new one's.
      return old.volume === styleOf(old.generatedMetadata!.band).level[part] ? updateChannel(swapped, old.id, { volume: style.level[part] }) : swapped;
    }, project);
    return {
      id, label, chords: progression ? chords : [],
      project: BAND_PARTS.reduce((p, { id: part }) => parts.includes(part) && !bandTrack(project, part) ? add(part)(p) : p, next),
    };
  });
}
