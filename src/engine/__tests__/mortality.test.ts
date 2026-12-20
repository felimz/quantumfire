import { describe, it, expect } from "vitest";
import { getSurvivalProbability } from "../mortality";

describe("mortality (getSurvivalProbability)", () => {
  it("should return 1.0 if targetAge is less than or equal to currentAge", () => {
    expect(getSurvivalProbability(50, 50)).toBe(1.0);
    expect(getSurvivalProbability(50, 49)).toBe(1.0);
  });

  it("should return a probability between 0 and 1 for future ages", () => {
    const prob = getSurvivalProbability(50, 51);
    expect(prob).toBeGreaterThan(0);
    expect(prob).toBeLessThan(1);
  });

  it("should have decreasing survival probabilities over time", () => {
    const p1 = getSurvivalProbability(50, 60);
    const p2 = getSurvivalProbability(50, 70);
    const p3 = getSurvivalProbability(50, 80);

    expect(p1).toBeGreaterThan(p2);
    expect(p2).toBeGreaterThan(p3);
  });

  it("has very low period-table survival at extreme ages", () => {
    // According to typical mortality curves, surviving from 50 to 120 is astronomically low
    const p120 = getSurvivalProbability(50, 120);
    expect(p120).toBeLessThan(0.001); // Less than 0.1% chance
  });
  it("matches published age-65 death probabilities and independent rounded life-count ratios",()=>{
    expect(getSurvivalProbability(65,66)).toBeCloseTo(1-(.016455+.010188)/2,12);
    // SSA 2023 period table, male/female survivors at exact ages 65 and 85.
    // Published life counts are rounded to integers; qx is rounded to 6 decimals.
    const fromLives=.5*35529/79084+.5*49469/87399;
    expect(Math.abs(getSurvivalProbability(65,85)-fromLives)).toBeLessThan(.00002);
    const to95=.5*6333/79084+.5*12612/87399;
    expect(Math.abs(getSurvivalProbability(65,95)-to95)).toBeLessThan(.00002);
    expect(getSurvivalProbability(65,65.5)).toBeCloseTo(.5*Math.sqrt(1-.016455)+.5*Math.sqrt(1-.010188),12);
    expect(()=>getSurvivalProbability(65,121)).toThrow("published survival");
    expect(()=>getSurvivalProbability(-1,65)).toThrow("Invalid survival");
  });
});
