import { useEffect, useMemo, useRef, useState } from 'react';
import type { CaptureResult } from '../audio/capture';
import { DRUM_KITS_RECORDED_FIRST } from '../library/drumKits';
import { humSpeeds } from '../library/humSpeed';
import { captureLabel, captureTake, MY_VOICE, takePreview, type CaptureChoice } from '../model/captureTake';
import { PERFORMANCE_MODES, type PerformanceMode } from '../model/performanceModes';
import type { Channel, Project, SoundDef } from '../model/project';
import type { RecognitionMode, RecognitionResult } from '../model/recognition';
import { hasTempoMap } from '../model/tempo';
import { Icon, type IconName } from './Icon';
import { HeaderTile } from './Popover';
import { SoundDialog, SoundIcon, TrackTitle } from './SoundPicker';

const KINDS: { id: RecognitionMode; label: string }[] = [
  { id: 'melody', label: 'Melody' },
  { id: 'bass', label: 'Bass' },
  { id: 'beat', label: 'Beat' },
];

/** One sound of each kind; the library behind Recent and More has the rest. */
const INSTRUMENTS: { soundId: string; label: string }[] = [
  { soundId: 'grand-piano', label: 'Piano' },
  { soundId: 'nylon-guitar', label: 'Guitar' },
  { soundId: 'strings', label: 'Strings' },
  { soundId: 'alto-sax', label: 'Sax' },
  { soundId: 'electric-bass', label: 'Bass' },
  { soundId: 'lead-6', label: 'Synth' },
];
/** The full kits: each has a lane for everything a beatbox usually holds. */
const KITS = DRUM_KITS_RECORDED_FIRST.filter((kit) => ['acoustic-kit', 'studio-kit', '808-kit'].includes(kit.id));

type Library = 'Recent' | 'More';
const LIBRARIES: { id: Library; icon: IconName; startIn: string }[] = [
  { id: 'Recent', icon: 'recent', startIn: 'Recent' },
  { id: 'More', icon: 'more', startIn: '' },
];

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** The take as it will land on the grid: notes at their pitch and length, or one row of hits per drum. */
function TakeSketch({ preview, playStep }: { preview: Project; playStep: number | null }) {
  const channel = preview.channels[0];
  const steps = preview.loopBars * preview.noteLength;
  const at = (step: number) => `${(step / steps) * 100}%`;
  const lines = preview.loopBars > 4 ? preview.loopBars : preview.loopBars * 4;
  const notes = channel?.notes ?? [];
  const lanes = (channel?.lanes ?? []).filter((lane) => lane.steps.some(Boolean));
  const high = Math.max(...notes.map((note) => note.pitch));
  const range = high - Math.min(...notes.map((note) => note.pitch));
  const hits = lanes.reduce((sum, lane) => sum + lane.steps.filter(Boolean).length, 0);
  return (
    <div className="take-sketch" role="img" aria-label={lanes.length ? `${hits} hits` : `${notes.length} notes`}>
      {Array.from({ length: lines - 1 }, (_, index) => (
        <i key={index} className={(index + 1) % (lines / preview.loopBars) ? undefined : 'bar-line'} style={{ left: `${((index + 1) / lines) * 100}%` }} />
      ))}
      <div>
        {notes.map((note) => (
          <span key={note.id} style={{
            left: at(note.step), width: `calc(${at(Math.min(note.durationSteps, steps - note.step))} - 2px)`,
            '--at': range ? (high - note.pitch) / range : 0.5,
          } as React.CSSProperties} />
        ))}
        {lanes.flatMap((lane, row) => lane.steps.map((on, step) => on && (
          <span key={`${lane.id}-${step}`} style={{
            left: at(step), width: `calc(${at(1)} - 2px)`, '--at': lanes.length > 1 ? row / (lanes.length - 1) : 0.5,
          } as React.CSSProperties} />
        )))}
      </div>
      {playStep !== null && <i className="playhead" style={{ left: at(playStep % steps) }} />}
    </div>
  );
}

