import { useEffect, useRef, useState } from 'react';
import type { CaptureSession } from '../audio/capture';
import { LIVE_HEARD, livePoint, pitchLines, pitchRange, type LivePoint } from '../library/livePitch';

/** Seconds from one edge to the other. */
const WINDOW = 6;
const LISTEN_MS = 33;
/** Nothing heard for this long says so. */
const SILENT_SECONDS = 2;
const LEVEL_HEIGHT = 36;
const PAD = 12;

/** While recording: the pitch line running to the left, the microphone level under it, and the beat behind them. */
export function LiveHum({ listen, mode, bpm, beatZeroMs }: {
  listen: NonNullable<CaptureSession['listen']>;
  /** What is hummed; nothing for a beat, which has only a level. */
  mode?: 'melody' | 'bass';
  /** Draws a line on every beat; nothing when the tempo changes on the way. */
  bpm?: number;
  beatZeroMs: () => number | undefined;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [silent, setSilent] = useState(false);
  const input = useRef({ listen, mode, bpm, beatZeroMs });
  input.current = { listen, mode, bpm, beatZeroMs };

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const style = getComputedStyle(canvas);
    const token = (name: string) => style.getPropertyValue(name).trim();
    const colors = { line: token('--accent'), level: token('--text-muted'), loud: token('--danger'), beat: token('--border'), bar: token('--border-strong') };
    let points: LivePoint[] = [];
    let view: { low: number; high: number } | undefined;
    let heardAt = performance.now() / 1000;
    let listenedMs = 0;
    let request = 0;

    const draw = (now: number) => {
      const { clientWidth: width, clientHeight: height } = canvas;
      const scale = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
      }
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, width, height);
      const { mode: hummed, bpm: tempo, beatZeroMs: beatZero } = input.current;
      const x = (at: number) => width - PAD - (now - at) / WINDOW * (width - PAD);

      const zero = beatZero();
      if (tempo && zero !== undefined) {
        const beat = 60 / tempo;
        for (let count = Math.ceil((now - WINDOW - zero / 1000) / beat); zero / 1000 + count * beat <= now; count++) {
          if (count < 0) continue;
          context.fillStyle = count % 4 ? colors.beat : colors.bar;
          context.fillRect(Math.round(x(zero / 1000 + count * beat)), 0, 1, height);
        }
      }

      const levels = hummed ? LEVEL_HEIGHT : height - 2 * PAD;
      const tallAt = (point: LivePoint) => Math.max(2, point.level * levels);
      // Under the pitch the level grows from the bottom; alone it is a wave around the middle.
      const base = hummed ? height - PAD / 2 : height / 2;
      const share = hummed ? 1 : 0.5;
      context.fillStyle = hummed ? colors.level : colors.line;
      context.beginPath();
      points.forEach((point) => context.lineTo(x(point.at), base - tallAt(point) * share));
      [...points].reverse().forEach((point) => context.lineTo(x(point.at), base + tallAt(point) * (1 - share)));
      context.fill();
      context.fillStyle = colors.loud;
      for (const point of points) if (point.clipped) context.fillRect(x(point.at) - 1, base - tallAt(point) * share, 3, tallAt(point));

      if (!hummed) return;
      const lines = pitchLines(points);
      const range = pitchRange(lines, view);
      // The view follows without jumping.
      view = view ? { low: view.low + (range.low - view.low) * 0.15, high: view.high + (range.high - view.high) * 0.15 } : lines.length ? range : undefined;
      if (!view) return;
      const { low, high } = view;
      const tall = height - LEVEL_HEIGHT - 2 * PAD;
      const y = (pitch: number) => PAD + (high - pitch) / (high - low) * tall;
      context.strokeStyle = colors.line;
      context.fillStyle = colors.line;
      context.lineWidth = 5;
      context.lineCap = 'round';
      context.lineJoin = 'round';
      context.beginPath();
      for (const line of lines) line.forEach((point, index) => (index ? context.lineTo(x(point.at), y(point.pitch)) : context.moveTo(x(point.at), y(point.pitch))));
      context.stroke();
      const last = lines.at(-1)?.at(-1);
      if (last && now - last.at < 0.15) {
        context.beginPath();
        context.arc(x(last.at), y(last.pitch), 6, 0, 2 * Math.PI);
        context.fill();
      }
    };

    const tick = (ms: number) => {
      request = requestAnimationFrame(tick);
      if (ms - listenedMs < LISTEN_MS) return;
      listenedMs = ms;
      const now = performance.now() / 1000;
      const { samples, sampleRate } = input.current.listen();
      const point = livePoint(samples, sampleRate, now, input.current.mode);
      points = [...points.filter((item) => now - item.at < WINDOW), point];
      if (point.level >= LIVE_HEARD) heardAt = now;
      setSilent(now - heardAt > SILENT_SECONDS);
      draw(now);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, []);

  return (
    <div className="live-hum">
      <canvas ref={canvasRef} role="img" aria-label="Microphone" />
      {silent && <p role="status">No sound</p>}
    </div>
  );
}
