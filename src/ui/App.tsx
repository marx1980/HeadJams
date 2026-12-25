import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  MAX_CHANNELS, addChannel, addCustomSound, addNote, addSampleSound, duplicateChannel, removeChannel, isWritten, setBpm,
  toggleStep, toggleLaneStep, updateChannel,
  totalSteps, arrangementLength, gridStep, nearestPatternStep, type Channel, type Project, type SoundDef, type SynthParams,
  createProject, dropStarter,
} from '../model/project';
import { TEMPLATES } from '../model/templates';
import { loadProject, saveProject } from '../model/storage';
import {
  browserProjectLibrary, clearProjectLibrary, copyName, deleteNamedProject, listProjects, openNamedProject,
  projectJson, saveNamedProject, type SavedProjectEntry,
} from '../model/projectLibrary';
import { allSounds, findSound, STARTER_SOUNDS } from '../library/sounds';
import { addKitChannel, applyDrumKit, DRUM_KITS_RECORDED_FIRST, findDrumKit, setKitChannelKit } from '../library/drumKits';
import { getSample, saveSample, type SampleData } from '../library/sampleStorage';
import { encodeMidi, laneForKey, midiSong } from '../library/midiFile';
import { bandOf } from '../library/band';
import { zipParts } from '../library/zip';
import { heardTracks, trackAlone, trackFileName } from '../model/stems';
import { Engine } from '../audio/engine';
import { startCapture, type CaptureResult } from '../audio/capture';
import type { ExportOptions } from '../audio/exportWorker';
import { CaptureSheet, type CapturePart } from './CaptureSheet';
import { StartTile } from './StartTile';
import { localRecognitionAdapter } from '../library/recognitionAdapter';
import { captureLabel, captureTake, MY_VOICE, placeTake, voiceNotes, type CaptureChoice } from '../model/captureTake';
import type { RecognitionResult } from '../model/recognition';
import { UndoHistory } from '../model/history';
import { recordingOffsetSeconds } from '../audio/alignment';
import { stepDuration } from '../audio/scheduler';
import { bpmAtStep, hasTempoMap, songSeconds } from '../model/tempo';
import { instrumentStore } from '../audio/sampler/browser';
import { instrumentNeeds } from '../audio/sampler/instrumentStore';
import { hearTakeAs } from '../model/hearAs';
import { applyRhythm } from '../model/rhythmUse';
import { addPersonalInstrument, addRecordedChords, personalAudio, personalManifest } from '../model/personalInstrument';
import { applyRecognitionTake, createRecognitionTake, rebaseRecognitionTakeForTempo, removeRecognitionTake, takeBars } from '../model/recognitionProject';
import type { RecognitionTake } from '../model/recognition';
import { type Tutorial, type TutorialStep, type View } from '../tutorial/tutorials';
import { TutorialMenu, TutorialOverlay } from './Tutorial';
import { Wordmark } from './Wordmark';
import { loadDone, saveDone } from '../tutorial/progress';
import { SoundDesigner } from './SoundDesigner';
import { SampleLibrary } from './SampleLibrary';
import { SoundIcon, SoundPicker, TrackTitle } from './SoundPicker';
import { SongScreen, type SongSheetId } from './SongScreen';
import { NotesScreen, type NotesPanel } from './NotesScreen';
import { BarsView } from './BarsView';
import { TrackPatternTools } from './TrackPatternTools';
import { insertLosesHit, insertStep, removeStep } from '../model/stepEdit';
import type { TapMode } from './TrackPatternTools';
import { BeatChips, type BarsShown, type BeatView, type GridLayout } from './BeatChips';
import { BeatGrid, BeatRuler, KitLanes, TrackSketch } from './BeatGrid';
import { MixPane } from './MixPane';
import { confineTakeToBar, shiftTakeStart } from '../model/takeStart';
import { barPreview, MAX_BARS } from '../model/bars';
import { OfflineInstruments } from './OfflineInstruments';
import { voiceLanguage } from '../platform/voice';
import { decodeSong, songLink, songPayload } from '../model/songLink';
import { recordVideo, videoAudio, videoSupported } from './videoExport';
import type { VideoShape } from '../library/videoPlan';
import { MidiInput } from './MidiInput';
import { useProjectPlace } from './useProjectPlace';
import { useSpaceBar } from './useSpaceBar';
import { AppearanceSettings } from './AppearanceSettings';
import { loadTheme, saveTheme, type ThemeId } from './themes';
import { recordedMidiEvent, type MidiMessage, type RecordedMidiNote } from '../platform/midi';
import { clearAllSamples } from '../library/sampleStorage';
import { keepStorage } from '../platform/persist';
import { shareFile } from '../platform/shareFile';
import { decodeProjectFile, encodeProjectFile, placeSamples, PROJECT_FILE_EXTENSION, projectSampleIds } from '../model/projectFile';
import { clearAppData, loadPreferences, savePreferences, MIDI_INPUT_KEY, type VoiceLanguage } from './preferences';
import { HeaderMenu, HeaderTile } from './Popover';
import { loadExportDefaults, saveExportDefaults } from './exportDefaults';
import { Icon, type IconName } from './Icon';
import '@fontsource/exo-2/700.css';
import './styles.css';

/** What a made track is, on its badge. */
const GENERATED: Record<NonNullable<Channel['generatedMetadata']>['kind'], string> = {
  'chord-suggestions': 'Chords', 'bass-generation': 'Bass', 'drum-generation': 'Drums', 'harmony-generation': 'Harmony',
  'accompaniment-generation': 'Accompaniment', 'phrase-variation': 'Phrase',
};
const COLORS = Array.from({ length: 8 }, (_, index) => `var(--channel-${index + 1})`);
const SEEN_KEY = 'musicmaker.tutorialSeen';
const VIEW_KEY = 'musicmaker.view';
const BEAT_VIEW_KEY = 'musicmaker.beatView';
const GRID_LAYOUT_KEY = 'musicmaker.gridLayout';
const BARS_SHOWN_KEY = 'musicmaker.barsShown';
type OpenMenu = 'start' | 'file' | 'more' | 'settings' | 'help' | 'capture' | 'song';

const TABS: { id: View; icon: IconName; label: string }[] = [
  { id: 'beat', icon: 'beat', label: 'Beat' },
  { id: 'sound', icon: 'sound', label: 'Mix' },
  { id: 'library', icon: 'library', label: 'Library' },
  { id: 'song', icon: 'song', label: 'Song' },
];
/** Screens that fit one bar of steps: narrow, or a phone on its side. */
const ONE_BAR = '(max-width: 600px), (max-height: 480px)';
/** A file for the share menu, and what it was made from. */
interface MadeFile { kind: 'audio' | 'video'; file: File; project: Project; shape?: VideoShape }
const sendLabel = ({ file }: MadeFile) => `Send ${(file.size / 1e6).toFixed(file.size < 1e7 ? 1 : 0)} MB`;
const isView = (v: string | null): v is View => TABS.some((t) => t.id === v);

