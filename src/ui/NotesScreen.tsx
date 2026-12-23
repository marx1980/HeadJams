import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { findSound } from '../library/sounds';
import { PHRASING_STYLES, isPhrasingStyle, phrasingProfile } from '../audio/phrasing';
import {
  CHORD_ARTICULATIONS, CHORD_QUALITIES, chordPitches, formatChordSymbol, isPitchInScale, NOTE_NAMES, noteName, SCALES,
  snapPitchToScale, type ChordArticulation, type ChordQuality,
} from '../model/music';
import { changeNote, fitNote, nextPitch, noteAt, noteEnd, noteValue, usualLength } from '../model/noteEdit';
import {
  addChordEvent, addNote, gridStep, removeChordEvent, removeNote, scaleChannelNoteDurations, shiftChannelNotes, totalSteps,
  transposeChannelNotes, updateChannel, type Channel, type NoteEvent, type Project,
} from '../model/project';
import { ChordRowEditor } from './ChordRowEditor';
import { Icon, type IconName } from './Icon';

export type NotesPanel = 'all' | 'chords';

/** Height of one pitch, and the width of the pitch names beside the roll. */
const ROW = 28;
const NAMES = 40;
/** More bars share the screen only while a step stays at least this wide. */
const MIN_STEP = 18;
/** Always on screen: C3–B5; whole octaves are added so that every note has one to move into. */
const LOW_PITCH = 48;
const HIGH_PITCH = 83;
/** How far a finger may slip and still tap. */
const TAP_SLIP = 5;
const SNAP_KEY = 'musicmaker.snapToScale';
/** Note values offered for a length, in steps. */
const LENGTHS = [1, 2, 3, 4, 6, 8, 12, 16, 32];

