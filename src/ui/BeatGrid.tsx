import { useEffect, useRef, useState } from 'react';
import { CORE_LANES } from '../library/drumKits';
import type { Channel } from '../model/project';
import { gridCells } from '../model/trackPattern';
import type { GridLayout } from './BeatChips';

/** Gaps in pixels: between steps, between the four beats of a bar, and between bars on one line. */
const STEP_GAP = 3;
const BEAT_GAP = 9;
const BAR_GAP = 15;
/** Narrowest step on the scrolling line of the Row layout. */
const ROW_STEP = 30;

/** Bars of a track on screen: every bar, or the shown ones (they wrap for tracks shorter than the loop). */
const trackBarsShown = (trackBars: number, shownBars?: readonly number[]) => shownBars === undefined
  ? Array.from({ length: trackBars }, (_, bar) => bar) : [...new Set(shownBars.map((bar) => bar % trackBars))];

/**
 * Columns of a line of steps, with a spacer column after each beat (a wider one after each bar).
 * The spacers sit between two normal gaps, so they are that much narrower than the gap you see.
 */
function stepColumns(bars: number, view: number, every: number, scrolls: boolean) {
  const min = scrolls ? `${every * (ROW_STEP + STEP_GAP) - STEP_GAP}px` : '0px';
  const beat = `repeat(${view / 4}, minmax(${min}, 1fr))`;
  const bar = Array(4).fill(beat).join(` ${BEAT_GAP - 2 * STEP_GAP}px `);
  return Array(bars).fill(bar).join(` ${BAR_GAP - 2 * STEP_GAP}px `);
}

/** Beat numbers above the grids, in line with the first step of each beat. */
export function BeatRuler() {
  return <div className="beat-ruler" aria-hidden="true">{[1, 2, 3, 4].map((beat) => <span key={beat}>{beat}</span>)}</div>;
}

/** A kit channel's lanes, each a beat grid with its name (expansion.md E2b). */
export function KitLanes({
  channel, loopBars, noteLength, playStep, shownBars, layout, onToggle, onKeyboardNavigate,
}: {
  channel: Channel;
  loopBars: number;
  noteLength: number;
  playStep: number | null;
  shownBars?: readonly number[];
  layout: GridLayout;
  onToggle: (laneId: string, step: number) => void;
  onKeyboardNavigate: () => void;
}) {
  const [allLanes, setAllLanes] = useState(false);
  const lanes = channel.lanes ?? [];
  const shown = allLanes ? lanes : lanes.filter((lane) => CORE_LANES.includes(lane.id) || lane.steps.some(Boolean));
  return (
    <div className="kit-lanes">
      {shown.map((lane) => (
        <div className="kit-lane" key={lane.id}>
          <span className="kit-lane-name">{lane.name}</span>
          <BeatGrid channel={{ ...channel, name: `${channel.name} ${lane.name}`, steps: lane.steps, stepEventMetadata: lane.stepEventMetadata }}
            loopBars={loopBars} noteLength={noteLength} playStep={playStep} shownBars={shownBars} layout={layout}
            onToggle={(step) => onToggle(lane.id, step)} onKeyboardNavigate={onKeyboardNavigate} />
        </div>
      ))}
      {shown.length < lanes.length || allLanes ? (
        <button className={`kit-lanes-toggle ${allLanes ? 'on' : 'secondary'}`} aria-pressed={allLanes} onClick={() => setAllLanes(!allLanes)}>
          All lanes · {lanes.length}
        </button>
      ) : null}
    </div>
  );
}

