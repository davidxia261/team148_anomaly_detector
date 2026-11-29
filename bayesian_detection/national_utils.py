"""Nationwide extension of the NY empirical-Bayes workflow. No MCMC required."""
from pathlib import Path
from itertools import combinations
import time
import json
import numpy as np
import pandas as pd
from scipy import sparse
from scipy.optimize import minimize
from scipy.special import betaln, digamma, expit
from scipy.stats import betabinom, beta, spearmanr, fisher_exact
from sklearn.preprocessing import OneHotEncoder

FIPS=dict(zip('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(),'01 02 04 05 06 08 09 10 11 12 13 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 44 45 46 47 48 49 50 51 53 54 55 56'.split()))
MODELS={'stat':'anomaly_flag','iforest':'iforest_flag','eb':'eb_flag','ctx':'ctx_flag'}
LABELS={'stat':'Statistical','iforest':'Isolation Forest','eb':'Empirical Bayes','ctx':'Context adjusted'}
DTYPES={'NPI':str,'EXCLDATE':str,'REINDATE':str,'npi':str,'county_fips':str,'majority_county_fips':str,'state_id':str}
SCORED=['npi','year','state','specialty','total_claims','opioid_claims','county_fips','peer_level','anomaly_score','anomaly_flag','alternative_score','iforest_flag']
ANNUAL=['npi','year','state','specialty','total_claims','opioid_claims','majority_county_fips','bene_avg_age','bene_avg_risk','ruca']

def read(path,**kwargs):
    return pd.read_csv(path,dtype=DTYPES,**kwargs)

def flag(s):
    v=s.astype(str).str.lower().map({'true':True,'false':False,'1':True,'0':False,'1.0':True,'0.0':False})
    if v.isna().any(): raise ValueError('Unexpected/missing flag')
    return v.astype(bool)

def prepare(data,out):
    data,out=Path(data),Path(out); out.mkdir(parents=True,exist_ok=True)
    s=read(data/'providers_scored_2022_2024.csv',usecols=SCORED)
    assert not s.duplicated(['npi','year']).any()
    assert s.state.isin(FIPS).all(), 'Unexpected state: inspect geographic scope'
    audit=[]
    for year in (2022,2023,2024):
        a=read(data/f'providers_{year}.csv',usecols=ANNUAL)
        sy=s.loc[s.year.eq(year)].copy()
        d=sy.merge(a,on=['npi','year'],how='left',validate='one_to_one',indicator=True,suffixes=('','_annual'))
        assert d._merge.eq('both').all(), 'Unmatched scored records'
        for c in ['state','total_claims','opioid_claims']:
            assert d[c].eq(d[c+'_annual']).all(), f'Mismatch: {c}'
        assert d.county_fips.fillna('').eq(d.majority_county_fips.fillna('')).all()
        spec_diff=int(d.specialty.fillna('').ne(d.specialty_annual.fillna('')).sum())
        # Use scored specialty for consistent comparison; preserve audited count of differences.
        d=d.drop(columns=['_merge','state_annual','specialty_annual','total_claims_annual','opioid_claims_annual'])
        for c in ['total_claims','opioid_claims']:
            assert d[c].notna().all() and (d[c]%1==0).all()
            d[c]=d[c].astype('int64')
        assert ((d.total_claims>0)&(d.opioid_claims>=0)&(d.opioid_claims<=d.total_claims)).all()
        for c in ['anomaly_flag','iforest_flag']: d[c]=flag(d[c])
        d['opioid_rate']=d.opioid_claims/d.total_claims
        valid=d.county_fips.str.fullmatch(r'\d{5}',na=False)&d.county_fips.str[:2].eq(d.state.map(FIPS))
        audit.append(dict(year=year,annual_rows=len(a),matched_rows=len(d),specialty_mismatches=spec_diff,missing_county=int(d.county_fips.isna().sum()),invalid_or_cross_state_county=int((d.county_fips.notna()&~valid).sum()),zero_fraction=(d.opioid_claims==0).mean(),iforest_score_coverage=d.alternative_score.notna().mean()))
        d['majority_county_fips']=d.county_fips.where(valid)
        d.to_csv(out/f'us_modeling_{year}.csv',index=False)
        print(year,len(d),'saved',flush=True)
        del a,d,sy
    audit=pd.DataFrame(audit); audit.to_csv(out/'join_audit.csv',index=False); return audit

class Design:
    def __init__(self,context=False,min_group=50): self.context=context; self.min_group=min_group
    def categories(self,d):
        r=pd.to_numeric(d.ruca,errors='coerce').fillna(-1).astype(int)
        rural=np.select([r.between(1,3),r.between(4,6),r.between(7,9),r.eq(10)],['metro','micropolitan','small_town','rural'],default='unknown')
        return pd.DataFrame({'specialty':d.specialty.fillna('unknown').astype(str).to_numpy(),'state':d.state.fillna('unknown').astype(str).to_numpy(),'county':d.majority_county_fips.fillna('unknown').astype(str).to_numpy(),'rurality':rural})
    def group(self,d):
        cat=self.categories(d); return pd.DataFrame({c:cat[c].where(cat[c].isin(self.keep[c]),'__OTHER__') for c in cat})
    def fit(self,d):
        cat=self.categories(d); self.keep={c:set(cat[c].value_counts().loc[lambda x:x>=self.min_group].index) for c in cat}
        num=d[['bene_avg_age','bene_avg_risk']].apply(pd.to_numeric,errors='coerce'); self.med=num.median(); num=num.fillna(self.med); self.mean=num.mean(); self.std=num.std().replace(0,1)
        cat=self.group(d); self.sp=OneHotEncoder(handle_unknown='ignore').fit(cat[['specialty']]); self.geo=OneHotEncoder(handle_unknown='ignore').fit(cat[['state','county','rurality']]) if self.context else None
        return self
    def transform(self,d):
        cat=self.group(d); sp=self.sp.transform(cat[['specialty']]).tocsr(); Z=sparse.hstack([np.ones((len(d),1)),sp],format='csr'); X=Z.copy()
        if self.context:
            num=d[['bene_avg_age','bene_avg_risk']].apply(pd.to_numeric,errors='coerce'); num=((num.fillna(self.med)-self.mean)/self.std).to_numpy()
            X=sparse.hstack([X,self.geo.transform(cat[['state','county','rurality']]),num],format='csr')
        return X,Z

class EmpiricalBayes:
    def __init__(self,context=False,min_group=50): self.context=context; self.min_group=min_group
    def fit(self,d):
        start=time.perf_counter(); self.design=Design(self.context,self.min_group).fit(d); X,Z=self.design.transform(d)
        y=d.opioid_claims.to_numpy(); n=d.total_claims.to_numpy(); m=X.shape[1]; k=Z.shape[1]
        prior=np.zeros(m+k); prior[0]=-3.; prior[m]=np.log(10.)
        sd=np.ones(m+k); sd[0]=5.; sd[m]=3.; sd[1:k]=2.; sd[m+1:]=1.5
        def objective(w):
            eta=X@w[:m]; logphi=Z@w[m:]; mu=expit(np.clip(eta,-20,20)); phi=np.exp(np.clip(logphi,-8,12)); a=mu*phi; b=(1-mu)*phi
            ll=betaln(y+a,n-y+b)-betaln(a,b)
            da=digamma(y+a)-digamma(n+a+b)-digamma(a)+digamma(a+b)
            db=digamma(n-y+b)-digamma(n+a+b)-digamma(b)+digamma(a+b)
            ge=(da-db)*phi*mu*(1-mu)*(np.abs(eta)<20); gp=(da*a+db*b)*((logphi>-8)&(logphi<12))
            delta=(w-prior)/sd
            return -ll.sum()+.5*(delta@delta), -np.r_[X.T@ge,Z.T@gp]+delta/sd
        res=minimize(objective,prior,jac=True,method='L-BFGS-B',options={'maxiter':1000,'ftol':1e-9,'maxcor':15})
        if not res.success: raise RuntimeError(str(res.message))
        self.w=res.x; self.m=m; self.fit_info={'iterations':res.nit,'objective':res.fun,'converged':bool(res.success),'seconds':time.perf_counter()-start,'training_n':len(d),'mean_parameters':m,'dispersion_parameters':k}; return self
    def params(self,d):
        X,Z=self.design.transform(d); mu=expit(np.clip(X@self.w[:self.m],-20,20)); phi=np.exp(np.clip(Z@self.w[self.m:],-8,12)); return mu*phi,(1-mu)*phi
    def score(self,d):
        a,b=self.params(d); n=d.total_claims.to_numpy(); y=d.opioid_claims.to_numpy(); q=np.ones(len(d)); pos=y>0
        q[pos]=betabinom.cdf(n[pos]-y[pos],n[pos],b[pos],a[pos]); q=np.clip(q,1e-300,1.)
        pa=a+y; pb=b+n-y
        out=pd.DataFrame({'expected_rate':a/(a+b),'predictive_zero':betabinom.pmf(0,n,a,b),'tail_probability':q,'score':-np.log10(q),'posterior_rate':pa/(pa+pb),'posterior_lo':beta.ppf(.025,pa,pb),'posterior_hi':beta.ppf(.975,pa,pb),'alpha':a,'beta':b},index=d.index)
        if not np.isfinite(out.to_numpy()).all(): raise ValueError('Nonfinite predictions; inspect batch')
        return out

def score_year(source,dest,models,batch=25000):
    dest=Path(dest); tmp=dest.with_suffix('.tmp'); start=time.perf_counter()
    for i,d in enumerate(read(source,chunksize=batch)):
        for p,m in models.items(): d=d.join(m.score(d).add_prefix(p+'_'))
        d.to_csv(tmp,index=False,mode='w' if i==0 else 'a',header=i==0)
        if (i+1)%4==0: print(f'{(i+1)*batch:,} rows processed; {time.perf_counter()-start:.1f}s',flush=True)
    tmp.replace(dest); print('Saved',dest,'seconds',round(time.perf_counter()-start,1),flush=True)

def add_flags(source,dest,cutoffs,batch=50000):
    dest=Path(dest); tmp=dest.with_suffix('.tmp')
    for i,d in enumerate(read(source,chunksize=batch)):
        for p,c in cutoffs.items(): d[p+'_flag']=d[p+'_score'].ge(c)
        d.to_csv(tmp,index=False,mode='w' if i==0 else 'a',header=i==0)
    tmp.replace(dest)

def aggregate(d,keys,models):
    ag={'n_providers':('npi','size'),'opioid_claims':('opioid_claims','sum'),'total_claims':('total_claims','sum')}
    ag.update({p+'_flagged':(MODELS[p],'sum') for p in models})
    g=d.groupby(keys,dropna=False).agg(**ag).reset_index()
    for p in MODELS:
        g[p+'_rate_pct']=100*g[p+'_flagged']/g.n_providers if p in models else np.nan
        if p not in models: g[p+'_flagged']=np.nan
    return g

def agreement(d,models):
    rows=[]
    for a,b in combinations(models,2):
        x=flag(d[MODELS[a]]); y=flag(d[MODELS[b]]); both=int((x&y).sum()); union=int((x|y).sum())
        rows.append(dict(model_a=a,model_b=b,both=both,union=union,jaccard=both/union if union else np.nan))
    return pd.DataFrame(rows)

def top_k(d,columns,fraction=.01):
    k=max(1,int(len(d)*fraction)); sets={c:set(d.sort_values([c,'npi'],ascending=[False,True],kind='stable').index[:k]) for c in columns}
    return pd.DataFrame([dict(model_a=a,model_b=b,k=k,overlap=len(sets[a]&sets[b]),overlap_fraction=len(sets[a]&sets[b])/k) for a,b in combinations(columns,2)])

def mortality_join(county,data):
    mort=read(Path(data)/'opioid_mortality_2022_2024.csv'); assert not mort.duplicated(['county_fips','year']).any()
    return county.merge(mort,on=['county_fips','year'],how='left',validate='many_to_one',indicator='mortality_join')
