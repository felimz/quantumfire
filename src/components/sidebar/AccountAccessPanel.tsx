import React, { useEffect, useRef, useState } from "react";
import type { SimulationParams } from "../../types";
import type { AccountHistory } from "../../utils/accountHistory";
import { validateScenario } from "../../utils/scenario";

interface Props {
  params: SimulationParams;
  updateParam: <K extends keyof SimulationParams>(
    key: K,
    value: SimulationParams[K],
  ) => void;
}
const inputClass =
  "w-full bg-slate-950 border border-slate-700 rounded px-2 py-1.5 text-sm text-slate-100";
function MoneyField({
  label,
  value,
  onChange,
  max = 1e12,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  max?: number;
}) {
  return (
    <label className="block space-y-1 text-xs text-slate-300">
      {label}
      <input
        className={inputClass}
        type="number"
        required
        min={0}
        max={max}
        step="any"
        value={Number.isFinite(value) ? value : ""}
        onChange={(event) => onChange(event.target.valueAsNumber)}
      />
    </label>
  );
}
function Check({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2 text-xs text-slate-300">
      <input
        type="checkbox"
        className="mt-0.5"
        checked={value}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

/** Drafts apply atomically so partial history edits never dispatch a simulation. */
const AccountAccessPanel: React.FC<Props> = ({ params, updateParam }) => {
  const [draft, setDraft] = useState<AccountHistory>(() =>
    structuredClone(params.accountHistory),
  );
  const [error, setError] = useState<string | null>(null);
  const creditCounter = useRef(0);
  useEffect(() => {
    setDraft(structuredClone(params.accountHistory));
    setError(null);
  }, [params.accountHistory]);
  const change = <K extends keyof AccountHistory>(
    key: K,
    value: AccountHistory[K],
  ) => setDraft((previous) => ({ ...previous, [key]: value }));
  const roth = (patch: Partial<AccountHistory["roth"]>) =>
    setDraft((previous) => ({
      ...previous,
      roth: { ...previous.roth, ...patch },
    }));
  const hsa = (patch: Partial<AccountHistory["hsa"]>) =>
    setDraft((previous) => ({
      ...previous,
      hsa: { ...previous.hsa, ...patch },
    }));
  const deferred = (patch: Partial<AccountHistory["deferred"]>) =>
    setDraft((previous) => ({
      ...previous,
      deferred: { ...previous.deferred, ...patch },
    }));
  const birthYear = params.baseTaxYear - params.currentAge;
  const apply = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!event.currentTarget.checkValidity()) {
      setError("Complete valid history fields before applying.");
      return;
    }
    const issues = validateScenario({ ...params, accountHistory: draft });
    if (issues.length) {
      setError(issues.map((issue) => issue.message).join("; "));
      return;
    }
    setError(null);
    if (JSON.stringify(draft)===JSON.stringify(params.accountHistory)) return;
    updateParam("accountHistory", structuredClone(draft));
  };
  return (
    <details
      className="account-history space-y-3"
      data-testid="account-access-panel"
    >
      <summary className="text-sm text-indigo-200 font-semibold cursor-pointer">
        Account Access History
      </summary>
      <label className="block text-xs text-slate-300 space-y-1">
        Account access rules
        <select
          className={inputClass}
          value={params.accountAccessMode}
          onChange={(event) =>
            updateParam(
              "accountAccessMode",
              event.target.value as SimulationParams["accountAccessMode"],
            )
          }
        >
          <option value="historyBased">
            History-based, conservative when unknown
          </option>
          <option value="legacyUnqualified">
            Legacy illustrative access (unqualified)
          </option>
        </select>
      </label>
      <p className="text-xs text-slate-400">
        Unknown Roth components are treated as nonqualified earnings until
        verified clocks and age permit qualification. Without supplied plan availability,
        the planner assumes an eligible direct IRA rollover at retirement when enabled.
        Contribution eligibility remains
        unverified.
      </p>
      {params.accountAccessMode === "legacyUnqualified" && (
        <p className="text-xs text-amber-200">
          Legacy mode assumes tax-free Roth draws and omits deferred
          early-distribution tax. Switch to history-based rules to apply the
          history below.
        </p>
      )}
      <form onSubmit={apply} noValidate className="space-y-4">
        <fieldset
          disabled={params.accountAccessMode === "legacyUnqualified"}
          className="space-y-4 disabled:opacity-50"
        >
          <legend className="sr-only">Opening account history</legend>
          <p className="text-xs text-slate-400">
            Opening history is supplied by you. Draft edits apply together;
            supporting records stay with you. Birth cohort: {birthYear}.
          </p>
          <label className="block text-xs text-slate-300">
            Documented disability effective date (optional)
            <input
              className={inputClass}
              type="date"
              value={draft.disabilityDate ?? ""}
              onChange={(event) =>
                change("disabilityDate", event.target.value || null)
              }
            />
          </label>
          <p className="text-xs text-slate-400">
            Supply a disability date only when the federal tax exception is
            documented. Age on December 31 determines the annual age convention;
            account access uses conservative annual boundary ages.
          </p>

          <fieldset className="space-y-3 border-t border-slate-700 pt-3">
            <legend className="text-xs text-ink font-semibold">
              Roth IRA
            </legend>
            <label className="block text-xs text-slate-300">
              Roth history coverage
              <select
                className={inputClass}
                value={draft.roth.mode}
                onChange={(event) =>
                  roth({
                    mode: event.target.value as AccountHistory["roth"]["mode"],
                  })
                }
              >
                <option value="unknown">
                  Unknown or partly known components
                </option>
                <option value="documented">Provided opening history</option>
              </select>
            </label>
            <label className="block text-xs text-slate-300">
              First verified Roth contribution tax year
              <input
                className={inputClass}
                type="number"
                min={birthYear}
                max={params.baseTaxYear - 1}
                step={1}
                value={draft.roth.firstVerifiedTaxYear ?? ""}
                onChange={(event) =>
                  roth({
                    firstVerifiedTaxYear:
                      event.target.value === ""
                        ? null
                        : event.target.valueAsNumber,
                  })
                }
              />
            </label>
            <MoneyField
              label="Remaining regular Roth contribution basis"
              value={draft.roth.regularContributionBasis}
              onChange={(value) => roth({ regularContributionBasis: value })}
            />
            <p className="text-xs text-slate-400">
              Basis can exceed current value after losses. Conversion principal
              has a separate five-year early-distribution clock. This section
              covers Roth IRAs; designated Roth employer-plan rules differ.
            </p>
            {draft.roth.conversions.map((lot, index) => (
              <fieldset
                key={index}
                className="space-y-2 border border-slate-700 rounded p-2"
              >
                <legend className="text-xs text-slate-300">
                  Conversion {index + 1}
                </legend>
                <label className="block text-xs text-slate-300">
                  Conversion {index + 1} tax year
                  <input
                    className={inputClass}
                    type="number"
                    required
                    min={birthYear}
                    max={params.baseTaxYear - 1}
                    step={1}
                    value={Number.isFinite(lot.taxYear) ? lot.taxYear : ""}
                    onChange={(event) =>
                      roth({
                        conversions: draft.roth.conversions.map((item, i) =>
                          i === index
                            ? { ...item, taxYear: event.target.valueAsNumber }
                            : item,
                        ),
                      })
                    }
                  />
                </label>
                <MoneyField
                  label={`Conversion ${index + 1} taxable principal remaining`}
                  value={lot.taxable}
                  onChange={(value) =>
                    roth({
                      conversions: draft.roth.conversions.map((item, i) =>
                        i === index ? { ...item, taxable: value } : item,
                      ),
                    })
                  }
                />
                <MoneyField
                  label={`Conversion ${index + 1} nontaxable principal remaining`}
                  value={lot.nontaxable}
                  onChange={(value) =>
                    roth({
                      conversions: draft.roth.conversions.map((item, i) =>
                        i === index ? { ...item, nontaxable: value } : item,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  className="text-xs text-rose-300 underline"
                  onClick={() =>
                    roth({
                      conversions: draft.roth.conversions.filter(
                        (_, i) => i !== index,
                      ),
                    })
                  }
                >
                  Remove conversion {index + 1}
                </button>
              </fieldset>
            ))}
            <button
              type="button"
              disabled={draft.roth.conversions.length >= 125}
              className="text-xs text-indigo-300 underline"
              onClick={() =>
                roth({
                  conversions: [
                    ...draft.roth.conversions,
                    {
                      taxYear: params.baseTaxYear - 1,
                      taxable: 0,
                      nontaxable: 0,
                    },
                  ],
                })
              }
            >
              Add past Roth conversion
            </button>
          </fieldset>

          <fieldset className="space-y-3 border-t border-slate-700 pt-3">
            <legend className="text-xs text-ink font-semibold">HSA</legend>
            <label className="block text-xs text-slate-300">
              HSA history coverage
              <select
                className={inputClass}
                value={draft.hsa.mode}
                onChange={(event) =>
                  hsa({
                    mode: event.target.value as AccountHistory["hsa"]["mode"],
                  })
                }
              >
                <option value="unknown">
                  Unknown or partly known receipts
                </option>
                <option value="documented">Provided opening history</option>
              </select>
            </label>
            <label className="block text-xs text-slate-300">
              HSA establishment date
              <input
                className={inputClass}
                type="date"
                value={draft.hsa.establishedDate ?? ""}
                max={`${params.baseTaxYear - 1}-12-31`}
                onChange={(event) =>
                  hsa({ establishedDate: event.target.value || null })
                }
              />
            </label>
            <p className="text-xs text-slate-400">
              Enter paid qualified expenses still eligible for reimbursement.
              Expenses reimbursed elsewhere or deducted cannot supply that
              credit. A past-expense aggregate may be used only when all
              included expenses meet these conditions.
            </p>
            {draft.hsa.expenses.map((expense, index) => (
              <fieldset
                key={expense.id}
                className="space-y-2 border border-slate-700 rounded p-2"
              >
                <legend className="text-xs text-slate-300">
                  Expense credit {index + 1}
                </legend>
                <label className="block text-xs text-slate-300">
                  Expense {index + 1} incurred date
                  <input
                    className={inputClass}
                    type="date"
                    required
                    max={`${params.baseTaxYear - 1}-12-31`}
                    value={expense.incurredDate}
                    onChange={(event) =>
                      hsa({
                        expenses: draft.hsa.expenses.map((item, i) =>
                          i === index
                            ? { ...item, incurredDate: event.target.value }
                            : item,
                        ),
                      })
                    }
                  />
                </label>
                <label className="block text-xs text-slate-300">
                  Expense {index + 1} paid date
                  <input
                    className={inputClass}
                    type="date"
                    required
                    max={`${params.baseTaxYear - 1}-12-31`}
                    value={expense.paidDate}
                    onChange={(event) =>
                      hsa({
                        expenses: draft.hsa.expenses.map((item, i) =>
                          i === index
                            ? { ...item, paidDate: event.target.value }
                            : item,
                        ),
                      })
                    }
                  />
                </label>
                {(
                  [
                    "qualifiedAmount",
                    "previouslyReimbursed",
                    "previouslyDeducted",
                  ] as const
                ).map((key, i) => (
                  <MoneyField
                    key={key}
                    label={`Expense ${index + 1} ${["qualified amount", "already reimbursed amount", "already deducted amount"][i]}`}
                    value={expense[key]}
                    onChange={(value) =>
                      hsa({
                        expenses: draft.hsa.expenses.map((item, j) =>
                          j === index ? { ...item, [key]: value } : item,
                        ),
                      })
                    }
                  />
                ))}
                <Check
                  label={`Expense ${index + 1} qualification is confirmed`}
                  value={expense.qualificationConfirmed}
                  onChange={(value) =>
                    hsa({
                      expenses: draft.hsa.expenses.map((item, i) =>
                        i === index
                          ? { ...item, qualificationConfirmed: value }
                          : item,
                      ),
                    })
                  }
                />
                <Check
                  label={`Expense ${index + 1} occurred after HSA establishment`}
                  value={expense.incurredAfterEstablishmentConfirmed}
                  onChange={(value) =>
                    hsa({
                      expenses: draft.hsa.expenses.map((item, i) =>
                        i === index
                          ? {
                              ...item,
                              incurredAfterEstablishmentConfirmed: value,
                            }
                          : item,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  className="text-xs text-rose-300 underline"
                  onClick={() =>
                    hsa({
                      expenses: draft.hsa.expenses.filter(
                        (_, i) => i !== index,
                      ),
                    })
                  }
                >
                  Remove expense credit {index + 1}
                </button>
              </fieldset>
            ))}
            <button
              type="button"
              disabled={draft.hsa.expenses.length >= 100}
              className="text-xs text-indigo-300 underline"
              onClick={() => {
                let id: string;
                do {
                  id = `paid-credit-${++creditCounter.current}`;
                } while (draft.hsa.expenses.some((item) => item.id === id));
                hsa({
                  expenses: [
                    ...draft.hsa.expenses,
                    {
                      id,
                      incurredDate: "",
                      paidDate: "",
                      qualifiedAmount: 0,
                      previouslyReimbursed: 0,
                      previouslyDeducted: 0,
                      qualificationConfirmed: false,
                      incurredAfterEstablishmentConfirmed: false,
                    },
                  ],
                });
              }}
            >
              Add paid HSA expense credit
            </button>
            <MoneyField
              label="Qualified medical part of annual healthcare base"
              value={draft.qualifiedMedicalAnnualBase}
              max={params.healthcareAnnualBaseCost}
              onChange={(value) => change("qualifiedMedicalAnnualBase", value)}
            />
            <Check
              label="These projected medical costs qualify for HSA payment"
              value={draft.qualifiedMedicalConfirmed}
              onChange={(value) => change("qualifiedMedicalConfirmed", value)}
            />
            <p className="text-xs text-slate-400">
              Generic premiums, Medigap and care costs are not automatically
              qualified. Only actual funded expenses create future credit. The
              selected qualified subset follows healthcare inflation.
            </p>
          </fieldset>

          <fieldset className="space-y-3 border-t border-slate-700 pt-3">
            <legend className="text-xs text-ink font-semibold">
              Pretax retirement account
            </legend>
            <label className="block text-xs text-slate-300">
              Pretax account type
              <select
                className={inputClass}
                value={draft.deferred.planType}
                onChange={(event) =>
                  deferred({
                    planType: event.target
                      .value as AccountHistory["deferred"]["planType"],
                  })
                }
              >
                <option value="employerPlan">
                  Employer plan: entirely pretax
                </option>
                <option value="traditionalIRA">
                  Traditional IRA: entirely pretax
                </option>
              </select>
            </label>
            <label className="block text-xs text-slate-300">
              Voluntary distribution availability
              <select
                className={inputClass}
                value={draft.deferred.access}
                onChange={(event) =>
                  deferred({
                    access: event.target
                      .value as AccountHistory["deferred"]["access"],
                  })
                }
              >
                <option value="unavailable">Unconfirmed or unavailable</option>
                <option value="available">Permitted on modeled dates</option>
                <option value="afterSeparation">
                  Permitted after supplied separation date
                </option>
              </select>
            </label>
            <Check
              label="Distribution availability is confirmed by account or plan terms"
              value={draft.deferred.accessDocumented}
              onChange={(value) => deferred({ accessDocumented: value })}
            />
            <label className="block text-xs text-slate-300">
              Employer separation date (if applicable)
              <input
                className={inputClass}
                type="date"
                value={draft.deferred.separationDate ?? ""}
                onChange={(event) =>
                  deferred({ separationDate: event.target.value || null })
                }
              />
            </label>
            <label className="block text-xs text-slate-300">
              Early-distribution exception
              <select
                className={inputClass}
                value={draft.deferred.exception}
                onChange={(event) =>
                  deferred({
                    exception: event.target
                      .value as AccountHistory["deferred"]["exception"],
                  })
                }
              >
                <option value="none">
                  None; apply ordinary early-distribution rules
                </option>
                <option value="separation55">
                  Eligible employer-plan separation in/after age-55 year
                </option>
                <option value="disability">Documented disability</option>
              </select>
            </label>
            <Check
              label="Selected early-distribution exception conditions are confirmed"
              value={draft.deferred.exceptionDocumented}
              onChange={(value) => deferred({ exceptionDocumented: value })}
            />
            <Check
              label="Remaining funds are eligible for a Roth rollover; required distributions are excluded"
              value={draft.deferred.rolloverEligible}
              onChange={(value) => deferred({ rolloverEligible: value })}
            />
            <p className="text-xs text-slate-400">
              A tax exception does not grant withdrawal permission. The age-55
              separation exception does not apply to IRAs. Mixed plans,
              after-tax IRA basis, inherited accounts, SIMPLE/457 rules and
              other exceptions require separate support.
            </p>
          </fieldset>
          {error && (
            <p role="alert" className="text-xs text-rose-300">
              {error}
            </p>
          )}
          <button
            type="submit"
            className="px-3 py-2 rounded border border-indigo-500/50 bg-indigo-600/20 text-sm text-indigo-100"
          >
            Apply account history
          </button>
        </fieldset>
      </form>
    </details>
  );
};
export default React.memo(AccountAccessPanel);
