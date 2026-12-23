import { describe, expect, it } from 'vitest';
import type { SampleData } from '../library/sampleStorage';
import { crc32, readZip, zipParts } from '../library/zip';
import { addSampleSound, createProject, type Project } from './project';
import { decodeProjectFile, encodeProjectFile, placeSamples, projectSampleIds } from './projectFile';
import { applyRecognitionTake, createRecognitionTake } from './recognitionProject';
import { normalizeProject } from './storage';

const audio = (seed: number, length = 500) => Float32Array.from({ length }, (_, i) => Math.sin(i * 0.1 * seed) * 0.7);
const sample = (id: string, seed: number, extra: Partial<SampleData> = {}): SampleData => ({
  id, samples: audio(seed), originalSamples: audio(seed), sampleRate: 48000, recordedAt: 5, source: 'mic', recordingOffsetSeconds: 0.04, ...extra,
});

function hummed(): Project {
  const base = addSampleSound({ ...createProject('Moja pjesma č'), bpm: 92 }, 'Hum', 'rec-1', ['idea']);
  const take = createRecognitionTake('rec-1', {
    mode: 'melody', modelId: 'test', modelVersion: '1', tempoAlternatives: [],
    events: [{ id: 'n1', pitch: 60, startSeconds: 0, durationSeconds: 0.5, velocity: 0.8, confidence: 0.9 }],
  }, { enabled: true, strength: 1, subdivision: 'sixteenth' }, 92, 16, 'take-1');
  return applyRecognitionTake(base, { ...take, label: 'Melody 1' })!;
}

const bytes = async (blob: Blob) => new Response(blob).arrayBuffer();

describe('project files', () => {
  it('brings a project back with its recordings, exactly', async () => {
    const project = hummed();
    const edited = sample('rec-1', 1, { samples: audio(2, 300), processingSettings: undefined });
    const file = await bytes(encodeProjectFile(project, [edited, sample('other', 3)]));
    const opened = (await decodeProjectFile(file))!;
    expect(opened.project.name).toBe('Moja pjesma č');
    expect(opened.project).toEqual(normalizeProject(JSON.stringify(project)));
    expect(opened.project.recognitionTakes[0]).toMatchObject({ id: 'take-1', label: 'Melody 1', sourceSampleId: 'rec-1' });
    expect(opened.samples.map((item) => item.id)).toEqual(['rec-1']); // only what the project uses
    expect(opened.samples[0].samples).toEqual(edited.samples);
    expect(opened.samples[0].originalSamples).toEqual(edited.originalSamples);
    expect(opened.samples[0]).toMatchObject({ sampleRate: 48000, recordedAt: 5, source: 'mic', recordingOffsetSeconds: 0.04 });
  });

  it('refuses other files, damaged files and files from a newer version', async () => {
    expect(await decodeProjectFile(new TextEncoder().encode('{"channels":[]}').buffer as ArrayBuffer)).toBeUndefined();
    const file = new Uint8Array(await bytes(encodeProjectFile(hummed(), [sample('rec-1', 1)])));
    const damaged = file.slice();
    damaged[damaged.length - 700] ^= 0xff;
    expect(await decodeProjectFile(damaged.buffer)).toBeUndefined();
    expect(await decodeProjectFile(file.slice(0, file.length / 2).buffer)).toBeUndefined();
    const newer = await bytes(new Blob(zipParts([{
      name: 'project.json', data: new TextEncoder().encode(JSON.stringify({ app: 'HeadJams', format: 99, project: createProject(), samples: [] })),
    }]) as BlobPart[]));
    expect(await decodeProjectFile(newer)).toBeUndefined();
  });

  it('keeps a recording that was edited differently in this browser', async () => {
    const opened = { project: hummed(), samples: [sample('rec-1', 1)] };
    const fresh = await placeSamples(opened, async () => undefined);
    expect(fresh.samples).toHaveLength(1);
    const same = await placeSamples(opened, async () => sample('rec-1', 1));
    expect(same.samples).toEqual([]);
    expect(same.project).toBe(opened.project);
    const changed = await placeSamples(opened, async () => sample('rec-1', 2), () => 'rec-new');
    expect(changed.samples.map((item) => item.id)).toEqual(['rec-new']);
    expect(projectSampleIds(changed.project)).toEqual(['rec-new']);
  });
});

describe('zip', () => {
  it('matches the CRC-32 check value and keeps names and contents', async () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const files = await readZip(new Uint8Array(await bytes(new Blob(zipParts([
      { name: 'a.txt', data: new TextEncoder().encode('one') }, { name: 'mapa/č.txt', data: new Uint8Array() },
    ]) as BlobPart[]))));
    expect([...files.keys()]).toEqual(['a.txt', 'mapa/č.txt']);
    expect(new TextDecoder().decode(files.get('a.txt'))).toBe('one');
  });
});
