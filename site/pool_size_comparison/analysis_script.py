"""Matched 200-vs-2000 encoder pool comparisons from existing summaries only."""
from __future__ import annotations
import hashlib
import html
import json
import os
from pathlib import Path
import shutil

os.environ.setdefault('MPLBACKEND','Agg')
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

ROOT=Path(__file__).resolve().parent
EXPERIMENT=ROOT.parent/'word-vector-averaging-experiments/data/pool_size_comparison_20261110'
RUN=ROOT/'data/encoder_pool_size_gallery_20261118'
SITE=ROOT/'plots/encoder_sense_comparison'
MODELS=['FacebookAI_xlm-roberta-base','FacebookAI_xlm-roberta-large','google-bert_bert-base-uncased','pierluigic_xl-lexeme']
NAMES=dict(zip(MODELS,['XLM-R base','XLM-R large','BERT base','XL-Lexeme']))
POSES=['NOUN','VERB','ADJ','ADV']
METRICS=['prt','apd','dispersion_first','dispersion_both']
LABELS=dict(prt='PRT cosine distance',apd='APD',dispersion_first='Dispersion A (n usages)',dispersion_both='Dispersion A+B (2n usages; supplementary)')
NS=list(range(1,21))+list(range(30,101,10))
KEYS=['corpus','pos','target','model','variant','pool','n']
B=1000
SEED=20261118
NOTE='''<p>Compare sampling pools containing <strong>200 versus 2,000 usages</strong>, with sample size n=1–100 per side and 100 repetitions at each n. Pool size is not the number of repetitions. These views use the four encoders’ last layers and NOUN, VERB, ADJ and ADV.</p>
<p>The 200-vector control is the first 200 valid vectors from the same shuffled 2,000-vector collection. Both pool sizes use the same fitted standardization statistics. Identical eligible words are retained across both pools, both embedding variants, all four encoders and all sample sizes within each corpus/POS. These cohorts can differ from other website sections. Pooled Reddit has no completed 2,000-pool summaries; its separate 2015 and 2017 results are shown.</p>
<p>Top panels show the equal-word mean of per-word scores averaged over 100 repetitions. Bottom panels show the mean of each word’s sample SD over repetitions. Paired differences are 2,000-pool minus 200-pool; negative repetition-SD differences indicate less draw-to-draw variation. PRT is distance, 1 − stored similarity. Dispersion A at n=1 is zero by construction. At n=100, the two samples exhaust the 200-vector pool: combined-sample dispersion then has essentially zero repetition variation by construction, while the 2,000-pool still allows different combined samples. This finite-pool effect is not an accuracy advantage.</p>
<p>Shading is a <strong>pointwise 95% percentile bootstrap interval across words</strong> (1,000 resamples). Whole word curves are resampled with identical word draws across pool sizes, variants and models; differences are paired before estimating intervals. These are not simultaneous curve bands, across-word SD bands or intervals for individual usages. Inference is conditional on the selected eligible vocabulary and saved per-word averages.</p>'''


def load_sources(sources):
    frames=[]
    cols=['corpus','lemma','pos','model','layer','n','iterations_count']+[m+s for m in METRICS for s in ['','_std','_count']]
    for source in sources:
        for chunk in pd.read_csv(source['path'],sep='\t',usecols=cols,chunksize=100_000,keep_default_na=False):
            chunk=chunk[chunk.layer.eq('last')&chunk.model.isin(MODELS)&chunk.pos.isin(POSES)&chunk.n.isin(NS)].copy()
            if chunk.empty:continue
            numeric=[m+s for m in METRICS for s in ['','_std','_count']]
            chunk[numeric]=chunk[numeric].apply(pd.to_numeric,errors='raise')
            chunk['valid']=np.isfinite(chunk[numeric].to_numpy()).all(axis=1)&chunk.iterations_count.eq(100)
            chunk['valid']&=chunk[[m+'_count' for m in METRICS]].eq(100).all(axis=1)
            chunk['valid']&=chunk[[m+'_std' for m in METRICS]].ge(0).all(axis=1)
            chunk['target']=chunk.lemma+'_'+chunk.pos
            chunk['variant']=source['variant'];chunk['pool']=source['pool'];chunk['prt']=1-chunk['prt']
            frames.append(chunk[KEYS+['lemma','layer','valid']+METRICS+[m+'_std' for m in METRICS]])
        print('LOADED_POOL_SUMMARY',source['pool'],source['variant'],Path(source['path']).name,flush=True)
    if not frames:raise ValueError('No usable pool-size summaries')
    data=pd.concat(frames,ignore_index=True)
    if data.duplicated(KEYS).any():raise ValueError('Duplicate word/pool/variant/model/n result')
    for col in ['corpus','pos','target','model','variant','lemma','layer']:data[col]=data[col].astype('category')
    return data


