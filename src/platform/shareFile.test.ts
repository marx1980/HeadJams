import { afterEach, describe, expect, it, vi } from 'vitest';
import { shareFile } from './shareFile';

const file = new File(['x'], 'song.mp3', { type: 'audio/mpeg' });
const phone = (share: () => Promise<void>) => vi.stubGlobal('navigator', { canShare: () => true, share: vi.fn(share) });
const fails = (name: string) => () => Promise.reject(new DOMException('no', name));

describe('share a file', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('sends the file alone', async () => {
    phone(async () => undefined);
    expect(await shareFile(file)).toBe('shared');
    expect(navigator.share).toHaveBeenCalledWith({ files: [file] });
  });
  it('tells a closed menu from one that needs another tap', async () => {
    phone(fails('AbortError'));
    expect(await shareFile(file)).toBe('cancelled');
    phone(fails('InvalidStateError'));
    expect(await shareFile(file)).toBe('cancelled');
    phone(fails('NotAllowedError'));
    expect(await shareFile(file)).toBe('needs-tap');
  });
  it('says when files can not be shared', async () => {
    phone(fails('DataError'));
    expect(await shareFile(file)).toBe('unsupported');
    vi.stubGlobal('navigator', {});
    expect(await shareFile(file)).toBe('unsupported');
    vi.stubGlobal('navigator', { canShare: () => false });
    expect(await shareFile(file)).toBe('unsupported');
  });
});
