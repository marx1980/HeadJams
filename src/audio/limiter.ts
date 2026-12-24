/**
 * Keeps a mix from clipping: where it would go past full scale, the level dips smoothly around the peak and comes
 * back, the same on both sides so nothing moves in the stereo image. A mix that never does is left exactly as it is.
 */
const CEILING = 10 ** (-0.1 / 20);
/** The dip starts this long before the peak, so that it cannot be heard as a click. */
const LOOK_AHEAD_SECONDS = 0.005;
const RELEASE_SECONDS = 0.08;

const level = (value: number) => (Number.isFinite(value) ? Math.abs(value) : 0);

export function limitPeaks(left: Float32Array, right: Float32Array, sampleRate: number): { left: Float32Array; right: Float32Array } {
  const length = left.length;
  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, level(left[i]), level(right[i]));
  if (peak <= 1) return { left, right };

  // What each sample may be multiplied by at most, as the lowest over the look-ahead that starts there.
  const window = Math.max(1, Math.round(LOOK_AHEAD_SECONDS * sampleRate));
  const allowed = new Float32Array(length);
  for (let i = 0; i < length; i++) allowed[i] = Math.min(1, CEILING / Math.max(CEILING, level(left[i]), level(right[i])));
  const gain = new Float32Array(length);
  // Positions whose value can still be the lowest of a window, lowest first.
  const waiting = new Int32Array(length);
  let head = 0;
  let tail = 0;
  for (let i = length - 1; i >= 0; i--) {
    while (tail > head && allowed[waiting[tail - 1]] >= allowed[i]) tail--;
    waiting[tail++] = i;
    if (waiting[head] >= i + window) head++;
    gain[i] = allowed[waiting[head]];
  }
  const release = 1 - Math.exp(-1 / (RELEASE_SECONDS * sampleRate));
  for (let i = 1; i < length; i++) gain[i] = Math.min(gain[i], gain[i - 1] + (1 - gain[i - 1]) * release);

  // The average over the same window turns the steps into slopes that are down in time for the peak.
  const output = { left: new Float32Array(length), right: new Float32Array(length) };
  let sum = window * gain[0];
  for (let i = 0; i < length; i++) {
    sum += gain[i] - gain[Math.max(0, i - window)];
    const now = Math.min(1, sum / window);
    output.left[i] = left[i] * now;
    output.right[i] = right[i] * now;
  }
  return output;
}
