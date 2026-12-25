// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject, toggleStep } from '../model/project';
import { saveProject } from '../model/storage';
import { App } from './App';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const video = vi.hoisted(() => ({ order: [] as string[], fails: false }));
vi.mock('./videoExport', () => {
  const audio = { close: async () => { video.order.push('close'); } };
  return {
    videoSupported: () => true,
    videoAudio: () => { video.order.push('sound'); return audio; },
    recordVideo: async (input: { audio: unknown }) => {
      video.order.push(input.audio === audio ? 'record' : 'record without the sound');
      if (video.fails) throw new Error('The sound of the video did not start');
      return { blob: new Blob(['video'], { type: 'video/mp4' }), extension: 'mp4' };
    },
  };
});

describe('Export video', () => {
  let root: Root;
  const container = document.createElement('div');
  const find = <T extends HTMLElement>(selector: string) => container.querySelector<T>(selector);
  const saved: string[] = [];
  let finishRender: () => void;
  const rendered = () => act(async () => {
    await vi.waitFor(() => expect(video.order).toContain('render'));
    finishRender();
    await vi.waitFor(() => expect(video.order).toContain('close'));
  });

  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem('musicmaker.tutorialSeen', '1');
    saved.length = 0;
    video.order.length = 0;
    video.fails = false;
    vi.stubGlobal('Worker', class {
      onmessage?: (event: { data: ArrayBuffer }) => void;
      postMessage() { video.order.push('render'); finishRender = () => this.onmessage?.({ data: new ArrayBuffer(100) }); }
      terminate() { /* nothing runs */ }
    });
    Object.assign(URL, { createObjectURL: () => 'blob:video', revokeObjectURL: () => undefined });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
    saveProject(toggleStep(createProject('My song'), 'ch1', 0));
    document.body.append(container);
    await act(async () => { root = createRoot(container); root.render(createElement(App)); });
    await act(async () => { find('[aria-label="File menu"]')!.click(); });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('asks for its sound in the tap, before the song is rendered', async () => {
    act(() => { find('#export-video')!.click(); });
    expect(video.order[0]).toBe('sound');
    await rendered();
    expect(video.order).toEqual(['sound', 'render', 'record', 'close']);
    expect(saved).toEqual(['My_song.mp4']);
  });
  it('says so when the sound does not start, and can be tried again', async () => {
    video.fails = true;
    act(() => { find('#export-video')!.click(); });
    await rendered();
    expect(find('.toast')!.textContent).toContain('Video export failed');
    expect(video.order).toEqual(['sound', 'render', 'record', 'close']);
    expect(find<HTMLButtonElement>('#export-video')!.disabled).toBe(false);
    expect(saved).toEqual([]);
  });
});
