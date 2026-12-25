import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { encodeMp3 } from './mp3';

const bytes = readFileSync(createRequire(import.meta.url).resolve('wasm-media-encoders/wasm/mp3'));
const wasm = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

describe('MP3', () => {
  it('is a small stereo file at a constant rate, as long as the song', async () => {
    const tone = (hz: number) => Float32Array.from({ length: 44100 * 3 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / 44100));
    const mp3 = new Uint8Array(await encodeMp3(tone(440), tone(660), 44100, wasm));
    let frames = 0;
    for (let at = 0; at + 4 <= mp3.length; frames++) {
      // MPEG-1 Layer III, 192 kbit/s, 44.1 kHz, two channels.
      expect([mp3[at], mp3[at + 1]! & 0xfe, mp3[at + 2]! & 0xfc]).toEqual([0xff, 0xfa, 0xb0]);
      expect(mp3[at + 3]! >> 6).not.toBe(3);
      at += Math.floor((144 * 192000) / 44100) + ((mp3[at + 2]! >> 1) & 1);
    }
    expect((frames * 1152) / 44100).toBeGreaterThanOrEqual(3);
    expect((frames * 1152) / 44100).toBeLessThan(3.1);
    expect(mp3.length).toBeLessThan(3 * 24500);
  });
  it('needs both channels to be equally long', async () => {
    await expect(encodeMp3(new Float32Array(2), new Float32Array(3), 44100, wasm)).rejects.toThrow(RangeError);
  });
});
