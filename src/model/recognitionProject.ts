import {
  addChannel, LOOP_BARS, MAX_CHANNELS, removeChannel, totalSteps, updateChannel,
  type NoteEvent, type Project, type SoundDef,
} from './project';
import type {
  AppliedSnapshot, PercussionClass, PercussionEvent, RecognitionEvent, RecognitionResult, RecognitionTake,
} from './recognition';
import { noteEventToSteps, percussionEventToStep, quantiseRecognitionEvents } from '../library/quantisation';
import { SCALES, snapPitchToScale } from './music';
import { alignEvents } from '../audio/alignment';
import { CLASSIC_SOUND_FOR_CLASS, defaultHearAs, hearAsOf, LANE_FOR_CLASS, soundForClass, trackSoundFor } from './hearAs';
import { addKitChannel, DRUM_KITS, findDrumKit } from '../library/drumKits';
import { growLoop } from './bars';

/** Classic sound per beatbox class; also the stable key for a class's track (see eventsByClass). */
export const SOUND_FOR_CLASS = CLASSIC_SOUND_FOR_CLASS;

const NAME_FOR_CLASS: Record<PercussionClass, string> = {
  kick: 'Kick',
  snare: 'Snare',
  'closed-hat': 'Closed hat',
  'open-hat': 'Open hat',
  clap: 'Clap',
  tom: 'Tom',
  cymbal: 'Cymbal',
  bass: 'Low drum',
  unknown: 'Percussion',
};

export function createRecognitionTake(
  sampleId: string,
  result: RecognitionResult,
  options: RecognitionTake['quantisation'],
  bpm: number,
  noteLength: number,
  id: string = globalThis.crypto?.randomUUID?.() ?? `take-${Date.now().toString(36)}`,
  pitchCorrection = 0,
  scaleAwarePitch = false,
  scaleRoot = 0,
  scaleId = 'major',
  alignmentSeconds = 0,
): RecognitionTake {
  const transposeSemitones = 0;
  const events = alignEvents(result.events, alignmentSeconds);
  const correctedEvents = correctRecognitionPitches(events, {
    pitchCorrection, scaleAwarePitch, scaleRoot, scaleId, transposeSemitones,
  });
  const quantisedEvents = options.enabled
    ? quantiseRecognitionEvents(correctedEvents, bpm, noteLength, options.subdivision, options.strength)
    : correctedEvents;
  return {
    id,
    sourceSampleId: sampleId,
    mode: result.mode,
    modelId: result.modelId,
    modelVersion: result.modelVersion,
    ...(result.tuning === undefined ? {} : { tuning: result.tuning }),
    createdAt: Date.now(),
    tempoBpm: bpm,
    pitchCorrection: Math.max(0, Math.min(1, pitchCorrection)),
    scaleAwarePitch,
    scaleRoot: ((Math.round(scaleRoot) % 12) + 12) % 12,
    scaleId,
    transposeSemitones,
    ...(result.detectedBpm === undefined ? {} : { detectedBpm: result.detectedBpm }),
    tempoAlternatives: [...result.tempoAlternatives],
    quantisation: { ...options },
    originalEvents: events.map((event) => ({ ...event })),
    quantisedEvents,
    channelIds: [],
    ...(alignmentSeconds ? { alignmentSeconds } : {}),
    hearAs: defaultHearAs(result.mode),
    ...(result.mode === 'beat' ? { kitLanes: true } : {}),
  };
}

export function correctRecognitionPitches(
  events: readonly RecognitionEvent[],
  correction: Pick<RecognitionTake, 'pitchCorrection' | 'scaleAwarePitch' | 'scaleRoot' | 'scaleId' | 'transposeSemitones'>,
): RecognitionEvent[] {
  const strength = Math.max(0, Math.min(1, correction.pitchCorrection));
  const scale = SCALES.find((item) => item.id === correction.scaleId) ?? SCALES[0];
  return events.map((event) => {
    if (!('pitch' in event)) return { ...event };
    const raw = Number.isFinite(event.rawPitch) ? event.rawPitch! : event.pitch;
    const nearest = correction.scaleAwarePitch
      ? snapPitchToScale(Math.round(raw), correction.scaleRoot, scale)
      : Math.round(raw);
    return {
      ...event,
      pitch: Math.max(0, Math.min(127, Math.round(raw + (nearest - raw) * strength + correction.transposeSemitones))),
      ...(event.pitchBend ? { pitchBend: event.pitchBend.map((point) => ({ ...point })) } : {}),
    };
  });
}

