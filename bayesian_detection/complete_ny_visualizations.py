"""Complete the missing NY pilot figures and nationwide peer-group figure.
Usage: python complete_ny_visualizations.py --data-dir /path/to/input/files
Input CSVs should be in data-dir, except peer summary can also be in visualization_outputs/.
"""
import argparse
from pathlib import Path
import numpy as np
import pandas as pd
import matplotlib.pyplot as plt
from scipy.stats import spearmanr

p=argparse.ArgumentParser(); p.add_argument('--data-dir',type=Path,default=Path('.')); p.add_argument('--outdir',type=Path,default=Path('review_figures')); args=p.parse_args()
D=args.data_dir; O=args.outdir; O.mkdir(parents=True,exist_ok=True)
plt.rcParams.update({'font.size':11,'axes.spines.top':False,'axes.spines.right':False,'figure.dpi':130})
def finish(name):
    plt.tight_layout(); plt.savefig(O/(name+'.png'),dpi=180,bbox_inches='tight'); plt.close()
r=pd.read_csv(D/'ny_bayesian_results_2024.csv',dtype={'npi':str,'majority_county_fips':str})
flags=['anomaly_flag','iforest_flag','eb_flag','ctx_flag']; labels=['Statistical','Isolation forest','Empirical Bayes','Context adjusted']
mat=np.array([[(r[a]&r[b]).sum()/(r[a]|r[b]).sum() for b in flags] for a in flags]); fig,ax=plt.subplots(figsize=(7.5,5.5)); im=ax.imshow(mat,vmin=0,vmax=1,cmap='Blues')
for i in range(4):
    for j in range(4): ax.text(j,i,f'{mat[i,j]:.1%}',ha='center',va='center',color='white' if mat[i,j]>.55 else 'black')
ax.set_xticks(range(4),labels,rotation=25,ha='right'); ax.set_yticks(range(4),labels); ax.set_title('NY 2024 | Detector agreement (Jaccard similarity)',loc='left',pad=15); fig.colorbar(im,ax=ax,label='Jaccard similarity'); finish('08_model_agreement')
peerpath=D/'peer_level_summary_2022_2024.csv'
if not peerpath.exists(): peerpath=D/'visualization_outputs'/peerpath.name
peer=pd.read_csv(peerpath); q=peer.pivot(index='year',columns='peer_level',values='n_providers')[['county','state','national']]; q=q.div(q.sum(axis=1),axis=0)*100
fig,ax=plt.subplots(figsize=(8,4.5)); q.plot.bar(stacked=True,ax=ax,rot=0,width=.58); ax.set_ylabel('Share of scored provider-years (%)'); ax.set_xlabel('Year'); ax.set_title('Nationwide | Geographic peer-group distribution',loc='left',pad=15); ax.legend(title='Peer level',loc='lower center',bbox_to_anchor=(.5,-.28),ncol=3,frameon=False); ax.set_ylim(0,100)
for i,(_,row) in enumerate(q.iterrows()):
    ax.text(i,row.county/2,f'{row.county:.1f}%',ha='center',va='center',color='white'); ax.text(i,row.county+row.state/2,f'{row.state:.1f}%',ha='center',va='center',color='black')
finish('09_geographic_peer_groups')
c=pd.read_csv(D/'ny_bayesian_county_2024.csv',dtype={'county_fips':str}); m=pd.read_csv(D/'ny_opioid_mortality_2024.csv',dtype={'county_fips':str}); c=c.merge(m,on=['county_fips','year'],validate='one_to_one'); c=c[(c.n_providers>=20)&c.mortality_rate_per_100k.notna()].copy(); rho,pv=spearmanr(c.ctx_rate_pct,c.mortality_rate_per_100k)
fig,ax=plt.subplots(figsize=(7.5,4.8)); ax.scatter(c.ctx_rate_pct,c.mortality_rate_per_100k,alpha=.8); ax.set_xlabel('Context-adjusted flagged providers (%)'); ax.set_ylabel('Opioid-involved overdose deaths per 100,000'); ax.set_title('NY 2024 | County mortality and anomaly rates',loc='left',pad=15); ax.text(.98,.97,f'{len(c)} counties | Spearman ρ = {rho:.3f}\np = {pv:.3f}',transform=ax.transAxes,ha='right',va='top',bbox=dict(facecolor='white',alpha=.9,edgecolor='none')); ax.grid(alpha=.15); finish('07_mortality_corrected')
r['prior_weight']=(r.ctx_alpha+r.ctx_beta)/(r.total_claims+r.ctx_alpha+r.ctx_beta); r['absolute_shift_pp']=100*(r.ctx_posterior_rate-r.opioid_rate).abs(); r['claim_group']=pd.cut(r.total_claims,[0,50,100,500,1000,5000,np.inf],labels=['1–50','51–100','101–500','501–1,000','1,001–5,000','>5,000']); q=r.groupby('claim_group',observed=True).prior_weight.quantile([.25,.5,.75]).unstack(); fig,ax=plt.subplots(figsize=(8,4.8)); x=np.arange(len(q)); ax.errorbar(x,100*q[.5],yerr=[100*(q[.5]-q[.25]),100*(q[.75]-q[.5])],fmt='o-',capsize=4); ax.set_xticks(x,q.index,rotation=20,ha='right'); ax.set_ylabel('Prior weight in posterior rate (%)'); ax.set_xlabel('Total Medicare Part D claims'); ax.set_title('NY 2024 | Bayesian shrinkage by prescribing volume',loc='left',pad=15); ax.grid(axis='y',alpha=.2); ax.text(.99,.97,'Median and interquartile range',transform=ax.transAxes,ha='right',va='top'); finish('10_bayesian_shrinkage')
print('Saved 4 figures; corrected mortality:',len(c),rho,pv)