def match_cohorts(data):
    group=['corpus','pos','target','model','variant','pool']
    specs=data.groupby(group,observed=True).agg(rows=('n','size'),ns=('n','nunique'),valid=('valid','all')).reset_index()
    good=specs[specs.rows.eq(len(NS))&specs.ns.eq(len(NS))&specs.valid]
    words=good.groupby(['corpus','pos','target'],observed=True).size().rename('specifications').reset_index()
    words=words[words.specifications.eq(len(MODELS)*4)][['corpus','pos','target']]
    candidate=data.groupby(['corpus','pos'],observed=True).target.nunique().rename('candidate_words')
    matched=words.groupby(['corpus','pos'],observed=True).size().rename('matched_words')
    coverage=pd.concat([candidate,matched],axis=1).fillna(0).reset_index()
    coverage['matched_words']=coverage.matched_words.astype(int);coverage['included']=coverage.matched_words.ge(3)
    words=words.merge(coverage[coverage.included][['corpus','pos']],on=['corpus','pos'],validate='many_to_one')
    selected=data.merge(words,on=['corpus','pos','target'],validate='many_to_one')
    if selected.empty:raise ValueError('No matched pool-size cohorts with at least three words')
    return selected.drop(columns='valid'),coverage


def bootstrap_weights(count,seed,resamples=None):
    if resamples is None:resamples=B
    return np.random.default_rng(seed).multinomial(count,np.full(count,1/count),size=resamples).astype(np.float64)/count


def interval(values,weights):
    draws=weights@values
    lower,upper=np.quantile(draws,[.025,.975],axis=0)
    return values.mean(axis=0),lower,upper,draws


def summarize(data):
    rows=[]
    for (corpus,pos),frame in data.groupby(['corpus','pos'],observed=True,sort=True):
        targets=sorted(frame.target.unique());words=len(targets)
        seed=SEED+int(hashlib.sha256(f'{corpus}|{pos}'.encode()).hexdigest()[:8],16)
        weights=bootstrap_weights(words,seed)
        columns=pd.MultiIndex.from_product([['raw','standardized'],[200,2000],NS],names=['variant','pool','n'])
        for model in MODELS:
            part=frame[frame.model.eq(model)]
            for metric in METRICS:
                for outcome,value in [('mean_score',metric),('repeat_sd',metric+'_std')]:
                    matrix=part.pivot(index='target',columns=['variant','pool','n'],values=value).reindex(index=targets,columns=columns).to_numpy(dtype=np.float64)
                    if not np.isfinite(matrix).all():raise ValueError('Incomplete paired word matrix')
                    mean,lower,upper,draws=interval(matrix,weights)
                    means=mean.reshape(2,2,len(NS));lows=lower.reshape(2,2,len(NS));highs=upper.reshape(2,2,len(NS))
                    boots=draws.reshape(B,2,2,len(NS))
                    for vi,variant in enumerate(['raw','standardized']):
                        for pi,pool in enumerate([200,2000]):
                            for j,n in enumerate(NS):rows.append(dict(corpus=corpus,pos=pos,model=model,layer='last',variant=variant,
                                metric=metric,outcome=outcome,comparison=f'pool{pool}',n=n,mean=means[vi,pi,j],ci_low=lows[vi,pi,j],ci_high=highs[vi,pi,j],words=words))
                        # Identical bootstrap word draws preserve the pool pairing.
                        delta=boots[:,vi,1,:]-boots[:,vi,0,:]
                        lo,hi=np.quantile(delta,[.025,.975],axis=0);point=means[vi,1]-means[vi,0]
                        for j,n in enumerate(NS):rows.append(dict(corpus=corpus,pos=pos,model=model,layer='last',variant=variant,
                            metric=metric,outcome=outcome,comparison='pool2000_minus_pool200',n=n,mean=point[j],ci_low=lo[j],ci_high=hi[j],words=words))
        print('BOOTSTRAPPED',corpus,pos,words,'words',flush=True)
    return pd.DataFrame(rows)