export function rebaseRecognitionTakeForTempo(
  take: RecognitionTake,
  tempoBpm: number,
  noteLength: number,
): RecognitionTake {
  const baseline = take.quantisation.enabled
    ? quantiseRecognitionEvents(take.originalEvents, take.tempoBpm, noteLength,
      take.quantisation.subdivision, take.quantisation.strength)
    : take.originalEvents;
  const baselineById = new Map(baseline.map((event) => [event.id, event]));
  const originalById = new Map(take.originalEvents.map((event) => [event.id, event]));
  const rebased = take.quantisedEvents.map((current) => {
    const original = originalById.get(current.id);
    const previous = baselineById.get(current.id);
    if (!original || !previous) return { ...current };
    const startSeconds = Math.max(0, original.startSeconds + current.startSeconds - previous.startSeconds);
    if ('durationSeconds' in current && 'durationSeconds' in original && 'durationSeconds' in previous) {
      return {
        ...original,
        ...current,
        startSeconds,
        durationSeconds: Math.max(0.05, original.durationSeconds + current.durationSeconds - previous.durationSeconds),
      };
    }
    return { ...original, ...current, startSeconds };
  });
  return {
    ...take,
    tempoBpm,
    quantisedEvents: take.quantisation.enabled
      ? quantiseRecognitionEvents(rebased, tempoBpm, noteLength,
        take.quantisation.subdivision, take.quantisation.strength)
      : rebased,
  };
}

function eventsByClass(events: readonly RecognitionEvent[]): Map<string, { type: PercussionClass; events: PercussionEvent[] }> {
  const groups = new Map<string, { type: PercussionClass; events: PercussionEvent[] }>();
  for (const event of events) {
    if (!('type' in event)) continue;
    const soundId = event.assignedSoundId ?? SOUND_FOR_CLASS[event.type];
    const key = `${event.type}:${soundId}`;
    const group = groups.get(key) ?? { type: event.type, events: [] };
    group.events.push(event);
    groups.set(key, group);
  }
  return groups;
}

export interface ApplyRecognitionOptions {
  /** Throw away grid edits on this take's tracks and write the recognition result fresh. */
  discardEdits?: boolean;
  /** Sound for a new melody or bass track (chosen by the user); without it the take's default is used. */
  soundId?: string;
  /** Kit for a new beat track (chosen by the user); without it the take's default is used. */
  kitId?: string;
}

const noteKey = (note: { step: number; pitch: number; durationSteps: number }) => `${note.step}:${note.pitch}:${note.durationSteps}`;

/** Bars a take needs, from the start of the loop to its last note or hit. */
export function takeBars(project: Pick<Project, 'noteLength'>, take: RecognitionTake, bpm = take.tempoBpm): number {
  let neededSteps = 0;
  for (const event of take.quantisedEvents) {
    if ('pitch' in event) {
      const { step, durationSteps } = noteEventToSteps(
        event, bpm, project.noteLength, take.quantisation.enabled ? take.quantisation.strength : 0, take.quantisation.subdivision,
      );
      neededSteps = Math.max(neededSteps, step + Math.min(durationSteps, 1));
    } else {
      neededSteps = Math.max(neededSteps, percussionEventToStep(
        event, bpm, project.noteLength, take.quantisation.strength, take.quantisation.subdivision,
      ) + 1);
    }
  }
  return Math.ceil(neededSteps / project.noteLength);
}

/** The project's loop only grows to fit a take; it never shrinks (shrinking deletes content). */
function growLoopFor(project: Project, take: RecognitionTake, bpm: number, ownChannelIds: readonly string[] = []): Project {
  const needed = takeBars(project, take, bpm);
  return growLoop(project, LOOP_BARS.find((bars) => bars >= needed) ?? LOOP_BARS[LOOP_BARS.length - 1], ownChannelIds);
}

function generatedNotes(take: RecognitionTake, bpm: number, noteLength: number): NoteEvent[] {
  return take.quantisedEvents.flatMap((event) => {
    if (!('pitch' in event)) return [];
    const { step, durationSteps } = noteEventToSteps(
      event, bpm, noteLength, take.quantisation.enabled ? take.quantisation.strength : 0, take.quantisation.subdivision,
    );
    return [{
      id: event.id,
      step,
      pitch: event.pitch,
      durationSteps,
      velocity: event.velocity,
      confidence: event.confidence,
      ...(event.pitchBend ? { pitchBend: event.pitchBend } : {}),
      ...(event.sung ? { sung: event.sung } : {}),
      sourceTakeId: take.id,
    }];
  });
}

