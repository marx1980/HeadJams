import { songSteps } from './tempo';
import { mutedForDensity, type Density } from './songBuilder';
import {
  addArrangementClip, addPattern, arrangementLength, syncedPatterns, totalSteps, type ArrangementClip, type Channel, type Project,
} from './project';

/** The sections of a song: what the timeline shows, and editing them one at a time (Song › Edit sections). */

export const SECTION_NAMES = ['Intro', 'Verse', 'Chorus', 'Bridge', 'Outro'] as const;

/** One block of the timeline. A song without sections is its loop; a gap between sections has no tracks. */
export interface SongPart {
  /** The section's clip; none for the loop and for gaps. */
  clip?: ArrangementClip;
  name: string;
  from: number;
  steps: number;
  channels: readonly Channel[];
  muted: readonly string[];
}

const inOrder = (p: Project) => [...p.arrangement].sort((a, b) => a.startStep - b.startStep);

const channelsOf = (p: Project, patternId: string): readonly Channel[] =>
  patternId === p.currentPatternId ? p.channels : p.patterns.find((pattern) => pattern.id === patternId)?.channels ?? [];

export function songParts(p: Project): SongPart[] {
  if (!p.arrangement.length) return [{ name: 'Loop', from: 0, steps: totalSteps(p), channels: p.channels, muted: [] }];
  const parts: SongPart[] = [];
  let end = 0;
  for (const clip of inOrder(p)) {
    if (clip.startStep > end) parts.push({ name: '', from: end, steps: clip.startStep - end, channels: [], muted: [] });
    parts.push({
      clip, name: clip.section || p.patterns.find((pattern) => pattern.id === clip.patternId)?.name || 'Section',
      from: clip.startStep, steps: clip.lengthSteps, channels: channelsOf(p, clip.patternId), muted: clip.mutedChannelIds ?? [],
    });
    end = Math.max(end, clip.startStep + clip.lengthSteps);
  }
  return parts;
}

/** Whether a track is heard in a part: it has something to play and is not silenced. */
export function heardIn(part: Pick<SongPart, 'channels' | 'muted'>, channelId: string): boolean {
  const channel = part.channels.find((item) => item.id === channelId);
  if (!channel || channel.mute || part.muted.includes(channelId)) return false;
  if (part.channels.some((item) => item.solo) && !channel.solo) return false;
  return channel.steps.some(Boolean) || (channel.notes?.length ?? 0) > 0 || (channel.chordEvents?.length ?? 0) > 0
    || Boolean(channel.lanes?.some((lane) => lane.steps.some(Boolean)));
}

/** The song step a part is at, 0–1 through it; undefined when another part plays. */
export function partProgress(p: Project, part: SongPart, step: number | null): number | undefined {
  if (step === null) return undefined;
  const at = step % songSteps(p);
  return at >= part.from && at < part.from + part.steps ? (at - part.from) / part.steps : undefined;
}

/** How big a section is. Songs from before sizes were kept are read from what they leave out. */
export function sectionDensity(p: Project, clip: ArrangementClip): Density {
  if (clip.density) return clip.density;
  if (!clip.mutedChannelIds?.length) return 'full';
  const extras = mutedForDensity(p, channelsOf(p, clip.patternId), 'medium');
  return clip.mutedChannelIds.every((id) => extras.includes(id)) ? 'medium' : 'sparse';
}

function sized(p: Project, clip: ArrangementClip, density: Density): ArrangementClip {
  const { mutedChannelIds: _before, ...rest } = clip;
  const muted = mutedForDensity(p, channelsOf(p, clip.patternId), density);
  return { ...rest, density, ...(muted.length ? { mutedChannelIds: muted } : {}) };
}

/** Tracks added later follow the size of each section, so an Intro stays small. */
export function keepSectionSizes(p: Project): Project {
  if (!p.arrangement.some((clip) => clip.density)) return p;
  return { ...p, arrangement: p.arrangement.map((clip) => clip.density ? sized(p, clip, clip.density) : clip) };
}

/** Make room, or close up, after a section. */
const shifted = (clips: readonly ArrangementClip[], from: number, by: number) =>
  clips.map((clip) => by && clip.startStep >= from ? { ...clip, startStep: clip.startStep + by } : clip);

