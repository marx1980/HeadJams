import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { BAND_PARTS, BAND_STYLES, BAND_VERSIONS, bandOf, bandTracksShort, bandVersions, chordsBesideBand } from '../library/band';
import { ARRANGEMENT_STYLES, generateChordAccompaniment } from '../library/arrangementStyles';
import { suggestChordsFromNotes, type ChordChoice, type ChordSuggestion } from '../library/chordSuggestion';
import { previewOf, runCommand, type CommandId } from '../library/commands';
import { harmonyFor, HARMONY_PRESETS, nextPhrase, PHRASE_VARIATIONS } from '../library/phrases';
import { detectKey, MOODS, suggestProgressions, type Mood } from '../library/progressions';
import {
  addGeneratedArrangementChannel, addGeneratedBassChannel, addGeneratedChordChannel, generateBassFromChords, generateBassFromMelody,
  isMelodySource, putInTrack, removeGeneratedTrack,
} from '../model/arrangement';
import { ACCOMPANIMENTS, addProgressionTrack, auditionProject, chordsInLoop, type Accompaniment } from '../model/chordTrack';
import { formatChordSymbol, NOTE_NAMES } from '../model/music';
import { withNextPhrase } from '../model/phraseProject';
import { arrangementLength, MAX_CHANNELS, totalSteps, type Channel, type NoteEvent, type Project } from '../model/project';
import { Icon } from './Icon';
import { SuggestionSet, type Audition, type Suggestion } from './SuggestionSet';

/** Song › Add: each part offers its choices to hear with the music and keep. */
export type SongPartId = 'band' | 'chords' | 'bass' | 'drums' | 'harmony' | 'phrase' | 'ending';

const HARMONY_SOUNDS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'strings', label: 'Strings' },
  { id: 'grand-piano', label: 'Piano' },
  { id: 'electric-piano', label: 'Electric piano' },
  { id: 'brass', label: 'Brass' },
];
/** A detected key counts from this confidence on. */
const KEY_CONFIDENCE = 0.5;

type Kind = NonNullable<Channel['generatedMetadata']>['kind'];
type KeyChoice = { root: number; scaleId: 'major' | 'minor' };

/** What was chosen in the sheets; kept while the app is open. */
export interface SongChoices {
  sourceId: string;
  original: boolean;
  key: string;
  mood: Mood;
  rhythm: 'auto' | 'bar' | 'half';
  accompaniment: Accompaniment;
  chordNames: boolean;
  byBar: boolean;
  withChords: boolean;
  harmonySound: string;
  bandStyle?: string;
  /** Chords changed bar by bar, for the suggestions they were made on. */
  picks?: { on: readonly ChordSuggestion[]; chords: Record<number, ChordChoice> };
}

export const SONG_CHOICES: SongChoices = {
  sourceId: '', original: false, key: 'auto', mood: 'any', rhythm: 'auto', accompaniment: 'guitar', chordNames: true,
  byBar: false, withChords: false, harmonySound: HARMONY_SOUNDS[0].id,
};

const keyName = (root: number, scaleId: string) => `${NOTE_NAMES[((root % 12) + 12) % 12]} ${scaleId}`;
const chordLine = (chords: readonly ChordChoice[]) => chords.map((chord) => formatChordSymbol(chord.root, chord.quality)).join(' · ');
const pitchLine = (notes: readonly NoteEvent[]) =>
  `${notes.slice(0, 8).map((note) => NOTE_NAMES[((note.pitch % 12) + 12) % 12]).join(' ')}${notes.length > 8 ? ' …' : ''}`;
const asSuggestions = (chords: readonly (ChordChoice & { step: number; durationSteps: number })[], up = 0): ChordSuggestion[] =>
  chords.map((chord) => ({ ...chord, root: chord.root + up, confidence: 0.8, alternatives: [] }));

