import { songBars } from '../model/tempo';
import type { Project } from '../model/project';
import type { SongSheetId } from '../ui/SongScreen';

export interface TutorialState {
  project: Project;
  base: Project;
  events: ReadonlySet<string>;
}

export type View = 'beat' | 'sound' | 'library' | 'song';

export type TutorialTab = View | 'global';
export type TutorialLevel = 'beginner' | 'intermediate';
export type TutorialCapability = 'microphone' | 'midi';

export interface TutorialStep {
  text: string;
  /** Informational step: Next is available immediately (for actions the app cannot detect). */
  info?: boolean;
  /** Shown when the target element is not on screen (e.g. permission denied or feature unavailable). */
  fallback?: string;
  /** Browser capability required to use this tutorial. */
  requires?: TutorialCapability[];
  /** Screen that must be showing for this step. */
  view?: View;
  /** Open a header menu (File: Save Project and Export). */
  menu?: 'file';
  /** Open the first track in the Notes screen, with one of its panels when named; for strums, the first guitar chord track. */
  pianoRoll?: true | 'all' | 'chords' | 'strums';
  /** Edit the song's sections, or open one of the Song sheets. */
  song?: 'edit' | SongSheetId;
  /** Open the ⋯ tools of the first or the last (just added) track, or a track's Pattern tools. */
  trackTools?: 'first' | 'last' | 'pattern';
  /** CSS selector of the element to highlight ("tap here"). */
  target?: string;
  done: (s: TutorialState) => boolean;
}

export interface Tutorial {
  id: string;
  title: string;
  /** Screen whose Help hub lists this tutorial. */
  tab: TutorialTab;
  /** Feature group inside the tab. */
  group: string;
  summary: string;
  level: TutorialLevel;
  estMinutes: number;
  /** Plan.md feature ids this tutorial covers (checked by the coverage test). */
  features: string[];
  /** Message shown when the final step is completed. */
  doneMessage: string;
  requires?: TutorialCapability[];
  steps: TutorialStep[];
}

export interface Workflow {
  id: string;
  title: string;
  outcome: string;
  tutorialIds: string[];
}

export const GROUPS: Record<TutorialTab, string[]> = {
  beat: ['Grid & timing', 'Channels & sounds', 'Kits & chords', 'Mix & tempo', 'Review & access', 'MIDI'],
  sound: ['Tracks', 'Effects'],
  library: ['Recording', 'Importing', 'Sample Editor', 'Recognition', 'Designer', 'Library tools'],
  song: ['Patterns', 'Arrangement', 'Assist', 'Export'],
  global: ['Basics', 'Export', 'Privacy & offline'],
};

/** The grids of a track: its own, or one for every drum of a kit. */
const grids = (channel: Project['channels'][number]) => [channel.steps, ...(channel.lanes ?? []).map((lane) => lane.steps)];
export const countNotes = (p: Project): number => p.channels.flatMap(grids).reduce((n, steps) => n + steps.filter(Boolean).length, 0);
const countPianoNotes = (p: Project): number => p.channels.reduce((n, channel) => n + (channel.notes?.length ?? 0), 0);

const anyChannel = (s: TutorialState, f: (c: Project['channels'][number], b: Project['channels'][number] | undefined) => boolean): boolean =>
  s.project.channels.some((c) => f(c, s.base.channels.find((x) => x.id === c.id)));
const info = (text: string, extra: Partial<TutorialStep> = {}): TutorialStep => ({ text, info: true, done: () => true, ...extra });
const effectsChanged = (s: TutorialState): boolean => JSON.stringify(s.project.effects) !== JSON.stringify(s.base.effects);