def draw(stats,out):
    records=[];out.mkdir(parents=True,exist_ok=True)
    for (corpus,pos,model,metric),frame in stats.groupby(['corpus','pos','model','metric'],sort=True):
        words=int(frame.words.iloc[0])
        for kind in ['Pool overlays','Paired differences']:
            fig,axes=plt.subplots(2,2,figsize=(12,8),sharex=True,sharey='row',layout='constrained')
            for col,variant in enumerate(['raw','standardized']):
                for row,outcome in enumerate(['mean_score','repeat_sd']):
                    ax=axes[row,col];part=frame[frame.variant.eq(variant)&frame.outcome.eq(outcome)]
                    if kind=='Pool overlays':
                        specifications=[('pool200','200 usages','#2878b5','-'),('pool2000','2,000 usages','#c56a15','--')]
                    else:
                        specifications=[('pool2000_minus_pool200','2,000 − 200','#236f60','-')];ax.axhline(0,color='#555',ls=':',lw=1)
                    for comparison,label,color,style in specifications:
                        points=part[part.comparison.eq(comparison)].sort_values('n')
                        if points.n.tolist()!=NS:raise ValueError('Incomplete plotted curve')
                        ax.plot(points.n,points['mean'],color=color,ls=style,label=label,marker='.',ms=3,lw=1.7)
                        ax.fill_between(points.n.to_numpy(),points.ci_low.to_numpy(),points.ci_high.to_numpy(),color=color,alpha=.16,lw=0)
                    ax.set_title(variant.capitalize());ax.grid(alpha=.2)
                    label=LABELS[metric] if row==0 else 'Mean within-word SD across 100 repetitions'
                    ax.set_ylabel(('Change in ' if kind=='Paired differences' else '')+label)
                    if row==1:ax.set_xlabel('Usages in each sample (n)')
                    if row==0:ax.legend(fontsize=9)
            fig.suptitle(f'{corpus} · {pos} · {NAMES[model]} · last layer\n{kind} · {words:,} matched words · pointwise 95% word-bootstrap intervals',fontsize=12)
            name=f'{"overlays" if kind=="Pool overlays" else "differences"}__{corpus}__{pos}__{model}__{metric}.png'
            fig.savefig(out/name,dpi=125);plt.close(fig)
            records.append(dict(kind=kind,corpus=corpus,pos=pos,model=model,metric=metric,words=words,plot='figures/'+name))
    return records


def gallery(out,records,coverage):
    from integrate_complete_word_convergence import CSS,nav
    filters='<div class="cw-filters">'
    for key in ['kind','corpus','pos','model','metric']:
        options=''.join(f'<option value="{html.escape(v,quote=True)}">{html.escape(NAMES.get(v,LABELS.get(v,v)))}</option>' for v in sorted({r[key] for r in records}))
        filters+=f'<label>{key} <select data-filter="{key}"><option value="">All</option>{options}</select></label>'
    filters+='</div><p><span id="count"></span> · <button id="prev">Previous</button> <button id="next">Next</button> · 12 figures per page</p>'
    cards=[]
    for i,r in enumerate(records):
        attributes=' '.join(f'data-{k}="{html.escape(str(r[k]),quote=True)}"' for k in ['kind','corpus','pos','model','metric'])
        label=f'{r["kind"]} / {r["corpus"]} / {r["pos"]} / {NAMES[r["model"]]} / {LABELS[r["metric"]]}'
        cards.append(f'<article {attributes}'+(' hidden' if i>=12 else '')+f'><h2>{html.escape(label)}</h2><p>{r["words"]:,} matched words; raw and standardized panels.</p><a href="{r["plot"]}"><img loading="lazy" src="{r["plot"]}" alt="{html.escape(label,quote=True)}"></a></article>')
    script='''<script>(()=>{const cards=[...document.querySelectorAll('article[data-kind]')],filters=[...document.querySelectorAll('select[data-filter]')];let page=0;const requested=new URLSearchParams(location.search);for(const f of filters){const v=requested.get(f.dataset.filter);if(v&&[...f.options].some(o=>o.value===v))f.value=v;}function render(reset=false){if(reset)page=0;const matches=cards.filter(a=>filters.every(f=>!f.value||a.dataset[f.dataset.filter]===f.value));page=Math.min(page,Math.max(0,Math.ceil(matches.length/12)-1));const shown=new Set(matches.slice(page*12,page*12+12));cards.forEach(a=>a.hidden=!shown.has(a));document.getElementById('count').textContent=matches.length?`Showing ${page*12+1}–${Math.min(page*12+12,matches.length)} of ${matches.length}`:'No matching figures';document.getElementById('prev').disabled=page===0;document.getElementById('next').disabled=(page+1)*12>=matches.length;}for(const f of filters)f.onchange=()=>render(true);document.getElementById('prev').onclick=()=>{page--;render()};document.getElementById('next').onclick=()=>{page++;render()};render();})();</script>'''
    downloads='<p><a href="curve_statistics.tsv.gz">All curves and intervals</a> · <a href="summary_n100.tsv">Summary at n=100</a> · <a href="selected_words.tsv">Matched word lists</a> · <a href="coverage.tsv">Coverage</a> · <a href="manifest.tsv">Figure manifest</a> · <a href="provenance.json">Settings and sources</a> · <a href="analysis_script.py">Analysis code</a></p>'
    body='<main class="cw-main"><h1>200 versus 2,000 usage pools</h1>'+NOTE+downloads+'<details><summary>Matched vocabulary coverage</summary>'+coverage.to_html(index=False,border=0)+'</details>'+filters+''.join(cards)+script+'</main>'
    style='<style>body{margin:0;background:#fafbfc}table{border-collapse:collapse}td,th{padding:.3rem .6rem;border:1px solid #dbe3e9}details{overflow:auto}</style>'
    (out/'index.html').write_text('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>200 versus 2,000 usage pools</title>'+CSS+style+'</head><body>'+nav('pool_size_comparison/index.html','../',True,True,True)+body+'</body></html>')


