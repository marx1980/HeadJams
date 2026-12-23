// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allSounds } from '../library/sounds';
import { addChannel, createProject, type Project } from '../model/project';
import type { RecognitionResult } from '../model/recognition';
import { CaptureReview } from './CaptureReview';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const melody: RecognitionResult = {
  mode: 'melody', modelId: 'test', modelVersion: '1', tempoAlternatives: [],
  events: [60, 62, 64].map((pitch, index) => ({ id: `n${index}`, pitch, startSeconds: index * 0.6, durationSeconds: 0.55, velocity: 0.8, confidence: 0.9 })),
};

describe('After humming', () => {
  let root: Root;
  const container = document.createElement('div');
  const find = <T extends HTMLElement>(selector: string) => container.querySelector<T>(selector);
  const button = (text: string) => [...container.querySelectorAll('button')].find((item) => item.textContent!.trim() === text)!;
  const press = (item: HTMLElement) => act(async () => { item.click(); });
  const onAudition = vi.fn((_: Project | undefined) => Promise.resolve());
  const onAdd = vi.fn<ComponentProps<typeof CaptureReview>['onAdd']>(() => Promise.resolve());
  const onPlayRecording = vi.fn();
  const onAgain = vi.fn();
  const project = addChannel(createProject('Test'), 'Low', 'electric-bass');
  const open = (props: Partial<ComponentProps<typeof CaptureReview>> = {}) => act(async () => {
    root = createRoot(container);
    root.render(createElement(CaptureReview, {
      project, capture: { samples: new Float32Array(44100 * 5), sampleRate: 44100 }, guess: 'melody', sounds: allSounds(project), playStep: null,
      recognise: (_, kind) => Promise.resolve(kind === 'beat' ? { ...melody, mode: 'beat', events: [] } : { ...melody, mode: kind }),
      voice: () => ({ project, soundId: 'strings' }), onAudition, onPlayRecording, onStopRecording: vi.fn(), onPreviewSound: vi.fn(),
      onAdd, onAgain, onClose: vi.fn(), ...props,
    }));
  });
  const heard = () => onAudition.mock.calls.at(-1)?.[0]?.channels.map((channel) => channel.soundId);

  beforeEach(() => { localStorage.clear(); document.body.append(container); vi.clearAllMocks(); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('shows the notes and leaves the instrument to the user', async () => {
    await open();
    expect(find('h2')!.textContent).toBe('Melody 1');
    expect(find('.capture-recording')!.textContent!.trim()).toBe('0:05');
    expect(find('.take-sketch')!.getAttribute('aria-label')).toBe('3 notes');
    expect(container.querySelectorAll('.instrument-tile')).toHaveLength(9);
    expect(find('.instrument-tile.picked')).toBeNull();
    expect(find<HTMLButtonElement>('#capture-add')!.disabled).toBe(true);
    await press(find('#capture-play')!);
    expect(onPlayRecording).toHaveBeenCalledTimes(1);
    expect(onAudition).not.toHaveBeenCalled();
  });

  it('plays the hum on a tapped instrument, and adds it only on Add', async () => {
    await open();
    await press(button('Guitar'));
    expect(heard()).toEqual(['nylon-guitar']);
    expect(find('#capture-play')!.textContent!.trim()).toBe('Stop');
    await press(button('Tight'));
    expect(heard()).toEqual(['nylon-guitar']);
    await press(find('#capture-play')!);
    expect(onAudition.mock.calls.at(-1)).toEqual([undefined]);
    expect(onAdd).not.toHaveBeenCalled();
    await press(find('#capture-add')!);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd.mock.calls[0].slice(1)).toEqual([{ kind: 'melody', mode: 'tight', bar: undefined, soundId: 'nylon-guitar' }, melody]);
  });

  it('shows an instrument from the library on the tile it was picked with', async () => {
    localStorage.setItem('musicmaker.recentSounds', JSON.stringify(['marimba']));
    await open();
    await press(find('[aria-label="Recent instruments"]')!);
    expect(container.querySelectorAll('.sound-picker-item')).toHaveLength(1);
    await press(button('Select'));
    expect(find('.sound-picker')).toBeNull();
    expect(find('.instrument-tile.picked')!.textContent).toBe('Marimba');
    expect(heard()).toEqual(['marimba']);
  });

  it('uses the chosen track, with its own sound', async () => {
    await open({ into: project.channels.at(-1) });
    expect(find('.instrument-tiles')).toBeNull();
    expect(find('.capture-target')!.textContent).toBe('LowElectric Bass');
    await press(find('#capture-add')!);
    expect(onAdd.mock.calls[0].slice(1, 2)).toEqual([{ kind: 'melody', mode: 'cleaned', bar: undefined, into: project.channels.at(-1)!.id }]);
  });

  it('keeps the recording when nothing was found in it', async () => {
    await open();
    await press(button('Beat'));
    expect(find('.take-sketch')!.textContent).toBe('No hits found');
    await press(button('Save'));
    expect(onAdd.mock.calls[0].slice(2)).toEqual([undefined]);
  });

  it('records again', async () => {
    await open();
    await press(find('#capture-again')!);
    expect(onAgain).toHaveBeenCalledTimes(1);
  });

  it('says why saving failed and keeps the take', async () => {
    onAdd.mockRejectedValueOnce(new Error('Storage is full'));
    await open();
    await press(button('Piano'));
    await press(find('#capture-add')!);
    expect(find('[role="alert"]')!.textContent).toBe('Storage is full');
    expect(find<HTMLButtonElement>('#capture-add')!.disabled).toBe(false);
  });
});
