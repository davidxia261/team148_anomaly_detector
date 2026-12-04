import os
import polars as pl
import polars.selectors as cs

years = [2022, 2023, 2024]
raw_dir = "data"
clean_dir = "clean"
output_formats = ["csv", "parquet"] 

states = [
    "AL", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "ID", "IL", "IN", "IA", "KS", "KY", "LA",
    "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND",
    "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
    "AK", "HI", "DC"
]

raw_files = {
    "geo_drug": "Medicare_Part_D_Prescribers_by_Geography_and_Drug_{year}.csv",
    "provider": "Medicare_Part_D_Prescribers_by_Provider_{year}.csv",
    "provider_drug": "Medicare_Part_D_Prescribers_by_Provider_and_Drug_{year}.csv"
}
zip_county_file = "ZIP-COUNTY_03{year}.xlsx"  # HUD zip -> county crosswalk, one per year
county_cols = ["multiple_counties", "majority_county_fips", "majority_res_ratio"]

exclude_generics = ["Buprenorphine Hcl"]   # left out of provider opioid totals (mostly opioid use disorder treatment)
high_potency = ["Fentanyl", "Hydromorphone Hcl", "Oxymorphone Hcl", "Methadone Hcl"]  # high_potency_share

suppressed_fill = 10 # value put in for patient counts CMS hides (true count is 1-10)

read_opts = dict(null_values=["", "NA", "N/A"], infer_schema_length=0) 

provider_cols = { 
    "prscrbr_npi": "npi", # provider's 10-digit National Provider Identifier
    "prscrbr_state_abrvtn": "state",  # practice state (2-letter code)
    "prscrbr_type": "specialty", # provider specialty from Medicare enrollment
    "prscrbr_zip5": "zip_raw",# practice zip as given (cleaned into zip5, then dropped)
    "prscrbr_ruca": "ruca", # rural-urban commuting area code (1 = metro core ... 10 = rural)
    "tot_clms": "total_claims", # all Part D claims incl. refills, every drug
    "tot_benes": "total_benes", # unique Medicare patients with any claim (5 if CMS hid 1-10)
    "bene_avg_age": "bene_avg_age",  # average patient age
    "bene_avg_risk_scre": "bene_avg_risk", # average HCC risk score (1.0 = average, higher = sicker)
    "bene_age_lt_65_cnt": "bene_under_65", # patients under 65 (mostly on Medicare through disability)
    "bene_dual_cnt": "bene_dual", # patients on both Medicare and Medicaid
}

claims_cols = {
    "prscrbr_npi": "npi", 
    "prscrbr_last_org_name": "last_name",
    "prscrbr_first_name": "first_name",
    "prscrbr_state_abrvtn": "state", 
    "prscrbr_type": "specialty", 
    "brnd_name": "brand_name", 
    "gnrc_name": "generic_name", 
    "tot_clms": "claims", 
    "tot_30day_fills": "fills_30day", # claims converted to 30-day equivalents 
    "tot_day_suply": "day_supply", # total days of drug supplied
    "tot_drug_cst": "drug_cost", # total paid by plan + patient + others, in dollars
    "tot_benes": "benes", # unique patients on this drug (5 if CMS hid 1-10)
    "ge65_tot_clms": "ge65_claims", # claims for patients 65+
    "ge65_tot_benes": "ge65_benes",# patients 65+ on this drug (blank if 1-10)
    "ge65_sprsn_flag": "ge65_suppress_flag", # why a 65+ value is blank ("*" = under 11, "#" = hidden so it can't be back-calculated)
}

num_cols = [ 
    "total_claims", "total_benes", "bene_avg_age", "bene_avg_risk", "bene_under_65", "bene_dual",
    "claims", "fills_30day", "day_supply", "drug_cost", "benes", "ge65_claims", "ge65_benes",
]


def raw_path(kind, year):
    return os.path.join(raw_dir, raw_files[kind].format(year=year))


def read(kind, year, cols):
    return(
        pl.scan_csv(raw_path(kind, year), **read_opts)
        .rename(str.lower)
        .select(cs.by_name(list(cols), require_all=False))
        .rename(cols, strict=False) 
        .with_columns(cs.string().str.strip_chars()) 
        .with_columns(cs.by_name(num_cols, require_all=False).cast(pl.Float64, strict=False)) 
        .with_columns(pl.col("state").str.to_uppercase())
    )


