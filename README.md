# HeadJams

A simple, beginner-friendly music-making app (web/PWA first). Pick a channel, choose or record a sound, set note length, and build loops.

The header holds **Undo**, **File** (projects, templates, project files with their recordings, and WAV export with its options), **⋯** (Redo, Settings, Help) and **Play/Stop**. The tab bar has **Beat**, **Mix**, the round red **Capture** button, **Library** and **Song**. On Beat, one row sets the BPM, loop length, grid and the bar shown; each track shows its steps or a sketch of its notes, a tap on its name changes its sound, a tap on the sketch opens the **Notes** screen (drag a note to move it, drag its end to change its length), and **⋯** on the track holds its name, preview, piano roll, pattern tools, original recording, duplicate and remove. Mix has every track's volume, pan and room, then swing and the effects. Song shows the sections with the tracks that play in them; tap to play from there, **Edit sections** to change them, and the **Add** tiles (Chords, Bass, Drums, Harmony, Next phrase, Ending) to hear parts made for your melody and keep one. The Library has no pad view; use the Tag filter (tags are added in the Sample editor when saving a sample) and **Use** to put a sound on a channel. Settings holds the visual skin, export defaults, interface options (larger icons, reduce motion), tutorial hints, the remembered MIDI input, and data reset tools. File, Settings, Help and Capture open as a tile that covers the screen on phones and floats beside the work on wide screens.

Phases 0–4 (beat maker, tutorials, sampling, composition, sound shaping), Phase 7 guitar chords, Phase 8 Sample Editor, Phase 9 editor hardening, Phase 10 on-device audio recognition, Phase 11 arrangement assistance, and Phase 12 hardening are complete. Arrangement suggestions create separate, identifiable, replaceable, and removable tracks. Export offline WAV files at 44.1, 48, or 96 kHz in 16- or 24-bit PCM, with optional peak normalization; export rendering runs in a worker. Export each track as its own WAV, or the notes as a MIDI file. Import or record samples, edit them non-destructively, then recognize melody, bass, or beatbox performances into editable tracks with confidence, timing/pitch correction, and the original audio retained. Recording includes count-in, metronome, loop-length capture, and layered track controls. The local YIN pitch tracker and broad rule-based percussion classifier are replaceable through the recognition adapter; no cloud processing or third-party model is bundled. See `plan.md` for the roadmap, `docs/sound-library-spec.md` for the Sound Library, sample editor and recognition specs, `docs/research.md` for the market research, `docs/architecture.md` for the architecture, and `docs/privacy.md` and `docs/deployment.md` for local data handling and release checks.

Tap the red **Capture** button in the tab bar to hum, sing, whistle or beatbox an idea: HeadJams draws your pitch while it records, guesses Melody, Bass or Beat, and draws the notes it found. Tap an instrument (or **My voice**) to hear your hum on it, then **Add** puts it on the grid as notes you can edit, keeping the recording (**Original** in the track's ⋯ plays it back). **Help** in the header's ⋯ opens the contextual tutorial hub: browse by feature (Actions) or by goal (Workflows, e.g. make a song), and show tutorials for all screens. Progress is saved locally.

## MIDI keyboard

MIDI is optional and needs a physical keyboard. Open the collapsed **MIDI keyboard** section at the bottom of the Beat screen in Chrome, Edge or Opera on `localhost` or HTTPS (no separate download needed; Firefox and Safari lack Web MIDI) or use the Capacitor Android/iOS app. Connect it with Web MIDI support or in the Capacitor Android/iOS app. Choose the destination channel, start MIDI recording, play, then stop; captured notes are quantized to the current grid and saved into the selected pattern. MIDI access requires a device and browser permission.

## Essential Commands
- Install: `npm install`
- Run: `npm run dev`
- Test: `npm test`
- Build: `npm run build` (writes the GitHub Pages site to `dist/`; source entry: `app/index.html`)
- Mobile build and sync: `npm run build:mobile` (builds with relative asset paths and syncs Capacitor projects)

## Capacitor builds

Install Android Studio and its Android SDK to build/run `android/`. Build iOS with Xcode on macOS from `ios/App/`. After changing web code, run `npm run build:mobile`, then open the native project in its IDE. Native MIDI uses the Capacitor MIDI plugin; the browser version requires Web MIDI support and a secure context. Android/iOS packaging still requires the platform IDE and signing setup.
