// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addNote, createProject, setLoopBars, updateChannel, type Project } from '../model/project';
import { songParts } from '../model/songSections';
import { SongScreen, type SongSheetId } from './SongScreen';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Song screen', () => {
  let root: Root;
  let project: Project;
  let editing: boolean;
  let sheet: SongSheetId | undefined;
  let playing: boolean;
  const kept = vi.fn();
  const playFrom = vi.fn();
  const action = vi.fn();
  /** The last thing asked to be heard, and from which step. */
  let audition: { preview?: Project; from?: number } | undefined;
  const container = document.createElement('div');
  const find = <T extends HTMLElement>(selector: string) => container.querySelector<T>(selector)!;
  const button = (text: string) => [...container.querySelectorAll('button')].find((item) => (item.getAttribute('aria-label') ?? item.textContent!.trim()) === text)!;
  const render = () => root.render(createElement(SongScreen, {
    project, playing, editing, sheet, onKept: kept, onPlayFrom: playFrom, onAction: action, playStep: null,
    onChange: (next) => { project = next; render(); },
    onAudition: (preview, from) => { audition = { preview, from }; playing = Boolean(preview); render(); },
    onEditing: (next) => { editing = next; render(); }, onSheet: (next) => { sheet = next; render(); },
  }));
  const click = (target: HTMLElement) => act(async () => target.click());
  const choose = (selector: string, value: string) => act(async () => {
    const select = find<HTMLSelectElement>(selector);
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const names = () => project.channels.map((channel) => channel.name);
  const plan = () => songParts(project).map((part) => part.name).join(' ');

  beforeEach(async () => {
    editing = false; sheet = undefined; playing = false; audition = undefined;
    kept.mockClear(); playFrom.mockClear(); action.mockClear();
    project = setLoopBars(createProject('Test'), 2);
    project = { ...project, channels: project.channels.slice(0, 1) };
    const id = project.channels[0]!.id;
    project = updateChannel(project, id, { name: 'Melody', soundId: 'grand-piano' });
    [60, 62, 64, 67, 64, 62, 60, 60].forEach((pitch, i) => { project = addNote(project, id, { id: `n${i}`, step: i * 4, pitch, durationSteps: 4 }); });
    document.body.append(container);
    root = createRoot(container);
    await act(async () => render());
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('lets a part be heard without keeping it, and stops it when the sheet closes', async () => {
    const before = project;
    find('#add-chords').focus();
    await click(find('#add-chords'));
    const rows = container.querySelectorAll('.sheet .progression-item');
    expect(rows.length).toBeGreaterThanOrEqual(2);
    await click(rows[0]!.querySelector('button')!);
    expect(audition?.preview?.channels).toHaveLength(2);
    expect(project).toBe(before);
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(audition?.preview).toBeUndefined();
    expect(find('.sheet')).toBeNull();
    expect(document.activeElement?.id).toBe('add-chords');
    expect(project).toBe(before);
  });

  it('keeps a part as a new track, or in the place of one made before', async () => {
    await click(find('#add-harmony'));
    await click([...container.querySelectorAll<HTMLElement>('.sheet .progression-item button')].at(-1)!);
    expect(kept).toHaveBeenCalledWith('Harmony added');
    expect(find('.sheet')).toBeNull();
    expect(names()).toHaveLength(2);
    const made = project.channels[1]!;
    project = updateChannel(project, made.id, { volume: 0.3 });
    await click(find('#add-harmony'));
    await choose('[aria-label="Track to put it in"]', made.id);
    await click(container.querySelector<HTMLElement>('.sheet .progression-item button:last-child')!);
    expect(names()).toHaveLength(2);
    expect(project.channels[1]).toMatchObject({ id: made.id, volume: 0.3 });
    expect(project.channels[1]!.name).not.toBe(made.name);
    await click(find('#add-harmony'));
    await choose('[aria-label="Track to put it in"]', made.id);
    await click([...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Remove')!);
    expect(names()).toEqual(['Melody']);
  });

  it('puts a band under the melody in one go, and swaps it for another style', async () => {
    const before = project;
    await click(find('#add-band'));
    expect([...container.querySelectorAll('.band-styles button')].map((item) => item.textContent)).toEqual(['Pop', 'Rock', 'Acoustic', 'Hip-hop', 'Electronic', 'Ballad']);
    expect([...container.querySelectorAll<HTMLInputElement>('.band-parts input')].map((input) => input.checked)).toEqual([true, true, true]);
    await click(button('Play Simple'));
    expect(audition!.preview!.channels.map((channel) => channel.name)).toEqual(['Melody', 'Pop drums', 'Pop bass', 'Pop chords']);
    expect(project).toBe(before);
    // Another style stops what plays.
    await click(button('Rock'));
    expect(audition!.preview).toBeUndefined();
    await click(button('Add Full'));
    expect(names()).toEqual(['Melody', 'Rock drums', 'Rock bass', 'Rock chords']);
    expect(kept).toHaveBeenLastCalledWith('Band added');
    expect(sheet).toBeUndefined();

    await click(find('#add-band'));
    expect(button('Rock').getAttribute('aria-pressed')).toBe('true');
    await click(button('Ballad'));
    await click(find('.band-parts input'));
    await click(button('Add Simple'));
    expect(names()).toEqual(['Melody', 'Ballad bass', 'Ballad chords']);
    // Nobody to play: nothing to hear or add.
    await click(find('#add-band'));
    for (const input of container.querySelectorAll<HTMLInputElement>('.band-parts input:checked')) await click(input);
    expect(button('Play Simple').hasAttribute('disabled')).toBe(true);
  });

  it('hears an ending from the bar before it', async () => {
    await click(find('#edit-sections'));
    await click(button('Full song'));
    await click(find('#edit-sections'));
    await click(find('#add-ending'));
    await click(find('.sheet .progression-item button'));
    expect(audition?.from).toBe(6 * 32 - 16);
  });

  it('answers every part of a request before it closes', async () => {
    await click(find('#ask-open'));
    const input = find<HTMLInputElement>('#ask-input');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'add a bass and harmony');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(find('#ask-go'));
    expect(container.querySelectorAll('.ask-result')).toHaveLength(2);
    await click(find('.ask-result .progression-item button:last-child'));
    expect(container.querySelectorAll('.ask-result')).toHaveLength(1);
    await click(find('.ask-result .progression-item button:last-child'));
    expect(find('.sheet')).toBeNull();
    expect(names()).toHaveLength(3);
  });

  it('offers to capture when there is no melody', async () => {
    project = updateChannel(project, project.channels[0]!.id, { notes: [] });
    await act(async () => render());
    await click(find('#add-bass'));
    expect(find('.sheet').textContent).toContain('No melody');
    await click(button('Capture'));
    expect(action).toHaveBeenCalledWith('record');
    expect(find('.sheet')).toBeNull();
  });

  it('builds a song section by section', async () => {
    await click(find('#add-section'));
    await click(find('#add-section'));
    expect(editing).toBe(true);
    expect(plan()).toBe('Verse Chorus');
    // The section added last is the one being edited.
    expect(find('.song-block[aria-pressed="true"]').textContent).toBe('Chorus');
    await click(button('Bridge'));
    await click(button('Earlier'));
    expect(plan()).toBe('Bridge Verse');
    await click(button('Copy'));
    expect(plan()).toBe('Bridge Bridge Verse');
    await click(button('Remove'));
    expect(plan()).toBe('Bridge Verse');
    await click(find('.song-block:first-child'));
    await click(button('Remove'));
    await click(button('Remove'));
    expect(plan()).toBe('Loop');
    expect(button('Copy')).toBeUndefined();
  });

  it('plays from the bar that is tapped, and from the start of a section by keyboard', async () => {
    const block = find('.song-block');
    vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 200, 60));
    await act(async () => { block.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 250 })); });
    expect(playFrom).toHaveBeenLastCalledWith(1);
    await act(async () => { block.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })); });
    expect(playFrom).toHaveBeenLastCalledWith(0);
  });
});