def load_zip_county(year):
    return(
        pl.read_excel(os.path.join(raw_dir, zip_county_file.format(year=year)), engine="openpyxl", infer_schema_length=0)
        .rename(str.lower)
        .select(
            pl.col("zip").str.strip_chars().str.zfill(5).alias("zip5"),
            pl.col("geoid").str.strip_chars().str.zfill(5).alias("county_fips"),
            pl.col("res_ratio", "tot_ratio").cast(pl.Float64)
        )
        .sort(["zip5", "res_ratio", "tot_ratio"], descending=[False, True, True])
        .group_by("zip5", maintain_order=True)
        .agg(
            (pl.len() > 1).alias("multiple_counties"),
            pl.col("county_fips").first().alias("majority_county_fips"),
            pl.col("res_ratio").first().round(4).alias("majority_res_ratio")     
        )
    )


def clean_opioid_drugs(year):
    return(
        pl.scan_csv(raw_path("geo_drug", year), **read_opts)
        .rename(str.lower)
        .filter((pl.col("prscrbr_geo_lvl") == "National") & (pl.col("opioid_drug_flag") == "Y"))
        .select(
            pl.col("brnd_name").str.strip_chars().alias("brand_name"),
            pl.col("gnrc_name").str.strip_chars().alias("generic_name"),
            (pl.col("opioid_la_drug_flag") == "Y").alias("is_long_acting")
        )
        .with_columns(pl.col("brand_name").fill_null(pl.col("generic_name")))
        .group_by("brand_name", "generic_name").agg(pl.col("is_long_acting").any()) 
        .with_columns(pl.lit(year).alias("year"))
        .sort("generic_name", "brand_name")
        .collect()
    )


def clean_providers(year, zip_county):
    zip5 = pl.col("zip_raw").str.slice(0, 5).str.zfill(5)
    return(
        read("provider", year, provider_cols)
        .with_columns(
            pl.when(zip5.str.contains(r"^\d{5}$")).then(zip5).alias("zip5"),
            pl.lit(year).alias("year"),
            pl.col("total_benes").is_null().alias("total_benes_suppressed"), 
            pl.col("total_benes").fill_null(suppressed_fill) 
        )
        .drop("zip_raw")
        .filter(pl.col("npi").is_not_null() & pl.col("state").is_in(states)) 
        .unique(subset="npi", keep="first", maintain_order=True) 
        .join(zip_county.lazy(), on="zip5", how="left") 
        .collect()
    )


def clean_opioid_claims(year, opioid_drugs, providers):
    provider_info = providers.select(
        cs.by_name(["npi", "zip5", "majority_county_fips", "total_claims", "bene_avg_risk"], require_all=False)
    )
    return(
        read("provider_drug", year, claims_cols)
        .with_columns(pl.col("brand_name").fill_null(pl.col("generic_name")))
        .join(opioid_drugs.select("generic_name").unique().lazy(), on="generic_name", how="semi") 
        .join(opioid_drugs.select("brand_name", "generic_name", "is_long_acting").lazy(),
              on=["brand_name", "generic_name"], how="left") 
        .filter(pl.col("npi").is_not_null() & (pl.col("claims") > 0) & pl.col("state").is_in(states))
        .with_columns(
            pl.col("is_long_acting").is_null().alias("la_flag_missing"),
            pl.col("benes").is_null().alias("benes_suppressed"), 
            pl.col("benes").fill_null(suppressed_fill), 
            pl.col("generic_name").str.contains("Buprenorphine").alias("is_buprenorphine"),
            pl.lit(year).alias("year")
        )
        .join(provider_info.lazy(), on="npi", how="left")
        .unique()
        .collect()
    )

