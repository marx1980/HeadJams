import { useEffect, useMemo, useRef, useState } from 'react';
import type { VoiceAction } from '../library/commands';
import {
  addPattern, removePattern, renamePattern, selectPattern, type Project,
} from '../model/project';
import { buildSong, DENSITIES, SONG_TEMPLATES, templateSections } from '../model/songBuilder';
import {
  addSection, changeSection, copySection, heardIn, keepSectionSizes, moveSection, partProgress, removeSection, SECTION_NAMES,
  sectionDensity, songParts, type SongPart,
} from '../model/songSections';
import { songBars, songSeconds, tempoChanges } from '../model/tempo';
import { recognitionConstructor } from '../platform/voice';
import { AskPanel } from './AskPanel';
import { Icon, type IconName } from './Icon';
import { Sheet } from './Popover';
import { SONG_CHOICES, SongPartSheet, type SongPartId } from './SongSheets';
import { Automation, PlayFrom, TempoMap } from './SongTiming';
import type { Audition } from './SuggestionSet';

export type SongSheetId = SongPartId | 'tempo' | 'fades' | 'ask';

const PARTS: ReadonlyArray<{ id: SongPartId; label: string; icon: IconName; family?: string }> = [
  { id: 'chords', label: 'Chords', icon: 'guitar', family: 'guitars' },
  { id: 'bass', label: 'Bass', icon: 'bass', family: 'bass' },
  { id: 'drums', label: 'Drums', icon: 'drums', family: 'drums' },
  { id: 'harmony', label: 'Harmony', icon: 'strings', family: 'strings' },
  { id: 'phrase', label: 'Next phrase', icon: 'song' },
  { id: 'ending', label: 'Ending', icon: 'sparkle' },
];

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
const clock = (seconds: number) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;