export const FEATURES: { id: string; label: string }[] = [
  { id: 'beat-grid', label: 'Beat grid and playback' }, { id: 'note-length', label: 'Note length' }, { id: 'loops', label: 'Loop bars' },
  { id: 'channels', label: 'Channels and sound picker' }, { id: 'save-export', label: 'Save and WAV export' },
  { id: 'bpm', label: 'BPM' }, { id: 'mix', label: 'Volume, pan, mute and solo' }, { id: 'templates', label: 'Templates' },
  { id: 'swing', label: 'Swing templates' }, { id: 'drum-kits', label: 'Drum kits' }, { id: 'guitar-chords', label: 'Guitar chords' },
  { id: 'picker-tools', label: 'Picker favourites, recent and search' }, { id: 'piano-roll', label: 'Piano roll and scale assist' },
  { id: 'pitch-time', label: 'Pitch and time tools' }, { id: 'sound-designer', label: 'Sound Designer' }, { id: 'effects', label: 'Effects chain' },
  { id: 'recording', label: 'Microphone recording' }, { id: 'import', label: 'Importing audio and the library' },
  { id: 'sample-editor', label: 'Sample Editor' }, { id: 'recognition', label: 'Melody, bass and beatbox recognition' },
  { id: 'recognition-edit', label: 'Recognition correction' }, { id: 'patterns', label: 'Patterns' },
  { id: 'timeline', label: 'Song sections and timeline' }, { id: 'song-timing', label: 'Tempo changes, fades and play from a bar' }, { id: 'arrangement-assist', label: 'Chords, bass, drums and harmony' },
  { id: 'export-options', label: 'Export options' }, { id: 'privacy-offline', label: 'Privacy and offline use' },
  { id: 'confidence-cues', label: 'Confidence and source-take cues' }, { id: 'keyboard-navigation', label: 'Keyboard navigation' },
  { id: 'library-tools', label: 'Search and tags' },
  { id: 'midi-keyboard', label: 'MIDI keyboard input' },
  { id: 'capture', label: 'Capture an idea' },
  { id: 'track-pattern', label: 'Track pattern tools (Length, Steps, Insert and Remove step, Fill, Copy and Paste)' },
];

/** A project that began with a hum has notes but no squares yet. */
const NO_GRID = 'Tap Add track first.';

