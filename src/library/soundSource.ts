import type { SoundDef } from '../model/project';
import { renderSound } from './sounds';
import { resampleSample, type SampleData } from './sampleStorage';

export type SoundSource =
  | {
    kind: 'synth';
    cacheKey: string;
    load: (sampleRate: number) => Float32Array;
  }
  | {
    kind: 'sample';
    sampleId: string;
    /** The recording as it is now: after an edit in the Sample editor these are other samples. */
    recording: (getSample: (id: string) => SampleData | undefined) => Float32Array | undefined;
    load: (sampleRate: number, getSample: (id: string) => SampleData | undefined) => Float32Array | undefined;
  };

export function createSoundSource(sound: SoundDef): SoundSource {
  if (sound.sampleId) {
    const recording = (sample: SampleData | undefined) => sound.sampleVersion === 'original' ? sample?.originalSamples ?? sample?.samples : sample?.samples;
    return {
      kind: 'sample',
      sampleId: sound.sampleId,
      recording: (getSample) => recording(getSample(sound.sampleId!)),
      load: (sampleRate, getSample) => {
        const sample = getSample(sound.sampleId!);
        const data = recording(sample);
        return sample && data ? resampleSample(data, sample.sampleRate, sampleRate) : undefined;
      },
    };
  }

  return {
    kind: 'synth',
    cacheKey: `synth:${sound.id}:${JSON.stringify(sound.params)}`,
    load: (sampleRate) => renderSound(sound.params, sampleRate),
  };
}