/** The melody the parts are made for, its key, and the chords suggested for it. */
function useMelody(project: Project, choices: SongChoices) {
  const sources = project.channels.filter((channel) => isMelodySource(channel) && channel.notes.length > 0);
  const source = sources.find((channel) => channel.id === choices.sourceId) ?? sources[0];
  const take = source && project.recognitionTakes.find((item) => source.notes.some((note) => note.sourceTakeId === item.id));
  const { bpm, noteLength, loopBars, scaleRoot, scaleId } = project;
  const steps = totalSteps(project);
  const sung = source?.notes;
  const notes = useMemo<NoteEvent[]>(() => {
    if (!choices.original || !take) return sung ?? [];
    const stepSeconds = 60 / bpm * 4 / noteLength;
    return take.originalEvents.flatMap((event) => 'pitch' in event ? [{
      id: event.id, step: Math.max(0, Math.floor(event.startSeconds / stepSeconds)) % steps, pitch: event.pitch,
      durationSteps: Math.max(1, Math.round(event.durationSeconds / stepSeconds)), confidence: event.confidence,
    }] : []);
  }, [choices.original, take, sung, bpm, noteLength, steps]);
  const detected = useMemo(() => detectKey(notes, noteLength), [notes, noteLength]);
  const autoKey: KeyChoice = detected && detected.confidence >= KEY_CONFIDENCE ? detected
    : { root: scaleRoot, scaleId: scaleId.startsWith('minor') ? 'minor' : 'major' };
  const [root, mode] = choices.key.split(':');
  const key: KeyChoice = choices.key === 'auto' ? autoKey : { root: Number(root), scaleId: mode as KeyChoice['scaleId'] };
  const suggested = useMemo(() => suggestChordsFromNotes(notes, scaleRoot, scaleId, noteLength, loopBars), [notes, scaleRoot, scaleId, noteLength, loopBars]);
  const picks = choices.picks?.on === suggested ? choices.picks.chords : undefined;
  const byBar = suggested.map((chord, index) => ({ ...chord, ...picks?.[index] }));
  return { sources, source, take, notes, autoKey, key, suggested, byBar, picked: Boolean(picks) };
}

/** Drums, bass and chords together: a style, who plays, and three versions to hear with the loop. */
function BandSheet({ project, melody, choices, onChoices, onKeep, onAudition, playing }: {
  project: Project;
  melody: ReturnType<typeof useMelody>;
  choices: SongChoices;
  onChoices: (choices: SongChoices) => void;
  onKeep: (next: Project) => void;
  onAudition: Audition;
  playing: boolean;
}) {
  const { source, notes, key } = melody;
  const band = useMemo(() => bandOf(project), [project]);
  const [parts, setParts] = useState(band.parts);
  const style = choices.bandStyle ?? band.style ?? BAND_STYLES[0]!.id;
  const short = bandTracksShort(project, parts);
  const versions = useMemo(() => bandVersions(project, {
    style, parts, sourceId: source?.id ?? project.channels[0]!.id, notes, key,
  }), [project, style, parts, source?.id, notes, key.root, key.scaleId]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div className="segments band-styles" role="group" aria-label="Style">
        {BAND_STYLES.map((item) => (
          <button key={item.id} className={item.id === style ? 'on' : 'secondary'} aria-pressed={item.id === style}
            onClick={() => { onAudition(undefined); onChoices({ ...choices, bandStyle: item.id }); }}>{item.label}</button>
        ))}
      </div>
      <div className="band-parts" role="group" aria-label="Plays">
        {BAND_PARTS.map(({ id, label }) => (
          <label key={id} className="check-label"><input type="checkbox" checked={parts.includes(id)} onChange={(event) => {
            onAudition(undefined);
            setParts(BAND_PARTS.map((item) => item.id).filter((item) => (item === id ? event.target.checked : parts.includes(item))));
          }} /> {label}</label>
        ))}
      </div>
      <SuggestionSet label="Band" playing={playing} onAudition={onAudition} keepLabel="Add" items={BAND_VERSIONS.map(({ id, label }) => {
        const version = versions.find((item) => item.id === id);
        return {
          id, label, disabled: !version, ...(version?.chords.length ? { detail: chordLine(version.chords) } : {}),
          preview: () => version && { ...version.project, arrangement: [] },
          keep: () => { if (version) onKeep(version.project); },
        };
      })} />
      {short > 0 && <p className="sheet-message" role="status">{short === 1 ? 'No room for another track' : `No room for ${short} more tracks`}</p>}
    </>
  );
}