/**
 * Write a recognition take into the project. On re-apply (new correction, tempo or event edit) the take's
 * tracks are updated in place: anything the user changed on the grid (moved, added or deleted notes and
 * steps) is kept, and the tracks' sound, volume, pan and mute are untouched.
 */
export function applyRecognitionTake(
  project: Project, take: RecognitionTake, bpm = take.tempoBpm, options: ApplyRecognitionOptions = {},
): Project | undefined {
  const previous = project.recognitionTakes.find((candidate) => candidate.id === take.id);
  let next = growLoopFor(project, take, bpm, previous?.channelIds);
  const isPercussion = take.mode === 'beat';
  const exists = (id: string | undefined) => Boolean(id && next.channels.some((channel) => channel.id === id));
  const applied: AppliedSnapshot = {};
  const createdChannelIds: string[] = [];

  if (isPercussion && take.kitLanes) {
    const result = applyBeatToLanes(next, take, previous, bpm, options);
    if (!result) return undefined;
    next = result.project;
    Object.assign(applied, result.applied);
    createdChannelIds.push(...result.channelIds);
  } else if (isPercussion) {
    const len = totalSteps(next);
    const groups = eventsByClass(take.quantisedEvents);
    // Map each event group to its channel. Older takes have no snapshot: their channels were created in group order.
    type GroupSnapshot = NonNullable<AppliedSnapshot['groups']>[string];
    const previousGroups: Record<string, GroupSnapshot> = { ...(previous?.applied?.groups ?? {}) };
    if (previous && !previous.applied?.groups) {
      [...eventsByClass(previous.quantisedEvents).keys()].forEach((key, index) => {
        const channelId = previous.channelIds[index];
        const channel = next.channels.find((candidate) => candidate.id === channelId);
        if (channel) previousGroups[key] = { channelId, steps: [...channel.steps] };
      });
    }
    const keys = [...new Set([...Object.keys(previousGroups), ...groups.keys()])];
    const newChannels = keys.filter((key) => groups.has(key) && !previousGroups[key]).length;
    if (next.channels.length + newChannels > MAX_CHANNELS) return undefined;
    applied.groups = {};
    // Events keep their identity across corrections and reclassification: a hit the user deleted stays deleted.
    const deletedEvents = new Set<string>();
    for (const group of Object.values(previousGroups)) {
      const channel = next.channels.find((candidate) => candidate.id === group.channelId);
      for (const [id, step] of Object.entries(group.events ?? {})) {
        if (step < 0 || (!options.discardEdits && channel && !channel.steps[step])) deletedEvents.add(id);
      }
    }
    for (const key of keys) {
      const group = groups.get(key);
      const known = previousGroups[key];
      if (known && !exists(known.channelId)) {
        applied.groups[key] = known; // the user deleted this track: keep it deleted
        continue;
      }
      const writes: { id: string; step: number; confidence?: number }[] = [];
      const events: Record<string, number> = {};
      for (const event of group?.events ?? []) {
        if (deletedEvents.has(event.id)) { events[event.id] = -1; continue; }
        const step = percussionEventToStep(event, bpm, next.noteLength, take.quantisation.strength, take.quantisation.subdivision);
        if (step >= len) continue;
        writes.push({ id: event.id, step, confidence: event.confidence });
        events[event.id] = step;
      }
      const generated = new Array(len).fill(false);
      const metadata: Record<number, { confidence?: number; sourceTakeId: string }> = {};
      for (const write of writes) {
        generated[write.step] = true;
        metadata[write.step] = { confidence: write.confidence, sourceTakeId: take.id };
      }
      if (!known) {
        if (!group) continue;
        next = addChannel(next, NAME_FOR_CLASS[group.type], group.events[0]?.assignedSoundId ?? soundForClass(take, group.type));
        const channel = next.channels.at(-1)!;
        next = updateChannel(next, channel.id, { steps: generated, stepEventMetadata: metadata });
        applied.groups[key] = { channelId: channel.id, steps: generated, events };
        createdChannelIds.push(channel.id);
        continue;
      }
      const channel = next.channels.find((candidate) => candidate.id === known.channelId)!;
      const user = Array.from({ length: len }, (_, i) => channel.steps[i] ?? false);
      const last = options.discardEdits ? user : Array.from({ length: len }, (_, i) => known.steps[i] ?? false);
      // Keep steps the user added; clear steps recognition wrote last time (still on); then write this pass.
      const userAdded = user.map((on, i) => on && !last[i]);
      const steps = userAdded.map((added, i) => added || generated[i]);
      const untouched = user.every((on, i) => on === last[i]);
      if (!steps.some(Boolean) && untouched && !group) {
        next = removeChannel(next, channel.id);
        continue;
      }
      const stepEventMetadata = { ...(channel.stepEventMetadata ?? {}) };
      for (let i = 0; i < len; i++) {
        if (stepEventMetadata[i]?.sourceTakeId === take.id && !generated[i]) delete stepEventMetadata[i];
        if (metadata[i]) stepEventMetadata[i] = metadata[i];
      }
      next = updateChannel(next, channel.id, { steps, stepEventMetadata });
      applied.groups[key] = { channelId: channel.id, steps: generated, events };
      createdChannelIds.push(channel.id);
    }
  } else {
    const generated = generatedNotes(take, bpm, next.noteLength).filter((note) => note.step < totalSteps(next));
    const target = !previous && take.targetChannelId && exists(take.targetChannelId) ? take.targetChannelId : undefined;
    const channelId = previous?.channelIds.find((id) => exists(id)) ?? target;
    const needsChannel = !channelId && generated.length && !(previous && previous.channelIds.length) ? 1 : 0;
    if (next.channels.length + needsChannel > MAX_CHANNELS) return undefined;
    if (channelId) {
      const channel = next.channels.find((candidate) => candidate.id === channelId)!;
      const ownNotes = channel.notes.filter((note) => note.sourceTakeId === take.id);
      // Older takes have no snapshot: treat the current grid as what recognition wrote.
      const last: Record<string, string> = options.discardEdits || !previous?.applied?.notes
        ? Object.fromEntries(ownNotes.map((note) => [note.id, noteKey(note)]))
        : { ...previous.applied.notes };
      const byId = new Map(generated.map((note) => [note.id, note]));
      const snapshot: Record<string, string> = { ...last };
      const notes: NoteEvent[] = [];
      const present = new Set<string>();
      for (const note of channel.notes) {
        if (note.sourceTakeId !== take.id) { notes.push(note); continue; } // added by the user
        present.add(note.id);
        const untouched = last[note.id] !== undefined && last[note.id] === noteKey(note);
        if (!untouched) { notes.push(note); continue; } // edited on the grid
        const fresh = byId.get(note.id);
        if (fresh) { notes.push(fresh); snapshot[note.id] = noteKey(fresh); }
        else delete snapshot[note.id];
      }
      for (const note of generated) {
        if (present.has(note.id)) continue;
        if (last[note.id] !== undefined) continue; // the user deleted it
        notes.push(note);
        snapshot[note.id] = noteKey(note);
      }
      next = updateChannel(next, channelId, { notes });
      applied.notes = snapshot;
      createdChannelIds.push(channelId);
    } else if (generated.length && !(previous && previous.channelIds.length)) {
      next = addChannel(next, take.label ?? (take.mode === 'bass' ? 'Bass' : 'Melody'), options.soundId ?? trackSoundFor(take));
      const channel = next.channels.at(-1)!;
      next = updateChannel(next, channel.id, { notes: generated });
      applied.notes = Object.fromEntries(generated.map((note) => [note.id, noteKey(note)]));
      createdChannelIds.push(channel.id);
    } else {
      applied.notes = previous?.applied?.notes; // the user deleted the track: keep it deleted
      if (previous) createdChannelIds.push(...previous.channelIds);
    }
  }

  // Legacy takes keep their separate muted "Original" channel; new takes attach the recording to their track.
  let originalChannelId = exists(previous?.originalChannelId) ? previous!.originalChannelId : undefined;
  if (previous?.originalChannelId && !originalChannelId) originalChannelId = previous.originalChannelId;
  if (take.sourceSampleId && !previous?.originalChannelId) {
    const soundId = `recognition-original-${take.id}`;
    if (!next.customSounds.some((candidate) => candidate.id === soundId)) {
      const sound: SoundDef = {
        id: soundId,
        name: `${take.label ?? (take.mode === 'beat' ? 'Percussion' : take.mode === 'bass' ? 'Bass' : 'Melody')} Original`,
        category: 'Samples',
        params: { wave: 'sine', freq: 440, freqEnd: 440, decay: 0.1, cutoff: 12000 },
        sampleId: take.sourceSampleId,
        sampleVersion: 'original',
        assetSource: 'user-sample',
        assetAttribution: 'User-provided audio',
        assetLicense: 'Not verified by HeadJams',
      };
      next = { ...next, customSounds: [...next.customSounds, sound] };
    }
    const trackId = createdChannelIds.find((id) => exists(id));
    const track = next.channels.find((channel) => channel.id === trackId);
    if (track) {
      next = updateChannel(next, track.id, {
        original: { soundId, offsetSec: take.alignmentSeconds ?? 0 },
        playOriginal: track.playOriginal ?? false,
      });
    }
  }

  const savedTake: RecognitionTake = {
    ...take, channelIds: createdChannelIds, ...(originalChannelId ? { originalChannelId } : {}), applied,
  };
  if (!originalChannelId) delete savedTake.originalChannelId;
  return {
    ...next,
    recognitionTakes: [...next.recognitionTakes.filter((candidate) => candidate.id !== take.id), savedTake],
  };
}

