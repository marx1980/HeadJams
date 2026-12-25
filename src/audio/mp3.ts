import { createEncoder } from 'wasm-media-encoders';

/** Kilobits a second: about 1.4 MB a minute. A constant rate, so that every player shows the right length. */
const BITRATE = 192;
const BLOCK = 65536;

/** Encode stereo float samples as an MP3 (LAME; licence in public/licences). `wasm` holds the encoder's bytes. */
export async function encodeMp3(left: Float32Array, right: Float32Array, sampleRate: number, wasm: ArrayBuffer): Promise<ArrayBuffer> {
  if (left.length !== right.length) throw new RangeError('Stereo channels must have equal sample counts.');
  const encoder = await createEncoder('audio/mpeg', wasm);
  encoder.configure({ channels: 2, sampleRate, bitrate: BITRATE });
  // What the encoder returns is only valid until the next call.
  const parts: Uint8Array[] = [];
  for (let from = 0; from < left.length; from += BLOCK) {
    parts.push(encoder.encode([left.subarray(from, from + BLOCK), right.subarray(from, from + BLOCK)]).slice());
  }
  parts.push(encoder.finalize().slice());
  const mp3 = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) { mp3.set(part, at); at += part.length; }
  return mp3.buffer;
}