export const TUTORIALS: Tutorial[] = [
  {
    id: 'first-beat', title: '1. Make your first beat', tab: 'beat', group: 'Grid & timing', level: 'beginner', estMinutes: 1,
    summary: 'Place beats in the grid and hear them loop.', features: ['beat-grid'], doneMessage: 'You made a beat! 🎉',
    steps: [
      { view: 'beat', text: 'Tap a square in the grid to place a beat.', target: '.step', fallback: NO_GRID, done: (s) => countNotes(s.project) > countNotes(s.base) },
      { text: 'Press Play to hear it loop.', target: '#play-btn', done: (s) => s.events.has('play') },
      { view: 'beat', text: 'Add a few more beats while it plays. Tap again to remove one.', target: '.step', fallback: NO_GRID, done: (s) => countNotes(s.project) >= countNotes(s.base) + 3 },
    ],
  },
  {
    id: 'note-length', title: '2. Change the length of a note', tab: 'beat', group: 'Grid & timing', level: 'beginner', estMinutes: 1,
    summary: 'Switch the grid between 1/4, 1/8 and 1/16 notes.', features: ['note-length'], doneMessage: 'Now you can make slow or fast rhythms.',
    steps: [
      { view: 'beat', text: 'Choose a different note length: 1/4 is slow and long, 1/16 is fast and short.', target: '#note-length', done: (s) => s.project.noteLength !== s.base.noteLength },
      { view: 'beat', text: 'Place a beat on the new grid and press Play.', target: '#play-btn', done: (s) => s.events.has('play') },
    ],
  },
  {
    id: 'loop', title: '3. Create a loop', tab: 'beat', group: 'Grid & timing', level: 'beginner', estMinutes: 1,
    summary: 'Make your loop 1, 2 or 4 bars long.', features: ['loops'], doneMessage: 'Your loop is longer now.',
    steps: [
      { view: 'beat', text: 'Choose how many bars your loop lasts.', target: '#loop-bars', done: (s) => s.project.loopBars !== s.base.loopBars },
      { view: 'beat', text: 'Place a beat in the new bars (on a phone, › above the tracks shows the next bar).', target: '.step', fallback: NO_GRID,
        done: (s) => s.project.channels.flatMap(grids).some((steps) => steps.some((on, i) => on && i >= s.project.noteLength)) },
      { text: 'Press Play. The playhead loops back to the start.', target: '#play-btn', done: (s) => s.events.has('play') },
    ],
  },
  {
    id: 'track-pattern', title: 'Repeat and shorten a pattern', tab: 'beat', group: 'Grid & timing', level: 'beginner', estMinutes: 1,
    summary: 'Make a short pattern repeat, show fewer squares, insert an empty step, and copy a pattern to another track.', features: ['track-pattern'],
    doneMessage: 'Program one bar and let it repeat.',
    steps: [
      { view: 'beat', trackTools: 'first', text: 'Tap ⋯ on a track, then Pattern, to open its pattern tools.', target: '[aria-label^="Pattern tools for"]', done: (s) => s.events.has('pattern-tools') },
      { view: 'beat', text: 'Choose a shorter Length. That part of the grid repeats across the whole loop.', target: '.track-tools [aria-label^="Length of"]', trackTools: 'pattern', fallback: NO_GRID,
        done: (s) => anyChannel(s, (c, b) => c.lengthSteps !== b?.lengthSteps) },
      { view: 'beat', text: 'Choose fewer Steps (1/8 or 1/4) for bigger squares. Hits between squares stay and show as a dot.', target: '[aria-label^="Steps of"]', trackTools: 'pattern',
        done: (s) => anyChannel(s, (c, b) => c.viewSteps !== b?.viewSteps) },
      info('Set Tap to Insert and tap a step: an empty step appears there and the rest moves one step later. Remove does the opposite. If the last step has a hit, you are asked first.', { view: 'beat', trackTools: 'pattern', target: '[aria-label^="Tap mode for"]' }),
      info('Copy and Paste move a pattern to another track or project. With several bars, Fill repeats one bar and Clear empties it.', { view: 'beat', trackTools: 'pattern', target: '.track-tools [aria-label$=" pattern"]' }),
      { text: 'Press Play to hear it.', target: '#play-btn', done: (s) => s.events.has('play') },
    ],
  },
  {
    id: 'add-channel', title: '4. Add a channel', tab: 'beat', group: 'Channels & sounds', level: 'beginner', estMinutes: 1,
    summary: 'Add a row and give it a sound.', features: ['channels'], doneMessage: 'Channels let you layer drums, bass and more.',
    steps: [
      { view: 'beat', text: 'Tap "Add track" to get a new row.', target: '#add-channel', done: (s) => s.project.channels.length > s.base.channels.length },
      { view: 'beat', text: 'Tap a track name or its picture to pick a sound.', target: '.sound-picker-trigger', done: (s) => s.events.has('sound-change') },
      { view: 'beat', trackTools: 'last', text: 'Tap ⋯ on a track, then the speaker, to preview its sound.', target: '.preview-btn', done: (s) => s.events.has('preview') },
    ],
  },
  {
    id: 'save-export', title: '5. Save and export', tab: 'global', group: 'Export', level: 'beginner', estMinutes: 1,
    summary: 'Save your project, back it up as a file and download it as WAV.', features: ['save-export'], doneMessage: 'Saved and exported!',
    steps: [
      { text: 'Your work saves automatically. Name the project and tap Save to keep it in your list.', menu: 'file', target: '#save-btn', done: (s) => s.events.has('save') },
      { menu: 'file', text: 'Tap Save to file for a backup with your recordings. Open file brings it back on any device.', target: '#save-file', done: (s) => s.events.has('save-file') },
      { menu: 'file', text: 'Tap Export WAV to download your loop as an audio file.', target: '#export-btn', done: (s) => s.events.has('export') },
      info('Share audio sends it as a small MP3 through your phone’s share menu.', { menu: 'file', target: '#share-audio' }),
    ],
  },
  {
    id: 'capture-idea', title: 'Capture an idea', tab: 'library', group: 'Recording', level: 'beginner', estMinutes: 1,
    summary: 'Hum, sing, whistle or beatbox and get it on the grid.', features: ['capture'], doneMessage: 'Your idea is on the grid. Edit it like any other notes.',
    requires: ['microphone'],
    steps: [
      { text: 'Tap the red Capture button, then Record, and hum a short tune. Tap Stop when you are done.', target: '#capture-btn', fallback: 'Capture needs a microphone and permission.', done: (s) => s.events.has('capture-recorded') || s.events.has('capture') },
      { text: 'Tap an instrument to hear your tune on it, then Add.', target: '.instrument-tiles', fallback: 'Record a tune in Capture first.', done: (s) => s.events.has('capture') },
    ],
  },
  {
    id: 'record-sample', title: '6. Record a sample', tab: 'library', group: 'Recording', level: 'beginner', estMinutes: 2,
    summary: 'Record your own sound with the microphone.', features: ['recording'], doneMessage: 'Your recording is in the library.',
    requires: ['microphone'],
    steps: [
      { view: 'library', text: 'Allow microphone access and record a sound.', target: '#record-sample', fallback: 'Recording needs a microphone and permission. You can import an audio file instead (see "Import audio").', done: (s) => s.events.has('record-start') },
      { view: 'library', text: 'Stop the recording, trim it if needed, and save it to your library.', target: '#save-sample', done: (s) => s.events.has('sample-saved') },
    ],
  },
  {
    id: 'composition', title: '7. Build a composition', tab: 'song', group: 'Patterns', level: 'intermediate', estMinutes: 2,
    summary: 'Patterns, piano roll, chords and the timeline.', features: ['patterns', 'piano-roll', 'timeline'], doneMessage: 'You arranged a song!',
    steps: [
      { view: 'song', song: 'edit', text: 'Create a pattern so your composition can have multiple sections.', target: '#new-pattern', done: (s) => s.project.patterns.length > s.base.patterns.length },
      { view: 'beat', pianoRoll: true, text: 'Tap an empty place to add a note, drag it to move it, and drag its end to make it longer. Lighter rows belong to the key.', target: '#piano-roll-cell', done: (s) => countPianoNotes(s.project) > countPianoNotes(s.base) },
      { view: 'beat', pianoRoll: 'chords', text: 'Choose a root and a chord, then tap Add chord.', target: '#add-chord', done: (s) => countPianoNotes(s.project) >= countPianoNotes(s.base) + 3 },
      { view: 'song', text: 'Add a section to the song. A new one plays the pattern on the grid.', target: '#add-section', done: (s) => s.project.arrangement.length > s.base.arrangement.length },
    ],
  },
  {
    id: 'tempo-swing', title: 'Change tempo and swing', tab: 'beat', group: 'Mix & tempo', level: 'beginner', estMinutes: 1,
    summary: 'Speed up or slow down, and add a groove.', features: ['bpm', 'swing'], doneMessage: 'Tempo and groove set.',
    steps: [
      { view: 'beat', text: 'Change the BPM (beats per minute). Higher is faster.', target: '#bpm-input', done: (s) => s.project.bpm !== s.base.bpm },
      { view: 'sound', text: 'Pick a swing template to make the rhythm bounce.', target: '[aria-label="Swing template"]', done: (s) => s.project.swingTemplate !== s.base.swingTemplate },
    ],
  },
  {
    id: 'mix', title: 'Mix your channels', tab: 'sound', group: 'Tracks', level: 'beginner', estMinutes: 1,
    summary: 'Volume, pan, mute and solo.', features: ['mix'], doneMessage: 'You can balance a whole mix.',
    steps: [
      { view: 'sound', text: 'Drag a Volume slider to make a track louder or quieter.', target: '.mix-track input[aria-label^="Volume"]', done: (s) => anyChannel(s, (c, b) => !!b && c.volume !== b.volume) },
      { view: 'sound', text: 'Press M to mute a track, or S to hear only that track (solo).', target: '.mix-track button[aria-pressed]', done: (s) => anyChannel(s, (c, b) => !!b && (c.mute !== b.mute || c.solo !== b.solo)) },
      { view: 'sound', text: 'Drag a Pan slider to move a sound left or right.', target: '.mix-track input[aria-label^="Pan"]', done: (s) => anyChannel(s, (c, b) => !!b && c.pan !== b.pan) },
    ],
  },
  {
    id: 'templates', title: 'Start from a template', tab: 'beat', group: 'Mix & tempo', level: 'beginner', estMinutes: 1,
    summary: 'Load a ready-made beat.', features: ['templates'], doneMessage: 'Templates are a quick way to start.',
    steps: [
      { menu: 'file', text: 'Choose a Template next to New project (this replaces your beat, after asking).', target: '#template-select', done: (s) => s.events.has('template') },
      { text: 'Press Play to hear it.', target: '#play-btn', done: (s) => s.events.has('play') },
    ],
  },
  {
    id: 'sound-picker', title: 'Find sounds fast', tab: 'beat', group: 'Channels & sounds', level: 'beginner', estMinutes: 1,
    summary: 'Search, favourite and reuse recent sounds.', features: ['picker-tools'], doneMessage: 'Favourites and Recent make picking quicker.',
    steps: [
      { view: 'beat', text: 'Tap a track name or its picture to open the sound menu.', target: '.sound-picker-trigger', done: () => typeof document !== 'undefined' && !!document.querySelector('.sound-picker') },
      info('Type in the search box, browse the groups, or tap ☆ to favourite a sound. Favourites and Recent appear at the top.', { target: '.sound-picker' }),
      { view: 'beat', text: 'Choose a sound.', target: '.sound-picker-trigger', done: (s) => s.events.has('sound-change') },
    ],
  },
  {
    id: 'drum-kits', title: 'Use a drum kit', tab: 'beat', group: 'Kits & chords', level: 'beginner', estMinutes: 1,
    summary: 'Apply Studio, 808 or Percussion kits.', features: ['drum-kits'], doneMessage: 'Kit applied. Your patterns were kept.',
    steps: [
      { view: 'beat', text: 'Choose a kit (Studio, 808 or Percussion).', target: '[aria-label="Drum kit"]', done: () => typeof document !== 'undefined' && !!(document.querySelector('[aria-label="Drum kit"]') as HTMLSelectElement | null)?.value },
      { view: 'beat', text: 'Press Apply kit. Your beats stay; only the sounds change.', target: '#apply-kit', done: (s) => s.events.has('kit-applied') },
    ],
  },
  {
    id: 'guitar-chords', title: 'Play guitar chords', tab: 'beat', group: 'Kits & chords', level: 'intermediate', estMinutes: 2,
    summary: 'Add strummed chords with a guitar chord sound.', features: ['guitar-chords'], doneMessage: 'Chords added.',
    steps: [
      { view: 'beat', text: 'Choose a guitar chord sound (e.g. Acoustic Chord) on a channel.', target: '.sound-picker-trigger', done: (s) => s.events.has('sound-change') },
      { view: 'beat', pianoRoll: 'strums', text: 'Choose a root, a chord and a strum, then tap Add chord.', target: '.chord-controls', done: (s) => s.project.channels.some((c) => (c.chordEvents?.length ?? 0) > (s.base.channels.find((x) => x.id === c.id)?.chordEvents?.length ?? 0)) },
    ],
  },
  {
    id: 'pitch-time', title: 'Transpose and shift notes', tab: 'beat', group: 'Kits & chords', level: 'intermediate', estMinutes: 1,
    summary: 'Move notes up/down, earlier/later, or longer/shorter.', features: ['pitch-time'], doneMessage: 'All notes is under the piano roll.',
    steps: [
      { view: 'beat', pianoRoll: true, text: 'Tap an empty place in the piano roll to add a note.', target: '#piano-roll-cell', done: (s) => countPianoNotes(s.project) > countPianoNotes(s.base) },
      info('All notes moves the whole track higher or lower, earlier or later, and halves or doubles its lengths.', { view: 'beat', pianoRoll: 'all', target: '.pitch-time-controls' }),
    ],
  },
  {
    id: 'sound-designer', title: 'Design your own sound', tab: 'library', group: 'Designer', level: 'intermediate', estMinutes: 2,
    summary: 'Shape a synth sound and save it.', features: ['sound-designer'], doneMessage: 'Your sound is saved and ready to use.',
    steps: [
      info('Move the sliders and preview until it sounds right.', { view: 'library', target: '.designer' }),
      { text: 'Save it to your library.', target: '.designer', done: (s) => s.project.customSounds.length > s.base.customSounds.length },
    ],
  },
  {
    id: 'effects', title: 'Add reverb, delay, filter and EQ', tab: 'sound', group: 'Effects', level: 'beginner', estMinutes: 1,
    summary: 'Shape the whole mix with the effects chain.', features: ['effects'], doneMessage: 'Effects shape everything you play.',
    steps: [
      { view: 'sound', text: 'Raise Reverb for space, or Delay for echoes.', target: '[aria-label="Reverb"], [aria-label="Delay"]', done: (s) => effectsChanged(s) },
      { view: 'sound', text: 'Try the Filter cutoff or an EQ band, then press Play.', target: '[aria-label="Filter cutoff"]', done: (s) => s.events.has('play') },
    ],
  },
  {
    id: 'import-audio', title: 'Import audio', tab: 'library', group: 'Importing', level: 'beginner', estMinutes: 1,
    summary: 'Bring in an audio file and search your library.', features: ['import'], doneMessage: 'Imported samples live in your library.',
    steps: [
      { view: 'library', text: 'Choose an audio file to import. It opens in the editor so you can preview or trim it.', target: '.sample-editor input[type="file"]', fallback: 'Choose an audio file in the Sample Editor to begin.', done: (s) => s.events.has('sample-imported') },
      { view: 'library', text: 'Save it so it appears in the library.', target: '#save-sample', done: (s) => s.events.has('sample-saved') },
      info('Use search and tags to find sounds, and press Use to put a sound on a channel.', { target: '.sample-library' }),
    ],
  },
  {
    id: 'sample-editor', title: 'Edit a sample', tab: 'library', group: 'Sample Editor', level: 'intermediate', estMinutes: 2,
    summary: 'Trim, clean, tune, stretch and add effects without losing the original.', features: ['sample-editor'], doneMessage: 'Edits are non-destructive: reset any time.',
    steps: [
      info('Pick a sample in "Samples to edit". Your original audio is always kept.', { view: 'library', target: '.sample-edit-list', fallback: 'Record or import a sample first.' }),
      { text: 'Adjust a setting in Clean, Tune, Time, Tone or Creative effects. The edit stays reversible.', target: '.sample-editor details', done: (s) => s.events.has('sample-edited') },
      { text: 'Save the edit. The original audio remains available to compare or restore.', target: '.sample-edit-actions button:not(.secondary)', done: (s) => s.events.has('sample-updated') || s.events.has('sample-saved') },
    ],
  },
  {
    id: 'recognize', title: 'Turn a recording into notes', tab: 'library', group: 'Recognition', level: 'intermediate', estMinutes: 2,
    summary: 'Recognize a melody, bass line or beatbox.', features: ['recognition'], doneMessage: 'A new editable track was added.',
    steps: [
      info('Record with the count-in and metronome, or choose an existing recording. Everything runs on your device.', { view: 'library', target: '.recognition-panel', fallback: 'Record or import a sample first.' }),
      info('Choose the mode: Melody, Bass or Beatbox.', { target: '[aria-label="Recognition mode"]' }),
      { text: 'Recognize it. A track is added to the Beat screen.', target: '.recognition-panel', done: (s) => s.project.recognitionTakes.length > s.base.recognitionTakes.length },
    ],
  },
  {
    id: 'recognition-edit', title: 'Correct a recognized take', tab: 'library', group: 'Recognition', level: 'intermediate', estMinutes: 2,
    summary: 'Fix pitch and timing, quantise, and reclassify drums.', features: ['recognition-edit'], doneMessage: 'The original audio is kept as a muted track.',
    steps: [
      { text: 'Change timing or pitch correction, or edit an event to refine the recognized take.', view: 'library', target: '[aria-label="Quantisation strength"]', fallback: 'Recognize a recording first to edit its events.', done: (s) => s.events.has('recognition-edited') },
      info('Use Pitch correction for melodies, or change the drum and its sound for each hit.', { target: '.recognition-results' }),
      info('Low-confidence events are marked; review them by ear. Restore returns to the original result.', { target: '.recognition-results' }),
    ],
  },
  {
    id: 'song-patterns', title: 'Multiple patterns and the launcher', tab: 'song', group: 'Patterns', level: 'intermediate', estMinutes: 1,
    summary: 'Make variations and switch between them.', features: ['patterns'], doneMessage: 'Patterns let you build sections.',
    steps: [
      { view: 'song', song: 'edit', text: 'Create a new pattern.', target: '#new-pattern', done: (s) => s.project.patterns.length > s.base.patterns.length },
      { view: 'song', song: 'edit', text: 'Tap a pattern to select it and edit it on the Beat screen.', target: '.song-patterns button', done: (s) => s.project.currentPatternId !== s.base.currentPatternId },
    ],
  },
  {
    id: 'timeline', title: 'Arrange a song on the timeline', tab: 'song', group: 'Arrangement', level: 'intermediate', estMinutes: 1,
    summary: 'Put sections in order.', features: ['timeline'], doneMessage: 'Press Play to hear the arrangement.',
    steps: [
      { view: 'song', text: 'Add a section, then choose its name and its size. Earlier and Later move it.', target: '#add-section', done: (s) => s.project.arrangement.length > s.base.arrangement.length },
      { text: 'Press Play to hear the song.', target: '#play-btn', done: (s) => s.events.has('play') },
    ],
  },
  {
    id: 'song-timing', title: 'Change tempo, fade a track, play from a bar', tab: 'song', group: 'Arrangement', level: 'intermediate', estMinutes: 2,
    summary: 'Speed up or slow down at a bar, fade or pan a track over the song, and start playback anywhere.', features: ['song-timing'],
    doneMessage: 'Tempo, fades and pans follow the song in playback and export.',
    steps: [
      { view: 'beat', text: 'Make the loop 2 or 4 bars long (or arrange a song) so there is room for changes.', target: '#loop-bars', done: (s) => songBars(s.project) >= 2 },
      { view: 'song', song: 'tempo', text: 'Add a tempo change. Choose its bar, its BPM, and whether it changes at once or glides over a few bars.', target: '#tempo-add',
        done: (s) => (s.project.tempoChanges?.length ?? 0) > (s.base.tempoChanges?.length ?? 0) },
      { view: 'song', song: 'fades', text: 'Pick a track and add two Volume points, say 100% at one bar and 0% at a later one, for a fade. Pan works the same way.', target: '#automation-add',
        done: (s) => (s.project.automation ?? []).reduce((count, lane) => count + lane.points.length, 0) >= 2 },
      { view: 'song', song: 'edit', text: 'Choose a bar and Play from there to hear it straight away. After Done, tapping the song at the top does the same.', target: '#play-from-btn', done: (s) => s.events.has('play') },
    ],
  },
  {
    id: 'arrangement-assist', title: 'Get a band, chords, bass and harmony', tab: 'song', group: 'Assist', level: 'intermediate', estMinutes: 2,
    summary: 'A backing band or single parts for a melody.', features: ['arrangement-assist'], doneMessage: 'Generated tracks can be edited, replaced or removed.',
    steps: [
      info('Band plays drums, bass and chords under your melody. The other tiles make one part.', { view: 'song', target: '.song-add' }),
      { view: 'song', song: 'band', text: 'Choose a style, play the three versions, then Add one.', target: '.sheet .suggestion-set', fallback: 'Hum or write a melody first.', done: (s) => s.project.channels.some((c) => c.generatedMetadata?.band) },
      { view: 'song', song: 'chords', text: 'Play the choices with your melody, then Add one as a separate track.', target: '.sheet .suggestion-set', fallback: 'Hum or write a melody first.', done: (s) => s.project.channels.some((c) => c.generatedMetadata && !c.generatedMetadata.band) },
      info('Harmony has extra voices, and Accompaniment in four styles. Put in replaces a track made earlier.', { view: 'song', song: 'harmony', target: '.sheet .segments' }),
    ],
  },
  {
    id: 'export-options', title: 'Choose export quality', tab: 'global', group: 'Export', level: 'intermediate', estMinutes: 1,
    summary: 'Sample rate, bit depth and normalization.', features: ['export-options'], doneMessage: 'Exported with your chosen settings.',
    steps: [
      info('Pick a sample rate (44.1, 48 or 96 kHz), 16- or 24-bit, and optional normalization.', { menu: 'file', target: '[aria-label="WAV sample rate"], [aria-label="WAV bit depth"]' }),
      { menu: 'file', text: 'Tap Export WAV.', target: '#export-btn', done: (s) => s.events.has('export') },
      info('Export tracks gives a WAV per track. Export MIDI gives the notes, for another music program.', { menu: 'file', target: '#export-midi' }),
    ],
  },
  {
    id: 'privacy-offline', title: 'Where is my data? Working offline', tab: 'global', group: 'Privacy & offline', level: 'beginner', estMinutes: 1,
    summary: 'Everything stays on your device.', features: ['privacy-offline'], doneMessage: 'You are in control of your data.',
    steps: [
      info('Projects are saved in this browser (localStorage); recorded and imported audio is stored in IndexedDB. Nothing is uploaded; recognition runs on your device.'),
      info('After the first load the app works offline. Clearing site data removes your projects and samples, so export WAVs you want to keep.'),
    ],
  },
  {
    id: 'confidence-cues', title: 'Review confidence and source cues', tab: 'beat', group: 'Review & access', level: 'beginner', estMinutes: 1,
    summary: 'Spot uncertain recognized notes and find their source take.', features: ['confidence-cues'], doneMessage: 'You know what to review in a generated part.',
    steps: [
      info('Recognized notes and beat steps show confidence and source-take details in their accessible labels and tooltips.', { view: 'beat', target: '.recognized', fallback: 'Recognize a melody or beatbox performance first to see confidence cues.' }),
      info('Review low-confidence events by ear. They are paler, with a dashed outline in the piano roll.', { view: 'beat', target: '.low-confidence' }),
    ],
  },
  {
    id: 'keyboard-navigation', title: 'Navigate with the keyboard', tab: 'beat', group: 'Review & access', level: 'beginner', estMinutes: 1,
    summary: 'Move through the beat grid and piano roll without a mouse.', features: ['keyboard-navigation'], doneMessage: 'You can edit patterns from the keyboard.',
    steps: [
      { view: 'beat', text: 'Focus a beat step, then use the arrow keys to move; Home and End jump to the first and last step.', target: '.grid [role="gridcell"]', done: (s) => s.events.has('keyboard-nav') },
      { view: 'beat', pianoRoll: true, text: 'In the piano roll, move with the arrow keys and press Enter for a note. On a note, the arrow keys move it.', target: '#piano-roll-cell', done: (s) => s.events.has('piano-keyboard-nav') },
    ],
  },
  {
    id: 'library-tools', title: 'Search, tag and use library sounds', tab: 'library', group: 'Library tools', level: 'beginner', estMinutes: 1,
    summary: 'Find sounds by name or tag and use them on a channel.', features: ['library-tools'], doneMessage: 'You can quickly find and audition library sounds.',
    steps: [
      { view: 'library', text: 'Search by sound name, category or tag.', target: '#library-search', done: (s) => s.events.has('library-search') },
      { view: 'library', text: 'Filter by a tag to narrow the results.', target: '#library-tag', done: (s) => s.events.has('library-tag') },
    ],
  },
  {
    id: 'midi-keyboard', title: 'Play and record with a MIDI keyboard', tab: 'beat', group: 'MIDI', level: 'beginner', estMinutes: 2,
    summary: 'Connect a MIDI keyboard and record notes into a channel.', features: ['midi-keyboard'], doneMessage: 'Your MIDI performance is part of the selected pattern.',
    requires: ['midi'],
    steps: [
      { view: 'beat', text: 'Connect your MIDI keyboard and allow the browser to access it.', target: '#midi-connect', fallback: 'This browser does not support Web MIDI. Try a supported desktop browser over HTTPS.', done: (s) => s.events.has('midi-connected') },
      { view: 'beat', text: 'Choose a destination channel, start recording, and play a short phrase.', target: '#midi-record', done: (s) => s.events.has('midi-note-recorded') },
      { view: 'beat', text: 'Stop recording, then press Play to hear your notes in the pattern.', target: '#play-btn', done: (s) => s.events.has('play') },
    ],
  },
];

