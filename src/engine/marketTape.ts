/** External annual market inputs. Source years are distinct from projected tax years. */
export interface AnnualMarketObservation {
  sourceYear: number;
  equityReturn: number; // Nominal arithmetic total return, including distributions.
  bondReturn: number;
  cashInterestRate: number; // Interest on constant principal; not a bill yield/TR proxy.
  inflationRate: number; // End-of-year CPI / prior end-of-year CPI - 1.
}
export interface MarketTape {
  id: string;
  sourceVersion: string;
  definition: string;
  cashDefinition: "assumedDepositInterest" | "verifiedDepositInterest";
  periods: readonly AnnualMarketObservation[];
}
export type MarketProvenance =
  | { kind: "generated" }
  | { kind: "suppliedTape"; tapeId: string; sourceVersion: string; definition: string;
      cashDefinition: MarketTape["cashDefinition"]; periods: number; fingerprint: string };

const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= 2000;

/** Validate and copy once; later caller mutations cannot alter a replay. */
export function prepareMarketTape(tape: MarketTape, expectedPeriods?: number): Readonly<MarketTape> {
  if (!tape || !text(tape.id) || !text(tape.sourceVersion) || !text(tape.definition) ||
    !["assumedDepositInterest", "verifiedDepositInterest"].includes(tape.cashDefinition) ||
    !Array.isArray(tape.periods) || tape.periods.length > 1024 ||
    (expectedPeriods !== undefined && tape.periods.length !== expectedPeriods)) {
    throw new Error("Invalid market tape metadata or period count; cash must identify deposit interest, not a yield or total-return proxy");
  }
  const periods = tape.periods.map(period => {
    if (!period || !Number.isInteger(period.sourceYear) ||
      ![period.equityReturn, period.bondReturn, period.cashInterestRate, period.inflationRate].every(Number.isFinite) ||
      period.equityReturn < -1 || period.bondReturn < -1 || period.cashInterestRate < 0 || period.inflationRate <= -1) {
      throw new Error("Invalid annual market observation; returns cannot lose more than principal and CPI must stay positive");
    }
    return Object.freeze({ sourceYear: period.sourceYear, equityReturn: period.equityReturn,
      bondReturn: period.bondReturn, cashInterestRate: period.cashInterestRate, inflationRate: period.inflationRate });
  });
  return Object.freeze({ id: tape.id, sourceVersion: tape.sourceVersion, definition: tape.definition,
    cashDefinition: tape.cashDefinition, periods: Object.freeze(periods) });
}

/** Semantic identity only, not a cryptographic source-file integrity hash. */
export function marketProvenance(tape?: Readonly<MarketTape>): MarketProvenance {
  if (!tape) return { kind: "generated" };
  let hash = 2166136261;
  for (const character of JSON.stringify(tape)) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0;
  return { kind: "suppliedTape", tapeId: tape.id, sourceVersion: tape.sourceVersion, definition: tape.definition,
    cashDefinition: tape.cashDefinition, periods: tape.periods.length, fingerprint: `fnv1a32:${hash.toString(16).padStart(8, "0")}` };
}
