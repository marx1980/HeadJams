/** Steps kept: enough for the moment of any key that is reported late. */
const KEPT = 32;

/**
 * When the last steps of the song were heard, to tell on which step something was played along. It keeps what was
 * really played, so it also holds through jumps, tempo changes and swing.
 */
export class HeardSteps {
  private steps: { step: number; at: number }[] = [];

  clear(): void {
    this.steps = [];
  }

  add(step: number, at: number): void {
    this.steps.push({ step, at });
    if (this.steps.length > KEPT) this.steps.shift();
  }

  /** The step (with its fraction) heard at `ms`; `lengthMs` is how long the newest one lasts. */
  at(ms: number, lengthMs: (step: number) => number): number | undefined {
    if (!this.steps.length) return undefined;
    let index = this.steps.length - 1;
    while (index > 0 && this.steps[index]!.at > ms) index--;
    const { step, at } = this.steps[index]!;
    const until = this.steps[index + 1]?.at ?? at + lengthMs(step);
    return step + Math.max(0, Math.min(1, (ms - at) / Math.max(1, until - at)));
  }
}