export function isTutorialAvailable(tutorial: Tutorial, capabilities: ReadonlySet<TutorialCapability>): boolean {
  return (tutorial.requires ?? []).every((capability) => capabilities.has(capability));
}

export const WORKFLOWS: Workflow[] = [
  { id: 'make-song', title: 'Make a song from scratch', outcome: 'You will have a playable, exported song.', tutorialIds: ['first-beat', 'add-channel', 'composition', 'timeline', 'save-export'] },
  { id: 'midi-keyboard', title: 'Play a part with a MIDI keyboard', outcome: 'Record a keyboard performance into a pattern.', tutorialIds: ['midi-keyboard'] },
  { id: 'own-sound', title: 'Record and use your own sound', outcome: 'Your own sample plays in a beat.', tutorialIds: ['record-sample', 'sample-editor', 'add-channel'] },
  { id: 'sing-melody', title: 'Sing or hum a melody into a track', outcome: 'Your voice becomes an editable track with chords and bass.', tutorialIds: ['capture-idea', 'recognition-edit', 'arrangement-assist'] },
  { id: 'beatbox', title: 'Beatbox a drum loop', outcome: 'Your beatbox becomes a drum track.', tutorialIds: ['capture-idea', 'recognition-edit'] },
  { id: 'design-instrument', title: 'Design your own instrument', outcome: 'A custom sound with effects, used on a channel.', tutorialIds: ['sound-designer', 'effects', 'add-channel'] },
  { id: 'share', title: 'Share your work', outcome: 'A saved project and a high-quality WAV.', tutorialIds: ['save-export', 'export-options', 'privacy-offline'] },
];

export const findTutorial = (id: string): Tutorial | undefined => TUTORIALS.find((t) => t.id === id);
