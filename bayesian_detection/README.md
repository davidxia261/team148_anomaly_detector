# NY opioid prescribing: Bayesian detection pilot

This is a reproducible, context-adjusted empirical-Bayes experiment for CS6242. It uses the team's scored cohort (not all Part D providers), fits 2022, calibrates thresholds on 2023, then evaluates 2024. It does not diagnose wrongdoing.

## Setup
1. Extract this directory next to the `data` directory containing `providers_2022.csv`, `providers_2023.csv`, `providers_2024.csv`, and `providers_scored_2022_2024.csv` (the full CSV, not the truncated Numbers file). Optionally place `mortality_2024.csv` there.
2. In Terminal `cd` into this directory. Activate your existing environment or create a new Python 3.11 environment.
3. `python -m pip install -r requirements.txt`
4. `jupyter lab`
5. Open notebook 01. Change `DATA = Path("../data")` if your files are elsewhere. Choose the Python kernel from your environment. Run cells top to bottom, then proceed through 02–05. The output and figures directories are created automatically. The `bayes_utils.py` module must stay beside the notebooks.
6. Optional: install PyMC and ArviZ (`python -m pip install pymc arviz`), then try notebook 06. This optional proof of concept is not required for the tested workflow.

## Choices and limitations
- The baseline and contextual fits are regularized maximum marginal likelihood / MAP-style empirical Bayes. The provider-rate posterior is Beta; uncertainty in fitted hyperparameters is not propagated. Notebook 06 is the optional full hierarchical MCMC extension.
- Rare training categories (<50 records) pooled, RUCA simplified using primary code, age and risk standardized using training only. No mortality or exclusion data used to train.
- All recorded zeros are retained; original suppression handling must be verified. A zero-heavy distribution may require a hurdle extension. The predictive diagnostics are designed to reveal misspecification.
- Existing scores may be contemporaneous; agreement is descriptive, not a fair prospective accuracy comparison. The IF score is missing for most rows, so flags only for that comparison. Repeat providers can occur across years: the temporal holdout evaluates future records, not necessarily unseen individuals.
- The synthetic perturbation changes only opioid counts and keeps the total fixed, and tests only the two new models. It is not clinical ground truth.
- Keep provider-level outputs internal. The county-level summary may be used for aggregate D3 visualization, with minimum sample sizes and missingness noted. Do not publish provider-level anomaly labels as evidence of misconduct.
