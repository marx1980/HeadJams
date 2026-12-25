// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Engine } from '../audio/engine';
import { createProject, toggleStep } from '../model/project';
import { saveProject } from '../model/storage';
import { App } from './App';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('messages', () => {
  let root: Root;
  const container = document.createElement('div');
  const find = <T extends HTMLElement>(selector: string) => container.querySelector<T>(selector);
  const click = (selector: string) => act(async () => { find(selector)!.click(); });
  const message = () => find('.toast')?.textContent;

  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem('musicmaker.tutorialSeen', '1');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(Engine.prototype, 'stop').mockReturnValue();
    saveProject(toggleStep(createProject('My song'), 'ch1', 0));
    document.body.append(container);
    await act(async () => { root = createRoot(container); root.render(createElement(App)); });
    await click('[aria-label="File menu"]');
    const template = find<HTMLSelectElement>('[aria-label="Template"]')!;
    await act(async () => {
      template.value = [...template.options].find((option) => option.value && !option.disabled)!.value;
      template.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(message()).toMatch(/ loadedUndo$/);
  });
  afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });

  it('go with a tap', async () => {
    await click('.toast');
    expect(message()).toBeUndefined();
  });
  it('go when a tile opens over their place', async () => {
    if (find('[aria-label="Close File"]')) await click('[aria-label="Close File"]');
    expect(message()).toBeDefined();
    await click('#capture-btn');
    expect(message()).toBeUndefined();
  });
  it('make room for the one that their button brings', async () => {
    await click('.toast button');
    expect(message()).toBe('My song opened');
  });
});
