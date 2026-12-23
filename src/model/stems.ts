import { heardIn, songParts } from './songSections';
import type { Channel, Project } from './project';

/** File › Export tracks (plan.md F2): the same song once per track, so the files add up to the mix. */

/** The tracks that are heard somewhere in the song, in the order of the grid. */
export function heardTracks(p: Project): { id: string; name: string }[] {
  const parts = songParts(p);
  const all = new Map([...p.channels, ...parts.flatMap((part) => part.channels)].map((channel) => [channel.id, channel.name] as const).reverse());
  const order = [...new Set([...p.channels, ...parts.flatMap((part) => part.channels)].map((channel) => channel.id))];
  return order.filter((id) => parts.some((part) => heardIn(part, id))).map((id) => ({ id, name: all.get(id)! }));
}

/** The project with one track left; its place in the song, volume and the effects of the whole mix stay. */
export function trackAlone(p: Project, id: string): Project {
  const only = (channels: readonly Channel[]) => {
    const soloed = channels.some((channel) => channel.solo);
    return channels.filter((channel) => channel.id === id && (!soloed || channel.solo)).map((channel) => ({ ...channel, solo: false }));
  };
  return { ...p, channels: only(p.channels), patterns: p.patterns.map((pattern) => ({ ...pattern, channels: only(pattern.channels) })) };
}

/** "01 Melody 1.wav": sorted as on the grid, and a name every system can store. */
export const trackFileName = (index: number, name: string) =>
  `${String(index + 1).padStart(2, '0')} ${name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Track'}.wav`;
