"""Reproduce the locked retrospective annual assessment with NumPy only.

Usage: python scripts/assess-annual-market.py <private joint CSV> <new JSON output>
CSV grain: year,equity,bond,bill,december_yoy_cpi, decimals. The bill rate
proxy is intentionally excluded. No raw/full input series is written out.
All history was previously exposed: no unseen/prospective validation claim.
"""
import csv, hashlib, json, math, sys
from pathlib import Path
import numpy as np

source, destination = map(Path, sys.argv[1:])
assert not destination.exists(), "Refuse to replace an assessment vintage"
with source.open(encoding="utf-8-sig", newline="") as stream:
    records = list(csv.DictReader(stream))
years = np.array([int(row["year"]) for row in records])
raw = np.array([[float(row[key]) for key in ["equity", "bond", "december_yoy_cpi"]] for row in records])
assert np.array_equal(years, np.arange(1928, 2026)), "Unexpected source grain/coverage"
assert np.isfinite(raw).all() and (raw > -1).all(), "Invalid annual gross return"
logs = np.log1p(raw)


def fit(values):
    previous, current = values[:-1, 2], values[1:, 2]
    phi = np.dot(previous-previous.mean(), current-current.mean()) / np.sum((previous-previous.mean())**2)
    intercept = current.mean()-phi*previous.mean()
    innovations = current-intercept-phi*previous
    assert abs(phi) < 1, "Nonstationary inflation fit; no silent clamping"
    asset_mean = values[:, :2].mean(axis=0)
    asset_std = values[:, :2].std(axis=0)
    sigma = np.sqrt(np.mean(innovations**2))
    standardized = np.column_stack([(values[1:, :2]-asset_mean)/asset_std, innovations/sigma])
    correlation = np.corrcoef(standardized, rowvar=False)
    assert np.linalg.eigvalsh(correlation).min() > 0
    return {"assetLogMean": asset_mean, "assetLogStd": asset_std, "inflationIntercept": intercept,
            "inflationPersistence": phi, "inflationInnovationStd": sigma, "correlation": correlation}


def serializable(model):
    return {key: value.tolist() if isinstance(value, np.ndarray) else float(value) for key, value in model.items()}


def density_and_coverage(values, model, preceding_cpi, independent=False):
    mean = np.column_stack([np.tile(model["assetLogMean"], (len(values), 1)),
                            model["inflationIntercept"]+model["inflationPersistence"]*preceding_cpi])
    std = np.r_[model["assetLogStd"], model["inflationInnovationStd"]]
    z = (values-mean)/std
    corr = np.eye(3) if independent else model["correlation"]
    quadratic = np.einsum("ni,ij,nj->n", z, np.linalg.inv(corr), z)
    score = -.5*(3*np.log(2*np.pi)+np.linalg.slogdet(corr)[1]+quadratic)-np.log(std).sum()
    return {"observations": len(values), "meanLogPredictiveDensity": float(score.mean()),
            "marginal50PercentCoverage": np.mean(np.abs(z) <= .6744897501960817, axis=0).tolist(),
            "marginal90PercentCoverage": np.mean(np.abs(z) <= 1.6448536269514722, axis=0).tolist(),
            "standardizedMean": z.mean(axis=0).tolist(), "standardizedStd": z.std(axis=0).tolist()}


def generate(model, count, horizon, initial_log_cpi, seed, independent=False):
    rng = np.random.default_rng(seed)
    out = np.empty((count, horizon, 3))
    factor = np.eye(3) if independent else np.linalg.cholesky(model["correlation"])
    state = np.full(count, initial_log_cpi)
    for index in range(horizon):
        z = rng.normal(size=(count, 3)) @ factor.T
        out[:, index, :2] = model["assetLogMean"]+model["assetLogStd"]*z[:, :2]
        state = model["inflationIntercept"]+model["inflationPersistence"]*state+model["inflationInnovationStd"]*z[:, 2]
        out[:, index, 2] = state
    return out


def diagnostics(values):
    # values: path x year x stock/bond/CPI, all in log space.
    simple = np.expm1(values)
    centered = values-values.mean(axis=1, keepdims=True)
    std = values.std(axis=1)
    pairs = [(0, 1), (0, 2), (1, 2)]
    corr = [np.mean(centered[:, :, a]*centered[:, :, b], axis=1)/(std[:, a]*std[:, b]) for a, b in pairs]
    lag = values[:, :-1, 2]-values[:, :-1, 2].mean(axis=1, keepdims=True)
    later = values[:, 1:, 2]-values[:, 1:, 2].mean(axis=1, keepdims=True)
    persistence = np.mean(lag*later, axis=1)/(lag.std(axis=1)*later.std(axis=1))
    return np.column_stack([simple.mean(axis=1), std, *corr,
        np.mean(simple[:, :, 0] <= -.15, axis=1), np.mean(simple[:, :, 1] <= -.05, axis=1),
        np.mean(simple[:, :, 2] < 0, axis=1),
        np.mean((simple[:, :, 0]<0)&(simple[:, :, 1]<0), axis=1),
        np.mean((simple[:, :, 0]<0)&(simple[:, :, 2]>=.06), axis=1), persistence])


