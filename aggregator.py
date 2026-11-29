import pandas as pd
from pathlib import Path
import argparse

p = argparse.ArgumentParser() 
p.add_argument('input')
p.add_argument('--outdir',default='data') 

a = p.parse_args()
out = Path(a.outdir) 

out.mkdir(parents=True,exist_ok=True)
fips = dict(zip('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP PR VI'.split(),'01 02 04 05 06 08 09 10 11 12 13 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 44 45 46 47 48 49 50 51 53 54 55 56 60 66 69 72 78'.split()))
cols = ['npi','year','state','specialty','county_fips','opioid_claims','anomaly_flag','iforest_flag','peer_level']
keys = [['year','state'],['year','state','county_fips'],['year','specialty'],['year'],['year','peer_level']]
parts = [[] for _ in keys]


for df in pd.read_csv(a.input,usecols = cols,dtype = {'county_fips':'string','state':'string','anomaly_flag':'string','iforest_flag':'string'}, chunksize = 200000):
    for col in ['anomaly_flag', 'iforest_flag']:
        v = df[col].str.lower().map({'true':1,'false':0,'1':1,'0':0})
        if v.isna().any(): raise ValueError(f"Unexpected flag value in {col}")
        df[col] = v
        
        
    df['both_flagged'] = df.anomaly_flag*df.iforest_flag
    df['county_fips'] = df.county_fips.str.zfill(5)
    for i,k in enumerate(keys):
        parts[i].append(df.groupby(k,dropna=False).agg(n_providers=('npi','size'),prescriptions = ('opioid_claims','sum'),anomalies = ('anomaly_flag','sum'),iforest_anomalies=('iforest_flag','sum'),both_flagged = ('both_flagged','sum')).reset_index())
        
        
        
for i, (k,name) in enumerate(zip(keys,['state','county','specialty','year','peer_level'])):
    d = pd.concat(parts[i]).groupby(k,dropna=False).sum().reset_index()
    d['anomaly_rate'] = 100 * d.anomalies/d.n_providers
    d['iforest_rate'] = 100*d.iforest_anomalies/d.n_providers
    if name =='state': d.insert(0,'state_id',d.state.map(fips))
    d.to_csv(out/f'{name}_summary_2022_2024.csv',index=False)
    print(name,len(d))
