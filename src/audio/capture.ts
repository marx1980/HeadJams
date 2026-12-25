import { ANALYSIS_RATE, FRAME_SIZE } from '../library/pitchRecognition';
import { microphoneOpens } from '../platform/audioSession';

/** One-shot microphone capture for the Capture sheet (hum.md H1). */

const LISTEN_SECONDS = FRAME_SIZE / ANALYSIS_RATE;

export interface CaptureResult {
  samples: Float32Array;
  sampleRate: number;
  /** Musical time of the first sample, when the project was playing (see alignment.ts). */
  recordingOffsetSeconds?: number;
}

export interface CaptureSession {
  stop: () => Promise<CaptureResult>;
  cancel: () => void;
  /** The last tenth of a second or more from the microphone; missing where the browser can't listen while it records. */
  listen?: () => { samples: Float32Array; sampleRate: number };
}

/** Hear the microphone while it records. The recording never depends on it. */
function monitor(stream: MediaStream): { listen: NonNullable<CaptureSession['listen']>; close: () => void } | undefined {
  let context: AudioContext | undefined;
  try {
    context = new AudioContext();
    void context.resume().catch(() => undefined);
    const analyser = context.createAnalyser();
    // The next power of two over the time that one pitch takes to find.
    analyser.fftSize = Math.min(32768, 2 ** Math.ceil(Math.log2(context.sampleRate * LISTEN_SECONDS)));
    const source = context.createMediaStreamSource(stream);
    source.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const { sampleRate } = context;
    return {
      listen: () => { analyser.getFloatTimeDomainData(samples); return { samples, sampleRate }; },
      close: () => { source.disconnect(); void context?.close().catch(() => undefined); },
    };
  } catch {
    void context?.close().catch(() => undefined);
    return undefined;
  }
}

/** Decode any browser-supported audio blob to mono samples. */
export async function decodeToMono(blob: Blob): Promise<{ samples: Float32Array; sampleRate: number }> {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    const mono = new Float32Array(decoded.length);
    for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
      const data = decoded.getChannelData(channel);
      for (let i = 0; i < mono.length; i++) mono[i] += data[i] / decoded.numberOfChannels;
    }
    return { samples: mono, sampleRate: decoded.sampleRate };
  } finally {
    await context.close().catch(() => undefined);
  }
}

/**
 * Start recording from the microphone. `offsetFor` receives the recorder start time and the mic's
 * input latency and returns the recording offset (or undefined when nothing is playing).
 */
export async function startCapture(offsetFor: (recorderStartMs: number, inputLatencySec: number) => number | undefined): Promise<CaptureSession> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new Error('Audio recording is not supported in this browser.');
  }
  const microphoneCloses = microphoneOpens();
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { noiseSuppression: false, autoGainControl: false, echoCancellation: true },
  }).catch((reason) => { microphoneCloses(); throw reason; });
  const recorder = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  let offset: number | undefined;
  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  recorder.onstart = () => {
    const settings = stream.getAudioTracks()[0]?.getSettings() as MediaTrackSettings & { latency?: number } | undefined;
    offset = offsetFor(performance.now(), Number.isFinite(settings?.latency) ? settings!.latency! : 0);
  };
  const live = monitor(stream);
  const release = () => { live?.close(); stream.getTracks().forEach((track) => track.stop()); microphoneCloses(); };
  recorder.start();
  return {
    ...(live ? { listen: live.listen } : {}),
    cancel: () => {
      if (recorder.state !== 'inactive') recorder.stop();
      release();
    },
    stop: () => new Promise<CaptureResult>((resolve, reject) => {
      recorder.onstop = () => {
        release();
        decodeToMono(new Blob(chunks, { type: recorder.mimeType }))
          .then((decoded) => resolve({ ...decoded, ...(offset === undefined ? {} : { recordingOffsetSeconds: offset }) }))
          .catch(() => reject(new Error('The recording could not be decoded.')));
      };
      if (recorder.state === 'inactive') recorder.onstop(new Event('stop'));
      else recorder.stop();
    }),
  };
}
