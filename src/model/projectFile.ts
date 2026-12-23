import { normalizeSampleData, type SampleData } from '../library/sampleStorage';
import { readZip, zipParts } from '../library/zip';
import type { Project } from './project';
import { normalizeProject } from './storage';

/**
 * Project files (File › Save to file, Open file): one ZIP with the project and every recording it uses, so a
 * project can be backed up outside the browser or moved to another device. Recordings are 32-bit float WAV:
 * they come back exactly as they were, and other audio apps can open them.
 */

export const PROJECT_FILE_EXTENSION = 'headjams';
const FORMAT = 1;
const PROJECT_ENTRY = 'project.json';

type SampleInfo = Omit<SampleData, 'samples' | 'originalSamples'> & { file: string; originalFile?: string };
interface ProjectFileContent { app: 'HeadJams'; format: number; project: unknown; samples: SampleInfo[] }

/** Saved recordings a project refers to. */
export function projectSampleIds(p: Project): string[] {
  return [...new Set([
    ...p.customSounds.flatMap((sound) => sound.sampleId ? [sound.sampleId] : []),
    ...(p.personalInstruments ?? []).flatMap((instrument) => [...instrument.samples, ...(instrument.chords ?? [])].map((item) => item.sampleId)),
    ...p.recognitionTakes.map((take) => take.sourceSampleId),
  ])].filter(Boolean);
}

/** Mono 32-bit float WAV. */
function encodeFloatWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const data = new Uint8Array(44 + samples.length * 4);
  const view = new DataView(data.buffer);
  const text = (at: number, value: string) => [...value].forEach((char, index) => view.setUint8(at + index, char.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, data.length - 8, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 3, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 32, true);
  text(36, 'data'); view.setUint32(40, samples.length * 4, true);
  for (let i = 0; i < samples.length; i++) view.setFloat32(44 + i * 4, samples[i], true);
  return data;
}

function decodeFloatWav(data: Uint8Array | undefined): Float32Array | undefined {
  if (!data || data.length < 44) return undefined;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.getUint16(20, true) !== 3 || view.getUint16(22, true) !== 1 || view.getUint16(34, true) !== 32) return undefined;
  const length = Math.floor(Math.min(view.getUint32(40, true), data.length - 44) / 4);
  return Float32Array.from({ length }, (_, i) => view.getFloat32(44 + i * 4, true));
}

const sameAudio = (a: Float32Array, b: Float32Array) => a.length === b.length && a.every((value, index) => value === b[index]);

/** The project file. Recordings missing from this browser are left out. */
export function encodeProjectFile(p: Project, samples: readonly SampleData[]): Blob {
  const ids = new Set(projectSampleIds(p));
  const audio: { name: string; data: Uint8Array }[] = [];
  const info = samples.filter((sample) => ids.has(sample.id)).map((sample, index): SampleInfo => {
    const { samples: edited, originalSamples, ...rest } = sample;
    const file = `recordings/${index + 1}.wav`;
    audio.push({ name: file, data: encodeFloatWav(edited, sample.sampleRate) });
    if (!originalSamples || sameAudio(edited, originalSamples)) return { ...rest, file };
    const originalFile = `recordings/${index + 1}-original.wav`;
    audio.push({ name: originalFile, data: encodeFloatWav(originalSamples, sample.sampleRate) });
    return { ...rest, file, originalFile };
  });
  const content: ProjectFileContent = { app: 'HeadJams', format: FORMAT, project: p, samples: info };
  const parts = zipParts([{ name: PROJECT_ENTRY, data: new TextEncoder().encode(JSON.stringify(content)) }, ...audio]);
  return new Blob(parts as BlobPart[], { type: 'application/octet-stream' });
}

/** Read a project file; undefined when it is not one, is damaged, or comes from a newer version. */
export async function decodeProjectFile(archive: ArrayBuffer): Promise<{ project: Project; samples: SampleData[] } | undefined> {
  try {
    const files = await readZip(new Uint8Array(archive));
    const content = JSON.parse(new TextDecoder().decode(files.get(PROJECT_ENTRY))) as ProjectFileContent;
    if (content.app !== 'HeadJams' || !(content.format <= FORMAT)) return undefined;
    const project = normalizeProject(JSON.stringify(content.project));
    if (!project) return undefined;
    const samples = (Array.isArray(content.samples) ? content.samples : []).flatMap(({ file, originalFile, ...rest }): SampleData[] => {
      const audio = decodeFloatWav(files.get(file));
      if (!audio || typeof rest.id !== 'string' || !rest.id || !(rest.sampleRate > 0)) return [];
      const original = originalFile ? decodeFloatWav(files.get(originalFile)) : undefined;
      return [normalizeSampleData({ ...rest, samples: audio, originalSamples: original ?? audio.slice() })];
    });
    return { project, samples };
  } catch {
    return undefined;
  }
}

/**
 * Fit an opened file into this browser: recordings already here are kept, and one that was edited differently
 * here comes in under a new id, so other projects that use it do not change.
 */
export async function placeSamples(
  opened: { project: Project; samples: SampleData[] },
  existing: (id: string) => Promise<SampleData | undefined>,
  newId: () => string = () => globalThis.crypto.randomUUID(),
): Promise<{ project: Project; samples: SampleData[] }> {
  let { project } = opened;
  const samples: SampleData[] = [];
  for (const sample of opened.samples) {
    const local = await existing(sample.id);
    if (!local) { samples.push(sample); continue; }
    if (sameAudio(local.samples, sample.samples)) continue;
    const id = newId();
    samples.push({ ...sample, id });
    project = replaceSampleId(project, sample.id, id);
  }
  return { project, samples };
}

function replaceSampleId(p: Project, from: string, to: string): Project {
  const swap = <T extends { sampleId?: string }>(item: T): T => item.sampleId === from ? { ...item, sampleId: to } : item;
  return {
    ...p,
    customSounds: p.customSounds.map(swap),
    ...(p.personalInstruments ? { personalInstruments: p.personalInstruments.map((instrument) => ({
      ...instrument, samples: instrument.samples.map(swap), ...(instrument.chords ? { chords: instrument.chords.map(swap) } : {}),
    })) } : {}),
    recognitionTakes: p.recognitionTakes.map((take) => take.sourceSampleId === from ? { ...take, sourceSampleId: to } : take),
  };
}
