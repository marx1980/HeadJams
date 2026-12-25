/**
 * What kind of sound the page makes, for iPhones and iPads. Safari treats Web Audio as background sound, which the
 * silent switch mutes; as `playback` it is heard like music. The microphone needs the browser's own choice (`auto`):
 * as `playback` the page may not record. Safari has this since iOS 17; elsewhere nothing changes.
 */
interface AudioSession { type: string }

const session = (): AudioSession | undefined => (globalThis.navigator as (Navigator & { audioSession?: AudioSession }) | undefined)?.audioSession;
let microphones = 0;

function apply(): void {
  const current = session();
  const type = microphones ? 'auto' : 'playback';
  try {
    if (current && current.type !== type) current.type = type;
  } catch { /* the sound stays as the browser has it */ }
}

/** Call before the page makes a sound. */
export function soundAsMusic(): void {
  apply();
}

/** Call before the microphone opens, and the returned function once it is closed (calling it again does nothing). */
export function microphoneOpens(): () => void {
  microphones++;
  apply();
  let open = true;
  return () => {
    if (!open) return;
    open = false;
    microphones--;
    apply();
  };
}
