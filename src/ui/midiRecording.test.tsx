// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Engine } from '../audio/engine';
import { addKitChannel, findDrumKit } from '../library/drumKits';
import { createChannel, createProject, type Project } from '../model/project';
import { loadProject, saveProject } from '../model/storage';
import { App } from './App';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('recording from a MIDI keyboard', () => {
  let root: Root;
  const container = document.createElement('div');
  const find = <T extends HTMLElement>(selector: string) => container.querySelector<T>(selector)!;
  const click = (selector: string) => act(async () => { find(selector).click(); });
  const keyboard = { id: 'keys', name: 'Keys', state: 'connected', onmidimessage: null as null | ((event: { data: Uint8Array; timeStamp: number }) => void) };
  /** Step 0 is heard at 1000 ms; a step lasts 125 ms (120 BPM, sixteenths). */
  const heardAt = (step: number) => 1000 + step * 125;
  const key = (pitch: number, from: number, to: number) => act(async () => {
    keyboard.onmidimessage!({ data: new Uint8Array([0x90, pitch, 127]), timeStamp: heardAt(from) });
    keyboard.onmidimessage!({ data: new Uint8Array([0x80, pitch, 0]), timeStamp: heardAt(to) });
  });
  const recording = () => find('#midi-record').textContent === 'Stop MIDI recording';
  const notes = () => loadProject()!.channels[0]!.notes.map((note) => [note.step, note.pitch, note.durationSteps]);
  let metronome: boolean;
  let playing: Engine | undefined;

  const open = async (project: Project) => {
    saveProject(project);
    await act(async () => { root = createRoot(container); root.render(createElement(App)); });
    await click('#midi-connect');
  };

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('musicmaker.tutorialSeen', '1');
    metronome = false;
    playing = undefined;
    vi.stubGlobal('isSecureContext', true);
    Object.assign(navigator, { requestMIDIAccess: async () => ({ inputs: new Map([['keys', keyboard]]), onstatechange: null }) });
    const onStep = (engine: Engine) => (engine as unknown as { onStep: (step: number | null) => void }).onStep;
    vi.spyOn(Engine.prototype, 'start').mockImplementation(async function (this: Engine) { this.playing = true; playing = this; onStep(this)(0); });
    vi.spyOn(Engine.prototype, 'stop').mockImplementation(function (this: Engine) { this.playing = false; playing = undefined; onStep(this)(null); });
    vi.spyOn(Engine.prototype, 'setMetronome').mockImplementation((on) => { metronome = on; });
    vi.spyOn(Engine.prototype, 'startLiveNote').mockResolvedValue();
    vi.spyOn(Engine.prototype, 'startLiveHit').mockResolvedValue();
    vi.spyOn(Engine.prototype, 'stepHeardAt').mockImplementation((ms) => (playing ? ((ms - 1000) / 125) % 16 : undefined));
    document.body.append(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, 'requestMIDIAccess');
  });

  const piano = (): Project => ({ ...createProject('Keys'), bpm: 120, loopBars: 1, channels: [createChannel('ch1', 'Piano', 'keys-1', 16)] });

  it('puts notes where the playing song was heard, whenever Record was pressed', async () => {
    await open(piano());
    await click('#play-btn');
    await click('#midi-record');
    expect(metronome).toBe(false);
    await key(60, 4.1, 6); await key(62, 23.8, 25);
    await click('#midi-record');
    expect(notes()).toEqual([[4, 60, 2], [8, 62, 1]]);
    expect(playing).toBeDefined();
  });
  it('starts the loop with the metronome when nothing plays, and stops it again', async () => {
    await open(piano());
    await click('#midi-record');
    expect([recording(), Boolean(playing), metronome]).toEqual([true, true, true]);
    await key(64, 2, 4);
    await click('#midi-record');
    expect([recording(), Boolean(playing), metronome]).toEqual([false, false, false]);
    expect(notes()).toEqual([[2, 64, 2]]);
  });
  it('ends when the music is stopped', async () => {
    await open(piano());
    await click('#midi-record');
    await click('#play-btn');
    expect([recording(), Boolean(playing), metronome]).toEqual([false, false, false]);
  });
  it('puts keys on the drums of a kit', async () => {
    await open(addKitChannel({ ...piano(), channels: [] }, findDrumKit('acoustic-kit')!));
    await click('#midi-record');
    await key(36, 0, 0.5); await key(36, 8, 8.5); await key(38, 4, 4.5); await key(36, 16, 16.5);
    await click('#midi-record');
    const lanes = loadProject()!.channels[0]!.lanes!.map((lane) => [lane.id, lane.steps.flatMap((on, step) => on ? [step] : [])]);
    expect(lanes.filter(([, steps]) => steps!.length)).toEqual([['kick', [0, 8]], ['snare', [4]]]);
    expect(loadProject()!.channels[0]!.notes).toEqual([]);
  });
});