const newId = (kind: string) => `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const percent = (part: number, whole: number) => `${(part / whole) * 100}%`;

/** Width of the note area, so wide screens can show several bars. A panel that opens or closes leaves the middle of the roll in place. */
function useWidth(ref: React.RefObject<HTMLElement | null>, onHeight: () => void) {
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? 360 : window.innerWidth) - NAMES - 24);
  const onHeightRef = useRef(onHeight);
  onHeightRef.current = onHeight;
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    let height = element.clientHeight;
    const measure = () => {
      if (element.clientWidth) setWidth(element.clientWidth - NAMES);
      if (height === element.clientHeight) return;
      element.scrollTop += (height - element.clientHeight) / 2;
      height = element.clientHeight;
      onHeightRef.current();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/** A name on the left, then two buttons that step it down and up. */
function Stepper({ label, down, up, icons = ['minus', 'add'], text, onStep }: {
  label: string;
  down: string;
  up: string;
  icons?: [IconName, IconName];
  text?: [string, string];
  onStep: (direction: 1 | -1) => void;
}) {
  return (
    <div className="note-stepper" role="group" aria-label={label}>
      <span>{label}</span>
      <button className="secondary" aria-label={down} onClick={() => onStep(-1)}>{text?.[0] ?? <Icon name={icons[0]} className="inline-icon" />}</button>
      <button className="secondary" aria-label={up} onClick={() => onStep(1)}>{text?.[1] ?? <Icon name={icons[1]} className="inline-icon" />}</button>
    </div>
  );
}

/** Notes › Chords: builds a chord out of notes, or on a guitar chord track writes strummed chords. */
function ChordPanel({ project, channel, at, onChange, onNotes }: {
  project: Project;
  channel: Channel;
  /** Where the next chord goes until another place is chosen: the selected note, or the start of the bars shown. */
  at: { step: number; pitch?: number; from: number; to: number; length: number };
  onChange: (next: Project) => void;
  /** Pitches of the chord that was written. */
  onNotes: (pitches: number[]) => void;
}) {
  const guitar = findSound(project, channel.soundId)?.playbackMode === 'chord';
  const tonic = 60 + (((project.scaleRoot % 12) + 12) % 12);
  const [root, setRoot] = useState(at.pitch ?? tonic);
  const [quality, setQuality] = useState<ChordQuality>('major');
  const [articulation, setArticulation] = useState<ChordArticulation>('down-strum');
  const [step, setStep] = useState(at.step);
  useEffect(() => { setStep(at.step); if (at.pitch !== undefined) setRoot(at.pitch); }, [at.step, at.pitch]);
  const roots = Array.from({ length: 37 }, (_, index) => 36 + index);
  const add = () => {
    if (guitar) {
      onChange(addChordEvent(project, channel.id, { id: newId('chord'), step, root, quality, articulation, durationSteps: at.length }));
      return;
    }
    const taken = new Set(channel.notes.filter((note) => note.step === step).map((note) => note.pitch));
    const pitches = chordPitches(root, quality);
    onChange(pitches.filter((pitch) => !taken.has(pitch)).reduce((next, pitch) => addNote(next, channel.id, {
      id: newId('note'), step, pitch, durationSteps: Math.min(at.length, totalSteps(project) - step),
    }), project));
    onNotes([...pitches].reverse());
  };
  const written = (channel.chordEvents ?? []).filter((event) => !event.id.startsWith('row-'));
  return (
    <>
      {guitar && <ChordRowEditor project={project} channel={channel} onChange={onChange} />}
      <div className={`chord-controls${guitar ? ' guitar' : ''}`} role="group" aria-label={guitar ? 'Guitar chord' : 'Chord'}>
        <label>Root
          <select aria-label="Chord root" value={root} onChange={(event) => setRoot(Number(event.target.value))}>
            {(roots.includes(root) ? roots : [...roots, root].sort((a, b) => a - b)).map((pitch) => <option key={pitch} value={pitch}>{noteName(pitch)}</option>)}
          </select>
        </label>
        <label>Chord
          <select aria-label="Chord quality" value={quality} onChange={(event) => setQuality(event.target.value as ChordQuality)}>
            {CHORD_QUALITIES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <label>Step
          <select aria-label="Chord step" value={step} onChange={(event) => setStep(Number(event.target.value))}>
            {Array.from({ length: at.to - at.from }, (_, index) => at.from + index).map((value) => <option key={value} value={value}>{value + 1}</option>)}
          </select>
        </label>
        {guitar && (
          <label>Strum
            <select aria-label="Guitar chord articulation" value={articulation} onChange={(event) => setArticulation(event.target.value as ChordArticulation)}>
              {CHORD_ARTICULATIONS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
        )}
        <button id="add-chord" onClick={add}><Icon name="add" className="inline-icon" /> Add chord</button>
      </div>
      {written.length > 0 && (
        <div className="chord-event-list" role="group" aria-label="Chords on this track">
          {written.map((event) => {
            const symbol = formatChordSymbol(event.root, event.quality, event.articulation);
            return (
              <button key={event.id} className="secondary" aria-label={`Remove ${symbol} ${event.articulation} at step ${event.step + 1}`}
                onClick={() => onChange(removeChordEvent(project, channel.id, event.id))}>
                {symbol} · {event.step + 1} <Icon name="close" className="inline-icon" /></button>
            );
          })}
        </div>
      )}
    </>
  );
}

interface Drag {
  note: NoteEvent;
  /** The whole note, or its end. */
  kind: 'move' | 'end';
  /** Where it was picked up: in the note area, and on the screen. */
  from: { x: number; y: number; clientX: number; clientY: number };
  /** Where the pointer is now, on the screen. */
  clientX: number;
  clientY: number;
  moved: boolean;
  heard: number;
  wasSelected: boolean;
  frame?: number;
}

/**
 * The piano roll as a screen of its own. Tap an empty place for a note; drag a note to move it, drag its end
 * to change its length, tap it for the buttons below. New notes take the length of the last one touched.
 */
export function NotesScreen({
  project, channelId, title, panel, onPanel, bar = 0, onBar, playStep = null, canUndo = false, onUndo, onTogglePlay, onHear, onChange, onClose, onKeyboardNavigate,
}: {
  project: Project;
  channelId: string;
  /** The track's name and sound; in the app it opens the sound picker. */
  title: ReactNode;
  panel?: NotesPanel;
  onPanel: (panel: NotesPanel | undefined) => void;
  /** First bar on screen, shared with Beat. */
  bar?: number;
  onBar: (bar: number) => void;
  playStep?: number | null;
  canUndo?: boolean;
  onUndo?: () => void;
  onTogglePlay?: () => void;
  /** Sound a pitch on the track's instrument. */
  onHear?: (pitch: number) => void;
  onChange: (next: Project) => void;
  onClose: () => void;
  onKeyboardNavigate?: () => void;
}) {
  const channel = project.channels.find((item) => item.id === channelId);
  const notes = channel?.notes ?? [];
  const steps = totalSteps(project);
  const { noteLength, loopBars } = project;
  const scale = SCALES.find((item) => item.id === project.scaleId) ?? SCALES[0];
  const inScale = (pitch: number) => isPitchInScale(pitch, project.scaleRoot, scale);

  const [snap, setSnap] = useState(() => { try { return localStorage.getItem(SNAP_KEY) !== '0'; } catch { return true; } });
  const [keyOpen, setKeyOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const [newLength, setNewLength] = useState(() => usualLength(notes, noteLength));
  const [draft, setDraft] = useState<Pick<NoteEvent, 'id' | 'step' | 'pitch' | 'durationSteps'>>();
  const [cursor, setCursor] = useState<{ step: number; pitch: number }>();
  /** Pitches just written from a panel, to bring on screen. */
  const [written, setWritten] = useState<number[]>();

  const screenRef = useRef<HTMLDivElement>(null);
  const rollRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLButtonElement>(null);
  const dragRef = useRef<Drag | undefined>(undefined);
  /** Set while the click that follows a drag or a tap on a note is still to come. */
  const handledRef = useRef(false);

  // The bars on screen.
  const width = useWidth(rollRef, () => { if (selected) show(selected.pitch); });
  const pageBars = [4, 2].find((bars) => bars <= loopBars && width / (bars * noteLength) >= MIN_STEP) ?? 1;
  const pages = Math.ceil(loopBars / pageBars);
  const page = Math.min(pages - 1, Math.floor(bar / pageBars));
  const firstBar = page * pageBars;
  const firstStep = firstBar * noteLength;
  const shownSteps = Math.min(pageBars * noteLength, steps - firstStep);
  const barsText = `${firstBar + 1}${pageBars > 1 ? `–${firstBar + pageBars}` : ''}/${loopBars}`;

  // The pitches in the roll.
  const pitches = notes.map((note) => note.pitch);
  const lowPitch = Math.max(0, Math.min(LOW_PITCH, Math.floor(Math.min(LOW_PITCH + 12, ...pitches) / 12) * 12 - 12));
  const highPitch = Math.min(127, Math.max(HIGH_PITCH, Math.floor(Math.max(0, ...pitches) / 12) * 12 + 23));
  const rows = Array.from({ length: highPitch - lowPitch + 1 }, (_, index) => highPitch - index);

  const shownNotes = notes.map((note) => draft?.id === note.id ? { ...note, ...draft } : note);
  const visible = shownNotes.flatMap((note) => {
    const from = Math.max(firstStep, note.step);
    const to = Math.min(firstStep + shownSteps, noteEnd(note, shownNotes, steps));
    return to > from ? [{ note, from, to }] : [];
  });
  const selected = notes.find((note) => note.id === selectedId);
  const held = selected && (draft?.id === selected.id ? { ...selected, ...draft } : selected);
  const chords = (channel?.chordEvents ?? []).filter((event) => event.step < firstStep + shownSteps && event.step + event.durationSteps > firstStep);
  /** The line of chord names that stays on top of the roll. */
  const laneHeight = chords.length ? 26 : 0;
  const chordTrack = channel ? findSound(project, channel.soundId)?.playbackMode === 'chord' : false;
  const cell = {
    step: Math.max(firstStep, Math.min(firstStep + shownSteps - 1, cursor?.step ?? firstStep)),
    pitch: Math.max(lowPitch, Math.min(highPitch, cursor?.pitch ?? Math.round(pitches.length ? (Math.min(...pitches) + Math.max(...pitches)) / 2 : 67))),
  };

  /** Bring a pitch on screen, in the middle or just inside the edge. */
  const show = (pitch: number, middle = false) => {
    const roll = rollRef.current;
    if (!roll) return;
    const top = (highPitch - pitch) * ROW;
    if (middle) roll.scrollTop = top - (roll.clientHeight - ROW) / 2;
    else if (top < roll.scrollTop + laneHeight) roll.scrollTop = top - laneHeight;
    else if (top + ROW > roll.scrollTop + roll.clientHeight) roll.scrollTop = top + ROW - roll.clientHeight;
  };
  // Octaves added above must not push the notes down the screen.
  const highRef = useRef(highPitch);
  useLayoutEffect(() => {
    if (rollRef.current) rollRef.current.scrollTop += (highPitch - highRef.current) * ROW;
    highRef.current = highPitch;
  }, [highPitch]);
  // Open on the notes; other bars move the view only when their notes would be out of sight.
  const opened = useRef(false);
  useLayoutEffect(() => {
    const roll = rollRef.current;
    const here = visible.map(({ note }) => note.pitch);
    const first = !opened.current;
    const shown = here.length ? here : !first ? [] : pitches.length ? pitches : [60, 72];
    opened.current = true;
    if (!roll || !shown.length) return;
    const top = highPitch - roll.scrollTop / ROW;
    if (first || !here.some((pitch) => pitch < top && pitch > top - roll.clientHeight / ROW)) {
      // Notes further apart than the screen is high: open on most of them, not on the gap between.
      const [low, high] = [Math.min(...shown), Math.max(...shown)];
      show((high - low + 1) * ROW > roll.clientHeight ? [...shown].sort((a, b) => a - b)[shown.length >> 1]! : (low + high) / 2, true);
    }
  }, [channelId, firstStep]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (selected && !dragRef.current) show(selected.pitch); }, [selected?.pitch]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { written?.forEach((pitch) => show(pitch)); }, [written]); // eslint-disable-line react-hooks/exhaustive-deps
  // The screen takes the keyboard while it is open and hands it back.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    screenRef.current?.focus({ preventScroll: true });
    return () => { if (before?.isConnected) before.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => () => { if (dragRef.current?.frame) cancelAnimationFrame(dragRef.current.frame); }, []);

  if (!channel) return null;
  const sound = findSound(project, channel.soundId);
  const phrasing = sound && phrasingProfile(sound);
  const phrasingName = PHRASING_STYLES.find((style) => style.id === channel.phrasing)?.label ?? 'Phrasing';

  const edit = (note: NoteEvent, patch: Partial<Pick<NoteEvent, 'step' | 'pitch' | 'durationSteps'>>, heard = note.pitch) => {
    const next = changeNote(project, channel.id, note.id, patch);
    const changed = next.channels.find((item) => item.id === channel.id)?.notes.find((item) => item.id === note.id);
    if (next === project || !changed) return;
    if (changed.pitch !== heard) onHear?.(changed.pitch);
    if (patch.durationSteps !== undefined) setNewLength(changed.durationSteps);
    onChange(next);
  };
  const remove = (note: NoteEvent) => {
    if (document.activeElement?.closest('.roll-note')) cursorRef.current?.focus({ preventScroll: true });
    setSelectedId(undefined);
    onChange(removeNote(project, channel.id, note.id));
  };
  const add = (step: number, pitch: number) => {
    const target = snap ? snapPitchToScale(pitch, project.scaleRoot, scale) : pitch;
    const there = noteAt(notes, step, target, steps);
    if (there) { setSelectedId(there.id); onHear?.(there.pitch); return; }
    const next = notes.reduce((end, note) => note.pitch === target && note.step > step ? Math.min(end, note.step) : end, steps);
    const id = newId('note');
    onChange(addNote(project, channel.id, { id, step, pitch: target, durationSteps: Math.min(newLength, next - step) }));
    setSelectedId(id);
    onHear?.(target);
  };
  /** A tap: a note is selected (again: let go), an empty place gets a note. */
  const tap = (step: number, pitch: number, wasSelected?: string) => {
    const there = noteAt(notes, step, pitch, steps);
    if (!there) { add(step, pitch); return; }
    if (there.id === wasSelected) { setSelectedId(undefined); return; }
    setSelectedId(there.id);
    onHear?.(there.pitch);
  };
  const cellAt = (clientX: number, clientY: number) => {
    const area = surfaceRef.current!.getBoundingClientRect();
    return {
      step: firstStep + Math.max(0, Math.min(shownSteps - 1, Math.floor(((clientX - area.left) / area.width) * shownSteps))),
      pitch: Math.max(lowPitch, Math.min(highPitch, highPitch - Math.floor((clientY - area.top) / ROW))),
    };
  };

  /** Follow the pointer: the note's new place shows at once and is kept on release. */
  const follow = (drag: Drag) => {
    if (!drag.moved && Math.hypot(drag.clientX - drag.from.clientX, drag.clientY - drag.from.clientY) < TAP_SLIP) return;
    drag.moved = true;
    const area = surfaceRef.current!.getBoundingClientRect();
    const right = Math.round(((drag.clientX - area.left - drag.from.x) / area.width) * shownSteps);
    const down = Math.round((drag.clientY - area.top - drag.from.y) / ROW);
    const { id, step, pitch, durationSteps } = drag.note;
    if (drag.kind === 'end') {
      setDraft({ id, ...fitNote({ step, pitch, durationSteps: durationSteps + right }, steps) });
      return;
    }
    const wanted = Math.max(lowPitch, Math.min(highPitch, pitch - down));
    const place = fitNote({
      step: Math.max(Math.min(step, firstStep), Math.min(firstStep + shownSteps - 1, step + right)),
      pitch: snap && wanted !== pitch ? snapPitchToScale(wanted, project.scaleRoot, scale) : wanted, durationSteps,
    }, steps);
    if (place.pitch !== drag.heard) { drag.heard = place.pitch; onHear?.(place.pitch); }
    setDraft({ id, ...place });
  };
  /** Holding a note at the top or bottom edge scrolls the roll under it. */
  const scrollAtEdge = (drag: Drag) => {
    drag.frame = undefined;
    const roll = rollRef.current;
    if (!roll || dragRef.current !== drag || !drag.moved || drag.kind !== 'move') return;
    const box = roll.getBoundingClientRect();
    const by = drag.clientY < box.top + ROW ? -5 : drag.clientY > box.bottom - ROW ? 5 : 0;
    if (!by) return;
    roll.scrollTop += by;
    follow(drag);
    drag.frame = requestAnimationFrame(() => scrollAtEdge(drag));
  };
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    handledRef.current = false;
    const element = (event.target as Element).closest<HTMLElement>('.roll-note');
    const note = element && notes.find((item) => item.id === element.dataset.note);
    if (!note || event.button !== 0 || dragRef.current) return;
    const box = element.getBoundingClientRect();
    const area = event.currentTarget.getBoundingClientRect();
    const drag: Drag = {
      note, kind: event.clientX > box.right - Math.min(14, box.width / 3) ? 'end' : 'move',
      from: { x: event.clientX - area.left, y: event.clientY - area.top, clientX: event.clientX, clientY: event.clientY },
      clientX: event.clientX, clientY: event.clientY, moved: false, heard: note.pitch, wasSelected: note.id === selectedId,
    };
    dragRef.current = drag;
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    drag.clientX = event.clientX;
    drag.clientY = event.clientY;
    follow(drag);
    if (drag.moved) setSelectedId(drag.note.id);
    if (drag.frame === undefined) scrollAtEdge(drag);
  };
  const onPointerUp = () => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = undefined;
    handledRef.current = true;
    if (drag.moved) {
      if (draft) edit(drag.note, draft, draft.pitch);
      setDraft(undefined);
      return;
    }
    const { step, pitch } = cellAt(drag.clientX, drag.clientY);
    tap(step, pitch, drag.wasSelected ? drag.note.id : undefined);
  };
  const onSurfaceClick = (event: React.MouseEvent) => {
    if (handledRef.current) { handledRef.current = false; return; }
    if ((event.target as Element).closest('button')) return;
    const { step, pitch } = cellAt(event.clientX, event.clientY);
    tap(step, pitch, selectedId);
  };

  const onCursorKey = (event: React.KeyboardEvent) => {
    const by = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, [number, number]>)[event.key];
    if (!by) return;
    event.preventDefault();
    onKeyboardNavigate?.();
    const next = {
      step: Math.max(0, Math.min(steps - 1, cell.step + by[0])),
      pitch: Math.max(lowPitch, Math.min(highPitch, cell.pitch + by[1])),
    };
    setCursor(next);
    show(next.pitch);
    if (next.step < firstStep || next.step >= firstStep + shownSteps) onBar(Math.floor(next.step / noteLength));
  };
  const onNoteKey = (event: React.KeyboardEvent, note: NoteEvent) => {
    const change = event.key === 'ArrowUp' ? { pitch: nextPitch(note.pitch, 1, snap ? { root: project.scaleRoot, scale } : undefined) }
      : event.key === 'ArrowDown' ? { pitch: nextPitch(note.pitch, -1, snap ? { root: project.scaleRoot, scale } : undefined) }
        : event.key === 'ArrowLeft' ? (event.shiftKey ? { durationSteps: note.durationSteps - 1 } : { step: note.step - 1 })
          : event.key === 'ArrowRight' ? (event.shiftKey ? { durationSteps: note.durationSteps + 1 } : { step: note.step + 1 }) : undefined;
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(note); return; }
    if (!change) return;
    event.preventDefault();
    setSelectedId(note.id);
    edit(note, change);
  };
  const onScreenKey = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape' || document.querySelector('[aria-modal="true"]')) return;
    if (selectedId && selected) setSelectedId(undefined);
    else if (panel) onPanel(undefined);
    else onClose();
  };

  const playing = gridStep(project, playStep);
  const doubtful = (note: NoteEvent) => note.confidence !== undefined && note.confidence < 0.7;
  const describe = (note: NoteEvent) => [
    `${noteName(note.pitch)}, step ${note.step + 1}, length ${noteValue(note.durationSteps, noteLength)}`,
    note.confidence === undefined ? '' : `${doubtful(note) ? 'low confidence' : 'confidence'} ${Math.round(note.confidence * 100)}%`,
    note.pitchBend?.length ? 'pitch bend' : '',
  ].filter(Boolean).join(', ');
  const lengthNow = Math.round(held?.durationSteps ?? newLength);
  const lengths = LENGTHS.filter((length) => length <= Math.min(steps, 2 * noteLength));
  const keyName = `${NOTE_NAMES[((project.scaleRoot % 12) + 12) % 12]} ${scale.name.toLowerCase()}`;
  const key = snap ? { root: project.scaleRoot, scale } : undefined;
  const tool = (label: string, icon: IconName, turn: string, disabled: boolean, onClick: () => void) => (
    <button className="secondary" disabled={!selected || disabled} onClick={onClick}><Icon name={icon} className={`inline-icon ${turn}`} /><span>{label}</span></button>
  );
  const morePanel = (id: NotesPanel, label: string) => (
    <button id={`notes-${id}`} className={panel === id ? 'on' : 'secondary'} aria-expanded={panel === id} onClick={() => onPanel(panel === id ? undefined : id)}>{label}</button>
  );

  return (
    <div className="notes-screen" role="group" aria-label={`Notes of ${channel.name}`} tabIndex={-1} ref={screenRef} onKeyDown={onScreenKey}>
      <div className="notes-bar">
        <button id="notes-close" className="secondary icon-btn" aria-label="Back to Beat" title="Back" onClick={onClose}><Icon name="back" /></button>
        {title}
        <button className="secondary icon-btn" aria-label="Undo" title="Undo" disabled={!canUndo} onClick={onUndo}><Icon name="undo" /></button>
        <button id="notes-play" className="play" aria-label={playStep === null ? 'Play' : 'Stop'} onClick={onTogglePlay}>
          <Icon name={playStep === null ? 'play' : 'stop'} className="inline-icon" /><span className="wide-word"> {playStep === null ? 'Play' : 'Stop'}</span></button>
      </div>
      <div className="notes-chips">
        <button id="notes-key" className={`chip${keyName.length > 9 ? ' long' : ''}`} aria-expanded={keyOpen} aria-label={`Key, ${keyName}`} onClick={() => setKeyOpen(!keyOpen)}>{keyName}</button>
        <select id="note-value" className="chip" aria-label={selected ? 'Length of the note' : 'Length of new notes'} value={lengthNow}
          onChange={(event) => { const length = Number(event.target.value); if (selected) edit(selected, { durationSteps: length }); setNewLength(length); }}>
          {(lengths.includes(lengthNow) ? lengths : [...lengths, lengthNow].sort((a, b) => a - b))
            .map((length) => <option key={length} value={length}>Note {noteValue(length, noteLength)}</option>)}
        </select>
        {phrasing && (
          <select id="phrasing" className={`chip${phrasingName.length > 9 ? ' long' : ''}`} aria-label="Phrasing" value={channel.phrasing ?? 'off'}
            onChange={(event) => onChange(updateChannel(project, channel.id, { phrasing: isPhrasingStyle(event.target.value) ? event.target.value : undefined }))}>
            <option value="off">Phrasing</option>
            {PHRASING_STYLES.map((style) => <option key={style.id} value={style.id}>{style.label}</option>)}
          </select>
        )}
        {pages > 1 && (
          <div className="chip bar-pager" role="group" aria-label="Bars shown">
            <button aria-label="Previous bars" disabled={page === 0} onClick={() => onBar((page - 1) * pageBars)}><Icon name="chevron" className="inline-icon turn-left" /></button>
            <label className="pager-pick"><span><span className="pager-word">{pageBars > 1 ? 'Bars ' : 'Bar '}</span>{barsText}</span>
              <select aria-label="Go to bar" value={page} onChange={(event) => onBar(Number(event.target.value) * pageBars)}>
                {Array.from({ length: pages }, (_, index) => <option key={index} value={index}>{pageBars > 1 ? `Bars ${index * pageBars + 1}–${(index + 1) * pageBars}` : `Bar ${index + 1}`}</option>)}
              </select>
            </label>
            <button aria-label="Next bars" disabled={page === pages - 1} onClick={() => onBar((page + 1) * pageBars)}><Icon name="chevron" className="inline-icon turn-right" /></button>
          </div>
        )}
      </div>
      {keyOpen && (
        <div className="notes-key-options">
          <select aria-label="Scale root" value={project.scaleRoot} onChange={(event) => onChange({ ...project, scaleRoot: Number(event.target.value) })}>
            {NOTE_NAMES.map((name, index) => <option key={name} value={index}>{name}</option>)}
          </select>
          <select aria-label="Scale" value={scale.id} onChange={(event) => onChange({ ...project, scaleId: event.target.value })}>
            {SCALES.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <label className="check-label"><input id="snap-to-scale" type="checkbox" checked={snap} onChange={(event) => {
            setSnap(event.target.checked);
            try { localStorage.setItem(SNAP_KEY, event.target.checked ? '1' : '0'); } catch { /* storage unavailable */ }
          }} /> <span>Snap<span className="wide-word"> to scale</span></span></label>
        </div>
      )}
      <div className="piano-roll" ref={rollRef} role="grid" aria-label={`${channel.name} piano roll`}>
        {chords.length > 0 && (
          <div className="roll-chords" role="row"><div>
            {chords.map((event) => {
              const from = Math.max(firstStep, event.step);
              const to = Math.min(firstStep + shownSteps, event.step + event.durationSteps);
              return <span key={event.id} role="gridcell" style={{ left: percent(from - firstStep, shownSteps), width: `calc(${percent(to - from, shownSteps)} - 2px)` }}>
                {formatChordSymbol(event.root, event.quality, event.articulation)}</span>;
            })}
          </div></div>
        )}
        <div className="roll-rows" role="presentation" style={{ height: rows.length * ROW }}>
          {rows.map((pitch) => (
            <div key={pitch} className={`roll-row${inScale(pitch) ? ' in-scale' : ''}${((pitch - project.scaleRoot) % 12 + 12) % 12 === 0 ? ' root' : ''}`} style={{ height: ROW }}>
              {(inScale(pitch) || held?.pitch === pitch) && noteName(pitch)}</div>
          ))}
          <div className="roll-surface" role="row" ref={surfaceRef} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
            onPointerCancel={() => { dragRef.current = undefined; setDraft(undefined); }} onClick={onSurfaceClick}>
            {Array.from({ length: shownSteps }, (_, index) => (
              <i key={index} className={index % noteLength === 0 ? 'bar-line' : index % (noteLength / 4) === 0 ? 'beat-line' : undefined} style={{ left: percent(index, shownSteps) }} />
            ))}
            <button id="piano-roll-cell" className="roll-cursor" role="gridcell" ref={cursorRef} data-step={cell.step} data-pitch={cell.pitch}
              aria-label={`${noteName(cell.pitch)}, step ${cell.step + 1}${noteAt(notes, cell.step, cell.pitch, steps) ? ', note' : ''}`}
              style={{ left: percent(cell.step - firstStep, shownSteps), width: percent(1, shownSteps), top: (highPitch - cell.pitch) * ROW, height: ROW }}
              onClick={() => tap(cell.step, cell.pitch, selectedId)} onKeyDown={onCursorKey} />
            {visible.map(({ note, from, to }) => (
              <button key={note.id} data-note={note.id} role="gridcell" aria-selected={note.id === selectedId} aria-label={describe(note)} title={describe(note)}
                className={`roll-note${note.id === selectedId ? ' selected' : ''}${note.confidence === undefined ? '' : ' recognized'}${doubtful(note) ? ' low-confidence' : ''}`}
                style={{ left: percent(from - firstStep, shownSteps), width: `calc(${percent(to - from, shownSteps)} - 2px)`, top: (highPitch - note.pitch) * ROW + 2, height: ROW - 4 }}
                onClick={(event) => { if (event.detail === 0) tap(note.step, note.pitch, selectedId); }} onKeyDown={(event) => onNoteKey(event, note)}>
                <span className="note-marks" aria-hidden="true">
                  {doubtful(note) && <b className="confidence-indicator">!</b>}
                  {Boolean(note.pitchBend?.length) && <Icon name="bend" className="pitch-bend-indicator" />}
                </span>
                <span className="note-grip" aria-hidden="true" />
              </button>
            ))}
            {playing !== null && playing >= firstStep && playing < firstStep + shownSteps && <i className="playhead" style={{ left: percent(playing - firstStep, shownSteps) }} />}
          </div>
        </div>
      </div>
      {!panel && <div className="note-tools" role="group" aria-label="Selected note">
        {tool('Lower', 'chevron', '', false, () => edit(selected!, { pitch: nextPitch(selected!.pitch, -1, key) }))}
        {tool('Higher', 'chevron', 'turn-up', false, () => edit(selected!, { pitch: nextPitch(selected!.pitch, 1, key) }))}
        {tool('Shorter', 'back', '', (selected?.durationSteps ?? 1) <= 1, () => edit(selected!, { durationSteps: Math.ceil(selected!.durationSteps) - 1 }))}
        {tool('Longer', 'forward', '', selected ? selected.step + selected.durationSteps >= steps : true, () => edit(selected!, { durationSteps: Math.floor(selected!.durationSteps) + 1 }))}
        {tool('Delete', 'close', '', false, () => remove(selected!))}
      </div>}
      {panel && (
        <div className="notes-panel" role="group" aria-label={panel === 'all' ? 'All notes' : 'Chords'}>
          {panel === 'all' ? (
            <div className="pitch-time-controls">
              <Stepper label="Semitone" down="All notes down a semitone" up="All notes up a semitone" onStep={(by) => onChange(transposeChannelNotes(project, channel.id, by))} />
              <Stepper label="Octave" down="All notes down an octave" up="All notes up an octave" onStep={(by) => onChange(transposeChannelNotes(project, channel.id, by * 12))} />
              <Stepper label="Time" down="All notes a step earlier" up="All notes a step later" icons={['back', 'forward']} onStep={(by) => onChange(shiftChannelNotes(project, channel.id, by))} />
              <Stepper label="Length" down="Halve all lengths" up="Double all lengths" text={['½', '2×']} onStep={(by) => onChange(scaleChannelNoteDurations(project, channel.id, by < 0 ? 0.5 : 2))} />
            </div>
          ) : (
            <ChordPanel project={project} channel={channel} onChange={onChange} onNotes={setWritten}
              at={{ step: selected?.step ?? firstStep, pitch: selected?.pitch, from: firstStep, to: firstStep + shownSteps, length: chordTrack ? Math.max(newLength, noteLength / 4) : newLength }} />
          )}
        </div>
      )}
      <div className="notes-more">
        {morePanel('all', 'All notes')}
        {morePanel('chords', 'Chords')}
        {channel.original && (
          <button className={channel.playOriginal ? 'on' : 'secondary'} aria-pressed={Boolean(channel.playOriginal)} aria-label={`Play original recording with ${channel.name}`}
            onClick={() => onChange(updateChannel(project, channel.id, { playOriginal: !channel.playOriginal }))}>Original</button>
        )}
      </div>
    </div>
  );
}
