import pandas as pd

df = pd.read_csv("data/state_summary_2022_2024.csv", dtype = {"state_id": str})

df_2024 = df[df["year"] == 2024].copy()

df_2024.to_csv("data/state_summary_2024.csv", index = False)

print(df_2024.head())


