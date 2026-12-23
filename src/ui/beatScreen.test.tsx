// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addChannel, addNote, createProject, setLoopBars, type Project } from '../model/project';
import { loadProject, saveProject } from '../model/storage';
import { App } from './App';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A drum track and a hummed melody that is longer than a bar. */
function project(): Project {
  let p = setLoopBars(createProject('Test'), 2);
  p = addChannel(p, 'Melody 1', 'grand-piano');
  const id = p.channels.at(-1)!.id;
  [[0, 60, 4], [14, 64, 6]].forEach(([step, pitch, durationSteps], index) => {
    p = addNote(p, id, { id: `n${index}`, step, pitch, durationSteps });
  });
  return p;
}

describe('Beat screen', () => {
  let root: Root;
  const container = document.createElement('div');
  const find = <T extends HTMLElement>(selector: string) => container.querySelector<T>(selector);
  const click = (selector: string) => act(async () => { find(selector)!.click(); });
  const type = (selector: string, value: string) => act(async () => {
    const input = find<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem('musicmaker.tutorialSeen', '1');
    saveProject(project());
    document.body.append(container);
    await act(async () => { root = createRoot(container); root.render(createElement(App)); });
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.clear();
  });

  it('draws a track with notes as a sketch that opens the piano roll', async () => {
    const sketch = find('.track-sketch')!;
    expect(sketch.getAttribute('aria-label')).toBe('Open piano roll for Melody 1, 2 notes');
    // The second note runs over the bar line, so each bar shows its part.
    expect(sketch.querySelectorAll('.sketch-bar')).toHaveLength(2);
    expect(sketch.querySelectorAll('.sketch-note')).toHaveLength(3);
    await click('.track-sketch');
    expect(find('.notes-screen')).toBeTruthy();
    // Beat stays behind the Notes screen, out of reach.
    expect(find('.track-sketch')!.closest('[inert]')).toBeTruthy();
    await click('#notes-close');
    expect(find('.notes-screen')).toBeNull();
    expect(find('.track-sketch')!.closest('[inert]')).toBeNull();
  });

  it('keeps the step grid of a note track, and every track tool, behind ⋯', async () => {
    expect(find('.strip')).toBeNull();
    await click('[aria-label="More for Melody 1"]');
    for (const label of ['Track name', 'Preview', 'Show steps for', 'Show notes for', 'Open piano roll for', 'Pattern tools for', 'Duplicate', 'Remove']) {
      expect(find(`.strip [aria-label="${label} Melody 1"]`), label).toBeTruthy();
    }
    await click('[aria-label="Show steps for Melody 1"]');
    expect(find('[aria-label="Melody 1 beat grid"]')).toBeTruthy();
    expect(find('.track-sketch')).toBeNull();
  });

  it('lines steps up in four beats', () => {
    const cells = [...find('.grid .bar-row')!.children] as HTMLElement[];
    expect(cells.filter((cell) => cell.classList.contains('group'))).toHaveLength(4);
    // One spacer column after each beat of four steps.
    expect(cells.slice(0, 6).map((cell) => cell.style.gridColumn)).toEqual(['1', '2', '3', '4', '6', '7']);
  });

  it('lets a tempo be typed digit by digit', async () => {
    const bpm = () => find<HTMLInputElement>('#bpm-input')!.value;
    const before = loadProject().bpm;
    await type('#bpm-input', '1');
    expect(bpm()).toBe('1');
    expect(loadProject().bpm).toBe(before);
    await type('#bpm-input', '12');
    await type('#bpm-input', '128');
    expect(bpm()).toBe('128');
    expect(loadProject().bpm).toBe(128);
  });

  it('mixes every track on the Mix tab', async () => {
    await click('#tab-sound');
    expect(find('#tab-sound')!.textContent).toBe('Mix');
    await type('[aria-label="Volume Melody 1"]', '0.3');
    await type('[aria-label="Room Melody 1"]', '0.5');
    expect(loadProject().channels.at(-1)).toMatchObject({ volume: 0.3, room: 0.5 });
  });

  it('opens Capture from the tab bar', async () => {
    expect(find('.tabs #capture-btn')).toBeTruthy();
    await click('#capture-btn');
    expect(find('.capture-sheet')).toBeTruthy();
  });
});
