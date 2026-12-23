import { useState } from 'react';
import { LOOP_BARS, NOTE_LENGTHS, selectPattern, setBpm, setLoopBars, setNoteLength, type LoopBars, type NoteLength, type Project } from '../model/project';
import { refreshChordRows } from '../model/chordRow';
import { Icon } from './Icon';

export type GridLayout = 'stack' | 'row';
export type BarsShown = 1 | 2 | 4 | 'all';
export type BeatView = 'tracks' | 'bars';

/** Tempo field: takes effect while typing once the number is in range, so 120 can be typed digit by digit. */
export function BpmInput({ id = 'bpm-input', bpm, onChange }: { id?: string; bpm: number; onChange: (bpm: number) => void }) {
  const [draft, setDraft] = useState<string>();
  return (
    <input id={id} type="number" inputMode="numeric" min={40} max={200} aria-label="BPM" value={draft ?? bpm}
      onChange={(event) => {
        const value = Number(event.target.value);
        setDraft(event.target.value);
        if (value >= 40 && value <= 200) onChange(value);
      }}
      onBlur={() => { if (draft) onChange(Number(draft)); setDraft(undefined); }}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
  );
}

/**
 * Beat › top row: tempo, loop length, grid, and the bar pager. The last chip also opens the view options
 * (Tracks | Bars, Stack | Row, bars shown). Several patterns get a row of their own.
 */
export function BeatChips({ project, onChange, view, onView, layout, onLayout, perPage, onPerPage, pageStart, onPage }: {
  project: Project;
  onChange: (next: Project) => void;
  view: BeatView;
  onView: (view: BeatView) => void;
  layout: GridLayout;
  onLayout: (layout: GridLayout) => void;
  /** Bars on screen at once while stacked (the whole loop when it all fits). */
  perPage: number;
  onPerPage: (shown: BarsShown) => void;
  pageStart: number;
  onPage: (bar: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const { loopBars } = project;
  const tracks = view === 'tracks';
  const paged = tracks && layout === 'stack' && perPage < loopBars;
  const last = pageStart + perPage - 1;
  const shown = ([1, 2, 4] as const).filter((bars) => bars < loopBars);
  return (
    <>
      <div className="beat-chips">
        <label className="chip"><BpmInput bpm={project.bpm} onChange={(bpm) => onChange(setBpm(project, bpm))} /><span aria-hidden="true">BPM</span></label>
        <select id="loop-bars" className="chip" aria-label="Loop" value={loopBars}
          onChange={(event) => onChange(refreshChordRows(setLoopBars(project, Number(event.target.value) as LoopBars)))}>
          {LOOP_BARS.map((bars) => <option key={bars} value={bars}>{bars} bar{bars > 1 ? 's' : ''}</option>)}
        </select>
        <select id="note-length" className="chip" aria-label="Note length" value={project.noteLength}
          onChange={(event) => onChange(refreshChordRows(setNoteLength(project, Number(event.target.value) as NoteLength)))}>
          {NOTE_LENGTHS.map((length) => <option key={length} value={length}>1/{length}</option>)}
        </select>
        {paged ? (
          <div className="chip bar-pager" role="group" aria-label="Bar shown">
            <button aria-label="Previous bar" disabled={pageStart === 0}
              onClick={() => onPage(Math.max(0, pageStart - perPage))}><Icon name="chevron" className="inline-icon turn-left" /></button>
            <button id="view-options" aria-expanded={open} aria-label={`View, bar ${pageStart + 1} of ${loopBars}`} onClick={() => setOpen(!open)}>
              <span className="pager-word">{perPage === 1 ? 'Bar ' : 'Bars '}</span>
              <span id="bar-pager-value">{perPage === 1 ? pageStart + 1 : `${pageStart + 1}–${last + 1}`}/{loopBars}</span></button>
            <button aria-label="Next bar" disabled={last >= loopBars - 1}
              onClick={() => onPage(pageStart + perPage)}><Icon name="chevron" className="inline-icon turn-right" /></button>
          </div>
        ) : (
          <button id="view-options" className="chip" aria-expanded={open} onClick={() => setOpen(!open)}>View <Icon name="chevron" className="inline-icon" /></button>
        )}
      </div>
      {open && (
        <div className="view-options">
          <div className="segments" role="group" aria-label="View">
            <button id="view-tracks" className={tracks ? 'on' : 'secondary'} aria-pressed={tracks} onClick={() => onView('tracks')}>Tracks</button>
            <button id="view-bars" className={tracks ? 'secondary' : 'on'} aria-pressed={!tracks} onClick={() => onView('bars')}>Bars</button>
          </div>
          {tracks && loopBars > 1 && (
            <div className="segments" role="group" aria-label="Layout">
              <button id="layout-stack" className={layout === 'stack' ? 'on' : 'secondary'} aria-pressed={layout === 'stack'} onClick={() => onLayout('stack')}>Stack</button>
              <button id="layout-row" className={layout === 'row' ? 'on' : 'secondary'} aria-pressed={layout === 'row'} onClick={() => onLayout('row')}>Row</button>
            </div>
          )}
          {tracks && loopBars > 1 && layout === 'stack' && (
            <div className="segments bars-shown" role="group" aria-label="Bars shown">
              <span>Bars shown</span>
              {shown.map((bars) => <button key={bars} className={perPage === bars ? 'on' : 'secondary'} aria-pressed={perPage === bars} onClick={() => onPerPage(bars)}>{bars}</button>)}
              <button className={perPage >= loopBars ? 'on' : 'secondary'} aria-pressed={perPage >= loopBars} onClick={() => onPerPage('all')}>All</button>
            </div>
          )}
        </div>
      )}
      {project.patterns.length > 1 && (
        <div className="pattern-chips" role="group" aria-label="Pattern">
          {project.patterns.map((pattern) => (
            <button key={pattern.id} className={pattern.id === project.currentPatternId ? 'on' : 'secondary'} aria-pressed={pattern.id === project.currentPatternId}
              onClick={() => onChange(selectPattern(project, pattern.id))}>{pattern.name}</button>
          ))}
        </div>
      )}
    </>
  );
}
