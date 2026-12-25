// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Engine } from '../audio/engine';
import { exampleSong } from '../model/exampleSong';
import { loadProject } from '../model/storage';
import { App } from './App';

// jsdom can't unpack a link.
vi.mock(import('../model/songLink'), async (original) => ({ ...await original(), decodeSong: async () => exampleSong() }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('first visit', () => {
  let root: Root;
  const container = document.createElement('div');
  const find = <T extends HTMLElement>(selector: string) => container.querySelector<T>(selector);
  const click = (selector: string) => act(async () => { find(selector)!.click(); });
  const visit = () => act(async () => { root = createRoot(container); root.render(createElement(App)); });
  const leave = () => act(async () => root.unmount());
  const start = vi.spyOn(Engine.prototype, 'start').mockResolvedValue();

  beforeEach(() => {
    localStorage.clear();
    start.mockClear();
    window.history.replaceState(null, '', '/');
    document.body.append(container);
  });
  afterEach(async () => { await leave(); container.remove(); });

  it('offers Hum, Tap and an example song, not a lesson', async () => {
    await visit();
    expect(find('.tutorial-overlay')).toBeNull();
    expect([...container.querySelectorAll('.start-ways button')].map((button) => button.textContent)).toEqual(['Hum', 'Tap', 'Example song']);
    await click('#start-hum');
    expect(find<HTMLSelectElement>('#capture-part')!.value).toBe('melody');
    await click('[aria-label="Close Capture"]');
    await click('#capture-btn');
    expect(find<HTMLSelectElement>('#capture-part')!.value).toBe('auto');
  });
  it('opens the pad for Tap', async () => {
    await visit();
    await click('#start-tap');
    expect(find<HTMLSelectElement>('#capture-part')!.value).toBe('tap');
  });
  it('plays the example song and shows its sections', async () => {
    await visit();
    const played: string[] = [];
    start.mockImplementationOnce(async () => { played.push(find('#pane-song')!.textContent!); });
    await click('#start-example');
    expect(played).toHaveLength(1);
    expect(played[0]).toContain('Chorus');
    expect(find('#tab-song')!.getAttribute('aria-selected')).toBe('true');
    expect(loadProject()).toMatchObject({ name: 'Example song', channels: [{ name: 'Melody' }, {}, {}, {}] });
  });
  it('asks before a song without squares is left', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await visit();
    await click('#start-example');
    await click('[aria-label="File menu"]');
    await click('#new-project');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(loadProject().name).toBe('Example song');
    confirm.mockRestore();
  });
  it('is over once it was closed, and then leaves the empty grid', async () => {
    await visit();
    await click('[aria-label="Close Start"]');
    expect(find('.start-tile')).toBeNull();
    expect(find('.nudge')!.textContent).toContain('Try a tutorial');
    expect(loadProject().channels.map((channel) => channel.name)).toEqual(['Kick']);
    await leave();
    await visit();
    expect(find('.start-tile')).toBeNull();
  });
  it('lets a song link go first', async () => {
    window.history.replaceState(null, '', '/#song=1.packed');
    await visit();
    expect(find('.start-tile')).toBeNull();
    await vi.waitFor(() => expect(find('#song-link-open')).not.toBeNull());
    await click('[aria-label="Close Song"]');
    expect(find('.start-tile')).not.toBeNull();
  });
});