/** One of the parts, inside its sheet. */
export function SongPartSheet({ part, project, choices, onChoices, onKeep, onChange, onAudition, playing, onCapture }: {
  part: SongPartId;
  project: Project;
  choices: SongChoices;
  onChoices: (choices: SongChoices) => void;
  /** A part was chosen: the project with it. */
  onKeep: (next: Project) => void;
  /** Any other change (a generated track removed). */
  onChange: (next: Project) => void;
  onAudition: Audition;
  playing: boolean;
  onCapture?: () => void;
}) {
  const melody = useMelody(project, choices);
  const { source, notes, key } = melody;
  const [into, setInto] = useState('');
  const set = (patch: Partial<SongChoices>) => onChoices({ ...choices, ...patch });
  const steps = totalSteps(project);
  const per = project.noteLength;

  const kinds: Kind[] = part === 'chords' ? ['chord-suggestions'] : part === 'bass' ? ['bass-generation']
    : part === 'harmony' ? [choices.withChords ? 'accompaniment-generation' : 'harmony-generation'] : [];
  const made = project.channels.filter((channel) => channel.generatedMetadata && kinds.includes(channel.generatedMetadata.kind));
  const target = made.find((channel) => channel.id === into);
  const room = Boolean(target) || project.channels.length < MAX_CHANNELS;
  /** Make a track with `add`: a new one, or in the place of the one chosen. */
  const put = (add: (p: Project) => Project) => target ? putInTrack(project, target.id, add) : add(project);
  /** A suggestion that adds a track, heard with the whole loop. */
  const track = (id: string, label: string, add: (p: Project) => Project, detail?: string, empty = false): Suggestion => ({
    id, label, ...(detail ? { detail } : {}), disabled: !room || empty,
    preview: () => ({ ...put(add), arrangement: [] }),
    keep: () => { const next = put(add); if (next !== project) onKeep(next); },
  });
  const list = (label: string, items: Suggestion[], keepLabel = 'Add') => (
    <SuggestionSet label={label} items={items} playing={playing} onAudition={onAudition} keepLabel={keepLabel} />
  );
  const command = (id: CommandId, label: string) => {
    const result = runCommand(project, { id });
    if ('message' in result) return <p className="sheet-message" role="status">{result.message}</p>;
    return list(label, result.options.map((option) => ({
      id: `${id}-${option.id}`, label: option.label,
      preview: () => previewOf({ id }, option.project),
      // The last bar before the ending leads into it.
      ...(id === 'ending' ? { from: () => Math.max(0, (arrangementLength(project) || steps) - per) } : {}),
      keep: () => onKeep(option.project),
    })));
  };

  if (part === 'drums') return command('drums', 'Drums');
  if (part === 'ending') return command('ending', 'Endings');
  if (part === 'band' && (notes.length || chordsBesideBand(project).length)) {
    return <BandSheet project={project} melody={melody} choices={choices} onChoices={onChoices} onKeep={onKeep} onAudition={onAudition} playing={playing} />;
  }
  if (!source || !notes.length) {
    return (
      <div className="sheet-empty">
        <p className="sheet-message" role="status">No melody</p>
        {onCapture && <button onClick={onCapture}><Icon name="record" className="inline-icon" /> Capture</button>}
      </div>
    );
  }

  const keySelect = (
    <label>Key
      <select id="progression-key" value={choices.key} onChange={(event) => set({ key: event.target.value })}>
        <option value="auto">Auto · {keyName(melody.autoKey.root, melody.autoKey.scaleId)}</option>
        {(['major', 'minor'] as const).flatMap((scaleId) => NOTE_NAMES.map((_, root) => (
          <option key={`${root}:${scaleId}`} value={`${root}:${scaleId}`}>{keyName(root, scaleId)}</option>
        )))}
      </select>
    </label>
  );
  /** The controls of a sheet in two columns; the melody comes first when there are several. */
  const controls = (...fields: ReactNode[]) => (melody.sources.length > 1 || melody.take || fields.length > 0) && (
    <div className="sheet-controls">
      {melody.sources.length > 1 && (
        <label>Melody
          <select aria-label="Melody source" value={source.id} onChange={(event) => set({ sourceId: event.target.value })}>
            {melody.sources.map((channel) => <option key={channel.id} value={channel.id}>{channel.name}</option>)}
          </select>
        </label>
      )}
      {fields}
      {melody.take && (
        <label className="check-label"><input type="checkbox" checked={choices.original} onChange={(event) => set({ original: event.target.checked })} /> Original notes</label>
      )}
    </div>
  );
  const bottom = (
    <>
      {!room && <p className="sheet-message" role="status">No room for another track</p>}
      {made.length > 0 && (
        <div className="sheet-into">
          <label>Put in
            <select aria-label="Track to put it in" value={target?.id ?? ''} onChange={(event) => setInto(event.target.value)}>
              <option value="">New track</option>
              {made.map((channel) => <option key={channel.id} value={channel.id}>{channel.name}</option>)}
            </select>
          </label>
          <button className="secondary" disabled={!target} onClick={() => { onChange(removeGeneratedTrack(project, target!.id)); setInto(''); }}>
            <Icon name="close" className="inline-icon" /> Remove</button>
        </div>
      )}
    </>
  );
  const modes = (label: string, on: boolean, names: [string, string], change: (on: boolean) => void) => (
    <div className="segments" role="group" aria-label={label}>
      {names.map((name, index) => (
        <button key={name} className={on === Boolean(index) ? 'on' : 'secondary'} aria-pressed={on === Boolean(index)} onClick={() => { change(Boolean(index)); setInto(''); }}>{name}</button>
      ))}
    </div>
  );

  if (part === 'chords') {
    const halfBar = choices.rhythm === 'half' || (choices.rhythm === 'auto' && project.loopBars <= 2);
    const { suggested, byBar } = melody;
    return (
      <>
        {modes('Chords', choices.byBar, ['By ear', 'Bar by bar'], (on) => set({ byBar: on }))}
        {choices.byBar ? (
          <>
            {controls()}
            <div className="chord-suggestions">
              {suggested.map((original, index) => {
                const chord = byBar[index]!;
                const bar = Math.floor(original.step / per) + 1;
                return (
                  <label key={original.step} className="chord-suggestion"><span>Bar {bar}</span>
                    <select aria-label={`Chord for bar ${bar}`} value={`${chord.root}:${chord.quality}`} onChange={(event) => {
                      const choice = [original, ...original.alternatives].find((item) => `${item.root}:${item.quality}` === event.target.value);
                      if (choice) set({ picks: { on: suggested, chords: { ...(melody.picked ? choices.picks!.chords : {}), [index]: { root: choice.root, quality: choice.quality } } } });
                    }}>
                      {[original, ...original.alternatives].map((choice) => (
                        <option key={`${choice.root}:${choice.quality}`} value={`${choice.root}:${choice.quality}`}>{formatChordSymbol(choice.root, choice.quality)}</option>
                      ))}
                    </select>
                    <span className={original.confidence < 0.6 ? 'low-confidence-label' : ''}>{Math.round(original.confidence * 100)}%</span>
                  </label>
                );
              })}
            </div>
            {list('Chords bar by bar', [track('by-bar', 'Chords', (p) => addGeneratedChordChannel(p, source.id, byBar), undefined, !byBar.length)])}
          </>
        ) : (
          <>
            {controls(<Fragment key="chords">
              <label>Mood
                <select id="progression-mood" value={choices.mood} onChange={(event) => set({ mood: event.target.value as Mood })}>
                  {MOODS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </label>
              {keySelect}
              <label>Rhythm
                <select id="progression-rhythm" value={choices.rhythm} onChange={(event) => set({ rhythm: event.target.value as SongChoices['rhythm'] })}>
                  <option value="auto">Auto · {halfBar ? 'Half bar' : 'Bar'}</option>
                  <option value="bar">Bar</option>
                  <option value="half">Half bar</option>
                </select>
              </label>
              <label>Play on
                <select id="progression-instrument" value={choices.accompaniment} onChange={(event) => { set({ accompaniment: event.target.value as Accompaniment }); onAudition(undefined); }}>
                  {ACCOMPANIMENTS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </label>
              <label className="check-label"><input id="progression-names" type="checkbox" checked={choices.chordNames}
                onChange={(event) => set({ chordNames: event.target.checked })} /> Chord names</label>
            </Fragment>)}
            {list('Chord progressions', suggestProgressions(notes, key, per, project.loopBars, { halfBar, mood: choices.mood }).map((progression) => ({
              ...track(progression.id, progression.label, (p) => addProgressionTrack(p, source.id, progression, choices.accompaniment),
                choices.chordNames ? chordLine(progression.chords) : undefined),
              // The melody and these chords alone, so that they are judged by ear.
              preview: () => auditionProject(project, source.id, progression, choices.accompaniment),
            })))}
          </>
        )}
        {bottom}
      </>
    );
  }

  // Bass and accompaniment go under the chords chosen bar by bar, those in the loop, or the simplest that fit the melody.
  const loopChords = chordsInLoop(project);
  const chords = melody.picked ? melody.byBar
    : loopChords.length ? asSuggestions(loopChords, 12)
      : asSuggestions(suggestProgressions(notes, key, per, project.loopBars, { halfBar: project.loopBars <= 2 })[0]?.chords ?? [], 12);

  if (part === 'bass') {
    const roots = generateBassFromChords(chords, per, steps);
    const follow = generateBassFromMelody(notes, steps);
    return (
      <>
        {controls()}
        {list('Bass', [
          track('roots', 'Roots and fifths', (p) => addGeneratedBassChannel(p, source.id, roots), chordLine(chords), !roots.length),
          track('follow', 'Follow the melody', (p) => addGeneratedBassChannel(p, source.id, follow), pitchLine(follow), !follow.length),
        ])}
        {bottom}
      </>
    );
  }

  if (part === 'phrase') {
    return (
      <>
        {controls(<Fragment key="key">{keySelect}</Fragment>)}
        {list('Next phrases', PHRASE_VARIATIONS.map((variation) => {
          const phrase = nextPhrase(source.notes, key, variation.id, project.seed ?? 1);
          const next = () => withNextPhrase(project, source.id, phrase, `${source.name} · ${variation.label}`);
          return { id: variation.id, label: variation.label, detail: pitchLine(phrase), preview: next, keep: () => onKeep(next()) };
        }))}
      </>
    );
  }

  return (
    <>
      {modes('Harmony', choices.withChords, ['Voices', 'Accompaniment'], (on) => set({ withChords: on }))}
      {choices.withChords ? <>{controls()}{list('Accompaniment', ARRANGEMENT_STYLES.map((style) => {
        const part = generateChordAccompaniment(chords, style, per, steps);
        return track(style.id, style.name, (p) => addGeneratedArrangementChannel(p, source.id, `${style.name} accompaniment · ${source.name}`,
          style.soundId, 'accompaniment-generation', part), undefined, !part.length);
      }))}</> : (
        <>
          {controls(<Fragment key="voices">
            {keySelect}
            <label>Play on
              <select aria-label="Harmony sound" value={choices.harmonySound} onChange={(event) => { set({ harmonySound: event.target.value }); onAudition(undefined); }}>
                {HARMONY_SOUNDS.map((sound) => <option key={sound.id} value={sound.id}>{sound.label}</option>)}
              </select>
            </label>
          </Fragment>)}
          {list('Harmony', HARMONY_PRESETS.map((preset) => {
            const voices = harmonyFor(notes, key, preset.id, steps);
            return track(`harmony-${preset.id}`, preset.label, (p) => addGeneratedArrangementChannel(p, source.id, `${preset.label} harmony · ${source.name}`,
              choices.harmonySound, 'harmony-generation', voices), undefined, !voices.length);
          }))}
        </>
      )}
      {bottom}
    </>
  );
}
