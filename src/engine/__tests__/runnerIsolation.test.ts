import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS } from "../../plan/defaults";
import { createPathRunner, runPath } from "../simulation";
import { createRng } from "../rng";
import { distributionSummary, selectMedian } from "../statistics";

describe("prepared annual runner", () => {
  it.each(["automatic", "detailed"] as const)("resets path state with %s taxes", taxCalculation => {
    const params = {
      ...DEFAULT_PARAMS, taxCalculation, bondAllocation: 0.4, glidepathEnabled: true,
      stochasticInflationEnabled: true, taxableEquityYield: 0.015, taxableBondYield: 0.04,
    };
    const run = createPathRunner(params);
    const expected = runPath(params, false, undefined, 0, 1, createRng(71));
    const first = run(false, undefined, 0, 1, createRng(71));
    const buffers = { path: new Float64Array(first.path.length), inflationPath: new Float64Array(first.path.length) };
    run(false, buffers, 0, 1, createRng(23));
    expect(run(true)).toEqual(runPath(params, true));
    expect(run(false, undefined, 0, 1, createRng(71))).toEqual(expected);
    expect(first).toEqual(expected);
  });

  it("distinguishes an observed middle path from interpolated wealth", () => {
    const values = new Float64Array([4, 2, 9, 8]);
    expect(selectMedian(values.slice())).toBe(8);
    expect(distributionSummary(values).median).toBe(6);
    expect([...values]).toEqual([4, 2, 9, 8]);
  });
});
