import mp3Encoder from 'wasm-media-encoders/wasm/mp3?url';
import { limitPeaks } from './limiter';
import { encodeMp3 } from './mp3';
import { renderProject } from './render';
import { encodeWav, normalGain } from './wav';
import type { Project } from '../model/project';
import type { InstrumentManifest } from './sampler/manifest';

export interface ExportOptions {
  sampleRate: number;
  normalize: boolean;
  /** A WAV of this depth, or a small MP3 to send. */
  format: { type: 'wav'; bitDepth: 16 | 24 } | { type: 'mp3' };
}

interface ExportRequest extends ExportOptions {
  project: Project;
  samples: { id: string; samples: Float32Array; sampleRate: number }[];
  instruments?: { manifests: InstrumentManifest[]; regions: { key: string; sampleRate: number; data: Float32Array }[] };
}

async function render({ project, samples, sampleRate, normalize, format, instruments }: ExportRequest): Promise<ArrayBuffer> {
  const mix = renderProject(project, sampleRate, new Map(samples.map((sample) => [sample.id, sample])), instruments && {
    manifests: new Map(instruments.manifests.map((manifest) => [manifest.id, manifest])),
    regions: new Map(instruments.regions.map((region) => [region.key, region])),
  });
  const { left, right } = normalize ? mix : limitPeaks(mix.left, mix.right, sampleRate);
  if (format.type === 'wav') return encodeWav(left, right, sampleRate, { bitDepth: format.bitDepth, normalize });
  const gain = normalize ? normalGain(left, right) : 1;
  for (const channel of [left, right]) for (let i = 0; i < channel.length; i++) channel[i] = Number.isFinite(channel[i]) ? channel[i]! * gain : 0;
  const encoder = await fetch(mp3Encoder);
  if (!encoder.ok) throw new Error('MP3 encoder unavailable');
  return encodeMp3(left, right, sampleRate, await encoder.arrayBuffer());
}

self.onmessage = (event: MessageEvent<ExportRequest>) => {
  render(event.data).then((file) => self.postMessage(file, { transfer: [file] }))
    // Outside the promise, so that it reaches the page as the worker's error.
    .catch((error: unknown) => setTimeout(() => { throw error; }));
};
