import { afterEach, describe, expect, it, vi } from 'vitest';
import { startCapture } from '../audio/capture';
import { microphoneOpens, soundAsMusic } from './audioSession';
import { listenOnce, type RecognitionConstructor, type RecognitionLike } from './voice';

/** Safari's navigator.audioSession, keeping every type it is given. */
function safari(extra: object = {}) {
  const types: string[] = [];
  let type = 'auto';
  vi.stubGlobal('navigator', {
    ...extra,
    audioSession: { get type() { return type; }, set type(next: string) { type = next; types.push(next); } },
  });
  return types;
}

afterEach(() => vi.unstubAllGlobals());

describe('audio session', () => {
  it('plays as music, which the silent switch does not mute', () => {
    const types = safari();
    soundAsMusic();
    soundAsMusic();
    expect(types).toEqual(['playback']);
  });

  it('leaves the choice to the browser while any microphone is open', () => {
    const types = safari();
    soundAsMusic();
    const first = microphoneOpens();
    const second = microphoneOpens();
    soundAsMusic();
    first();
    first();
    expect(types).toEqual(['playback', 'auto']);
    second();
    expect(types).toEqual(['playback', 'auto', 'playback']);
  });

  it('does nothing in browsers without audio sessions, and survives one that refuses', () => {
    vi.stubGlobal('navigator', {});
    expect(() => { soundAsMusic(); microphoneOpens()(); }).not.toThrow();
    vi.stubGlobal('navigator', { audioSession: { get type() { return 'auto'; }, set type(_: string) { throw new Error('InvalidStateError'); } } });
    expect(() => { soundAsMusic(); microphoneOpens()(); }).not.toThrow();
  });

  it('is ready before the microphone is asked for, and goes back when it is refused or closed', async () => {
    const seen: string[] = [];
    const stop = vi.fn();
    const stream = { getTracks: () => [{ stop }], getAudioTracks: () => [] };
    let refuse = true;
    const types = safari({ mediaDevices: { getUserMedia: async () => {
      seen.push(types.at(-1)!);
      if (refuse) throw new Error('Permission denied');
      return stream;
    } } });
    vi.stubGlobal('MediaRecorder', class { state = 'recording'; start() {} stop() { this.state = 'inactive'; } });
    soundAsMusic();
    await expect(startCapture(() => undefined)).rejects.toThrow('Permission denied');
    expect(types).toEqual(['playback', 'auto', 'playback']);
    refuse = false;
    const capture = await startCapture(() => undefined);
    expect(types.at(-1)).toBe('auto');
    capture.cancel();
    expect(stop).toHaveBeenCalled();
    expect(types.at(-1)).toBe('playback');
    expect(seen).toEqual(['auto', 'auto']);
  });

  it('is left to the browser while a voice request is heard', async () => {
    const types = safari();
    soundAsMusic();
    const heard: string[] = [];
    class Fake {
      onresult: RecognitionLike['onresult'] = null; onerror: RecognitionLike['onerror'] = null; onend: RecognitionLike['onend'] = null;
      start() {
        heard.push(types.at(-1)!);
        queueMicrotask(() => { this.onresult?.({ results: [{ 0: { transcript: 'add drums' } }] }); this.onend?.(); });
      }
    }
    const session = await listenOnce({ lang: 'en-US', allowOnline: true, Recognition: Fake as unknown as RecognitionConstructor });
    expect(await session.result).toBe('add drums');
    expect(heard).toEqual(['auto']);
    expect(types).toEqual(['playback', 'auto', 'playback']);
  });
});