/** The song as blocks: one coloured line for every track heard in a section, and where it is playing. */
function Timeline({ project, parts, playStep, selectedId, onPlayFrom, onSelect }: {
  project: Project;
  parts: readonly SongPart[];
  playStep: number | null;
  selectedId?: string;
  onPlayFrom?: (bar: number) => void;
  /** Set while sections are edited: a tap chooses one instead of playing from there. */
  onSelect?: (id: string) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const per = project.noteLength;
  const tracks = [...new Set([...project.channels, ...parts.flatMap((part) => part.channels)].map((channel) => channel.id))];
  const playing = parts.findIndex((part) => partProgress(project, part, playStep) !== undefined);
  const shown = onSelect ? parts.findIndex((part) => part.clip?.id === selectedId) : playing;
  // A long song scrolls sideways with the music, or to the section being edited.
  useEffect(() => {
    const list = listRef.current;
    const block = list?.children[shown] as HTMLElement | undefined;
    if (!list || !block) return;
    if (block.offsetLeft < list.scrollLeft) list.scrollLeft = block.offsetLeft;
    else if (block.offsetLeft + block.offsetWidth > list.scrollLeft + list.clientWidth) list.scrollLeft = block.offsetLeft + block.offsetWidth - list.clientWidth;
  }, [shown, parts.length]);
  return (
    <div className={`song-timeline${tracks.length > 8 ? ' many' : tracks.length > 5 ? ' several' : ''}`} ref={listRef} role="group" aria-label="Song sections">
      {parts.map((part, index) => {
        const first = Math.floor(part.from / per);
        const bars = Math.max(1, Math.ceil(part.steps / per));
        const at = partProgress(project, part, playStep);
        const place = bars > 1 ? `bars ${first + 1} to ${first + bars}` : `bar ${first + 1}`;
        const id = part.clip?.id;
        return (
          <button key={id ?? `part-${index}`} style={{ flexGrow: bars }} disabled={onSelect ? !id : !onPlayFrom}
            className={`song-block${index === shown ? ' current' : ''}${id ? '' : ' unplaced'}`} aria-pressed={onSelect ? id === selectedId : undefined}
            aria-label={onSelect ? `${part.name || 'Gap'}, ${place}` : `Play from ${part.name || 'gap'}, ${place}`}
            onClick={(event) => {
              if (onSelect) { if (id) onSelect(id); return; }
              const box = event.currentTarget.getBoundingClientRect();
              // A key press has no place of its own: the section starts.
              const inside = event.detail && box.width ? Math.floor(((event.clientX - box.left) / box.width) * bars) : 0;
              onPlayFrom?.(first + Math.max(0, Math.min(bars - 1, inside)));
            }}>
            <span className="song-block-name">{part.name}</span>
            {tracks.map((track, row) => (
              <i key={track} className={heardIn(part, track) ? 'heard' : undefined} style={{ '--track': `var(--channel-${(row % 8) + 1})` } as React.CSSProperties} />
            ))}
            {at !== undefined && <span className="playhead" style={{ left: `${at * 100}%` }} />}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Song tab: the song on top, a band or a single part to add to it, its tempo and fades, and requests in plain words.
 * Every part opens as a short sheet with choices to hear and keep.
 */
export function SongScreen({
  project, onChange, onKept, onAudition, playing, playStep = null, onPlayFrom, voice, onAction, editing, onEditing, sheet, onSheet,
}: {
  project: Project;
  onChange: (next: Project) => void;
  /** After a suggestion was kept. */
  onKept?: (label: string) => void;
  onAudition: Audition;
  /** Something is playing: the song or an audition. */
  playing: boolean;
  /** Where the song is; null when it is stopped or an audition plays. */
  playStep?: number | null;
  onPlayFrom?: (bar: number) => void;
  voice?: { lang: string; allowOnline: boolean };
  onAction?: (action: VoiceAction) => void;
  editing: boolean;
  onEditing: (editing: boolean) => void;
  sheet?: SongSheetId;
  onSheet: (sheet: SongSheetId | undefined) => void;
}) {
  const [selectedId, setSelectedId] = useState<string>();
  const [choices, setChoices] = useState(SONG_CHOICES);
  const [spoken, setSpoken] = useState(false);
  const parts = useMemo(() => songParts(project), [project]);
  const summary = useMemo(() => `${plural(songBars(project), 'bar')} · ${clock(songSeconds(project))}`, [project]);
  const sections = parts.filter((part) => part.clip);
  const selected = sections.find((part) => part.clip!.id === selectedId) ?? sections[0];
  const clip = selected?.clip;
  const index = selected ? sections.indexOf(selected) : -1;
  const pattern = project.patterns.find((item) => item.id === project.currentPatternId);
  const tempos = tempoChanges(project);
  const speeds = [project.bpm, ...tempos.map((change) => change.bpm)];
  const slowest = Math.min(...speeds);
  const fastest = Math.max(...speeds);
  const fading = new Set((project.automation ?? []).filter((lane) => lane.points.length).map((lane) => lane.channelId)).size;
  const longEnough = songBars(project) > 1;

  const close = () => { onAudition(undefined); setSpoken(false); onSheet(undefined); };
  const keep = (next: Project, label: string, more = false) => {
    if (more) onAudition(undefined); else close();
    onChange(keepSectionSizes(next));
    onKept?.(label);
  };
  const edit = (change: { project: Project; id?: string }) => {
    if (change.project === project) return;
    if (change.id) setSelectedId(change.id);
    onChange(change.project);
  };
  const chosen = sheet === 'band' ? { id: sheet, label: 'Band' } as const : PARTS.find((part) => part.id === sheet);
  const tool = (label: string, icon: IconName, turn: string, disabled: boolean, onClick: () => void) => (
    <button className="secondary" disabled={disabled} onClick={onClick}><Icon name={icon} className={`inline-icon ${turn}`} /><span>{label}</span></button>
  );

  return (
    <section className="song-screen" aria-label="Song">
      <div className="panel song-card">
        <div className="song-heading"><h2>Song</h2><span>{summary}</span></div>
        <Timeline project={project} parts={parts} playStep={playStep} selectedId={clip?.id} onPlayFrom={onPlayFrom} onSelect={editing ? setSelectedId : undefined} />
        <div className="song-actions">
          <button id="edit-sections" className={editing ? 'on' : 'secondary'} aria-expanded={editing} onClick={() => onEditing(!editing)}>{editing ? 'Done' : 'Edit sections'}</button>
          <button id="add-section" className="secondary" onClick={() => { edit(addSection(project)); onEditing(true); }}><Icon name="add" className="inline-icon" /> Section</button>
        </div>
      </div>

      {editing ? (
        <div className="panel song-edit" role="group" aria-label="Edit sections">
          {clip && (
            <>
              <div className="segments section-names" role="group" aria-label="Section">
                {SECTION_NAMES.map((name) => (
                  <button key={name} className={name === clip.section ? 'on' : 'secondary'} aria-pressed={name === clip.section}
                    onClick={() => edit({ project: changeSection(project, clip.id, { name }) })}>{name}</button>
                ))}
              </div>
              <div className="song-size">
                <div className="segments" role="group" aria-label="Size">
                  {DENSITIES.map((density) => {
                    const on = sectionDensity(project, clip) === density.id;
                    return <button key={density.id} className={on ? 'on' : 'secondary'} aria-pressed={on} onClick={() => edit({ project: changeSection(project, clip.id, { density: density.id }) })}>{density.label}</button>;
                  })}
                </div>
                {project.patterns.length > 1 && (
                  <select aria-label="Pattern of the section" value={clip.patternId} onChange={(event) => edit({ project: changeSection(project, clip.id, { patternId: event.target.value }) })}>
                    {project.patterns.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                )}
              </div>
              <div className="note-tools" role="group" aria-label="Selected section">
                {tool('Earlier', 'back', '', index <= 0, () => edit({ project: moveSection(project, clip.id, -1) }))}
                {tool('Later', 'forward', '', index >= sections.length - 1, () => edit({ project: moveSection(project, clip.id, 1) }))}
                {tool('Copy', 'duplicate', '', false, () => edit(copySection(project, clip.id)))}
                {tool('Remove', 'close', '', false, () => edit({ project: removeSection(project, clip.id), id: (sections[index + 1] ?? sections[index - 1])?.clip?.id }))}
              </div>
            </>
          )}
          <div className="song-row" role="group" aria-label="Template"><strong>Template</strong>
            <div className="segments">
              {SONG_TEMPLATES.map((template) => (
                <button key={template.id} className="secondary" onClick={() => {
                  edit({ project: buildSong(project, templateSections(project, template.id)) });
                  if (project.arrangement.length) onKept?.(template.label);
                }}>{template.label}</button>
              ))}
            </div>
          </div>
          <div className="song-row" role="group" aria-label="Patterns"><strong>Patterns</strong>
            <div className="song-patterns">
              {project.patterns.map((item) => (
                <button key={item.id} className={item.id === pattern?.id ? 'on' : 'secondary'} aria-pressed={item.id === pattern?.id}
                  onClick={() => onChange(selectPattern(project, item.id))}>{item.name}</button>
              ))}
              <button id="new-pattern" className="secondary" onClick={() => onChange(addPattern(project, `Pattern ${project.patterns.length + 1}`))}><Icon name="add" className="inline-icon" /> New</button>
            </div>
          </div>
          {pattern && (
            <div className="song-row"><strong>Name</strong>
              <div className="pattern-name">
                <PatternName key={pattern.id} name={pattern.name} onChange={(name) => onChange(renamePattern(project, pattern.id, name))} />
                <button className="secondary" aria-label={`Remove ${pattern.name}`} onClick={() => onChange(removePattern(project, pattern.id))}><Icon name="close" className="inline-icon" /></button>
              </div>
            </div>
          )}
          {onPlayFrom && <PlayFrom project={project} onPlayFrom={onPlayFrom} />}
        </div>
      ) : (
        <>
          <div className="song-add" role="group" aria-label="Add">
            <div className="instrument-tiles">
              <h3>Add</h3>
              <button id="add-band" className="instrument-tile band-tile" aria-haspopup="dialog" onClick={() => onSheet('band')}>
                {PARTS.slice(0, 3).map((part) => <Icon key={part.id} name={part.icon} className={`family-icon family-${part.family}`} />)}<span>Band</span></button>
              {PARTS.map((part) => (
                <button key={part.id} id={`add-${part.id}`} className="instrument-tile" aria-haspopup="dialog" onClick={() => onSheet(part.id)}>
                  <Icon name={part.icon} className={`family-icon${part.family ? ` family-${part.family}` : ''}`} /><span>{part.label}</span></button>
              ))}
            </div>
          </div>
          <div className="song-values">
            <button id="song-tempo" className="secondary" aria-haspopup="dialog" onClick={() => onSheet('tempo')}>
              <span>Tempo</span><span>{slowest === fastest ? `${slowest} BPM` : `${slowest}–${fastest}`}</span></button>
            <button id="song-fades" className="secondary" aria-haspopup="dialog" disabled={!longEnough} onClick={() => onSheet('fades')}>
              <span>Fades</span><span>{fading ? plural(fading, 'track') : 'None'}</span></button>
          </div>
          <div className={`song-ask${voice && recognitionConstructor() ? ' with-voice' : ''}`}>
            <button id="ask-open" className="secondary" aria-haspopup="dialog" onClick={() => onSheet('ask')}><span>Ask</span><Icon name="sparkle" className="inline-icon" /></button>
            {voice && recognitionConstructor() && (
              <button id="ask-speak" className="secondary" aria-label="Speak" onClick={() => { setSpoken(true); onSheet('ask'); }}><Icon name="sample" className="inline-icon" /></button>
            )}
          </div>
        </>
      )}

      {chosen && (
        <Sheet key={chosen.id} label={chosen.label} onClose={close}>
          <SongPartSheet part={chosen.id} project={project} choices={choices} onChoices={setChoices} onChange={onChange} onKeep={(next) => keep(next, `${chosen.label} added`)}
            onAudition={onAudition} playing={playing} onCapture={onAction && (() => { close(); onAction('record'); })} />
        </Sheet>
      )}
      {sheet === 'tempo' && <Sheet label="Tempo" onClose={close}><TempoMap project={project} onChange={onChange} /></Sheet>}
      {sheet === 'fades' && longEnough && <Sheet label="Fades" onClose={close}><Automation project={project} onChange={onChange} /></Sheet>}
      {sheet === 'ask' && (
        <Sheet label="Ask" onClose={close}>
          <AskPanel project={project} onKeep={keep} onAudition={onAudition} playing={playing} voice={voice} listenFirst={spoken}
            onAction={onAction && ((action) => { close(); onAction(action); })} />
        </Sheet>
      )}
    </section>
  );
}

/** Keeps what is typed, also while the field is empty; the pattern takes every name that isn't. */
function PatternName({ name, onChange }: { name: string; onChange: (name: string) => void }) {
  const [draft, setDraft] = useState<string>();
  return (
    <input aria-label="Pattern name" value={draft ?? name} maxLength={40} onBlur={() => setDraft(undefined)}
      onChange={(event) => { setDraft(event.target.value); if (event.target.value.trim()) onChange(event.target.value); }}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
  );
}
