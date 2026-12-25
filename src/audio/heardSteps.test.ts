import { describe, expect, it } from 'vitest';
import { HeardSteps } from './heardSteps';

const heard = (...steps: [number, number][]) => {
  const list = new HeardSteps();
  for (const [step, at] of steps) list.add(step, at);
  return (ms: number) => list.at(ms, () => 100);
};

describe('the step heard at a moment', () => {
  it('is counted from what was played, with swing', () => {
    const at = heard([0, 1000], [1, 1130], [2, 1200], [3, 1330]);
    expect(at(1000)).toBe(0);
    expect(at(1065)).toBeCloseTo(0.5);
    expect(at(1130)).toBe(1);
    expect(at(1165)).toBeCloseTo(1.5);
    expect(at(1380)).toBeCloseTo(3.5);
  });
  it('follows the loop round and a jump to another part', () => {
    const at = heard([15, 1000], [0, 1100], [1, 1200], [64, 1300]);
    expect(at(1090)).toBeCloseTo(15.9);
    expect(at(1110)).toBeCloseTo(0.1);
    expect(at(1350)).toBeCloseTo(64.5);
  });
  it('is the first step just before the music starts, and none without music', () => {
    expect(heard([0, 1000])(950)).toBe(0);
    expect(heard()(950)).toBeUndefined();
  });
  it('forgets steps that are long past', () => {
    const at = heard(...Array.from({ length: 100 }, (_, step): [number, number] => [step, step * 100]));
    expect(at(9950)).toBeCloseTo(99.5);
    expect(at(7000)).toBe(70);
    expect(at(0)).toBe(68);
  });
});