/**
 * After recording: the notes that were found, what they are, and which instrument plays them. Tapping an
 * instrument plays the hum on it; nothing changes in the project until Add.
 */
export function CaptureReview({
  project, capture, guess, into, bar, sounds, unavailableSoundIds, loadingSoundIds, playStep,
  recognise, voice, onAudition, onPlayRecording, onStopRecording, onPreviewSound, onAdd, onAgain, onClose,
}: {
  project: Project;
  /** The recording from its first sound on. */
  capture: CaptureResult;
  guess: RecognitionMode;
  /** The existing track it was meant for; it counts only for what fits that track. */
  into?: Channel;
  bar?: number;
  sounds: SoundDef[];
  unavailableSoundIds?: ReadonlySet<string>;
  loadingSoundIds?: ReadonlySet<string>;
  playStep: number | null;
  recognise: (capture: CaptureResult, kind: RecognitionMode) => Promise<RecognitionResult>;
  /** The project with this hum's own notes as an instrument, ready to play. */
  voice: (capture: CaptureResult, result: RecognitionResult) => { project: Project; soundId: string } | undefined;
  onAudition: (preview?: Project) => Promise<void>;
  onPlayRecording: (capture: CaptureResult, onEnd: () => void) => void;
  onStopRecording: () => void;
  onPreviewSound: (sound: SoundDef) => void;
  /** Keep the recording and put it on the grid; without notes it only keeps the recording. */
  onAdd: (capture: CaptureResult, choice: CaptureChoice, result: RecognitionResult | undefined) => Promise<void>;
  onAgain: () => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState(guess);
  const [mode, setMode] = useState<PerformanceMode>('cleaned');
  /** The speed picked for each kind; until then a hum that has its own is read at it. */
  const [speeds, setSpeeds] = useState<Partial<Record<RecognitionMode, number>>>({});
  // The instrument is the user's choice: nothing is picked for them.
  const [soundId, setSoundId] = useState('');
  const [kitId, setKitId] = useState(KITS[0].id);
  /** Where a sound without a tile of its own was picked; that tile shows it. */
  const [library, setLibrary] = useState<Library>('More');
  const [browsing, setBrowsing] = useState<Library>();
  const [results, setResults] = useState<Partial<Record<RecognitionMode, RecognitionResult | 'failed'>>>({});
  const [heard, setHeard] = useState<'notes' | 'recording'>();
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');

  const asked = useRef(new Set<RecognitionMode>());
  useEffect(() => {
    if (asked.current.has(kind)) return;
    asked.current.add(kind);
    recognise(capture, kind).then(
      (result) => setResults((all) => ({ ...all, [kind]: result })),
      () => setResults((all) => ({ ...all, [kind]: 'failed' })),
    );
  }, [capture, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const outcome = results[kind];
  const result = outcome === 'failed' ? undefined : outcome;
  const target = into && Boolean(into.lanes) === (kind === 'beat') ? into : undefined;
  // Over one bar, or through tempo changes, there is only the project's own time.
  const ownSpeeds = useMemo(() => result && bar === undefined && !hasTempoMap(project) ? humSpeeds(result.events, project.bpm) : [], [project, result, bar]);
  const bpm = speeds[kind] ?? (ownSpeeds.length ? Math.round(ownSpeeds[0].bpm) : project.bpm);
  const speed = ownSpeeds.find((own) => Math.round(own.bpm) === bpm);
  const choice = useMemo<CaptureChoice>(() => ({
    kind, mode, bar, speed, ...(target ? { into: target.id } : kind === 'beat' ? { kitId } : { soundId: soundId || undefined }),
  }), [kind, mode, bar, speed, target, kitId, soundId]);
  const take = useMemo(() => result && captureTake(project, 'capture', result, capture.recordingOffsetSeconds ?? 0, { kind, mode, bar, speed }),
    [project, result, capture, kind, mode, bar, speed]);
  const sketch = useMemo(() => take && takePreview(project, take, { kind, mode, bar, speed }), [project, take, kind, mode, bar, speed]);
  const chosen = Boolean(target || kind === 'beat' || soundId);
  const audible = useMemo(() => {
    if (!result || !take || !chosen) return undefined;
    const own = choice.soundId === MY_VOICE ? voice(capture, result) : undefined;
    if (choice.soundId === MY_VOICE && !own) return undefined;
    const placed = target ? { ...take, targetChannelId: target.id } : take;
    return takePreview(own?.project ?? project, placed, own ? { ...choice, soundId: own.soundId } : choice);
  }, [project, result, take, choice, chosen, target, capture]); // eslint-disable-line react-hooks/exhaustive-deps

  // What is heard follows the choices; leaving the review silences it.
  useEffect(() => {
    if (heard !== 'notes' || !audible) return;
    let current = true;
    setLoading(true);
    void onAudition(audible).finally(() => { if (current) setLoading(false); });
    return () => { current = false; setLoading(false); void onAudition(undefined); };
  }, [heard, audible]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (heard !== 'recording') return;
    onPlayRecording(capture, () => setHeard(undefined));
    return onStopRecording;
  }, [heard, capture]); // eslint-disable-line react-hooks/exhaustive-deps
  // Stopped from elsewhere (the header's Stop on wide screens).
  const silent = heard === 'notes' && Boolean(audible) && !loading && playStep === null;
  useEffect(() => {
    if (!silent) return;
    const timer = window.setTimeout(() => setHeard(undefined), 1500);
    return () => window.clearTimeout(timer);
  }, [silent]);

  const pick = (id: string) => { setSoundId(id); setHeard('notes'); };
  const add = async () => {
    setHeard(undefined);
    setAdding(true);
    setError('');
    try {
      await onAdd(capture, choice, take && result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Saving failed.');
      setAdding(false);
    }
  };

  const tile = (id: string, label: string, picture: React.ReactNode, on: boolean, onClick: () => void, extra: { disabled?: boolean; name?: string } = {}) => (
    <button key={id} className={`instrument-tile${on ? ' picked' : ''}${label.length > 14 ? ' long' : ''}`} aria-pressed={on} aria-label={extra.name}
      aria-busy={on && loading ? true : undefined} disabled={extra.disabled} onClick={onClick}>{picture}<span>{label}</span></button>
  );
  const elsewhere = soundId && soundId !== MY_VOICE && !INSTRUMENTS.some((item) => item.soundId === soundId)
    ? sounds.find((sound) => sound.id === soundId) : undefined;
  const nothing = Boolean(outcome) && !take;
  const playing = heard === 'recording' || (heard === 'notes' && !nothing);

  return (
    <HeaderTile label="Capture" title={captureLabel(project, kind)} className="capture-review" keepOpen onClose={onClose} detail={
      <button className="secondary capture-recording" aria-pressed={heard === 'recording'} aria-label={heard === 'recording' ? 'Stop recording playback' : 'Play recording'}
        onClick={() => setHeard(heard === 'recording' ? undefined : 'recording')}>
        <Icon name={heard === 'recording' ? 'stop' : 'play'} className="inline-icon" /> {clock(capture.samples.length / capture.sampleRate)}
      </button>
    }>
      {sketch ? <TakeSketch preview={sketch} playStep={heard === 'notes' ? playStep : null} />
        : <div className="take-sketch empty" role="status">{!outcome ? 'Recognising…' : outcome === 'failed' ? 'Recognition failed' : kind === 'beat' ? 'No hits found' : 'No notes found'}</div>}
      <div className="segments capture-kinds" role="group" aria-label="What was it">
        {KINDS.map((item) => (
          <button key={item.id} className={item.id === kind ? 'on' : 'secondary'} aria-pressed={item.id === kind} onClick={() => setKind(item.id)}>{item.label}</button>
        ))}
      </div>
      {target ? (
        <div className="capture-target"><SoundIcon sound={sounds.find((sound) => sound.id === (target.lanes?.[0]?.soundId ?? target.soundId))} />
          <TrackTitle name={target.name} detail={target.lanes ? undefined : sounds.find((sound) => sound.id === target.soundId)?.name} /></div>
      ) : kind === 'beat' ? (
        <div className="instrument-tiles kits" role="group" aria-label="Kit">
          {KITS.map((kit) => tile(kit.id, kit.name, <SoundIcon sound={sounds.find((sound) => sound.id === kit.lanes[0].soundId)} />, kit.id === kitId,
            () => { setKitId(kit.id); setHeard('notes'); }, { disabled: nothing }))}
        </div>
      ) : (
        <div className="instrument-tiles" role="group" aria-label="Instrument">
          {INSTRUMENTS.map((item) => tile(item.soundId, item.label, <SoundIcon sound={sounds.find((sound) => sound.id === item.soundId)} />,
            item.soundId === soundId, () => pick(item.soundId), { disabled: nothing || unavailableSoundIds?.has(item.soundId) }))}
          {tile(MY_VOICE, 'My voice', <Icon name="sample" className="family-icon family-samples" />, soundId === MY_VOICE, () => pick(MY_VOICE), { disabled: nothing })}
          {LIBRARIES.map((item) => {
            const shown = library === item.id ? elsewhere : undefined;
            return tile(item.id, shown?.name ?? item.id, shown ? <SoundIcon sound={shown} /> : <Icon name={item.icon} className="family-icon" />, Boolean(shown),
              () => setBrowsing(item.id), { disabled: nothing, name: shown ? `${shown.name}, ${item.id.toLowerCase()} instruments` : `${item.id} instruments` });
          })}
        </div>
      )}
      <div className="segments" role="group" aria-label="Timing and pitch">
        {PERFORMANCE_MODES.map((item) => (
          <button key={item.id} className={item.id === mode ? 'on' : 'secondary'} aria-pressed={item.id === mode} disabled={nothing}
            onClick={() => setMode(item.id)}>{kind === 'beat' ? item.beatLabel : item.label}</button>
        ))}
      </div>
      {ownSpeeds.length > 0 && (
        <div className="segments capture-speeds" role="group" aria-label="Hummed at">
          {[...new Set([project.bpm, ...ownSpeeds.map((own) => Math.round(own.bpm))])].sort((a, b) => a - b).map((value) => (
            <button key={value} className={value === bpm ? 'on' : 'secondary'} aria-pressed={value === bpm}
              onClick={() => setSpeeds((all) => ({ ...all, [kind]: value }))}>{value} BPM</button>
          ))}
        </div>
      )}
      <div className="capture-actions">
        <button id="capture-play" className="secondary" onClick={() => setHeard(playing ? undefined : audible ? 'notes' : 'recording')}>
          <Icon name={playing ? 'stop' : 'play'} className="inline-icon" /> {playing ? 'Stop' : 'Play'}</button>
        <button id="capture-again" className="secondary" disabled={adding} onClick={onAgain}><Icon name="record" className="inline-icon" /> Again</button>
        <button id="capture-add" disabled={adding || !outcome || !(chosen || nothing)} onClick={() => void add()}>{adding ? 'Adding…' : nothing ? 'Save' : 'Add'}</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {browsing && (
        <SoundDialog sounds={sounds} soundId={elsewhere ? soundId : ''} startIn={LIBRARIES.find((item) => item.id === browsing)!.startIn}
          unavailableSoundIds={unavailableSoundIds} loadingSoundIds={loadingSoundIds}
          onPreview={(sound) => { setHeard(undefined); onPreviewSound(sound); }}
          onSelect={(sound) => { setLibrary(browsing); pick(sound.id); }} onClose={() => setBrowsing(undefined)} />
      )}
    </HeaderTile>
  );
}
