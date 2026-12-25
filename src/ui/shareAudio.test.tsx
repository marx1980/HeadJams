// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject, toggleStep } from '../model/project';
import { saveProject } from '../model/storage';
import { App } from './App';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Share audio', () => {
  let root: Root;
  const container = document.createElement('div');
  const find = <T extends HTMLElement>(selector: string) => container.querySelector<T>(selector);
  const click = (selector: string) => act(async () => { find(selector)!.click(); });
  const label = () => find('#share-audio')!.textContent!.trim();
  /** Renders asked of the worker. */
  const made: { format: { type: string } }[] = [];
  const shared: File[] = [];
  const saved: string[] = [];
  let answer: () => Promise<void>;

  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem('musicmaker.tutorialSeen', '1');
    for (const list of [made, shared, saved]) list.length = 0;
    answer = async () => undefined;
    vi.stubGlobal('Worker', class {
      onmessage?: (event: { data: ArrayBuffer }) => void;
      postMessage(request: { format: { type: string } }) { made.push(request); queueMicrotask(() => this.onmessage?.({ data: new ArrayBuffer(1_200_000) })); }
      terminate() { /* nothing runs */ }
    });
    Object.assign(navigator, { canShare: () => true, share: ({ files }: { files: File[] }) => { shared.push(files[0]!); return answer(); } });
    Object.assign(URL, { createObjectURL: () => 'blob:song', revokeObjectURL: () => undefined });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
    saveProject(toggleStep(createProject('My song'), 'ch1', 0));
    document.body.append(container);
    await act(async () => { root = createRoot(container); root.render(createElement(App)); });
    await click('[aria-label="File menu"]');
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const key of ['canShare', 'share']) Reflect.deleteProperty(navigator, key);
  });

  it('sends an MP3 through the share menu', async () => {
    await click('#share-audio');
    expect(made.map((request) => request.format.type)).toEqual(['mp3']);
    expect(shared.map((file) => [file.name, file.type])).toEqual([['My_song.mp3', 'audio/mpeg']]);
    expect(saved).toEqual([]);
    expect(label()).toBe('Share audio');
  });
  it('waits for a second tap when the first was too long ago, without making it again', async () => {
    answer = () => Promise.reject(new DOMException('', 'NotAllowedError'));
    await click('#share-audio');
    expect(label()).toBe('Send 1.2 MB');
    answer = async () => undefined;
    await click('#share-audio');
    expect(made).toHaveLength(1);
    expect(shared).toHaveLength(2);
    expect(shared[1]).toBe(shared[0]);
    expect(label()).toBe('Share audio');
  });
  it('can be sent from the toast, also after File was closed', async () => {
    answer = () => Promise.reject(new DOMException('', 'NotAllowedError'));
    await click('#share-audio');
    await click('[aria-label="Close File"]');
    answer = async () => undefined;
    expect(find('.toast')!.textContent).toBe('MP3 readySend');
    await click('.toast button');
    expect(shared).toHaveLength(2);
    expect(find('.toast')!.textContent).toBe('MP3 sent ✓');
    await click('[aria-label="File menu"]');
    expect(label()).toBe('Share audio');
  });
  it('keeps it after the menu was closed, until the song changes', async () => {
    answer = () => Promise.reject(new DOMException('', 'AbortError'));
    await click('#share-audio');
    expect(label()).toBe('Send 1.2 MB');
    await click('.step');
    expect(label()).toBe('Share audio');
  });
  it('saves the file where there is no share menu for it', async () => {
    Object.assign(navigator, { canShare: () => false });
    await click('#share-audio');
    expect(saved).toEqual(['My_song.mp3']);
    expect(label()).toBe('Share audio');
  });
  it('saves the file when a second tap is refused too', async () => {
    answer = () => Promise.reject(new DOMException('', 'NotAllowedError'));
    await click('#share-audio');
    await click('#share-audio');
    expect(saved).toEqual(['My_song.mp3']);
  });
});
