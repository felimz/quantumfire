import { describe, it, expect } from "vitest";
import { DEFAULT_PARAMS } from "../../plan/defaults";
import type { SimulationParams } from "../../types";
import { createPathRunner, runPath } from "../simulation";
import type { MarketTape } from "../marketTape";
import { runMonteCarlo, regenerateSelectedPath } from "../monteCarlo";
import { suppliedIraHistory } from "./fixtures/accountHistory";
import {
  baselineProjectionRows,
  baselineProjectionCsv,
} from "../../utils/projectionExport";
import { assertValidResult } from "../resultContract";

function base(): SimulationParams {
  return {
    ...DEFAULT_PARAMS,
    accountAccessMode: "historyBased",
    accountHistory: suppliedIraHistory(),
    currentAge: 65,
    retirementAge: 65,
    deathAge: 66,
    salary: 0,
    salaryGrowth: 0,
    taxable: 0,
    deferred: 0,
    roth: 0,
    hsa: 0,
    cashBuffer: 0,
    taxableBasisRatio: 1,
    taxableBasisSource: "providedAggregate",
    taxablePurchaseYear: 2024,
    contribution401k: 0,
    contributionRoth: 0,
    contributionBrokerage: 0,
    contributionHSA: 0,
    companyMatchRate: 0,
    companyDiscretionaryRate: 0,
    socialSecurityMonthly: 0,
    pensionEnabled: false,
    realEstateDownsizeEnabled: false,
    healthcareEnabled: false,
    ltcShockEnabled: false,
    cashBufferEnabled: false,
    rothConversionEnabled: false,
    taxAwareBracketFill: false,
    proportionalWithdrawals: false,
    withdrawalStrategy: "replacement",
    retirementSpendReplacement: 1,
    spendingPolicy: "fixedReal",
    meanReturn: 0,
    volatility: 0,
    bondMeanReturn: 0,
    bondVolatility: 0,
    bondAllocation: 0.5,
    glidepathEnabled: false,
    inflationRate: 0,
    stochasticInflationEnabled: false,
    jumpDiffusionEnabled: false,
    copulaEnabled: false,
    cashBufferTargetYield: 0,
    taxDragBrokerage: 0,
    advancedTaxEnabled: false,
    taxRateIncome: 0,
    taxRateCapGains: 0,
    heirTaxRate: 0,
  };
}
function tape(equity: number, bonds: number, periods = 1): MarketTape {
  return {
    id: "independent-allocation-fixture",
    sourceVersion: "v1",
    definition:
      "Controlled annual equity/bond total returns; zero deposit interest and CPI",
    cashDefinition: "assumedDepositInterest",
    periods: Array.from({ length: periods }, (_, index) => ({
      sourceYear: 2020 + index,
      equityReturn: index === 0 ? equity : 0,
      bondReturn: index === 0 ? bonds : 0,
      cashInterestRate: 0,
      inflationRate: 0,
    })),
  };
}
const replay = (params: SimulationParams, market: MarketTape) =>
  createPathRunner(params, { marketTape: market })(true);