/** What usually follows. */
export function nextSectionName(p: Project): string {
  const names = inOrder(p).map((clip) => clip.section);
  switch (names.at(-1)) {
    case 'Verse': case 'Bridge': return 'Chorus';
    case 'Chorus': return names.filter((name) => name === 'Chorus').length > 1 ? 'Outro' : 'Verse';
    default: return 'Verse';
  }
}

/**
 * Add a section at the end. It plays the pattern on the grid when the song doesn't have it yet, otherwise what the
 * last section of that name plays. The loop becomes a pattern first if it is not one.
 */
export function addSection(p: Project, name = nextSectionName(p)): { project: Project; id?: string } {
  const base = p.currentPatternId ? { ...p, patterns: syncedPatterns(p) } : addPattern(p, 'Pattern 1');
  const current = base.currentPatternId!;
  const twin = inOrder(base).filter((clip) => clip.section === name).at(-1);
  const used = base.arrangement.some((clip) => clip.patternId === current);
  const patternId = used && twin ? twin.patternId : current;
  const next = addArrangementClip(base, patternId, arrangementLength(base));
  const clip = next.arrangement.at(-1);
  if (next === base || !clip) return { project: p };
  const density = twin ? sectionDensity(base, twin) : name === 'Intro' || name === 'Outro' ? 'sparse' : 'full';
  return { project: replaceClip(next, sized(next, { ...clip, section: name }, density)), id: clip.id };
}

const replaceClip = (p: Project, clip: ArrangementClip): Project => ({ ...p, arrangement: p.arrangement.map((item) => item.id === clip.id ? clip : item) });

export function changeSection(p: Project, id: string, patch: { name?: string; patternId?: string; density?: Density }): Project {
  const clip = p.arrangement.find((item) => item.id === id);
  if (!clip) return p;
  const pattern = patch.patternId === undefined ? undefined : syncedPatterns(p).find((item) => item.id === patch.patternId);
  const steps = pattern ? pattern.lengthSteps : clip.lengthSteps;
  const changed = { ...clip, ...(patch.name ? { section: patch.name } : {}), ...(pattern ? { patternId: pattern.id, lengthSteps: steps } : {}) };
  const next = { ...p, arrangement: shifted(p.arrangement, clip.startStep + clip.lengthSteps, steps - clip.lengthSteps) };
  return replaceClip(next, pattern || patch.density ? sized(p, changed, patch.density ?? sectionDensity(p, clip)) : changed);
}

/** Swap a section with the one before (-1) or after (1). */
export function moveSection(p: Project, id: string, direction: 1 | -1): Project {
  const clips = inOrder(p);
  const index = clips.findIndex((clip) => clip.id === id);
  const [first, second] = direction < 0 ? [clips[index - 1], clips[index]] : [clips[index], clips[index + 1]];
  if (index < 0 || !first || !second) return p;
  const gap = second.startStep - first.startStep - first.lengthSteps;
  return replaceClip(replaceClip(p, { ...second, startStep: first.startStep }), { ...first, startStep: first.startStep + second.lengthSteps + gap });
}

/** The same section again, right after it. */
export function copySection(p: Project, id: string): { project: Project; id?: string } {
  const clip = p.arrangement.find((item) => item.id === id);
  if (!clip) return { project: p };
  const end = clip.startStep + clip.lengthSteps;
  const next = addArrangementClip({ ...p, arrangement: shifted(p.arrangement, end, clip.lengthSteps) }, clip.patternId, end, clip.lengthSteps);
  const copy = next.arrangement.at(-1)!;
  return { project: replaceClip(next, { ...clip, id: copy.id, startStep: end }), id: copy.id };
}

/** Take a section out and close the gap. Without sections the song is the loop again. */
export function removeSection(p: Project, id: string): Project {
  const clip = p.arrangement.find((item) => item.id === id);
  if (!clip) return p;
  return { ...p, arrangement: shifted(p.arrangement.filter((item) => item.id !== id), clip.startStep + clip.lengthSteps, -clip.lengthSteps) };
}