export function removeRecognitionTake(project: Project, takeId: string): Project {
  const take = project.recognitionTakes.find((candidate) => candidate.id === takeId);
  if (!take) return project;
  let next = project;
  for (const id of take.channelIds) {
    if (id !== take.targetChannelId) { next = removeChannel(next, id); continue; }
    if (take.kitLanes) {
      // Captured into the user's kit: clear only the hits this idea wrote and the user left in place.
      const channel = next.channels.find((candidate) => candidate.id === id);
      if (!channel?.lanes) continue;
      const written = new Map<string, boolean[]>();
      for (const group of Object.values(take.applied?.groups ?? {})) {
        if (group.channelId !== id || !group.laneId) continue;
        const steps = written.get(group.laneId) ?? [];
        group.steps.forEach((on, i) => { if (on) steps[i] = true; });
        written.set(group.laneId, steps);
      }
      next = updateChannel(next, id, {
        lanes: channel.lanes.map((lane) => {
          const mine = written.get(lane.id);
          if (!mine) return lane;
          const metadata = Object.fromEntries(Object.entries(lane.stepEventMetadata ?? {})
            .filter(([, value]) => value.sourceTakeId !== take.id));
          return { ...lane, steps: lane.steps.map((on, i) => on && !mine[i]), stepEventMetadata: metadata };
        }),
        ...(channel.original?.soundId === `recognition-original-${take.id}` ? { original: undefined, playOriginal: undefined } : {}),
      });
      continue;
    }
    // Captured into the user's own channel: remove only this idea's notes and recording.
    const channel = next.channels.find((candidate) => candidate.id === id);
    if (!channel) continue;
    const ownOriginal = channel.original?.soundId === `recognition-original-${take.id}`;
    next = updateChannel(next, id, {
      notes: channel.notes.filter((note) => note.sourceTakeId !== take.id),
      ...(ownOriginal ? { original: undefined, playOriginal: undefined } : {}),
    });
  }
  if (take.originalChannelId) next = removeChannel(next, take.originalChannelId);
  return { ...next, recognitionTakes: next.recognitionTakes.filter((candidate) => candidate.id !== takeId) };
}