def main():
    from integrate_complete_word_convergence import digest,refresh_site,validate_site,bundle_site
    if not (EXPERIMENT/'finished.json').is_file():raise ValueError('Pool-size experiment is not complete')
    if (RUN/'finished.json').exists():print((RUN/'finished.json').read_text());return
    if (RUN/'site_build').exists():raise ValueError('Inspect the previous staging build before retrying')
    RUN.mkdir(parents=True,exist_ok=True);out=RUN/'gallery';out.mkdir(exist_ok=True)
    sources=[]
    for pool in [200,2000]:
        for variant in ['raw','standardized']:
            paths=sorted((EXPERIMENT/f'summarized/pool{pool}/{variant}').glob('*.tsv'))
            if not paths:raise ValueError('Missing pool/variant summaries')
            for path in paths:sources.append(dict(path=str(path),pool=pool,variant=variant,size=path.stat().st_size,mtime_ns=path.stat().st_mtime_ns))
    data,coverage=match_cohorts(load_sources(sources))
    print('MATCHED',data[['corpus','target']].drop_duplicates().shape[0],'corpus/word entries',flush=True)
    data[['corpus','target','lemma','pos']].drop_duplicates().sort_values(['corpus','pos','target']).to_csv(out/'selected_words.tsv',sep='\t',index=False)
    coverage.to_csv(out/'coverage.tsv',sep='\t',index=False)
    stats=summarize(data);del data
    stats.to_csv(out/'curve_statistics.tsv.gz',sep='\t',index=False,compression='gzip')
    stats[stats.n.eq(100)].to_csv(out/'summary_n100.tsv',sep='\t',index=False)
    records=draw(stats,out/'figures');pd.DataFrame(records).to_csv(out/'manifest.tsv',sep='\t',index=False)
    provenance=dict(source_experiment=str(EXPERIMENT),experiment=json.loads((EXPERIMENT/'config.json').read_text()),sources=sources,
        models=MODELS,layer='last',poses=POSES,metrics=METRICS,n=NS,bootstrap_resamples=B,seed=SEED,
        bands='pointwise percentile 95% bootstrap over whole word trajectories, paired across pools/variants/models within each corpus/POS',
        cohort='complete 28 sample sizes and 100 repetitions for every metric, model, pool and embedding variant; >=3 words per corpus/POS',
        prt='cosine distance; 1 - stored similarity',figures=len(records),analysis_script_sha256=digest(__file__))
    (out/'provenance.json').write_text(json.dumps(provenance,indent=2));shutil.copy2(__file__,out/'analysis_script.py')
    gallery(out,records,coverage)
    for source in sources:
        stat=Path(source['path']).stat()
        if (stat.st_size,stat.st_mtime_ns)!=(source['size'],source['mtime_ns']):raise ValueError('Source summaries changed during analysis')
    stage=RUN/'site_build'/SITE.name;shutil.copytree(SITE,stage)
    if (stage/'pool_size_comparison').exists():raise ValueError('Pool-size gallery already exists; inspect before replacing')
    shutil.copytree(out,stage/'pool_size_comparison');refresh_site(stage);pages=validate_site(stage);archive=bundle_site(stage)
    backup=ROOT/'plots/archive/encoder_site_before_pool_gallery_20261118';backup.parent.mkdir(exist_ok=True)
    if backup.exists():raise ValueError('Previous site backup already exists')
    SITE.rename(backup)
    try:
        stage.rename(SITE);archive.replace(ROOT/'plots/encoder_sense_comparison_site.zip')
    except BaseException:
        if SITE.exists():SITE.rename(RUN/'site_build/failed_site')
        backup.rename(SITE);raise
    report=dict(status='complete',figures=len(records),pages=pages,site=str(SITE/'pool_size_comparison/index.html'),
                matched_words=int(coverage.loc[coverage.included,'matched_words'].sum()),previous_site=str(backup))
    (RUN/'finished.json').write_text(json.dumps(report,indent=2)+'\n');print('POOL_GALLERY_READY',json.dumps(report),flush=True)


if __name__=='__main__':main()