describe("whole-portfolio production allocation and tax settlement", () => {
  it("exports a valid opening-only scenario without inventing a completed period",()=>{
    const result=runMonteCarlo({...base(),deathAge:65,taxable:1000,cashBuffer:100,bondAllocation:0.4},3,42);
    expect(result.baselineRecords).toHaveLength(0);
    const rows=baselineProjectionRows(result);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({kind:"opening",openingWealth:1100,closingWealth:1100,
      investedEquity:660,investedBonds:440,investedBondSharePct:40,taxLiability:0,rebalanceTradeDate:""});
    expect(baselineProjectionCsv(result).split("\r\n")).toHaveLength(2);
    expect(()=>assertValidResult(result)).not.toThrow();
  });
  it("a positive HSA balance can restart a zero-period horizon without a distribution boundary",()=>{
    const result=runMonteCarlo({...base(),deathAge:65,taxable:1000,hsa:100},3,42);
    expect(result.baselineRecords).toEqual([]);
    expect(result.data).toHaveLength(1);
    expect(result.deterministicTerminalWealth).toBe(1100);
    expect(result.successRate).toBe(100);
    expect(baselineProjectionRows(result)[0]).toMatchObject({kind:"opening",hsa:100,closingWealth:1100});
    expect(()=>assertValidResult(result)).not.toThrow();
  });
  it("exports the modeled rebalance date and rejects a result with a different trade boundary",()=>{
    const params={...base(),deathAge:67,taxable:1000,taxablePurchaseYear:2025,taxablePurchaseDate:"2025-01-01"};
    const result=runMonteCarlo(params,3,42);
    expect(baselineProjectionRows(result)[1].rebalanceTradeDate).toBe("2026-12-31");
    expect(baselineProjectionCsv(result)).toContain('"tradeDate""');
    const copy=structuredClone(result),allocation=copy.baselineRecords[0].allocation;
    allocation.taxableRebalance={...allocation.taxableRebalance!,tradeDate:"2026-01-01"};
    expect(()=>assertValidResult(copy)).toThrow("rebalance transaction");
  });
  it.each([
    ["2025-01-01",350/139,"longTermGains"],
    ["2025-12-31",350/139,"longTermGains"],
  ] as const)("uses aggregate long-term treatment for %s history and tax-funding gains",(taxablePurchaseDate,expectedTax,character)=>{
    const record=replay({...base(),taxable:1000,taxablePurchaseYear:2025,taxablePurchaseDate,
      deathAge:67,taxRateIncome:0.3,taxRateCapGains:0.2},tape(0.2,-0.1,2)).annualRecords![0];
    expect(record.allocation.taxableRebalance!.sale[character]).toBeCloseTo(12.5,8);
    // Aggregate funding gains: equity basis 437.5/525, bond basis 575/525.
    // Half of each funds tax: net gain T/28; T=.2*(12.5+T/28)=350/139.
    expect(record.tax.totalTax).toBeCloseTo(expectedTax,2);
    expect(record.income[character]).toBeCloseTo(12.5+expectedTax/28,2);
    expect(record.closingWealth).toBeCloseTo(1050-expectedTax,2);
    expect(record.conservationResidual).toBeCloseTo(0,8);
  });
  it("opening contributions use long-term planning treatment from the first closing",()=>{
    const market=tape(0.2,-0.1,3);
    market.periods[1].equityReturn=0.2;market.periods[1].bondReturn=-0.1;
    const records=replay({...base(),currentAge:65,retirementAge:66,deathAge:68,
      contributionBrokerage:1000},market).annualRecords!;
    expect(records[0].allocation.taxableRebalance!.sale.longTermGains).toBeCloseTo(12.5,8);
    expect(records[1].allocation.taxableRebalance!.sale.longTermGains).toBeCloseTo(24.0625,8);
    expect(records[1].allocation.taxableRebalance!.sale.shortTermGains).toBe(0);
  });
  it.each(["taxable", "deferred", "roth", "hsa"] as const)(
    "R08: 0/100 percent bond targets apply to %s",
    (account) => {
      for (const bondAllocation of [0, 1]) {
        const result = replay(
          { ...base(), [account]: 1000, bondAllocation },
          tape(0.2, -0.1),
        );
        const record = result.annualRecords![0],
          expected = bondAllocation === 0 ? 1200 : 900;
        expect(result.path[1]).toBeCloseTo(expected, 8);
        expect(record.closing[account]).toBeCloseTo(expected, 8);
        expect(record.allocation.closing[account]).toEqual(
          bondAllocation === 0
            ? { equity: 1200, bonds: 0 }
            : { equity: 0, bonds: 900 },
        );
        expect(record.conservationResidual).toBeCloseTo(0, 8);
      }
    },
  );
  it("excludes the separate cash reserve from invested-account allocation", () => {
    const result = replay(
      {
        ...base(),
        taxable: 1000,
        deferred: 1000,
        roth: 1000,
        hsa: 1000,
        cashBuffer: 1000,
        cashBufferEnabled: true,
        bondAllocation: 1,
      },
      tape(0.2, -0.1),
    );
    const record = result.annualRecords![0];
    expect(record.closing.cash).toBe(1000);
    expect(record.closingWealth).toBe(4600);
    for (const asset of Object.values(record.allocation.closing))
      expect(asset).toEqual({ equity: 0, bonds: 900 });
  });
  it("keeps final-horizon drift without a gratuitous taxable next-period trade", () => {
    const record = replay(
      { ...base(), taxable: 1000, taxRateCapGains: 0.2 },
      tape(0.2, -0.1),
    ).annualRecords![0];
    expect(record.allocation.closing.taxable).toEqual({
      equity: 600,
      bonds: 450,
    });
    expect(record.allocation.taxableRebalance).toBeNull();
    expect(record.tax.totalTax).toBe(0);
    expect(record.closingWealth).toBe(1050);
  });
  it("funds rebalancing tax and the gains from the funding sale in the same annual liability", () => {
    const result = replay(
      { ...base(), taxable: 1000, deathAge: 67, taxRateCapGains: 0.2 },
      tape(0.2, -0.1, 2),
    );
    const record = result.annualRecords![0],
      expectedTax = 350 / 139;
    expect(record.allocation.taxableRebalance).toMatchObject({
      sold: 75,
      purchased: 75,
      sellAsset: "equity",
      buyAsset: "bonds",
    });
    expect(record.allocation.taxableRebalance!.sale.longTermGains).toBeCloseTo(
      12.5,
      8,
    );
    // Aggregate basis after rebalance: equity 437.5/525, bonds 575/525.
    // Equal funding reductions net T/28 gains: T=.2*(12.5+T/28)=350/139.
    expect(record.tax.totalTax).toBeCloseTo(expectedTax, 2);
    expect(record.portfolioTaxPaid).toBeCloseTo(expectedTax, 2);
    expect(record.closingWealth).toBeCloseTo(1050 - expectedTax, 2);
    expect(record.income.longTermGains).toBeCloseTo(12.5 + expectedTax / 28, 2);
    expect(record.shortfall).toBe(0);
    expect(record.conservationResidual).toBeCloseTo(0, 8);
    expect(record.allocation.closing.taxable.equity).toBeCloseTo(
      record.allocation.closing.taxable.bonds,
      8,
    );
  });
  it("preserves an unused rebalancing loss as a carryforward", () => {
    const record = replay(
      {
        ...base(),
        taxable: 1000,
        taxableBasisRatio: 1.5,
        deathAge: 67,
        advancedTaxEnabled: true,
      },
      tape(0.2, -0.1, 2),
    ).annualRecords![0];
    expect(record.allocation.taxableRebalance!.sale.longTermGains).toBeCloseTo(
      -18.75,
      8,
    );
    expect(record.tax.totalTax).toBe(0);
    expect(record.tax.carryforward.longTerm).toBeCloseTo(18.75, 8);
  });
  it("allocates new externally funded contributions before exposing them to returns", () => {
    const result = replay(
      {
        ...base(),
        currentAge: 45,
        retirementAge: 50,
        deathAge: 46,
        salary: 10000,
        taxable: 1000,
        deferred: 1000,
        roth: 1000,
        hsa: 1000,
        contribution401k: 100,
        contributionRoth: 100,
        contributionBrokerage: 100,
        contributionHSA: 100,
      },
      tape(0.2, -0.1),
    );
    const record = result.annualRecords![0];
    for (const asset of Object.values(record.allocation.preReturn))
      expect(asset).toEqual({ equity: 550, bonds: 550 });
    for (const account of ["taxable", "deferred", "roth", "hsa"] as const)
      expect(record.closing[account]).toBeCloseTo(1155, 8);
    expect(record.externalInflows).toBe(400);
    expect(record.closingWealth).toBeCloseTo(4620, 8);
  });
  it("qualified HSA medical payments reduce invested holdings once before returns", () => {
    const params = {
      ...base(),
      hsa: 1000,
      healthcareEnabled: true,
      healthcareAnnualBaseCost: 100,
      healthcareInflationRate: 0,
    };
    params.accountHistory.qualifiedMedicalAnnualBase = 100;
    params.accountHistory.qualifiedMedicalConfirmed = true;
    const record = replay(params, tape(0.2, -0.1)).annualRecords![0];
    expect(record.allocation.preReturn.hsa).toEqual({
      equity: 450,
      bonds: 450,
    });
    expect(record.allocation.closing.hsa).toEqual({ equity: 540, bonds: 405 });
    expect(record.fundedConsumption).toBe(100);
    expect(record.income.hsaQualified).toBe(100);
    expect(record.closingWealth).toBe(945);
    expect(record.tax.totalTax).toBe(0);
  });
  it("conversions and mandatory distributions preserve allocation and household wealth", () => {
    const conversion = replay(
      {
        ...base(),
        deferred: 1000,
        rothConversionEnabled: true,
        rothConversionAmount: 500,
      },
      tape(0.2, -0.1),
    ).annualRecords![0];
    expect(conversion.allocation.preReturn.deferred).toEqual({
      equity: 250,
      bonds: 250,
    });
    expect(conversion.allocation.preReturn.roth).toEqual({
      equity: 250,
      bonds: 250,
    });
    expect(conversion.closingWealth).toBe(1050);
    expect(conversion.income.conversions).toBe(500);
    const rmd = replay(
      {
        ...base(),
        currentAge: 75,
        retirementAge: 75,
        deathAge: 76,
        deferred: 24600,
      },
      tape(0.2, -0.1),
    ).annualRecords![0];
    expect(rmd.income.deferred).toBeCloseTo(1000, 8);
    expect(rmd.allocation.preReturn.deferred).toEqual({
      equity: 11800,
      bonds: 11800,
    });
    expect(rmd.closing.cash).toBe(0);
    expect(rmd.closing.taxable).toBeCloseTo(1050,8);
    expect(rmd.closingWealth).toBeCloseTo(25830, 8);
  });
  it("the deterministic equity reference includes the configured expected log jump", () => {
    const params = {
      ...base(),
      roth: 1000,
      bondAllocation: 0,
      meanReturn: 0.1,
      volatility: 0.17,
      jumpDiffusionEnabled: true,
      jumpIntensity: 0.1,
      jumpMean: -0.2,
      jumpVol: 0.05,
    };
    const expected = Math.exp(
      Math.log(1.1) -
        0.17 ** 2 / 2 -
        0.1 * (Math.exp(-0.2 + 0.05 ** 2 / 2) - 1) +
        0.1 * -0.2,
    );
    expect(runPath(params, true).path[1]).toBeCloseTo(1000 * expected, 8);
  });
  it("the estate approximation nets embedded equity gains against bond losses", () => {
    const result = replay(
      {
        ...base(),
        taxable: 1000,
        taxRateCapGains: 0.2,
        stepUpInBasisEnabled: false,
      },
      tape(0.2, -0.5),
    );
    expect(result.path[1]).toBe(850);
    expect(result.estateValue).toBe(850);
  });
  it("exports actual holdings and cash-inclusive weights and rejects corrupted allocation payloads", () => {
    const result = runMonteCarlo(
      { ...base(), taxable: 1000, cashBuffer: 250, cashBufferEnabled:true },
      10,
      42,
      { marketTape: tape(0.2, -0.1) },
    );
    const row = baselineProjectionRows(result)[1];
    expect(row.investedEquity).toBe(600);
    expect(row.investedBonds).toBe(450);
    expect(row.targetBondSharePct).toBe(50);
    expect(row.investedBondSharePct).toBeCloseTo((100 * 450) / 1050, 8);
    expect(row.liquidBondSharePct).toBeCloseTo((100 * 450) / 1300, 8);
    const csv = baselineProjectionCsv(result)
      .split("\r\n")
      .map((line) =>
        [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((match) =>
          match[1].replaceAll('""', '"'),
        ),
      );
    const field = (name: string) => csv[2][csv[0].indexOf(name)];
    expect(Number(field("investedBonds_nominal_usd"))).toBe(450);
    expect(JSON.parse(field("allocation_json")).closing.taxable).toEqual({
      equity: 600,
      bonds: 450,
    });
    for (const corrupt of [
      (copy: typeof result) => {
        const positions = copy.baselineRecords[0].allocation.closing;
        positions.taxable = {
          ...positions.taxable,
          bonds: positions.taxable.bonds + 100,
        };
      },
      (copy: typeof result) => {
        const positions = copy.baselineRecords[0].allocation.preReturn;
        positions.taxable = { ...positions.taxable, equity: 0 };
      },
      (copy: typeof result) => {
        copy.baselineRecords[0].allocation.targetEquity = 2;
      },
      (copy: typeof result) => {
        copy.provenance.modelVersion = "annual-account-access-9";
      },
    ]) {
      const copy = structuredClone(result);
      corrupt(copy);
      expect(() => assertValidResult(copy)).toThrow();
    }
  });
  it("selected seeded paths regenerate the same multi-account allocation ledger", () => {
    const params = {
      ...base(),
      taxable: 1000,
      deferred: 1000,
      roth: 1000,
      hsa: 1000,
      deathAge: 70,
      meanReturn: 0.08,
      volatility: 0.17,
      bondMeanReturn: 0.03,
      bondVolatility: 0.05,
    };
    const result = runMonteCarlo(params, 20, 42),
      selected = result.percentileDetails![50];
    const path = regenerateSelectedPath(params, 42, 20, selected.pathId);
    expect([...path.path]).toEqual(result.percentilePaths![50]);
    for (const record of path.annualRecords!)
      for (const account of ["taxable", "deferred", "roth", "hsa"] as const) {
        const position = record.allocation.closing[account];
        expect(position.equity + position.bonds).toBeCloseTo(
          record.closing[account],
          7,
        );
      }
  });
});