def add_opioid_totals(providers, claims):
    opioid = (
        claims
        .filter(~pl.col("generic_name").is_in(exclude_generics))
        .group_by("npi")
        .agg(
            pl.col("claims").sum().alias("opioid_claims"),
            pl.col("claims").filter(pl.col("is_long_acting")).sum().alias("la_claims"),
            pl.col("claims").filter(pl.col("generic_name").is_in(high_potency)).sum().alias("hp_claims"),
            pl.col("day_supply").sum().alias("opioid_days"),
            pl.col("drug_cost").sum().alias("opioid_cost"),
            pl.col("benes").sum().alias("opioid_benes"),
            pl.col("generic_name").n_unique().alias("n_unique_opioids")
        )
        .with_columns(
            (pl.col("la_claims") / pl.col("opioid_claims")).round(4).alias("la_share"), # share of claims that are long-acting
            (pl.col("hp_claims") / pl.col("opioid_claims")).round(4).alias("high_potency_share"), # share that are high-potency drugs
            (pl.col("opioid_days") / pl.col("opioid_claims")).round(2).alias("days_per_claim"),# average prescription length
            (pl.col("opioid_claims") / pl.col("opioid_benes")).round(3).alias("claims_per_bene"),# refills per patient
            (pl.col("opioid_cost") / pl.col("opioid_claims")).round(2).alias("cost_per_claim") # average cost per claim
        )
        .drop("la_claims", "hp_claims", "opioid_days", "opioid_cost", "opioid_benes")
    )
    first = ["npi", "year", "state", "specialty", "zip5", "total_claims", "opioid_claims", "opioid_rate_pct"]
    return(
        providers
        .join(opioid, on="npi", how="left")
        .with_columns(pl.col("opioid_claims", "n_unique_opioids").fill_null(0))
        .with_columns((100 * pl.col("opioid_claims") / pl.col("total_claims")).round(2).alias("opioid_rate_pct"))
        .select(*first, cs.exclude(first + county_cols), *county_cols)
    )


def write(df, name):
    os.makedirs(clean_dir, exist_ok=True)
    for fmt in output_formats:
        path = os.path.join(clean_dir, f"{name}.{fmt}")
        if fmt == "parquet":
            df.write_parquet(path, compression="zstd")
        else:
            df.write_csv(path)
        print(f"  wrote {path} ({df.height: } rows)")
    return path


def mb(path):
    return os.path.getsize(path) / 1024**2  


def file_stats(name, df, clean_path, raw=None):
    row = {"dataset": name, "clean_rows": df.height, "clean_cols": df.width, "clean_mb": mb(clean_path)}
    if raw: 
        row["raw_rows"] = pl.scan_csv(raw, **read_opts).select(pl.len()).collect().item()
        row["raw_mb"] = mb(raw)
    return row


if __name__ == "__main__":
    summary, stats, all_providers, all_claims = [], [], [], []

    for year in years:
        print(f"\n=== {year} ===")
        drugs = clean_opioid_drugs(year)
        providers = clean_providers(year, load_zip_county(year))
        claims = clean_opioid_claims(year, drugs, providers)
        providers = add_opioid_totals(providers, claims)
        all_providers.append(providers)
        all_claims.append(claims)

        for kind, name, df in [
            ("geo_drug", f"opioid_drugs_{year}", drugs),
            ("provider", f"providers_{year}", providers),
            ("provider_drug", f"opioid_claims_{year}", claims)
        ]:
            stats.append(file_stats(name, df, write(df, name), raw_path(kind, year)))

        summary.append({
            "year": year,
            "opioid_brand_generic_pairs": drugs.height,
            "providers": providers.height,
            "providers_with_opioids": (providers["opioid_claims"] > 0).sum(),
            "states_kept": providers["state"].n_unique(),
            "providers_missing_zip": providers["zip5"].null_count(),
            "providers_zip_not_in_crosswalk": providers.filter(
                pl.col("zip5").is_not_null() & pl.col("majority_county_fips").is_null()
            ).height,
            "providers_missing_county": providers["majority_county_fips"].null_count(), 
            "opioid_claim_rows": claims.height,
            "opioid_claims_total": claims["claims"].sum(),
            "pct_rows_benes_suppressed": round(100 * claims["benes_suppressed"].mean(), 2),
            "rows_la_flag_missing": claims["la_flag_missing"].sum(),
            "rows_without_provider_match": claims["total_claims"].null_count()
        })

    span = f"{min(years)}_{max(years)}"
    for name, frames in [(f"providers_{span}", all_providers), (f"opioid_claims_{span}", all_claims)]:
        combined = pl.concat(frames, how="diagonal_relaxed")
        stats.append(file_stats(name, combined, write(combined, name)))

    summary = pl.DataFrame(summary)
    write(summary, "cleaning_summary")

    stats = pl.DataFrame(stats).with_columns(
        (100 * pl.col("clean_rows") / pl.col("raw_rows")).round(2).alias("pct_rows_kept"),
        (100 * (1 - pl.col("clean_mb") / pl.col("raw_mb"))).round(2).alias("pct_size_reduction"),
        cs.ends_with("_mb").round(2),
    )
    write(stats, "dataset_stats")

    with pl.Config(tbl_cols=-1, tbl_width_chars=250, tbl_rows=-1):
        print("\n", summary)
        print("\n", stats)
