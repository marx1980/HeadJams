// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Engine } from '../audio/engine';
import { CURRENT_PROJECT_KEY } from '../model/projectLibrary';
import { loadProject } from '../model/storage';
import { App } from './App';

const library = vi.hoisted(() => new Map<string, { id: string; name: string; updatedAt: number; json: string }>());
vi.mock(import('../model/projectLibrary'), async (original) => ({
  ...await original(),
  browserProjectLibrary: {
    all: async () => [...library.values()],
    get: async (id) => library.get(id),
    put: async (value) => { library.set(value.id, value); },
    delete: async (id) => { library.delete(id); },
  },
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('saving after Undo', () => {
  let root: Root;
  const container = document.createElement('div');
  const find = <T extends HTMLElement>(selector: string) => container.querySelector<T>(selector)!;
  const click = (selector: string) => act(async () => { find(selector).click(); });
  const file = async () => { if (!find('#save-btn')) await click('[aria-label="File menu"]'); };
  const step = (index: number) => act(async () => { container.querySelectorAll<HTMLElement>('.pane-beat .channel .grid button')[index].click(); });
  const rename = async (name: string) => {
    await file();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(find('#project-name'), name);
      find('#project-name').dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const save = async () => { await file(); await click('#save-btn'); };
  /** Every saved project: its name and the steps of its first track. */
  const saved = () => [...library.values()].map(({ name, json }) => {
    const project = JSON.parse(json);
    return `${name}=${project.name}:${project.channels[0].steps.flatMap((on: boolean, index: number) => on ? [index] : []).join(',')}`;
  });

  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem('musicmaker.tutorialSeen', '1');
    library.clear();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(Engine.prototype, 'stop').mockReturnValue();
    document.body.append(container);
    await act(async () => { root = createRoot(container); root.render(createElement(App)); });
    // Song A has step 1, Song B steps 1 and 5; B is open.
    await step(0); await rename('Song A'); await save();
    await click('#new-project');
    await step(0); await step(4); await rename('Song B'); await save();
  });
  afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });

  it('keeps a song apart from the one opened after it', async () => {
    expect(saved()).toEqual(['Song A=Song A:0', 'Song B=Song B:0,4']);
    const [a, b] = [...library.keys()];
    await file(); await click('[aria-label="Open Song A"]');
    await file(); await click('[aria-label="Open Song B"]');
    await click('#undo-btn');
    expect(loadProject()?.name).toBe('Song A');
    expect(localStorage.getItem(CURRENT_PROJECT_KEY)).toBe(a);
    expect(find('.toast').textContent).toBe('Song A opened');
    await file();
    expect(find<HTMLButtonElement>('#save-btn').disabled).toBe(true);
    await step(8); await save();
    expect(saved()).toEqual(['Song A=Song A:0,8', 'Song B=Song B:0,4']);
    // Back past the new step, then into Song B as it was before.
    await click('#undo-btn'); await click('#undo-btn');
    expect(localStorage.getItem(CURRENT_PROJECT_KEY)).toBe(b);
  });
  it('goes on saving in the same place after a template is taken back', async () => {
    await file();
    await act(async () => {
      const select = find<HTMLSelectElement>('#template-select');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'example');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(localStorage.getItem(CURRENT_PROJECT_KEY)).toBeNull();
    await click('.toast button');
    await step(8); await save();
    expect(saved()).toEqual(['Song A=Song A:0', 'Song B=Song B:0,4,8']);
  });
  it('leaves the first one alone after Save as new is taken back', async () => {
    await file(); await click('#save-as-btn');
    expect(saved()).toEqual(['Song A=Song A:0', 'Song B=Song B:0,4', 'Song B 2=Song B 2:0,4']);
    await click('#undo-btn'); await step(8); await save();
    expect(saved()).toEqual(['Song A=Song A:0', 'Song B=Song B:0,4,8', 'Song B 2=Song B 2:0,4']);
  });
  it('saves a deleted project anew', async () => {
    const b = [...library.keys()][1];
    await file(); await click('[aria-label="Delete Song B"]');
    expect(find<HTMLButtonElement>('#save-btn').disabled).toBe(false);
    await save();
    expect(saved()).toEqual(['Song A=Song A:0', 'Song B=Song B:0,4']);
    expect([...library.keys()][1]).not.toBe(b);
  });
});
