"""Empirical-Bayes beta-binomial provider profiling."""
from pathlib import Path
import numpy as np
import pandas as pd
from scipy import sparse
from scipy.optimize import minimize
from scipy.special import betaln, digamma, expit
from scipy.stats import betabinom, beta
from sklearn.preprocessing import OneHotEncoder

COLS=['npi','year','state','specialty','total_claims','opioid_claims','bene_avg_age','bene_avg_risk','ruca','majority_county_fips']
SCORED=['npi','year','state','anomaly_score','anomaly_flag','alternative_score','iforest_flag']
def load_ny(data_dir):
    data_dir=Path(data_dir)
    def read_ny(path,cols,dtypes):
        return pd.concat([c.loc[c.state.eq('NY')] for c in pd.read_csv(path,usecols=cols,dtype=dtypes,chunksize=200_000)],ignore_index=True)
    scored=read_ny(data_dir/'providers_scored_2022_2024.csv',SCORED,{'npi':str})
    frames=[]
    for year in (2022,2023,2024):
        raw=read_ny(data_dir/f'providers_{year}.csv',COLS,{'npi':str,'majority_county_fips':str})
        s=scored.loc[scored.year.eq(year)].drop(columns='state')
        d=raw.merge(s,on=['npi','year'],validate='one_to_one')
        assert len(d)==len(s), 'Scored NY records failed to join'
        frames.append(d)
    d=pd.concat(frames,ignore_index=True)
    for c in ['total_claims','opioid_claims']:
        assert d[c].notna().all() and (d[c]%1==0).all()
        d[c]=d[c].astype('int64')
    assert ((d.total_claims>0)&(d.opioid_claims>=0)&(d.opioid_claims<=d.total_claims)).all()
    d['opioid_rate']=d.opioid_claims/d.total_claims
    return d

class Design:
    def __init__(self,context=False): self.context=context
    def categories(self,d):
        r=pd.to_numeric(d.ruca,errors='coerce').fillna(-1).astype(int)
        rural=np.select([r.between(1,3),r.between(4,6),r.between(7,9),r.eq(10)],['metro','micropolitan','small_town','rural'],default='unknown')
        return pd.DataFrame({'specialty':d.specialty.fillna('unknown').astype(str).to_numpy(),'county':d.majority_county_fips.fillna('unknown').astype(str).to_numpy(),'rurality':rural})
    def group(self,d):
        cat=self.categories(d)
        return pd.DataFrame({c:cat[c].where(cat[c].isin(self.keep[c]),'__OTHER__') for c in cat})
    def fit(self,d):
        cat=self.categories(d); self.keep={c:set(cat[c].value_counts().loc[lambda x:x>=50].index) for c in cat}
        num=d[['bene_avg_age','bene_avg_risk']].apply(pd.to_numeric,errors='coerce'); self.med=num.median(); num=num.fillna(self.med); self.mean=num.mean(); self.std=num.std().replace(0,1)
        cat=self.group(d); self.sp=OneHotEncoder(handle_unknown='ignore').fit(cat[['specialty']]); self.geo=OneHotEncoder(handle_unknown='ignore').fit(cat[['county','rurality']]) if self.context else None
        return self
    def transform(self,d):
        cat=self.group(d); sp=self.sp.transform(cat[['specialty']]).tocsr(); Z=sparse.hstack([np.ones((len(d),1)),sp],format='csr'); X=Z.copy()
        if self.context:
            num=d[['bene_avg_age','bene_avg_risk']].apply(pd.to_numeric,errors='coerce'); num=((num.fillna(self.med)-self.mean)/self.std).to_numpy()
            X=sparse.hstack([X,self.geo.transform(cat[['county','rurality']]),num],format='csr')
        return X,Z

class EmpiricalBayes:
    """Regularized marginal likelihood with plug-in hyperparameters (not full Bayes)."""
    def __init__(self,context=False): self.context=context
    def fit(self,d):
        self.design=Design(self.context).fit(d); X,Z=self.design.transform(d)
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
        self.w=res.x; self.m=m; self.fit_info={'iterations':res.nit,'objective':res.fun,'converged':bool(res.success)}
        return self
    def params(self,d):
        X,Z=self.design.transform(d); mu=expit(np.clip(X@self.w[:self.m],-20,20)); phi=np.exp(np.clip(Z@self.w[self.m:],-8,12)); return mu*phi,(1-mu)*phi
    def score(self,d):
        a,b=self.params(d); n=d.total_claims.to_numpy(); y=d.opioid_claims.to_numpy()
        q=np.ones(len(d)); pos=y>0
        # Swapped beta shapes avoid subtracting a CDF close to one.
        q[pos]=betabinom.cdf(n[pos]-y[pos],n[pos],b[pos],a[pos]); q=np.clip(q,1e-300,1.)
        pa=a+y; pb=b+n-y
        return pd.DataFrame({'expected_rate':a/(a+b),'expected_claims':n*a/(a+b),'predictive_zero':betabinom.pmf(0,n,a,b),'tail_probability':q,'score':-np.log10(q),'posterior_rate':pa/(pa+pb),'posterior_lo':beta.ppf(.025,pa,pb),'posterior_hi':beta.ppf(.975,pa,pb),'alpha':a,'beta':b},index=d.index)

def add_scores(d,model,prefix): return d.join(model.score(d).add_prefix(prefix+'_'))
def validation_cutoff(scores,fraction=.0125): return float(np.quantile(scores,1-fraction,method='higher'))
def top_k_mask(d,col,k): return d.index.isin(d.sort_values([col,'npi'],ascending=[False,True],kind='stable').index[:k])
