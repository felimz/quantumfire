/**
 * healthcare.ts - Long-Term Care (LTC) and Healthcare Models
 *
 * Declared cost scenarios; no fitted incidence, mortality or insurance model.
 */

import { Rng, defaultRng } from "./rng";

export interface LTCShock {
  isActive: boolean;
  annualCostNominal: number;
  yearsRemaining: number;
}

export class HealthEngine {
  private ltcCost: number = 0;
  private ltcDuration: number = 0;
  private lifetimeProbabilityValue: number = 0;
  private hasLTC: boolean = false;
  private ltcStartAge: number = 999;

  constructor(
    ltcShockEnabled: boolean,
    lifetimeProbability: number,
    baseAnnualCost: number,
    duration: number,
    meanStartAge: number,
    isDeterministic: boolean = false,
    rng?: Rng,
  ) {
    this.reset(
      ltcShockEnabled,
      lifetimeProbability,
      baseAnnualCost,
      duration,
      meanStartAge,
      isDeterministic,
      rng,
    );
  }

  public reset(
    ltcShockEnabled: boolean,
    lifetimeProbability: number,
    baseAnnualCost: number,
    duration: number,
    meanStartAge: number,
    isDeterministic: boolean = false,
    rng?: Rng,
  ): void {
    this.lifetimeProbabilityValue = lifetimeProbability;

    if (!ltcShockEnabled) {
      this.hasLTC = false;
      this.ltcStartAge = 999;
      this.ltcCost = 0;
      this.ltcDuration = 0;
      return;
    }

    if (isDeterministic) {
      // Probability-weighted cost at mean onset. This is reproducible, but is
      // not the mean stochastic cash flow with random onset and truncation.
      this.hasLTC = lifetimeProbability > 0;
      this.ltcStartAge = meanStartAge;
      this.ltcCost = baseAnnualCost * this.lifetimeProbabilityValue;
      this.ltcDuration = duration;
      return;
    }

    // Stochastic mode: roll the dice once at the beginning of the timeline
    const r = rng ?? defaultRng;
    this.hasLTC = r.next() < lifetimeProbability;

    if (this.hasLTC) {
      // Typically occurs around meanStartAge (e.g. 82), with some variance.
      // We use a stdev of ~3 years.
      this.ltcStartAge = Math.round(r.nextGaussian(meanStartAge, 3));
      this.ltcCost = baseAnnualCost;
      this.ltcDuration = duration;
    } else {
      this.ltcStartAge = 999;
      this.ltcCost = 0;
      this.ltcDuration = 0;
    }
  }

  /**
   * Determine the LTC burden for the given year.
   * Assumes cost inflates with general healthcare inflation.
   */
  public getLTCCostForYear(
    age: number,
    cumulativeHealthcareInflation: number,
  ): number {
    if (!this.hasLTC) return 0;

    const yearsSinceStart = age - this.ltcStartAge;

    // Check if we are currently inside the duration window
    if (yearsSinceStart >= 0 && yearsSinceStart < this.ltcDuration) {
      return this.ltcCost * cumulativeHealthcareInflation;
    }

    return 0;
  }
}
