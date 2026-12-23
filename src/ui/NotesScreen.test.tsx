// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addNote, createProject, setLoopBars, type Project } from '../model/project';
import { NotesScreen, type NotesPanel } from './NotesScreen';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The roll in these tests: 20 px a step, 28 px a pitch, B5 on top. */
const STEP = 20;
const ROW = 28;
const at = (step: number, pitch: number, dx = STEP / 2) => ({ clientX: step * STEP + dx, clientY: (83 - pitch) * ROW + ROW / 2 });

describe('Notes screen', () => {
  let root: Root;
  let project: Project;
  let bar: number;
  let panel: NotesPanel | undefined;
  const heard = vi.fn();
  const closed = vi.fn();
  const container = document.createElement('div');
  const find = <T extends HTMLElement>(selector: string) => container.querySelector<T>(selector)!;
  const button = (text: string) => [...container.querySelectorAll('button')].find((item) => item.textContent === text)!;
  const notes = () => project.channels[0]!.notes.map((note) => [note.step, note.pitch, note.durationSteps]);
  const render = () => root.render(createElement(NotesScreen, {
    project, channelId: project.channels[0]!.id, title: 'Melody', panel, bar, playStep: 5,
    onPanel: (next) => { panel = next; render(); }, onBar: (next) => { bar = next; render(); },
    onChange: (next) => { project = next; render(); }, onClose: closed, onHear: heard,
  }));
  const fire = (target: Element, type: string, point: { clientX: number; clientY: number }) => act(async () => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, detail: 1, ...point }));
  });
  /** Press, move and let go, as a finger or a mouse does. */
  const drag = async (from: { clientX: number; clientY: number }, to: { clientX: number; clientY: number }, selector: string) => {
    const target = find(selector);
    await fire(target, 'pointerdown', from);
    await fire(target, 'pointermove', to);
    await fire(target, 'pointerup', to);
  };
  const tap = async (step: number, pitch: number) => {
    await fire(find('.roll-surface'), 'pointerdown', at(step, pitch));
    await fire(find('.roll-surface'), 'click', at(step, pitch));
  };
  const key = (selector: string, name: string, shiftKey = false) => act(async () => {
    find(selector).dispatchEvent(new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true }));
  });

  beforeEach(async () => {
    localStorage.clear();
    vi.stubGlobal('innerWidth', 390);
    bar = 0;
    panel = undefined;
    heard.mockClear();
    closed.mockClear();
    project = setLoopBars(createProject('Test'), 2);
    const id = project.channels[0]!.id;
    project = { ...project, scaleRoot: 0, scaleId: 'major' };
    project = addNote(project, id, { id: 'a', step: 4, pitch: 60, durationSteps: 4, confidence: 0.4 });
    project = addNote(project, id, { id: 'b', step: 14, pitch: 64, durationSteps: 6 });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const { left, top, width } = (this as HTMLElement).style ?? {};
      if (!this.classList.contains('roll-note')) return new DOMRect(0, 0, 16 * STEP, 36 * ROW);
      return new DOMRect(parseFloat(left) * 3.2, parseFloat(top), parseFloat(width.replace('calc(', '')) * 3.2, ROW - 4);
    });
    document.body.append(container);
    root = createRoot(container);
    await act(async () => render());
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows one bar on a phone, with the part of a long note that is in it', async () => {
    expect(container.querySelectorAll('.roll-note')).toHaveLength(2);
    expect(find('.pager-pick').textContent).toContain('Bar 1/2');
    expect(find('.playhead').style.left).toBe('31.25%');
    await act(async () => find('[aria-label="Next bars"]').click());
    expect(find('.pager-pick').textContent).toContain('Bar 2/2');
    expect(container.querySelectorAll('.roll-note')).toHaveLength(1);
    expect(container.querySelector('.playhead')).toBeNull();
  });

  it('adds a note on a tap, in key, and lets go of it on the next', async () => {
    await tap(0, 66);
    expect(notes()).toContainEqual([0, 65, 4]);
    expect(heard).toHaveBeenLastCalledWith(65);
    expect(button('Delete').disabled).toBe(false);
    await tap(0, 65);
    expect(notes()).toHaveLength(3);
    expect(button('Delete').disabled).toBe(true);
  });

  it('moves a dragged note and stretches it by its end', async () => {
    await drag(at(5, 60), at(7, 62), '[data-note="a"]');
    expect(notes()[0]).toEqual([6, 62, 4]);
    expect(project.channels[0]!.notes[0]).not.toHaveProperty('confidence');
    await drag(at(9, 62, STEP - 2), at(11, 62, STEP - 2), '[data-note="a"]');
    expect(notes()[0]).toEqual([6, 62, 6]);
    // The next note takes the same length.
    await tap(0, 72);
    expect(notes().at(-1)).toEqual([0, 72, 6]);
  });

  it('changes the selected note with the buttons', async () => {
    await drag(at(5, 60), at(5, 60), '[data-note="a"]');
    for (const [label, expected] of [['Higher', [4, 62, 4]], ['Lower', [4, 60, 4]], ['Longer', [4, 60, 5]], ['Shorter', [4, 60, 4]]] as const) {
      await act(async () => button(label).click());
      expect(notes()[0], label).toEqual(expected);
    }
    await act(async () => button('Delete').click());
    expect(notes()).toEqual([[14, 64, 6]]);
  });

  it('works from the keyboard', async () => {
    await key('#piano-roll-cell', 'ArrowRight');
    await key('#piano-roll-cell', 'ArrowUp');
    // From the middle of the notes (D4) one step right and a semitone up, which snaps back into the key.
    expect(find('#piano-roll-cell').dataset).toMatchObject({ step: '1', pitch: '63' });
    await act(async () => find('#piano-roll-cell').click());
    expect(notes().at(-1)).toEqual([1, 62, 4]);
    await key('[data-note="a"]', 'ArrowUp');
    await key('[data-note="a"]', 'ArrowRight', true);
    expect(notes()[0]).toEqual([4, 62, 5]);
    await key('[data-note="a"]', 'Escape');
    expect(closed).not.toHaveBeenCalled();
    await key('.notes-screen', 'Escape');
    expect(closed).toHaveBeenCalledOnce();
  });

  it('writes a chord at the selected note and moves all notes', async () => {
    await drag(at(5, 60), at(5, 60), '[data-note="a"]');
    await act(async () => find('#notes-chords').click());
    await act(async () => find('#add-chord').click());
    expect(notes().filter(([step]) => step === 4).map(([, pitch]) => pitch).sort()).toEqual([60, 64, 67]);
    await act(async () => find('#notes-all').click());
    await act(async () => find('[aria-label="All notes up an octave"]').click());
    expect(notes()[0]).toEqual([4, 72, 4]);
  });
});
