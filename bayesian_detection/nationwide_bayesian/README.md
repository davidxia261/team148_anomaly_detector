# Nationwide Bayesian anomaly detection — notebooks 07–10

Keep the completed New York notebooks and outputs unchanged. Extract this folder beside your existing `data/` folder. Required source files:

- `providers_2022.csv`, `providers_2023.csv`, `providers_2024.csv`
- `providers_scored_2022_2024.csv`
- `opioid_mortality_2022_2024.csv` (corrected opioid-specific export)
- `leie_updated.csv`
- `counties-10m.json`

From a terminal in this folder:

```bash
conda activate opioid_project
python -m pip install -r requirements.txt
jupyter lab
```

Run notebooks 07, 08, 09, 10 in order using Run All Cells. Set DATA in each notebook if the files are elsewhere, or set OPIOID_DATA before launching Jupyter. Keep the notebook working directory consistent. Outputs and intermediate CSVs require several GB of disk space; keep at least 5–10 GB free. Full exact Beta-Binomial tail scoring is CPU-heavy. No PyMC or GPU required.

## What each notebook does

- 07: one-to-one NPI/year joins and geographic audit; produces `us_modeling_2022.csv`, `us_modeling_2023.csv`, `us_modeling_2024.csv`, `join_audit.csv` in `outputs/`.
- 08: fits both models on the same random sample of 150,000 2022 records (seed 42), scores all 2023 and 2024 records in 25,000-row batches, calibrates thresholds using 2023 only. Writes fitted models, `us_fit_summary.csv`, `us_thresholds.csv`, `us_results_2023.csv`, `us_results_2024.csv`. If resource-limited, set `TRAIN_N` to 50,000 before fitting, then use the same sample size for both models and report it. If changing settings, use a fresh output directory; do not mix old scores and new thresholds. Locally generated model objects can be reloaded after a successful fit. No 2022 Bayesian scores because it is the training year.
- 09: evaluates the held-out 2024 population and produces all six original visualization concepts plus flag-rate comparison, observed/expected, rank changes and shrinkage. Figures in `figures/`; evaluation tables in `outputs/`. Mortality and LEIE comparisons are descriptive; original detectors are not retrained on the temporal split.
- 10: exports aggregate `dashboard_data/` CSVs for D3 (national, state, county, specialty, peer, agreement, histograms, thresholds, shrinkage, model cutoffs). Real-record examples and selected rank changes are saved separately under local `outputs/`, not in the dashboard export. Public deployment should use synthetic examples or separately reviewed disclosure-safe examples; don't publish provider-level outputs or model objects. County-level filtering is available for county summaries; linked specialty/histogram/threshold summaries are national/state-level only. Missing rates and unavailable model/year combinations must be shown as unavailable, not zero.

## Scope and limitations

Regularized plug-in empirical Bayes, not nationwide full MCMC. The contextual model includes specialty, state, county, rurality, standardized age and risk. Sparse categories (<50 training sample rows) are pooled; missing numeric covariates use training medians. County assignments inconsistent with the provider state are excluded from county summaries, not from the provider population. Recorded zero claims retained, pending clarification of suppression. County-level shrinkage and zero-inflation deferred. Current-list LEIE is incomplete as historical ground truth. The statistical detector and Bayesian models have different score scales; continuous Isolation Forest ranking is excluded because of incomplete score coverage. Do not interpret statistical anomalies as proof of misconduct.

## Testing status

All four notebooks' code cells passed an end-to-end smoke test on 2,500 actual sampled provider-year records per year (7,500 total; 2,000 training records). Notebook 10 was rerun successfully after separating local examples from aggregate exports. An additional full-size preparation attempt in this session successfully wrote the 2022 (1,013,977) and 2023 (1,067,559) cohorts before the execution timeout. Full 2024 preparation and full-size training/scoring/evaluation have not been completed in this session. The smoke-test figures and metrics are not nationwide results and are not bundled. Run the full workflow on your machine to obtain reportable national outputs.