export function BeatGrid({
  channel, loopBars, noteLength, playStep, shownBars, layout, onToggle, onKeyboardNavigate,
}: {
  channel: Channel;
  loopBars: number;
  noteLength: number;
  playStep: number | null;
  /** The bars shown (they wrap for tracks shorter than the loop); undefined shows every bar. */
  shownBars?: readonly number[];
  /** Stack puts each bar on its own line; Row puts all bars on one scrolling line. */
  layout: GridLayout;
  onToggle: (step: number) => void;
  onKeyboardNavigate: () => void;
}) {
  const [focusedStep, setFocusedStep] = useState(0);
  const steps = channel.steps;
  const total = loopBars * noteLength;
  const length = channel.lengthSteps && channel.lengthSteps < total ? channel.lengthSteps : total;
  const view = channel.viewSteps && channel.viewSteps < noteLength ? channel.viewSteps : noteLength;
  const every = noteLength / view;
  const perBeat = view / 4;
  const bars = trackBarsShown(Math.max(1, Math.ceil(length / noteLength)), shownBars);
  const inRow = layout === 'row' && bars.length > 1;
  const rows = bars.map((bar) => {
    const start = bar * noteLength;
    const end = Math.min(length, start + noteLength);
    return { bar, cells: gridCells(steps.slice(start, end), end - start, noteLength, view).map((cell) => ({ ...cell, step: cell.step + start })) };
  });
  const lines = inRow ? [{ bar: -1, cells: rows.flatMap((row) => row.cells) }] : rows;
  const columns = stepColumns(inRow ? bars.length : 1, view, every, inRow);
  const visible = rows.flatMap((row) => row.cells.map((cell) => cell.step));
  const activeFocus = visible.includes(focusedStep) ? focusedStep : visible[0] ?? 0;
  const playing = playStep === null ? null : (playStep % total) % length;
  const moveFocus = (event: React.KeyboardEvent<HTMLButtonElement>, step: number) => {
    const index = visible.indexOf(step);
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? visible.length - 1
      : event.key === 'ArrowLeft' ? index - 1 : event.key === 'ArrowRight' ? index + 1
        : event.key === 'ArrowUp' ? index - view : event.key === 'ArrowDown' ? index + view : undefined;
    if (target === undefined) return;
    event.preventDefault();
    onKeyboardNavigate();
    const next = visible[Math.max(0, Math.min(visible.length - 1, target))];
    setFocusedStep(next);
    event.currentTarget.closest('.grid')?.querySelector<HTMLButtonElement>(`[data-step="${next}"]`)?.focus();
  };

  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Row layout: keep the playing step in view.
    const grid = gridRef.current;
    const cell = inRow ? grid?.querySelector<HTMLElement>('.step.playing') : null;
    if (!grid || !cell) return;
    if (cell.offsetLeft < grid.scrollLeft + 8 || cell.offsetLeft + cell.offsetWidth > grid.scrollLeft + grid.clientWidth - 8) {
      grid.scrollLeft = Math.max(0, cell.offsetLeft - 40);
    }
  }, [inRow, playing]);

  return (
    <div className={`grid${inRow ? ' row-layout' : ''}`} role="grid" aria-label={`${channel.name} beat grid`} ref={gridRef}>
      {lines.map(({ bar, cells }) => (
        <div className="bar-row" role="row" key={bar} style={{ gridTemplateColumns: columns }}>
          {cells.map(({ step, on, hidden }, j) => {
            const metadata = channel.stepEventMetadata?.[step];
            const confidence = metadata?.confidence;
            const details = [
              confidence === undefined ? '' : `${confidence < 0.7 ? 'low confidence ' : 'confidence '}${Math.round(confidence * 100)}%`,
              metadata?.sourceTakeId ? `source take ${metadata.sourceTakeId}` : '',
              hidden ? 'hits between steps' : '',
            ].filter(Boolean).join(', ');
            const isPlaying = playing !== null && playing >= step && playing < step + every;
            return (
              <button key={step} data-step={step} role="gridcell" tabIndex={activeFocus === step ? 0 : -1}
                aria-label={`${channel.name} step ${step + 1}${details ? `, ${details}` : ''}`} aria-pressed={on}
                title={details || undefined} style={{ gridColumn: j + Math.floor(j / perBeat) + 1 }}
                className={`step${on ? ' on' : ''}${hidden ? ' hidden-hits' : ''}${j % perBeat === 0 ? ' group' : ''}${isPlaying ? ' playing' : ''}${confidence !== undefined ? ' recognized' : ''}${confidence !== undefined && confidence < 0.7 ? ' low-confidence' : ''}`}
                onClick={() => onToggle(step)} onKeyDown={(event) => moveFocus(event, step)}>
                {confidence !== undefined && confidence < 0.7 ? <span className="confidence-indicator" aria-hidden="true">!</span> : null}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

const SKETCH_HEIGHT = 40;
const NOTE_HEIGHT = 6;
/** Where a step falls across one bar, in line with the beat grids: the four beats keep the grid's gaps. */
const across = (step: number, noteLength: number, end = false) => {
  const beats = (step / noteLength) * 4;
  const gaps = Math.min(3, Math.max(0, end ? Math.ceil(beats) - 1 : Math.floor(beats)));
  return `(100% - ${3 * BEAT_GAP}px) * ${(beats / 4).toFixed(4)} + ${gaps * BEAT_GAP}px`;
};
const box = (from: number, to: number, noteLength: number) => ({
  left: `calc(${across(from, noteLength)})`,
  width: `max(4px, calc((${across(to, noteLength, true)}) - (${across(from, noteLength)}) - 2px))`,
});

/** A track with notes or chords, drawn at their real pitch and length; tapping it opens the piano roll. */
export function TrackSketch({ channel, loopBars, noteLength, playStep, shownBars, layout, onOpen }: {
  channel: Channel;
  loopBars: number;
  noteLength: number;
  playStep: number | null;
  shownBars?: readonly number[];
  layout: GridLayout;
  onOpen: () => void;
}) {
  const bars = trackBarsShown(loopBars, shownBars);
  const inRow = layout === 'row' && bars.length > 1;
  const notes = channel.notes ?? [];
  const chords = channel.chordEvents ?? [];
  const pitches = notes.map((note) => note.pitch);
  const high = Math.max(...pitches);
  const range = Math.max(1, high - Math.min(...pitches));
  // Steps of the same track are drawn along the bottom, clear of the lowest note.
  const room = SKETCH_HEIGHT - NOTE_HEIGHT - (channel.steps.some(Boolean) ? 14 : 8);
  const top = (pitch: number) => 4 + (pitches.every((item) => item === pitch) ? room / 2 : ((high - pitch) / range) * room);
  const playing = playStep === null ? null : playStep % (loopBars * noteLength);
  const sketchRef = useRef<HTMLDivElement>(null);
  const playingBar = playing === null ? -1 : Math.floor(playing / noteLength);
  useEffect(() => {
    // Row layout: the grids follow the playhead; a sketch follows on its own when there is no grid to scroll with.
    const box = sketchRef.current;
    const bar = inRow && playingBar >= 0 ? box?.querySelector<HTMLElement>('.sketch-play') : null;
    if (!box || !bar) return;
    const x = (bar.parentElement?.offsetLeft ?? 0) + bar.offsetLeft;
    if (x < box.scrollLeft + 8 || x > box.scrollLeft + box.clientWidth - 8) box.scrollLeft = Math.max(0, x - 40);
  }, [inRow, playing, playingBar]);
  /** The part of an event inside a bar, in steps from the bar's start. */
  const inside = (bar: number, step: number, duration: number) => {
    const from = Math.max(0, step - bar * noteLength);
    const to = Math.min(noteLength, step + duration - bar * noteLength);
    return to > from ? { from, to } : undefined;
  };

  return (
    <div className={`grid track-sketch${inRow ? ' row-layout' : ''}`} ref={sketchRef} role="button" tabIndex={0}
      aria-label={`Open piano roll for ${channel.name}, ${notes.length ? `${notes.length} notes` : `${chords.length} chords`}`}
      onClick={onOpen} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(); } }}>
      {bars.map((bar) => (
        <div className="sketch-bar" key={bar} style={inRow ? { minWidth: noteLength * (ROW_STEP + STEP_GAP) - STEP_GAP + 3 * (BEAT_GAP - STEP_GAP) } : undefined}>
          {[1, 2, 3].map((beat) => <i key={beat} className="sketch-beat" style={{ left: `calc((100% - ${3 * BEAT_GAP}px) * ${beat / 4} + ${(beat - 0.5) * BEAT_GAP}px)` }} />)}
          {chords.map((chord) => {
            const part = inside(bar, chord.step, chord.durationSteps);
            return part && <span key={chord.id} className="sketch-chord" style={box(part.from, part.to, noteLength)} />;
          })}
          {channel.steps.slice(bar * noteLength, (bar + 1) * noteLength).map((on, step) => on
            && <span key={`s${step}`} className="sketch-hit" style={box(step, step + 1, noteLength)} />)}
          {notes.map((note) => {
            const part = inside(bar, note.step, note.durationSteps);
            const doubt = note.confidence !== undefined && note.confidence < 0.7;
            return part && <span key={note.id} title={note.confidence === undefined ? undefined : `${doubt ? 'low confidence ' : 'confidence '}${Math.round(note.confidence * 100)}%`}
              className={`sketch-note${note.confidence === undefined ? '' : ' recognized'}${doubt ? ' low-confidence' : ''}`}
              style={{ ...box(part.from, part.to, noteLength), top: top(note.pitch) }} />;
          })}
          {playing !== null && playingBar === bar && <i className="sketch-play" style={{ left: `calc(${across(playing - bar * noteLength, noteLength)})` }} />}
        </div>
      ))}
    </div>
  );
}
