import { describe, expect, it } from "vitest";
import { successInterval } from "../statistics";

describe("95% Wilson sampling interval", () => {
  it("matches independently tabulated score-inversion examples", () => {
    // Roots of n * (pHat - p)^2 = 1.959963984540054^2 * p * (1 - p).
    // Rounded reference endpoints, not values copied from the implementation.
    const middle = successInterval(5, 10);
    expect(middle.lower).toBeCloseTo(23.6593, 4);
    expect(middle.upper).toBeCloseTo(76.3407, 4);
    expect(successInterval(0, 10).upper).toBeCloseTo(27.7533, 4);
    expect(successInterval(100, 100).lower).toBeCloseTo(96.3007, 4);
  });
  it("retains uncertainty for zero/all successes and shrinks with more paths", () => {
    expect(successInterval(0, 500).lower).toBe(0);
    expect(successInterval(0, 500).upper).toBeGreaterThan(0);
    expect(successInterval(500, 500).upper).toBe(100);
    expect(successInterval(500, 500).lower).toBeLessThan(100);
    const preview = successInterval(250, 500);
    const refined = successInterval(1000, 2000);
    expect(refined.upper - refined.lower).toBeLessThan(preview.upper - preview.lower);
  });
  it("rejects malformed counts instead of creating false precision", () => {
    for (const [successes, trials] of [[0, 0], [-1, 10], [11, 10], [0.5, 10], [1, Infinity], [NaN, 10], [1, 1e20]]) {
      expect(() => successInterval(successes, trials)).toThrow("Invalid binomial");
    }
  });
});

import { selectMedian } from "../statistics";

describe("cash-flow median selection", () => {
  it("matches the existing upper-middle definition for odd/even and duplicate samples", () => {
    const cases = [
      [42], [1, 2], [3, 1, 2], [8, 1, 6, 3],
      [0, 0, 0, 0, 0], [2, 0, 2, 0, 2, 0], [-9, 2, -1, 5],
      [Infinity, 0, -Infinity], [NaN, 1, 4, 2],
      [-0, 0, -0, 0], [0, -0, -0],
    ];
    for (const samples of cases) {
      const expected = new Float64Array(samples).sort()[Math.floor(samples.length / 2)];
      expect(selectMedian(new Float64Array(samples))).toBe(expected);
    }
  });

  it("matches numeric sorting for ordered and seeded financial-scale samples", () => {
    let seed = 81723;
    for (const length of [2, 3, 16, 127, 128, 501, 40000]) {
      const random = Float64Array.from({ length }, () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return (seed % 2001) - 1000;
      });
      const sorted = random.slice().sort();
      for (const samples of [random, sorted, sorted.slice().reverse()]) {
        expect(selectMedian(samples.slice())).toBe(sorted[Math.floor(length / 2)]);
      }
    }
  });
});