/** The drum kit a beat take's new kit channel uses. */
export function kitForTake(take: Pick<RecognitionTake, 'mode' | 'hearAs'>): string {
  return hearAsOf(take) === 'acoustic' ? 'acoustic-kit' : 'studio-kit';
}

/**
 * Beatbox take → one kit channel with lanes (hum.md H4). Writes into the take's kit channel, the user's chosen
 * kit channel (its programmed steps stay), or a new kit channel. Grid edits are kept exactly as for per-drum tracks.
 */
function applyBeatToLanes(
  project: Project, take: RecognitionTake, previous: RecognitionTake | undefined, bpm: number, options: ApplyRecognitionOptions,
): { project: Project; applied: AppliedSnapshot; channelIds: string[] } | undefined {
  let next = project;
  const exists = (id: string | undefined) => Boolean(id && next.channels.some((channel) => channel.id === id && channel.lanes));
  const previousGroups = previous?.applied?.groups ?? {};
  const known = previous?.channelIds.find((id) => exists(id));
  if (previous && previous.channelIds.length && !known) {
    // The user deleted the kit channel: keep it deleted.
    return { project: next, applied: { groups: previousGroups }, channelIds: [...previous.channelIds] };
  }
  let channelId = known ?? (exists(take.targetChannelId) ? take.targetChannelId : undefined);
  const groups = eventsByClass(take.quantisedEvents);
  if (!channelId) {
    if (!groups.size) return { project: next, applied: {}, channelIds: [] };
    if (next.channels.length >= MAX_CHANNELS) return undefined;
    const kit = findDrumKit(options.kitId ?? kitForTake(take)) ?? DRUM_KITS[0];
    next = addKitChannel(next, kit);
    channelId = next.channels.at(-1)!.id;
  }
  const len = totalSteps(next);
  const applied: AppliedSnapshot = { groups: {} };
  const deletedEvents = new Set<string>();
  const channelNow = () => next.channels.find((candidate) => candidate.id === channelId)!;
  for (const group of Object.values(previousGroups)) {
    const lane = channelNow().lanes?.find((candidate) => candidate.id === group.laneId);
    for (const [id, step] of Object.entries(group.events ?? {})) {
      if (!options.discardEdits && (step < 0 || (lane && !lane.steps[step]))) deletedEvents.add(id);
    }
  }
  const keys = [...new Set([...Object.keys(previousGroups), ...groups.keys()])];
  for (const key of keys) {
    const group = groups.get(key);
    const last = previousGroups[key];
    const type = (group?.type ?? key.slice(0, key.indexOf(':'))) as PercussionClass;
    const assigned = group?.events[0]?.assignedSoundId;
    const base = LANE_FOR_CLASS[type] ?? LANE_FOR_CLASS.unknown;
    const laneId = last?.laneId ?? (assigned && assigned !== soundForClass(take, type) ? `${base.id}-${assigned}` : base.id);
    let lanes = channelNow().lanes ?? [];
    if (!lanes.some((lane) => lane.id === laneId)) {
      if (!group) continue;
      lanes = [...lanes, { id: laneId, name: base.name, soundId: assigned ?? soundForClass(take, type), steps: new Array(len).fill(false) }];
    }
    const lane = lanes.find((candidate) => candidate.id === laneId)!;
    const writes: { id: string; step: number; confidence?: number }[] = [];
    const events: Record<string, number> = {};
    for (const event of group?.events ?? []) {
      if (deletedEvents.has(event.id)) { events[event.id] = -1; continue; }
      const step = percussionEventToStep(event, bpm, next.noteLength, take.quantisation.strength, take.quantisation.subdivision);
      if (step >= len) continue;
      writes.push({ id: event.id, step, confidence: event.confidence });
      events[event.id] = step;
    }
    const generated = new Array(len).fill(false);
    const metadata: Record<number, { confidence?: number; sourceTakeId: string }> = {};
    for (const write of writes) {
      generated[write.step] = true;
      metadata[write.step] = { confidence: write.confidence, sourceTakeId: take.id };
    }
    const user = Array.from({ length: len }, (_, i) => lane.steps[i] ?? false);
    const wroteLast = Array.from({ length: len }, (_, i) => last?.steps[i] ?? false);
    // Keep the user's own steps (programmed before or added since), clear what this take wrote last time, write this pass.
    // "Reset" (discardEdits) only brings back hits the user deleted; the kit's programmed steps always stay.
    const steps = user.map((on, i) => generated[i] || (on && !wroteLast[i]));
    const stepEventMetadata = { ...(lane.stepEventMetadata ?? {}) };
    for (let i = 0; i < len; i++) {
      if (stepEventMetadata[i]?.sourceTakeId === take.id && !generated[i]) delete stepEventMetadata[i];
      if (metadata[i]) stepEventMetadata[i] = metadata[i];
    }
    next = updateChannel(next, channelId, {
      lanes: lanes.map((candidate) => candidate.id === laneId ? { ...candidate, steps, stepEventMetadata } : candidate),
    });
    applied.groups![key] = { channelId, laneId, steps: generated, events };
  }
  return { project: next, applied, channelIds: [channelId] };
}