names = ["equitySimpleMean", "bondSimpleMean", "cpiSimpleMean", "equityLogStd", "bondLogStd", "cpiLogStd",
         "equityBondLogCorrelation", "equityCpiLogCorrelation", "bondCpiLogCorrelation", "equityCrashShare",
         "bondLossShare", "deflationShare", "jointStockBondLossShare", "stagflationShare", "inflationLagCorrelation"]
training = logs[years <= 1999]
assessment = logs[years >= 2000]
model = fit(training)
generated = generate(model, 10000, len(assessment), training[-1, 2], 20261013)
simulated_diagnostics = diagnostics(generated)
bands = np.quantile(simulated_diagnostics, [.025, .5, .975], axis=0)
observed_diagnostics = diagnostics(assessment[None, :, :])[0]
checks = [{"metric": name, "observed2000To2025": float(observed_diagnostics[i]),
           "predictiveHistoricalWindowQuantiles": bands[:, i].tolist(),
           "inside95PercentWindowBand": bool(bands[0, i] <= observed_diagnostics[i] <= bands[2, i])}
          for i, name in enumerate(names)]
rolling = []
for index in range(40, len(years)):
    candidate = fit(logs[:index])
    score = density_and_coverage(logs[index:index+1], candidate, logs[index-1:index, 2])
    independent = density_and_coverage(logs[index:index+1], candidate, logs[index-1:index, 2], True)
    rolling.append({"year": int(years[index]), "jointLogScore": score["meanLogPredictiveDensity"],
                    "independentLogScore": independent["meanLogPredictiveDensity"],
                    "coverage90": score["marginal90PercentCoverage"]})
eras = []
for first, last in [(1928, 1949), (1950, 1979), (1980, 1999), (2000, 2025)]:
    values = logs[(years>=first)&(years<=last)]
    eras.append({"first": first, "last": last, "observations": len(values),
                 "simpleMeans": np.expm1(values).mean(axis=0).tolist(),
                 "logStandardDeviations": values.std(axis=0).tolist(),
                 "logCorrelation": np.corrcoef(values, rowvar=False).tolist(),
                 "worstSimpleReturn": np.expm1(values).min(axis=0).tolist()})
result = {"id": "locked-annual-assessment-2026-10-13-v1", "sourceSha256": hashlib.sha256(source.read_bytes()).hexdigest(),
    "observations": len(years), "numpyVersion": np.__version__, "seed": 20261013,
    "sourceExposure": "All 1928-2025 data previously exposed. These are retrospective assessments, not unseen validation or a forecast guarantee.",
    "fit1928To1999": serializable(model), "fullHistoryReference": serializable(fit(logs)),
    "assessment2000To2025": density_and_coverage(assessment, model, logs[71:-1, 2]),
    "independentAssessment2000To2025": density_and_coverage(assessment, model, logs[71:-1, 2], True),
    "predictiveWindowDiagnostics": checks, "rolling": {"observations": len(rolling),
        "meanJointLogScore": float(np.mean([r["jointLogScore"] for r in rolling])),
        "meanIndependentLogScore": float(np.mean([r["independentLogScore"] for r in rolling])),
        "marginal90PercentCoverage": np.mean([r["coverage90"] for r in rolling], axis=0).tolist()},
    "eras": eras,
    "conclusion": "Retain the transparent signed-dependence annual family as a historical reference. It omits asset serial dependence, tail regimes and structural change; require historical/block and parameter/real-return stress alongside conditional simulations. No tuned complex model or future-probability claim.",
    "uncertainty": "Monte Carlo bands describe sampling variation under the fitted retrospective law. Existing five-year block parameter ranges are separately retained; overlapping cohorts are not independent samples.",
    "rawSeriesRedistributed": False}
destination.write_text(json.dumps(result, indent=2, allow_nan=False)+"\n")
print(json.dumps({"observations": len(years), "diagnostics": len(checks),
    "outside95PercentWindowBands": [r["metric"] for r in checks if not r["inside95PercentWindowBand"]],
    "rolling": result["rolling"], "output": str(destination)}))