export function App() {
  const [project, setProject] = useState<Project>(loadProject);
  const [playStep, setPlayStep] = useState<number | null>(null);
  const [events, setEvents] = useState<ReadonlySet<string>>(new Set());
  const [tutorial, setTutorial] = useState<Tutorial | null>(null);
  const [base, setBase] = useState<Project>(project);
  const [theme, setTheme] = useState<ThemeId>(loadTheme);
  const [doneTutorials, setDoneTutorials] = useState<ReadonlySet<string>>(loadDone);
  const [prefs, setPrefs] = useState(loadPreferences);
  const updatePrefs = (patch: Partial<typeof prefs>) => setPrefs((p) => { const n = { ...p, ...patch }; savePreferences(n); return n; });
  const [nudge, setNudge] = useState<View | null>(null);
  const [midiOpen, setMidiOpen] = useState(false);
  /** The track whose ⋯ tools are open, and whether its Pattern tools show too. */
  const [openTrack, setOpenTrack] = useState<string>();
  const [patternTools, setPatternTools] = useState(false);
  /** Pattern tools › Tap: Hit toggles a step, Insert / Remove add or take away one. */
  const [tapMode, setTapMode] = useState<TapMode>('hit');
  const [pendingInsert, setPendingInsert] = useState<{ channelId: string; step: number }>();
  const showPatternTools = (shown: boolean) => {
    if (shown) emit('pattern-tools');
    setPatternTools(shown);
    setTapMode('hit');
    setPendingInsert(undefined);
  };
  const showTrackTools = (id: string | undefined) => { setOpenTrack(id); showPatternTools(false); };
  /** Row layout: every track's line scrolls together, so the bars stay lined up. */
  const syncRowScroll = (event: React.UIEvent<HTMLElement>) => {
    const source = event.target as HTMLElement;
    if (!source.classList?.contains('row-layout')) return;
    event.currentTarget.querySelectorAll<HTMLElement>('.grid.row-layout').forEach((grid) => {
      if (grid !== source && grid.scrollLeft !== source.scrollLeft) grid.scrollLeft = source.scrollLeft;
    });
  };
  const tapStep = (channelId: string, step: number, hit: () => void) => {
    const mode = openTrack === channelId ? tapMode : 'hit';
    if (mode === 'hit') { hit(); return; }
    setPendingInsert(undefined);
    if (mode === 'remove') { setProject(removeStep(project, channelId, step)); return; }
    if (insertLosesHit(project, channelId)) { setPendingInsert({ channelId, step }); return; }
    setProject(insertStep(project, channelId, step));
  };
  // Phones, also on their side, show one bar of every grid at a time, with a bar pager above the tracks.
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(ONE_BAR).matches === true);
  useEffect(() => {
    const query = window.matchMedia?.(ONE_BAR);
    if (!query) return;
    const update = () => setNarrow(query.matches);
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  const [viewBar, setViewBar] = useState(0);
  const [gridLayout, setGridLayout] = useState<GridLayout>(() => {
    try { return localStorage.getItem(GRID_LAYOUT_KEY) === 'row' ? 'row' : 'stack'; } catch { return 'stack'; }
  });
  const [barsChoice, setBarsChoice] = useState<BarsShown | undefined>(() => {
    try {
      const saved = localStorage.getItem(BARS_SHOWN_KEY);
      return saved === '1' ? 1 : saved === '2' ? 2 : saved === '4' ? 4 : saved === 'all' ? 'all' : undefined;
    } catch { return undefined; }
  });
  const pickGridLayout = (next: GridLayout) => {
    setGridLayout(next);
    try { localStorage.setItem(GRID_LAYOUT_KEY, next); } catch { /* storage unavailable */ }
  };
  const pickBarsShown = (next: BarsShown) => {
    setBarsChoice(next);
    try { localStorage.setItem(BARS_SHOWN_KEY, String(next)); } catch { /* storage unavailable */ }
  };
  // Stacked bars: every bar on wide screens, one at a time on phones, unless the choice says otherwise. Row shows them all in a line.
  const perPage = gridLayout === 'row' || project.loopBars < 2 ? project.loopBars
    : barsChoice === undefined ? (narrow ? 1 : Math.min(4, project.loopBars))
      : barsChoice === 'all' ? project.loopBars : Math.min(barsChoice, project.loopBars);
  const pageStart = Math.floor(Math.min(viewBar, project.loopBars - 1) / perPage) * perPage;
  const shownBars = perPage < project.loopBars ? Array.from({ length: perPage }, (_, index) => pageStart + index) : undefined;
  const shownBar = shownBars?.[0];
  const [beatView, setBeatView] = useState<BeatView>(() => {
    try { return localStorage.getItem(BEAT_VIEW_KEY) === 'bars' ? 'bars' : 'tracks'; } catch { return 'tracks'; }
  });
  const pickBeatView = (next: BeatView) => {
    setBeatView(next);
    try { localStorage.setItem(BEAT_VIEW_KEY, next); } catch { /* storage unavailable */ }
  };
  const [view, setView] = useState<View>(() => {
    const saved = localStorage.getItem(VIEW_KEY);
    return isView(saved) ? saved : 'beat';
  });
  // Sound and Song tabs unlock after the first play (or immediately for returning users / "Show all").
  // A first visit begins with the ways to start, unless it came for a song.
  const [openMenu, setOpenMenu] = useState<OpenMenu | null>(() => !localStorage.getItem(SEEN_KEY) && !songPayload(window.location.hash) ? 'start' : null);
  const closeSong = () => setOpenMenu(localStorage.getItem(SEEN_KEY) ? null : 'start');
  useEffect(() => openMenu === 'start' ? () => localStorage.setItem(SEEN_KEY, '1') : undefined, [openMenu]);
  const [capturePart, setCapturePart] = useState<CapturePart>('auto');
  const openCapture = (part: CapturePart = 'auto') => { setMessage(''); setCapturePart(part); setOpenMenu('capture'); };
  const closeMenu = useCallback(() => setOpenMenu(null), []);
  // An earlier message goes when a tile opens: it would lie on its buttons.
  const toggleMenu = (m: OpenMenu) => { if (openMenu !== m) setMessage(''); setOpenMenu((cur) => (cur === m ? null : m)); };
  /** The track open in the Notes screen, and its open panel. */
  const [songEditing, setSongEditing] = useState(false);
  const [songSheet, setSongSheet] = useState<SongSheetId>();
  const [notesOpen, setNotesOpen] = useState<{ channelId: string; panel?: NotesPanel }>();
  /** Tracks with notes that show their step grid instead of the note sketch. */
  const [stepChannels, setStepChannels] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState('');
  const [toastUndo, setToastUndo] = useState(false);
  const [toastBand, setToastBand] = useState(false);
  const [toastSend, setToastSend] = useState<MadeFile>();
  const toastTimerRef = useRef<number | undefined>(undefined);
  const [sampleData, setSampleData] = useState<Map<string, SampleData>>(() => new Map());
  const [samplesLoaded, setSamplesLoaded] = useState(false);
  const [drumKitId, setDrumKitId] = useState('');
  const [midiRecording, setMidiRecording] = useState(false);
  const [midiTargetChannelId, setMidiTargetChannelId] = useState(project.channels[0]?.id ?? '');
  const [exportSampleRate, setExportSampleRate] = useState(() => loadExportDefaults().sampleRate);
  const [exportBitDepth, setExportBitDepth] = useState<16 | 24>(() => loadExportDefaults().bitDepth);
  const [normalizeExport, setNormalizeExport] = useState(() => loadExportDefaults().normalize);
  const [exporting, setExporting] = useState(false);
  const [tracksProgress, setTracksProgress] = useState('');
  const recognitionPlaybackRef = useRef(false);
  const recognitionPlaybackTimerRef = useRef<number | undefined>(undefined);
  const midiRecordingRef = useRef(false);
  /** Set while Record starts the music, and as long as the music plays only for it. */
  const midiStartingRef = useRef(false);
  const midiPlaysRef = useRef(false);
  const midiTargetChannelRef = useRef(midiTargetChannelId);
  const midiActiveNotesRef = useRef(new Map<string, RecordedMidiNote>());

  const projectRef = useRef(project);
  projectRef.current = project;
  const sampleDataRef = useRef(sampleData);
  sampleDataRef.current = sampleData;
  const engineRef = useRef<Engine | undefined>(undefined);
  /** A temporary project being auditioned (Song › Chords by ear); playback uses it instead of the project. */
  const auditionRef = useRef<Project | undefined>(undefined);
  engineRef.current ??= new Engine(() => auditionRef.current ?? projectRef.current, setPlayStep, (id) => sampleDataRef.current.get(id), instrumentStore);
  const engine = engineRef.current;
  midiTargetChannelRef.current = midiTargetChannelId;

  const emit = (e: string) => setEvents((s) => new Set(s).add(e));
  const startTutorial = (t: Tutorial) => {
    setBase(projectRef.current);
    setEvents(new Set());
    setTutorial(t);
    setOpenMenu(null);
    localStorage.setItem(SEEN_KEY, '1');
  };

  useEffect(() => { saveProject(project); }, [project]);

  // Named projects: the working project autosaves; Save stores it under its name in the library.
  const place = useProjectPlace(project);
  const { id: projectId, dirty } = place;
  const [savedProjects, setSavedProjects] = useState<SavedProjectEntry[]>([]);
  const refreshProjects = () => { void listProjects(browserProjectLibrary).then(setSavedProjects, () => setSavedProjects([])); };
  useEffect(() => {
    refreshProjects();
    if (projectId) void openNamedProject(browserProjectLibrary, projectId).then((saved) => place.holds(projectId, saved?.json), () => undefined);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const confirmLeave = () => !dirty || !project.channels.some(isWritten) || window.confirm('Leave this project? Unsaved changes are lost.');
  const saveNamed = async (asNew: boolean) => {
    try {
      const target = asNew ? { ...project, name: copyName(project.name, savedProjects.map((entry) => entry.name)) } : project;
      const { id, json } = await saveNamedProject(browserProjectLibrary, target, asNew ? undefined : projectId);
      if (asNew) { beginProject(id); setProject(target); } else place.saved(id);
      place.holds(id, json);
      refreshProjects();
      emit('save');
      keepStorage();
      flash(`${target.name.trim() || 'Untitled'} saved ✓`);
    } catch {
      flash('Could not save · storage full?');
    }
  };
  /** Another project comes on screen; what was there stays a step for Undo. */
  const beginProject = (savedId?: string) => {
    window.clearTimeout(historyTimerRef.current);
    history.commit(projectRef.current);
    place.begin(savedId);
  };
  /** Show an opened project; the user's own recorded sounds stay available in every project. */
  const showOpened = (project: Project, savedId?: string) => {
    beginProject(savedId);
    engine.stop();
    auditionRef.current = undefined;
    const own = projectRef.current.customSounds.filter((sound) => sound.assetSource === 'user-sample'
      && !project.customSounds.some((item) => item.id === sound.id));
    const opened = own.length ? { ...project, customSounds: [...project.customSounds, ...own] } : project;
    setProject(opened);
    closeMenu();
    flash(`${project.name} opened`);
    return opened;
  };
  const saveToFile = async () => {
    const ids = projectSampleIds(project);
    const samples = (await Promise.all(ids.map((id) => sampleDataRef.current.get(id) ?? getSample(id).catch(() => undefined))))
      .filter((sample) => sample !== undefined);
    const file = encodeProjectFile(project, samples);
    download(file, `${fileBase()}.${PROJECT_FILE_EXTENSION}`);
    emit('save-file');
    const missing = ids.length - samples.length;
    flash(missing ? `Project file saved · ${missing} recording${missing > 1 ? 's' : ''} missing` : `Project file saved · ${(file.size / 1e6).toFixed(1)} MB`);
  };
  const openFile = async (file: File) => {
    if (!confirmLeave()) return;
    const decoded = await decodeProjectFile(await file.arrayBuffer());
    if (!decoded) { flash('Not a readable HeadJams file'); return; }
    try {
      const { project: opened, samples } = await placeSamples(decoded, getSample);
      for (const sample of samples) await saveSample(sample);
      const loaded = new Map(sampleDataRef.current);
      for (const sample of samples) loaded.set(sample.id, sample);
      sampleDataRef.current = loaded;
      setSampleData(loaded);
      showOpened(opened);
      keepStorage();
    } catch {
      flash('Could not open · storage full?');
    }
  };
  const openSaved = async (id: string) => {
    if (id === projectId && !dirty) return;
    if (!confirmLeave()) return;
    const saved = await openNamedProject(browserProjectLibrary, id).catch(() => undefined);
    if (!saved) { flash('Could not open project'); refreshProjects(); return; }
    const opened = showOpened(saved.project, id);
    place.holds(id, opened === saved.project ? saved.json : projectJson(opened));
  };
  const newProject = () => {
    if (!confirmLeave()) return;
    engine.stop();
    auditionRef.current = undefined;
    const fresh = createProject('Untitled');
    beginProject();
    setProject({ ...fresh, customSounds: projectRef.current.customSounds.filter((sound) => sound.assetSource === 'user-sample') });
    closeMenu();
  };
  const removeSaved = async (entry: SavedProjectEntry) => {
    if (!window.confirm(`Delete ${entry.name}?`)) return;
    await deleteNamedProject(browserProjectLibrary, entry.id).catch(() => undefined);
    place.forget(entry.id);
    refreshProjects();
  };

  // Song links: a project in the URL fragment opens as a song to hear, then open to remix.
  const [incoming, setIncoming] = useState<Project>();
  const [incomingPlaying, setIncomingPlaying] = useState(false);
  const [shareUrl, setShareUrl] = useState('');
  const [videoShape, setVideoShape] = useState<VideoShape>('vertical');
  const [videoProgress, setVideoProgress] = useState('');
  // Made and waiting for a tap to be sent, as long as it is still what the project sounds like.
  const [madeFiles, setMadeFiles] = useState<{ audio?: MadeFile; video?: MadeFile }>({});
  const audioToSend = madeFiles.audio?.project === project ? madeFiles.audio : undefined;
  const videoToSend = madeFiles.video?.project === project && madeFiles.video.shape === videoShape ? madeFiles.video : undefined;
  const [sharingAudio, setSharingAudio] = useState(false);
  useEffect(() => { if (playStep === null) setIncomingPlaying(false); }, [playStep]);
  useEffect(() => {
    const read = () => {
      const payload = songPayload(window.location.hash);
      if (!payload) return;
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      void decodeSong(payload).then((song) => {
        if (song) { setIncoming(song); setOpenMenu('song'); } else { flash('Song link not readable'); closeSong(); }
      });
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const projectFileRef = useRef<HTMLInputElement>(null);
  const historyRef = useRef<UndoHistory<Project> | undefined>(undefined);
  historyRef.current ??= new UndoHistory(project);
  const history = historyRef.current;
  const historyTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    // Coalesce rapid edits (slider drags, typing) into one undo step.
    window.clearTimeout(historyTimerRef.current);
    historyTimerRef.current = window.setTimeout(() => history.commit(projectRef.current), 400);
    return () => window.clearTimeout(historyTimerRef.current);
  }, [project, history]);
  /** Undo and redo can also lead into the project that was open before. */
  const bringBack = useRef<(project: Project) => void>(() => undefined);
  bringBack.current = (before) => {
    if (place.returnTo(before)) { engine.stop(); auditionRef.current = undefined; flash(`${before.name.trim() || 'Untitled'} opened`); }
    setProject(before);
  };
  const undo = useCallback(() => {
    window.clearTimeout(historyTimerRef.current);
    const previous = history.undo(projectRef.current);
    if (previous) { engineRef.current?.stopLiveNotes(); setMessage(''); bringBack.current(previous); }
  }, [history]);
  const redo = useCallback(() => {
    window.clearTimeout(historyTimerRef.current);
    const next = history.redo(projectRef.current);
    if (next) bringBack.current(next);
  }, [history]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) { event.preventDefault(); undo(); }
      else if ((key === 'z' && event.shiftKey) || key === 'y') { event.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);
  useEffect(() => {
    saveTheme(theme);
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => { localStorage.setItem(VIEW_KEY, view); }, [view]);
  useEffect(() => {
    if (!project.channels.some((channel) => channel.id === midiTargetChannelId)) {
      setMidiTargetChannelId(project.channels[0]?.id ?? '');
    }
  }, [project.channels, midiTargetChannelId]);
  useEffect(() => {
    // Load the project's saved recordings, also after another project is opened; new ones are added when they are saved.
    let active = true;
    const missing = projectSampleIds(project).filter((id) => !sampleDataRef.current.has(id));
    void Promise.all(missing.map((id) => getSample(id).catch(() => undefined))).then((samples) => {
      if (!active) return;
      const found = samples.filter((sample) => sample !== undefined);
      if (found.length) setSampleData((current) => new Map([...found.map((sample) => [sample.id, sample] as const), ...current]));
      setSamplesLoaded(true);
    });
    return () => { active = false; };
  }, [project.customSounds, project.personalInstruments]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    return () => engine.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sounds = useMemo(() => allSounds(project), [project]);
  const [instrumentVersion, setInstrumentVersion] = useState(0);
  useEffect(() => instrumentStore.subscribe(() => setInstrumentVersion((version) => version + 1)), []);
  // Say once when an instrument the project uses can't load (missing or corrupt files); it plays its synth sound instead.
  const reportedInstrumentsRef = useRef(new Set<string>());
  useEffect(() => {
    for (const channel of project.channels) {
      const sound = findSound(project, channel.soundId);
      const id = sound?.instrumentId;
      if (!sound || !id || instrumentStore.status(id)?.state !== 'error' || reportedInstrumentsRef.current.has(id)) continue;
      reportedInstrumentsRef.current.add(id);
      flash(`${sound.name} unavailable · playing a synth sound`);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instrumentVersion, project.channels]);
  // Personal instruments are built from saved samples and registered with the sampler (expansion.md E6).
  useEffect(() => {
    if (!samplesLoaded) return;
    for (const instrument of project.personalInstruments ?? []) {
      instrumentStore.register(personalManifest(instrument), personalAudio(instrument, sampleData));
    }
  }, [project.personalInstruments, sampleData, samplesLoaded]);
  useEffect(() => {
    // Load sampled instruments the project uses in the background, so Play starts without waiting.
    const timer = window.setTimeout(() => void instrumentStore.prepare(instrumentNeeds(project)), 250);
    return () => window.clearTimeout(timer);
  }, [project]);
  const unavailableSoundIds = useMemo(() => new Set([
    ...(samplesLoaded
      ? sounds.filter((sound) => sound.sampleId && !sampleData.has(sound.sampleId)).map((sound) => sound.id)
      : []),
    ...sounds.filter((sound) => sound.instrumentId && instrumentStore.status(sound.instrumentId)?.state === 'error')
      .map((sound) => sound.id),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ]), [sounds, sampleData, samplesLoaded, instrumentVersion]);
  const loadingSoundIds = useMemo(() => new Set([
    ...(samplesLoaded ? [] : sounds.filter((sound) => sound.sampleId).map((sound) => sound.id)),
    ...sounds.filter((sound) => sound.instrumentId && instrumentStore.status(sound.instrumentId)?.state === 'loading')
      .map((sound) => sound.id),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ]), [sounds, samplesLoaded, instrumentVersion]);

  const togglePlay = async () => {
    if (engine.playing) { engine.stop(); auditionRef.current = undefined; }
    else {
      auditionRef.current = undefined;
      await engine.start();
      emit('play');
      if (engine.audioState !== 'running' && !await engine.resumeAudio()) flash('Audio blocked by the browser · tap Play again');
    }
  };
  // While capturing, the loop belongs to the recording.
  useSpaceBar(() => void togglePlay(), openMenu !== 'capture');
  /** Song › Play from: start at a bar, or jump there while the song is playing. */
  const playFrom = async (bar: number) => {
    const step = bar * projectRef.current.noteLength;
    if (engine.playing && !auditionRef.current) { engine.seek(step); return; }
    engine.stop();
    auditionRef.current = undefined;
    await engine.start(step);
    emit('play');
    if (engine.audioState !== 'running' && !await engine.resumeAudio()) flash('Audio blocked by the browser · tap Play again');
  };
  const audition = async (preview?: Project, from = 0) => {
    engine.stop();
    engine.cutVoices();
    auditionRef.current = preview;
    if (preview) await engine.start(from);
  };

  const recordMidiNote = (voiceId: string, note: RecordedMidiNote, endedAt: number) => {
    const current = projectRef.current;
    const channelId = midiTargetChannelRef.current;
    if (!current.channels.some((channel) => channel.id === channelId)) return;
    const recorded = recordedMidiEvent(note, endedAt, current.noteLength, totalSteps(current));
    if (!recorded) return;
    setProject((projectValue) => addNote(projectValue, channelId, {
      ...recorded,
      id: `midi-${voiceId}-${Date.now().toString(36)}`,
    }));
    emit('midi-note-recorded');
  };

  const finishMidiRecording = () => {
    midiRecordingRef.current = false;
    const endedAt = performance.now();
    for (const [voiceId, note] of midiActiveNotesRef.current) recordMidiNote(voiceId, note, endedAt);
    midiActiveNotesRef.current.clear();
    setMidiRecording(false);
    if (!midiPlaysRef.current) return;
    midiPlaysRef.current = false;
    engine.setMetronome(false);
    if (!auditionRef.current) engine.stop();
  };
  // Recording ends with the music: without it there is no beat to put the notes on.
  useEffect(() => {
    if (playStep === null && midiRecordingRef.current && !midiStartingRef.current && !engine.playing) finishMidiRecording();
  }, [playStep]); // eslint-disable-line react-hooks/exhaustive-deps

  const onMidiRecordingChange = (recording: boolean) => {
    if (recording) {
      midiRecordingRef.current = true;
      setMidiRecording(true);
      if (engine.playing && !auditionRef.current) return;
      // Nothing to play along with: the loop starts, with the metronome.
      engine.stop();
      auditionRef.current = undefined;
      engine.setMetronome(true);
      midiPlaysRef.current = true;
      midiStartingRef.current = true;
      void engine.start().catch(() => undefined).then(() => {
        midiStartingRef.current = false;
        if (midiRecordingRef.current && !engine.playing) finishMidiRecording();
      });
    } else {
      finishMidiRecording();
    }
  };

  const onMidiMessage = (message: MidiMessage, timestamp: number) => {
    if (message.type === 'all-notes-off') {
      engine.stopLiveNotes();
      for (const [voiceId, note] of midiActiveNotesRef.current) recordMidiNote(voiceId, note, timestamp);
      midiActiveNotesRef.current.clear();
      return;
    }
    const voiceId = `${message.channel}-${message.pitch}`;
    if (message.type === 'note-off') {
      engine.stopLiveNote(voiceId);
      const note = midiActiveNotesRef.current.get(voiceId);
      if (note && midiRecordingRef.current) recordMidiNote(voiceId, note, timestamp);
      midiActiveNotesRef.current.delete(voiceId);
      return;
    }
    const current = projectRef.current;
    const channel = current.channels.find((item) => item.id === midiTargetChannelRef.current);
    // Where it was played, on the step that was heard at that moment.
    const heard = engine.stepHeardAt(timestamp) ?? 0;
    const step = nearestPatternStep(current, heard);
    if (channel?.lanes) {
      const lane = laneForKey(current, channel.lanes, message.pitch);
      const drum = lane && findSound(current, lane.soundId);
      if (drum) void engine.startLiveHit(drum, channel.volume * message.velocity, channel.pan);
      if (!lane || !midiRecordingRef.current) return;
      setProject((project) => {
        const now = project.channels.find((item) => item.id === channel.id)?.lanes?.find((item) => item.id === lane.id);
        return !now || now.steps[step] ? project : toggleLaneStep(project, channel.id, lane.id, step);
      });
      emit('midi-note-recorded');
      return;
    }
    const sound = channel ? findSound(current, channel.soundId) : undefined;
    if (sound && channel) void engine.startLiveNote(voiceId, sound, message.pitch, message.velocity, channel.volume, channel.pan);
    if (midiRecordingRef.current) {
      midiActiveNotesRef.current.set(voiceId, { pitch: message.pitch, velocity: message.velocity, startedAt: timestamp, step, bpm: bpmAtStep(current, heard) });
    }
  };

  const applySelectedDrumKit = () => {
    const kit = findDrumKit(drumKitId);
    if (!kit) return;
    let result = applyDrumKit(project, kit);
    if (result.status === 'confirmation-required') {
      if (!window.confirm(`Applying ${kit.name} will replace assigned drum sounds. Keep all patterns and apply the kit?`)) return;
      result = applyDrumKit(project, kit, true);
    }
    if (result.status === 'capacity-exceeded') {
      flash('There is not enough channel space to apply this kit. Remove a channel and try again.');
      return;
    }
    setProject(result.project);
    emit('kit-applied');
    flash(`${kit.name} applied · patterns preserved ✓`, true);
  };

  /** Render the project to a sound file in a worker with the sampled instruments it uses. */
  const renderFile = async (target: Project, options: ExportOptions) => {
    const samples = [...sampleData.values()].map((sample) => ({
      id: sample.id,
      samples: sample.samples.slice(),
      sampleRate: sample.sampleRate,
    }));
    const needs = instrumentNeeds(target);
    await instrumentStore.prepare(needs);
    const instruments = instrumentStore.exportAudio(needs.keys());
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const worker = new Worker(new URL('../audio/exportWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<ArrayBuffer>) => {
        worker.terminate();
        resolve(event.data);
      };
      worker.onerror = (event) => {
        worker.terminate();
        reject(event.error ?? new Error(event.message));
      };
      worker.postMessage({ project: target, samples, ...options, instruments },
        [...samples.map((sample) => sample.samples.buffer), ...instruments.regions.map((region) => region.data.buffer)]);
    });
  };

  const download = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const fileBase = () => project.name.replace(/[^\w-]+/g, '_') || 'loop';

  const exportWav = async () => {
    if (exporting) return;
    setExporting(true);
    flash('Preparing WAV export…');
    try {
      const wav = await renderFile(project, { sampleRate: exportSampleRate, format: { type: 'wav', bitDepth: exportBitDepth }, normalize: normalizeExport });
      download(new Blob([wav], { type: 'audio/wav' }), `${fileBase()}.wav`);
      emit('export');
      flash('WAV exported ✓');
    } catch {
      flash('WAV export failed. Check project size and browser memory, then try again.');
    } finally {
      setExporting(false);
    }
  };

  /** Every track as its own WAV in one ZIP; together they are the mix, so none is normalised. */
  const exportTracks = async () => {
    const tracks = heardTracks(project);
    if (tracksProgress || exporting) return;
    if (!tracks.length) { flash('No tracks to export'); return; }
    try {
      const files: { name: string; data: Uint8Array }[] = [];
      for (const [index, track] of tracks.entries()) {
        setTracksProgress(`Track ${index + 1}/${tracks.length}`);
        const wav = await renderFile(trackAlone(project, track.id), { sampleRate: exportSampleRate, format: { type: 'wav', bitDepth: exportBitDepth }, normalize: false });
        files.push({ name: trackFileName(index, track.name), data: new Uint8Array(wav) });
      }
      download(new Blob(zipParts(files) as BlobPart[], { type: 'application/zip' }), `${fileBase()}_tracks.zip`);
      flash('Tracks exported ✓');
    } catch {
      flash('Track export failed');
    } finally {
      setTracksProgress('');
    }
  };

  const exportMidi = () => {
    const song = midiSong(project);
    if (!song.tracks.length) { flash('No tracks to export'); return; }
    download(new Blob([encodeMidi(song) as BlobPart], { type: 'audio/midi' }), `${fileBase()}.mid`);
    flash('MIDI exported ✓');
  };

  /** Send a file through the phone's share menu, or save it where there is none. It may have to wait for a tap. */
  const sendFile = async (sending: MadeFile, tapped = false) => {
    const { kind, file } = sending;
    const label = kind === 'audio' ? 'MP3' : 'Video';
    const outcome = await shareFile(file);
    const waits = outcome === 'cancelled' || (outcome === 'needs-tap' && !tapped);
    setMadeFiles((files) => ({ ...files, [kind]: waits ? sending : undefined }));
    if (outcome === 'shared') flash(`${label} sent ✓`);
    else if (outcome === 'needs-tap' && waits) flash(`${label} ready`, false, false, sending);
    else if (!waits) { download(file, file.name); flash(`${label} saved ✓`); }
  };
  const shareAudio = async () => {
    if (audioToSend) { await sendFile(audioToSend, true); return; }
    if (sharingAudio) return;
    setSharingAudio(true);
    try {
      const mp3 = await renderFile(project, { sampleRate: 44100, format: { type: 'mp3' }, normalize: true });
      const file = new File([mp3], `${fileBase()}.mp3`, { type: 'audio/mpeg' });
      await sendFile({ kind: 'audio', file, project });
    } catch {
      flash('MP3 failed');
    } finally {
      setSharingAudio(false);
    }
  };

  const exportVideo = async () => {
    if (videoToSend) { await sendFile(videoToSend, true); return; }
    if (videoProgress) return;
    const audio = videoAudio();
    setVideoProgress('0 s');
    try {
      if (engine.playing) { engine.stop(); auditionRef.current = undefined; }
      const songWav = await renderFile(project, { sampleRate: 48000, format: { type: 'wav', bitDepth: 16 }, normalize: true });
      const withOriginal = project.channels.find((channel) => channel.original);
      const sampleId = withOriginal && project.customSounds.find((sound) => sound.id === withOriginal.original!.soundId)?.sampleId;
      const data = sampleId ? sampleDataRef.current.get(sampleId) : undefined;
      const { blob, extension } = await recordVideo({
        project, shape: videoShape, audio, songWav,
        ...(data ? { original: { samples: data.originalSamples ?? data.samples, sampleRate: data.sampleRate } } : {}),
        onProgress: (seconds, total) => setVideoProgress(`${Math.floor(seconds)}/${Math.ceil(total)} s`),
      });
      const file = new File([blob], `${fileBase()}.${extension}`, { type: blob.type });
      await sendFile({ kind: 'video', file, project, shape: videoShape });
    } catch {
      flash('Video export failed');
    } finally {
      void audio.close().catch(() => undefined);
      setVideoProgress('');
    }
  };

  /** Show a short status message; `undoable` adds an Undo action for big one-shot changes. */
  const recordingOffsetFor = (recorderStartMs: number, inputLatencySec: number) => {
    const beatZeroAudibleMs = engine.playbackBeatZeroMs;
    if (beatZeroAudibleMs === undefined) return undefined;
    // The loop that is playing: the whole project, or one bar on its own while capturing over a bar.
    const p = auditionRef.current ?? projectRef.current;
    return recordingOffsetSeconds({
      beatZeroAudibleMs, recorderStartMs, inputLatencySec, userOffsetMs: prefs.recordingOffsetMs,
      loopSeconds: hasTempoMap(p) ? songSeconds(p) : (arrangementLength(p) || totalSteps(p)) * stepDuration(p.bpm, p.noteLength),
    });
  };
  const captureEngineRef = useRef(false);
  const startCaptureSession = async (metronome: boolean, bar?: number, playAlong = true) => {
    engine.setMetronome(metronome);
    const loop = bar !== undefined ? barPreview(projectRef.current, bar) : undefined;
    if (!playAlong) {
      // Only the metronome: the loop keeps time silently, so the take still lines up with the grid.
      engine.stop();
      const base = loop ?? projectRef.current;
      auditionRef.current = { ...base, arrangement: [], channels: [] };
      await engine.start();
      captureEngineRef.current = true;
    } else if (loop) {
      engine.stop();
      auditionRef.current = loop;
      await engine.start();
      captureEngineRef.current = true;
    } else if (!engine.playing) { await engine.start(); captureEngineRef.current = true; }
    try {
      return await startCapture(recordingOffsetFor);
    } catch (reason) {
      stopCaptureSession();
      throw reason;
    }
  };
  const stopCaptureSession = () => {
    engine.setMetronome(false);
    if (captureEngineRef.current) { engine.stop(); auditionRef.current = undefined; }
    captureEngineRef.current = false;
  };
  /** The project with a hum's own notes as an instrument that can play before anything is saved. */
  const hummedVoice = (capture: CaptureResult, result: RecognitionResult) => {
    const notes = voiceNotes(capture, result);
    const { project: next, sound } = addPersonalInstrument(projectRef.current, 'My voice', notes.map((note, index) => ({ sampleId: `voice-${index}`, rootMidi: note.rootMidi })));
    const instrument = next.personalInstruments?.at(-1);
    if (!sound || !instrument) return undefined;
    instrumentStore.register(personalManifest(instrument), personalAudio(instrument,
      new Map(notes.map((note, index) => [`voice-${index}`, { samples: note.samples, sampleRate: note.sampleRate }]))));
    return { project: next, soundId: sound.id };
  };

  const addCapture = async (capture: CaptureResult, choice: CaptureChoice, result: RecognitionResult | undefined) => {
    const label = captureLabel(projectRef.current, choice.kind);
    const asSample = (samples: Float32Array, sampleRate = capture.sampleRate): SampleData => ({
      id: globalThis.crypto?.randomUUID?.() ?? `sample-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
      samples, originalSamples: samples, sampleRate, recordedAt: Date.now(), source: 'mic', metadataVersion: 2,
    });
    const recording: SampleData = {
      ...asSample(capture.samples),
      ...(capture.recordingOffsetSeconds === undefined ? {} : { recordingOffsetSeconds: capture.recordingOffsetSeconds }),
    };
    const voice = result && choice.soundId === MY_VOICE
      ? voiceNotes(capture, result).map((note) => ({ sample: asSample(note.samples, note.sampleRate), rootMidi: note.rootMidi })) : [];
    // Keep the recording before anything else, so the idea is never lost.
    const kept = [recording, ...voice.map((note) => note.sample)];
    for (const sample of kept) await saveSample(sample);
    keepStorage();
    const samples = new Map(sampleDataRef.current);
    for (const sample of kept) samples.set(sample.id, sample);
    sampleDataRef.current = samples;
    setSampleData(samples);
    const saved = addSampleSound(projectRef.current, label, recording.id, ['idea']);
    const take = result && captureTake(saved, recording.id, result, recording.recordingOffsetSeconds ?? 0, choice);
    if (!take) {
      setProject(saved);
      closeMenu();
      flash(`${label} saved`, true);
      return;
    }
    const own = voice.length ? addPersonalInstrument(saved, `${label} voice`, voice.map((note) => ({ sampleId: note.sample.id, rootMidi: note.rootMidi }))) : undefined;
    const placed = placeTake(own?.project ?? saved, take, own?.sound ? { ...choice, soundId: own.sound.id } : choice);
    if (!placed) {
      setProject(saved);
      closeMenu();
      flash(`${label} saved · no room for another track`, true);
      return;
    }
    setProject(dropStarter(saved, placed));
    emit('capture');
    closeMenu();
    // A new tune can have a band under it next, unless there is one.
    const band = bandOf(placed);
    const tune = placed.channels.length > saved.channels.length && Boolean(placed.channels.at(-1)?.notes.length);
    flash(takeBars(saved, take) > MAX_BARS ? `${label} added · first ${MAX_BARS} bars` : `${label} added`, true, tune && !band.style && band.parts.length > 0);
  };
  const flash = (m: string, undoable = false, band = false, sending?: MadeFile) => {
    window.clearTimeout(toastTimerRef.current);
    setMessage(m);
    setToastUndo(undoable);
    setToastBand(band);
    setToastSend(sending);
    toastTimerRef.current = window.setTimeout(() => setMessage(''), band || sending ? 8000 : undoable ? 5000 : 2500);
  };
  const preview = (d: SoundDef | undefined, vol?: number) => { if (d) { void engine.preview(d, vol); emit('preview'); } };

  const loadTemplate = (id: string) => {
    const t = TEMPLATES.find((x) => x.id === id);
    if (!t) return;
    if (project.channels.some(isWritten) && !window.confirm('Replace this project with the template?')) return;
    engine.stop();
    beginProject();
    setProject({ ...t.make(), customSounds: project.customSounds });
    emit('template');
    flash(`${t.label} loaded`, true);
  };

  const goTab = (v: View) => {
    if (v !== 'beat' && prefs.hints && !tutorial && !localStorage.getItem(`musicmaker.nudge.${v}`)) {
      localStorage.setItem(`musicmaker.nudge.${v}`, '1');
      setNudge(v);
    }
    setView(v);
  };
  const onTutorialStep = (step: TutorialStep) => {
    if (step.view) goTab(step.view);
    if (step.menu) setOpenMenu(step.menu);
    const first = projectRef.current.channels[0];
    const withSteps = projectRef.current.channels.find((channel) => !channel.notes.length && !channel.chordEvents?.length) ?? first;
    const strums = step.pianoRoll === 'strums';
    const rollTrack = projectRef.current.channels.find((channel) => isChordTrack(channel) === strums) ?? first;
    if (step.pianoRoll && rollTrack) openNotes(rollTrack, strums ? 'chords' : step.pianoRoll === true ? undefined : step.pianoRoll as NotesPanel);
    else if (step.view || step.menu) setNotesOpen(undefined);
    if (step.view === 'song') {
      setSongEditing(step.song === 'edit');
      setSongSheet(step.song === 'edit' ? undefined : step.song);
    }
    if (step.trackTools === 'pattern') {
      if (!openTrack) setOpenTrack(withSteps?.id);
      setPatternTools(true);
    } else if (step.trackTools) showTrackTools((step.trackTools === 'last' ? projectRef.current.channels.at(-1) : withSteps)?.id);
  };
  const visibleTabs = TABS;
  /** An open tile takes the whole screen on phones; wide screens keep the work visible beside it. */
  const covered = openMenu && openMenu !== 'more' ? ' covered' : '';
  const onTabKey = (e: React.KeyboardEvent) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir) return;
    const i = visibleTabs.findIndex((t) => t.id === view);
    const next = visibleTabs[(i + dir + visibleTabs.length) % visibleTabs.length];
    goTab(next.id);
    requestAnimationFrame(() => document.getElementById(`tab-${next.id}`)?.focus());
  };
  const pickTrackView = (id: string, next: 'steps' | 'notes') => {
    setStepChannels((set) => { const copy = new Set(set); if (next === 'steps') copy.add(id); else copy.delete(id); return copy; });
    showTrackTools(undefined);
  };
  const isChordTrack = (channel: Channel) => findSound(projectRef.current, channel.soundId)?.playbackMode === 'chord';
  const openNotes = (channel: Channel, panel?: NotesPanel) => {
    showTrackTools(undefined);
    setNotesOpen({ channelId: channel.id, panel: panel ?? (isChordTrack(channel) ? 'chords' : undefined) });
  };
  const notesChannel = project.channels.find((channel) => channel.id === notesOpen?.channelId);
  /** What stands behind the Notes screen can't be reached by keyboard or screen reader. */
  const behind = notesChannel ? { inert: true } : {};
  const trackPicker = (channel: Channel) => (
    <SoundPicker sounds={sounds} soundId={channel.soundId} trackName={channel.name} unavailableSoundIds={unavailableSoundIds}
      loadingSoundIds={loadingSoundIds} onPreview={(sound) => preview(sound, channel.volume)}
      onSelect={(sound) => useSound(channel.id, sound, channel.volume)} />
  );
  /** Give a track another sound; its name follows only while it is the old sound's name. */
  const useSound = (channelId: string, sound: SoundDef, volume?: number) => {
    const channel = project.channels.find((item) => item.id === channelId);
    const named = channel && channel.name !== findSound(project, channel.soundId)?.name;
    setProject(updateChannel(project, channelId, { soundId: sound.id, ...(named ? {} : { name: sound.name }) }));
    preview(sound, volume);
    emit('sound-change');
  };

  return (
    <main className="app" data-theme={theme} data-reduce-motion={prefs.reduceMotion || undefined} data-large-icons={prefs.largeIcons || undefined}
      data-tutorial={tutorial ? true : undefined}>
      <header className="bar" {...behind}>
        <h1 className="app-brand"><img className="app-logo" src={`${import.meta.env.BASE_URL}icon-v3.png`} alt="" /><Wordmark className="app-wordmark" /></h1>
        <button id="undo-btn" className="secondary icon-btn" aria-label="Undo" title="Undo" disabled={!history.canUndo(project)} onClick={undo}><Icon name="undo" /></button>
        <button className="secondary icon-btn" aria-haspopup="true" aria-expanded={openMenu === 'file'} aria-label="File menu" title="File" onClick={() => toggleMenu('file')}><Icon name="file" /></button>
        <div className="header-more">
          <button className="secondary icon-btn" aria-haspopup="true" aria-expanded={openMenu === 'more'} aria-label="More" title="More" onClick={() => toggleMenu('more')}><Icon name="more" /></button>
          {openMenu === 'more' && (
            <HeaderMenu label="More" onClose={closeMenu}>
              <button id="redo-btn" className="secondary" disabled={!history.canRedo(project)} onClick={redo}><Icon name="redo" className="inline-icon" /> Redo</button>
              <button id="settings-btn" className="secondary" onClick={() => setOpenMenu('settings')}><Icon name="settings" className="inline-icon" /> Settings</button>
              <button id="help-btn" className="secondary" onClick={() => setOpenMenu('help')}><Icon name="help" className="inline-icon" /> Help</button>
            </HeaderMenu>
          )}
        </div>
        <button id="play-btn" className="play" onClick={togglePlay} aria-label={playStep === null ? 'Play' : 'Stop'}>
          <Icon name={playStep === null ? 'play' : 'stop'} className="inline-icon" /> {playStep === null ? 'Play' : 'Stop'}
        </button>
      </header>
            {openMenu === 'file' && (
              <HeaderTile label="File" onClose={closeMenu}>
                <label>Project name
                  <input id="project-name" value={project.name} maxLength={60} onChange={(event) => setProject({ ...project, name: event.target.value })} />
                </label>
                <div className="row save-row">
                  <button id="save-btn" disabled={!dirty} onClick={() => void saveNamed(false)}>{dirty ? 'Save' : 'Saved'}</button>
                  <button id="save-as-btn" className="secondary" disabled={!projectId} onClick={() => void saveNamed(true)}>Save as new</button>
                </div>
                <h3>Projects</h3>
                {savedProjects.length > 0 && (
                  <ul className="project-list" aria-label="Saved projects">
                    {savedProjects.map((entry) => (
                      <li key={entry.id} className={entry.id === projectId ? 'current' : ''}>
                        <span className="project-entry">
                          <span className="project-entry-name">{entry.name}</span>
                          <span className="project-entry-date">{new Date(entry.updatedAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}</span>
                        </span>
                        <button className="secondary" aria-label={`Open ${entry.name}`} disabled={entry.id === projectId && !dirty}
                          onClick={() => void openSaved(entry.id)}>Open</button>
                        <button className="secondary" aria-label={`Delete ${entry.name}`} onClick={() => void removeSaved(entry)}><Icon name="close" className="inline-icon" /></button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="row save-row">
                  <button id="new-project" className="secondary" onClick={newProject}><Icon name="add" className="inline-icon" /> New project</button>
                  <select id="template-select" aria-label="Template" value="" onChange={(e) => loadTemplate(e.target.value)}>
                    <option value="" disabled>Template</option>
                    {TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                  </select>
                </div>
                <div className="row save-row">
                  <button id="save-file" className="secondary" onClick={() => void saveToFile()}>Save to file</button>
                  <button id="open-file" className="secondary" onClick={() => projectFileRef.current?.click()}>Open file</button>
                </div>
                <input ref={projectFileRef} id="project-file" type="file" aria-label="Project file" hidden onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void openFile(file);
                }} />
                <h3>Share</h3>
                <div className="row save-row">
                  <button id="share-link" className="secondary" onClick={() => {
                    void songLink(project, window.location.origin + import.meta.env.BASE_URL).then(async (url) => {
                      setShareUrl(url);
                      try {
                        if (navigator.share) { await navigator.share({ title: project.name, url }); return; }
                        await navigator.clipboard.writeText(url);
                        flash('Link copied ✓');
                      } catch { /* share cancelled or clipboard blocked: the link stays in the field */ }
                    });
                  }}><Icon name="share" className="inline-icon" /> Share link</button>
                  <button id="share-audio" className={audioToSend ? 'on' : 'secondary'} disabled={sharingAudio} onClick={() => void shareAudio()}>
                    <Icon name="share" className="inline-icon" /> {sharingAudio ? 'Preparing…' : audioToSend ? sendLabel(audioToSend) : 'Share audio'}</button>
                </div>
                {shareUrl && <input id="share-url" aria-label="Song link" readOnly value={shareUrl} onFocus={(event) => event.currentTarget.select()} />}
                <h3>Export</h3>
                <label>WAV sample rate
                  <select aria-label="WAV sample rate" value={exportSampleRate}
                    onChange={(event) => setExportSampleRate(Number(event.target.value))}>
                    {[44100, 48000, 96000].map((rate) => <option key={rate} value={rate}>{(rate / 1000).toFixed(rate % 1000 ? 1 : 0)} kHz</option>)}
                  </select>
                </label>
                <label>WAV bit depth
                  <select aria-label="WAV bit depth" value={exportBitDepth}
                    onChange={(event) => setExportBitDepth(Number(event.target.value) as 16 | 24)}>
                    <option value={16}>16-bit PCM</option>
                    <option value={24}>24-bit PCM</option>
                  </select>
                </label>
                <label className="check-label">
                  <input type="checkbox" checked={normalizeExport} onChange={(event) => setNormalizeExport(event.target.checked)} />
                  Normalize to −1 dBFS
                </label>
                <button id="export-btn" disabled={exporting || Boolean(tracksProgress)} onClick={() => void exportWav()}>{exporting ? 'Preparing WAV…' : 'Export WAV'}</button>
                <div className="row save-row">
                  <button id="export-tracks" className="secondary" disabled={exporting || Boolean(tracksProgress)} onClick={() => void exportTracks()}>{tracksProgress || 'Export tracks'}</button>
                  <button id="export-midi" className="secondary" onClick={exportMidi}>Export MIDI</button>
                </div>
                {videoSupported() && (
                  <div className="video-export">
                    <label>Video
                      <select id="video-shape" value={videoShape} onChange={(event) => setVideoShape(event.target.value as VideoShape)}>
                        <option value="vertical">Vertical</option>
                        <option value="square">Square</option>
                      </select>
                    </label>
                    <button id="export-video" className={videoToSend ? 'on' : undefined} disabled={Boolean(videoProgress)} onClick={() => void exportVideo()}>
                      {videoProgress ? `Recording ${videoProgress}` : videoToSend ? sendLabel(videoToSend) : 'Export video'}</button>
                  </div>
                )}
              </HeaderTile>
            )}
            {openMenu === 'settings' && (
              <HeaderTile label="Settings" className="settings-tile" onClose={closeMenu}>
                <AppearanceSettings theme={theme} onThemeChange={setTheme} />
                <h3>Export defaults</h3>
                <button className="secondary" onClick={() => {
                  saveExportDefaults({ sampleRate: exportSampleRate, bitDepth: exportBitDepth, normalize: normalizeExport });
                  flash('Export defaults saved ✓');
                }}>Use current export options as default</button>
                <h3>Interface</h3>
                <label className="check-label"><input type="checkbox" checked={prefs.largeIcons}
                  onChange={(e) => updatePrefs({ largeIcons: e.target.checked })} /> Larger icons</label>
                <label className="check-label"><input type="checkbox" checked={prefs.reduceMotion}
                  onChange={(e) => updatePrefs({ reduceMotion: e.target.checked })} /> Reduce motion</label>
                <h3>Tutorials</h3>
                <label className="check-label"><input type="checkbox" checked={prefs.hints}
                  onChange={(e) => updatePrefs({ hints: e.target.checked })} /> Show first-visit hints</label>
                <button className="secondary" onClick={() => { const empty = new Set<string>(); setDoneTutorials(empty); saveDone(empty); flash('Tutorial progress reset'); }}>Reset tutorial progress</button>
                <h3>Audio and MIDI</h3>
                <button className="secondary" onClick={() => { localStorage.removeItem(MIDI_INPUT_KEY); flash('MIDI input forgotten'); }}>Forget MIDI input</button>
                <label>Recording offset (ms)
                  <input id="recording-offset" type="number" min={-500} max={500} step={5} value={prefs.recordingOffsetMs}
                    onChange={(e) => updatePrefs({ recordingOffsetMs: Math.max(-500, Math.min(500, Math.round(Number(e.target.value) || 0))) })} />
                </label>
                <h3>Voice</h3>
                <label>Voice language
                  <select id="voice-language" value={prefs.voiceLanguage} onChange={(e) => updatePrefs({ voiceLanguage: e.target.value as VoiceLanguage })}>
                    <option value="auto">Auto</option>
                    <option value="en-US">English</option>
                    <option value="hr-HR">Hrvatski</option>
                  </select>
                </label>
                <label className="check-label"><input id="voice-online" type="checkbox" checked={prefs.voiceOnline}
                  onChange={(e) => updatePrefs({ voiceOnline: e.target.checked })} /> Online recognition (browser service)</label>
                <h3>Offline</h3>
                <OfflineInstruments onMessage={flash} />
                <h3>Data and privacy</h3>
                <button className="secondary" onClick={() => {
                  if (!window.confirm('Delete all saved sample audio? Projects keep their sound settings but samples will be missing.')) return;
                  void clearAllSamples().then(() => flash('Saved samples cleared'), () => flash('Could not clear samples'));
                }}>Clear saved samples</button>
                <button className="secondary" onClick={() => {
                  if (!window.confirm('Reset HeadJams? This deletes your saved project, settings and progress.')) return;
                  void clearAllSamples().catch(() => undefined).then(() => clearProjectLibrary()).finally(() => { clearAppData(); window.location.reload(); });
                }}>Reset all app data</button>
              </HeaderTile>
            )}
      {openMenu === 'start' && (
        <StartTile onHum={() => openCapture('melody')} onTap={() => openCapture('tap')}
          onExample={() => {
            // The song has to be the project before the tap's own Play.
            flushSync(() => { closeMenu(); loadTemplate('example'); setView('song'); });
            void togglePlay();
          }}
          onClose={() => { closeMenu(); if (prefs.hints) setNudge('beat'); }} />
      )}
      {openMenu === 'song' && incoming && (
        <HeaderTile label="Song" onClose={() => { if (incomingPlaying) void audition(undefined); setIncomingPlaying(false); setIncoming(undefined); closeSong(); }}>
          <div className="song-link">
            <strong id="song-link-name">{incoming.name}</strong>
            <span>{incoming.bpm} BPM · {incoming.channels.length} tracks</span>
            <div className="song-link-actions">
              <button id="song-link-play" className="secondary" aria-label={incomingPlaying ? 'Stop' : 'Play'} onClick={() => {
                if (incomingPlaying) { void audition(undefined); setIncomingPlaying(false); return; }
                setIncomingPlaying(true);
                void audition(incoming);
              }}><Icon name={incomingPlaying ? 'stop' : 'play'} className="inline-icon" /></button>
              <button id="song-link-open" onClick={() => {
                if (incomingPlaying) void audition(undefined);
                try { localStorage.setItem('musicmaker.project.beforeLink', JSON.stringify(projectRef.current)); } catch { /* storage full */ }
                const own = projectRef.current.customSounds.filter((sound) => sound.assetSource === 'user-sample'
                  && !incoming.customSounds.some((item) => item.id === sound.id));
                beginProject();
                setProject({ ...incoming, customSounds: [...incoming.customSounds, ...own] });
                localStorage.setItem(SEEN_KEY, '1');
                setIncomingPlaying(false);
                setIncoming(undefined);
                closeMenu();
                flash(`${incoming.name} opened`, true);
              }}>Open</button>
            </div>
          </div>
        </HeaderTile>
      )}
      {openMenu === 'capture' && (
        <CaptureSheet
          startWith={capturePart}
          channels={project.channels.filter((channel) => !channel.lanes && findSound(project, channel.soundId)?.playbackMode !== 'one-shot')}
          beatChannels={project.channels.filter((channel) => channel.lanes)}
          hasSound={project.channels.some((channel) => !channel.mute && isWritten(channel))}
          project={project}
          startTap={async (metronome) => {
            engine.setMetronome(metronome);
            auditionRef.current = undefined;
            if (!engine.playing) { await engine.start(); captureEngineRef.current = true; }
          }}
          beatZeroMs={() => engine.playbackBeatZeroMs}
          onUseRhythm={(rhythm, use, into) => {
            const updated = applyRhythm(projectRef.current, rhythm, use, into);
            if (updated === projectRef.current) { flash('No room for another track. Choose one in Into.'); return; }
            setProject(dropStarter(projectRef.current, updated));
            closeMenu();
            flash('Rhythm added', true);
          }}
          onUseDrawn={(notes) => {
            const current = projectRef.current;
            const added = addChannel(current, 'Drawn melody', 'grand-piano');
            if (added === current) { flash('No room for another track.'); return; }
            auditionRef.current = undefined;
            setProject(dropStarter(current, updateChannel(added, added.channels.at(-1)!.id, { notes })));
            closeMenu();
            flash('Melody added', true);
          }}
          onAudition={audition}
          playStep={playStep}
          onOpenSong={(section) => {
            closeMenu();
            goTab('song');
            setSongEditing(false);
            setSongSheet(section);
          }}
          start={startCaptureSession}
          stop={stopCaptureSession}
          recognise={(capture, kind) => {
            emit('capture-recorded');
            return localRecognitionAdapter.recognize(capture.samples, capture.sampleRate, kind);
          }}
          voice={hummedVoice}
          onAdd={addCapture}
          onClose={closeMenu}
          sounds={sounds}
          unavailableSoundIds={unavailableSoundIds}
          loadingSoundIds={loadingSoundIds}
          onPreviewSound={(sound) => preview(sound)}
          onPlayRecording={(capture, onEnd) => void engine.previewSample({ id: 'capture', samples: capture.samples, sampleRate: capture.sampleRate }, undefined, onEnd)}
          onStopRecording={() => engine.stopPreview()}
        />
      )}
      {openMenu === 'help' && (
        <TutorialMenu tab={view} done={doneTutorials} onPick={startTutorial}
          onResetProgress={() => { const empty = new Set<string>(); setDoneTutorials(empty); saveDone(empty); }}
          onClose={closeMenu} />
      )}
      {message && <div className="toast" role="status" onClick={(event) => { if (event.target === event.currentTarget) setMessage(''); }}>{message}
        {toastBand && <button onClick={() => { setMessage(''); setSongEditing(false); setSongSheet('band'); setView('song'); }}>Band</button>}
        {toastSend && <button onClick={() => { setMessage(''); void sendFile(toastSend, true); }}>Send</button>}
        {toastUndo && <button onClick={undo}>Undo</button>}</div>}


      <nav className={`tabs${covered}`} aria-label="Screens" {...behind}>
        <div className="tab-list" role="tablist" aria-label="Screens" onKeyDown={onTabKey}>
          {visibleTabs.map((t) => (
            <button key={t.id} id={`tab-${t.id}`} role="tab" aria-selected={view === t.id} aria-controls={`pane-${t.id}`}
              tabIndex={view === t.id ? 0 : -1} className={view === t.id ? 'on' : ''} onClick={() => goTab(t.id)}>
              <Icon name={t.icon} className="tab-icon" /><span className="tab-label">{t.label}</span>
            </button>
          ))}
        </div>
        <button id="capture-btn" className="capture-btn" aria-label="Capture" title="Capture"
          aria-haspopup="true" aria-expanded={openMenu === 'capture'} onClick={() => openMenu === 'capture' ? closeMenu() : openCapture()} />
      </nav>
      {nudge === view && !tutorial && !message && (
        <div className="toast nudge" role="status">New here? <button onClick={() => { setNudge(null); setOpenMenu('help'); }}>Try a tutorial</button>
          <button className="secondary" onClick={() => setNudge(null)}>Dismiss</button></div>
      )}

      <div className={`workspace view-${view}${covered}`} {...behind}>
        <div id="pane-beat" role="tabpanel" aria-labelledby="tab-beat" className={`pane pane-beat${view === 'beat' ? ' active' : ''}`}>
          <BeatChips project={project} onChange={setProject} view={tutorial ? 'tracks' : beatView} onView={pickBeatView}
            layout={gridLayout} onLayout={pickGridLayout} perPage={perPage} onPerPage={pickBarsShown} pageStart={pageStart} onPage={setViewBar} />
          {beatView === 'bars' && !tutorial ? (
            <BarsView project={project} colors={COLORS} playStep={playStep} playing={playStep !== null}
              onChange={setProject}
              onAudition={(preview) => void audition(preview)} />
          ) : (<>
          {(gridLayout === 'stack' || project.loopBars === 1) && project.channels.length > 0 && <BeatRuler />}
          <section className="channels" onScrollCapture={syncRowScroll}>
            {project.channels.map((c, ci) => {
              const def = findSound(project, c.soundId);
              const toolsOpen = openTrack === c.id;
              const patternOpen = toolsOpen && patternTools;
              const written = c.notes.length > 0 || (c.chordEvents?.length ?? 0) > 0;
              const trackView = !c.lanes && written && !stepChannels.has(c.id) ? 'notes' : 'steps';
              const gridProps = { loopBars: project.loopBars, noteLength: project.noteLength, playStep: gridStep(project, playStep), shownBars, layout: gridLayout };
              return (
                <div className={`channel${toolsOpen && tapMode !== 'hit' ? ` tap-${tapMode}` : ''}`} key={c.id} style={{ ['--color' as string]: COLORS[ci % COLORS.length] }}>
                  <div className="track-head">
                    {c.lanes ? (
                      <label className="track-title">
                        <SoundIcon sound={def} /><TrackTitle name={c.name} detail={findDrumKit(c.kitId ?? '')?.name} />
                        <select aria-label={`Kit for ${c.name}`} value={c.kitId ?? ''}
                          onChange={(e) => {
                            const kit = findDrumKit(e.target.value);
                            if (kit) setProject(setKitChannelKit(project, c.id, kit));
                          }}>
                          {!findDrumKit(c.kitId ?? '') && <option value="">Kit</option>}
                          {DRUM_KITS_RECORDED_FIRST.map((kit) => <option key={kit.id} value={kit.id}>{kit.name}</option>)}
                        </select>
                      </label>
                    ) : trackPicker(c)}
                    <button aria-pressed={c.solo} aria-label={`Solo ${c.name}`} className={c.solo ? 'on' : 'secondary'} onClick={() => setProject(updateChannel(project, c.id, { solo: !c.solo }))}>S</button>
                    <button aria-pressed={c.mute} aria-label={`Mute ${c.name}`} className={c.mute ? 'on' : 'secondary'} onClick={() => setProject(updateChannel(project, c.id, { mute: !c.mute }))}>M</button>
                    <button className={toolsOpen ? 'on' : 'secondary'} aria-expanded={toolsOpen} aria-label={`More for ${c.name}`}
                      onClick={() => showTrackTools(toolsOpen ? undefined : c.id)}><Icon name="more" className="inline-icon" /></button>
                  </div>
                  {toolsOpen && (
                    <div className="strip">
                      <div className="strip-name">
                        <input aria-label={`Track name ${c.name}`} value={c.name}
                          onChange={(e) => setProject(updateChannel(project, c.id, { name: e.target.value }))} />
                        <button className="secondary preview-btn" aria-label={`Preview ${c.name}`} onClick={() => preview(def, c.volume)}><Icon name="audio" className="inline-icon" /></button>
                      </div>
                      {c.generatedMetadata && (
                        <span className="generated-track-badge">
                          Generated · {GENERATED[c.generatedMetadata.kind]}
                        </span>
                      )}
                      {!c.lanes && (
                        <div className="segments" role="group" aria-label={`Show ${c.name} as`}>
                          <button className={trackView === 'steps' ? 'on' : 'secondary'} aria-pressed={trackView === 'steps'} aria-label={`Show steps for ${c.name}`} onClick={() => pickTrackView(c.id, 'steps')}>Steps</button>
                          {written && <button className={trackView === 'notes' ? 'on' : 'secondary'} aria-pressed={trackView === 'notes'} aria-label={`Show notes for ${c.name}`} onClick={() => pickTrackView(c.id, 'notes')}>Notes</button>}
                          <button className="secondary" aria-haspopup="true" aria-label={`Open piano roll for ${c.name}`} onClick={() => openNotes(c)}>Piano roll</button>
                        </div>
                      )}
                      <div className="strip-actions">
                        <button className={patternOpen ? 'on' : 'secondary'} aria-pressed={patternOpen} aria-label={`Pattern tools for ${c.name}`} onClick={() => showPatternTools(!patternOpen)}>Pattern</button>
                        {c.original && (
                          <button className={c.playOriginal ? 'on' : 'secondary'} aria-pressed={Boolean(c.playOriginal)} aria-label={`Play original recording with ${c.name}`}
                            onClick={() => setProject(updateChannel(project, c.id, { playOriginal: !c.playOriginal }))}>Original</button>
                        )}
                        <button className="secondary" aria-label={`Duplicate ${c.name}`} disabled={project.channels.length >= MAX_CHANNELS}
                          onClick={() => setProject(duplicateChannel(project, c.id))}>Duplicate</button>
                        <button className="secondary danger" aria-label={`Remove ${c.name}`} onClick={() => {
                          const take = project.recognitionTakes.find((item) =>
                            item.channelIds.includes(c.id) || item.originalChannelId === c.id);
                          setProject(take ? removeRecognitionTake(project, take.id) : removeChannel(project, c.id));
                          showTrackTools(undefined);
                        }}>Remove</button>
                      </div>
                      {patternOpen && (
                        <TrackPatternTools project={project} channel={c} shownBar={shownBar} onChange={setProject} onMessage={(text) => flash(text)}
                          tap={tapMode} onTap={(mode) => { setTapMode(mode); setPendingInsert(undefined); }}
                          noRoom={pendingInsert?.channelId === c.id}
                          onInsertAnyway={() => {
                            if (pendingInsert) setProject(insertStep(project, pendingInsert.channelId, pendingInsert.step, true));
                            setPendingInsert(undefined);
                          }}
                          onCancelInsert={() => setPendingInsert(undefined)} />
                      )}
                    </div>
                  )}
                  {c.lanes
                    ? <KitLanes channel={c} {...gridProps}
                      onToggle={(laneId, step) => tapStep(c.id, step, () => setProject(toggleLaneStep(project, c.id, laneId, step)))}
                      onKeyboardNavigate={() => emit('keyboard-nav')} />
                    : trackView === 'notes'
                      ? <TrackSketch channel={c} {...gridProps} onOpen={() => openNotes(c)} />
                      : <BeatGrid channel={c} {...gridProps}
                        onToggle={(step) => tapStep(c.id, step, () => setProject(toggleStep(project, c.id, step)))}
                        onKeyboardNavigate={() => emit('keyboard-nav')} />}
                </div>
              );
            })}
            {project.channels.length === 0 && <p className="hint">No channels yet. Add one to start.</p>}
          </section>
          <div className="add-row">
            <button id="add-channel" disabled={project.channels.length >= MAX_CHANNELS}
              onClick={() => setProject(addChannel(project, STARTER_SOUNDS[4].name, STARTER_SOUNDS[4].id))}><Icon name="add" className="inline-icon" /> Add track</button>
            <button id="add-kit" className="secondary" disabled={project.channels.length >= MAX_CHANNELS}
              onClick={() => setProject(addKitChannel(project, findDrumKit(drumKitId) ?? findDrumKit('acoustic-kit')!))}><Icon name="add" className="inline-icon" /> Add kit</button>
          </div>
          <details className="beat-extra">
            <summary>Drum kit</summary>
            <div className="add-row">
              <select aria-label="Drum kit" value={drumKitId} onChange={(e) => setDrumKitId(e.target.value)}>
                <option value="">Choose a kit…</option>
                {DRUM_KITS_RECORDED_FIRST.map((kit) => <option key={kit.id} value={kit.id}>{kit.name}</option>)}
              </select>
              <button id="apply-kit" className="secondary" disabled={!drumKitId} onClick={applySelectedDrumKit}>Apply kit</button>
            </div>
          </details>
          <details className="beat-extra" open={midiOpen || midiRecording} onToggle={(e) => setMidiOpen(e.currentTarget.open)}>
            <summary>MIDI keyboard</summary>
          <MidiInput channels={project.channels} targetChannelId={midiTargetChannelId}
            onTargetChannelChange={setMidiTargetChannelId} recording={midiRecording}
            onRecordingChange={onMidiRecordingChange} onMessage={onMidiMessage}
            onConnected={() => emit('midi-connected')}
            onReleaseAll={() => {
              engine.stopLiveNotes();
              if (midiRecordingRef.current) finishMidiRecording();
              else midiActiveNotesRef.current.clear();
            }} />
          </details>
          </>)}
        </div>

        <div id="pane-sound" role="tabpanel" aria-labelledby="tab-sound" className={`pane pane-sound${view === 'sound' ? ' active' : ''}`}>
          <MixPane project={project} colors={COLORS} onChange={setProject} />
        </div>

        <div id="pane-library" role="tabpanel" aria-labelledby="tab-library" className={`pane pane-library${view === 'library' ? ' active' : ''}`}>
      <SampleLibrary
        sounds={sounds}
        channels={project.channels}
        sampleData={sampleData}
        bpm={project.bpm}
        project={project}
        onPreview={(sound) => preview(sound)}
        onPreviewSample={(sample) => { void engine.previewSample(sample); emit('preview'); }}
        onUse={(soundId, channelId) => {
          const sound = findSound(project, soundId);
          if (sound) useSound(channelId, sound);
        }}
        onSaveSample={async (name, tags, sample) => {
          await saveSample(sample);
          keepStorage();
          const updated = new Map(sampleDataRef.current);
          updated.set(sample.id, sample);
          sampleDataRef.current = updated;
          setSampleData(updated);
          setProject((current) => addSampleSound(current, name, sample.id, tags));
          emit('sample-saved');
          flash('Sample saved to your library ✓');
        }}
        onUpdateSample={async (sample) => {
          await saveSample(sample);
          const updated = new Map(sampleDataRef.current);
          updated.set(sample.id, sample);
          sampleDataRef.current = updated;
          setSampleData(updated);
          emit('sample-updated');
          flash('Sample edits saved ✓');
        }}
        onRecordStart={async (durationMs, _bars, metronome) => {
          emit('record-start');
          engine.setMetronome(metronome);
          // Play the project as it is while recording (or only the metronome when Play along is off); never change its loop.
          if (!engine.playing) {
            let playAlong = false;
            try { playAlong = localStorage.getItem('musicmaker.capturePlayAlong') === '1'; } catch { /* storage unavailable */ }
            if (!playAlong) auditionRef.current = { ...projectRef.current, arrangement: [], channels: [] };
            await engine.start();
            recognitionPlaybackRef.current = true;
            recognitionPlaybackTimerRef.current = window.setTimeout(() => {
              if (recognitionPlaybackRef.current) { engine.stop(); auditionRef.current = undefined; }
              recognitionPlaybackRef.current = false;
              recognitionPlaybackTimerRef.current = undefined;
            }, durationMs);
          }
        }}
        recordingOffset={recordingOffsetFor}
        onRecordStop={() => {
          engine.setMetronome(false);
          window.clearTimeout(recognitionPlaybackTimerRef.current);
          recognitionPlaybackTimerRef.current = undefined;
          if (recognitionPlaybackRef.current) { engine.stop(); auditionRef.current = undefined; }
          recognitionPlaybackRef.current = false;
        }}
        onRecognize={(take, options) => {
          const updated = applyRecognitionTake(project, take, undefined, options);
          if (!updated) {
            flash('There is not enough channel space for this recognition result. Remove a channel and try again.');
            return false;
          }
          setProject(dropStarter(project, updated));
          const kind = take.mode === 'beat' ? 'Percussion' : take.mode === 'bass' ? 'Bass' : 'Melody';
          flash(`${kind} track updated ✓${takeBars(project, take) > MAX_BARS ? ` · first ${MAX_BARS} bars` : ''}`, true);
          return true;
        }}
        onRecognitionBpmChange={(bpm, take) => {
          const updated = setBpm(project, bpm);
          if (!take) {
            setProject(updated);
            return;
          }
          const updatedTake = rebaseRecognitionTakeForTempo(take, bpm, updated.noteLength);
          const result = applyRecognitionTake(updated, updatedTake, bpm);
          if (result) setProject(result);
          else flash('There is not enough channel space to update this recognition track.');
        }}
        onImport={() => emit('sample-imported')}
        onEdit={() => emit('sample-edited')}
        onRecognitionEdit={() => emit('recognition-edited')}
        onRemoveIdea={(takeId) => { setProject(removeRecognitionTake(projectRef.current, takeId)); flash('Idea removed', true); }}
        onHearAs={(takeId, id) => setProject(hearTakeAs(projectRef.current, takeId, id))}
        onShiftStart={(takeId, steps) => setProject(shiftTakeStart(projectRef.current, takeId, steps))}
        onAudition={(preview) => void audition(preview)}
        playing={playStep !== null}
        onUseSound={(channelId, soundId) => { auditionRef.current = undefined; setProject(updateChannel(projectRef.current, channelId, { soundId })); }}
        onMakeChords={(name, chords, fallback) => {
          const { project: next, sound } = addRecordedChords(projectRef.current, name, chords, fallback);
          if (!sound) return;
          setProject(next);
          flash(`${sound.name} added`, true);
        }}
        onMakeInstrument={(name, picked) => {
          const { project: next, sound } = addPersonalInstrument(projectRef.current, name, picked);
          if (!sound) return;
          setProject(next);
          flash(`${sound.name} added`, true);
        }}
        onLibraryAction={emit}
        designer={<SoundDesigner
          onPreview={(name, params: SynthParams) => void engine.preview({ id: 'preview', name, category: 'Mine', params })}
          onSave={(name, params) => { setProject(addCustomSound(project, name, params).project); flash('Saved to your library ✓'); }}
        />}
      />

        </div>

        <div id="pane-song" role="tabpanel" aria-labelledby="tab-song" className={`pane pane-song${view === 'song' ? ' active' : ''}`}>
          <SongScreen project={project} onChange={(next) => { auditionRef.current = undefined; setProject(dropStarter(project, next)); }} onKept={(label) => flash(label, true)}
            onAudition={(preview, from) => { if (preview || auditionRef.current) void audition(preview, from); }} playing={playStep !== null}
            playStep={auditionRef.current ? null : playStep} onPlayFrom={(bar) => void playFrom(bar)}
            editing={songEditing} onEditing={setSongEditing} sheet={view === 'song' ? songSheet : undefined} onSheet={setSongSheet}
            voice={{ lang: voiceLanguage(prefs.voiceLanguage, navigator.languages ?? [navigator.language]), allowOnline: prefs.voiceOnline }}
            onAction={(action) => {
              if (action === 'play') { if (!engine.playing) void togglePlay(); }
              else if (action === 'stop') { if (engine.playing) void togglePlay(); }
              else if (action === 'undo') undo();
              else openCapture();
            }} />
        </div>
      </div>

      {notesOpen && notesChannel && (
        <NotesScreen key={notesChannel.id} project={project} channelId={notesChannel.id} title={trackPicker(notesChannel)}
          panel={notesOpen.panel} onPanel={(panel) => setNotesOpen({ ...notesOpen, panel })}
          bar={viewBar} onBar={setViewBar} playStep={playStep} canUndo={history.canUndo(project)} onUndo={undo} onTogglePlay={() => void togglePlay()}
          onHear={(pitch) => {
            const sound = findSound(project, notesChannel.soundId);
            if (sound && !engine.playing) void engine.hearNote(sound, pitch, notesChannel.volume, notesChannel.pan);
          }}
          onChange={setProject} onClose={() => setNotesOpen(undefined)} onKeyboardNavigate={() => emit('piano-keyboard-nav')} />
      )}

      {tutorial && <TutorialOverlay key={tutorial.id} tutorial={tutorial} state={{ project, base, events }} onExit={() => setTutorial(null)} onStep={onTutorialStep}
        onComplete={(t) => setDoneTutorials((d) => { const n = new Set(d).add(t.id); saveDone(n); return n; })} />}
    </main>
  );
}
