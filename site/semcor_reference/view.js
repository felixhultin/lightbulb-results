/* Fresh gold SemCor: paired variants and shared usage pools, loaded offline by representation. */
(function(){'use strict';
function stats(xs){if(!xs.length)return {mean:NaN,sd:NaN,n:0};const mean=xs.reduce((a,b)=>a+b,0)/xs.length;return {mean,sd:xs.length>1?Math.sqrt(xs.reduce((a,b)=>a+(b-mean)**2,0)/(xs.length-1)):NaN,n:xs.length};}
function effect(a,b){if(a.n<2||b.n<2)return NaN;const p=Math.sqrt(((a.n-1)*a.sd**2+(b.n-1)*b.sd**2)/(a.n+b.n-2));return p>0?(a.mean-b.mean)/p:NaN;}
function hash(s){let h=2166136261;for(const c of String(s)){h^=c.charCodeAt(0);h=Math.imul(h,16777619);}return h>>>0;}

function value(d,i,n,k,s){const j=d.nIndex[n];if(j===undefined||j>=d.offsets[i+1]-d.offsets[i])return NaN;return d.values[(((d.offsets[i]+j)*2+(s.variant==='standardized'?1:0))*2+(s.quantity==='variability'?1:0))*d.metrics+k];}
function select(data,sets,s){
 if(!Number.isInteger(s.bottom)||!Number.isInteger(s.top)||s.bottom<1||s.top<=s.bottom)throw Error('Top sense threshold must exceed the bottom threshold.');
 if(s.mode==='balanced'&&(!Number.isInteger(s.size)||s.size<2))throw Error('Choose at least two words per group.');
 if(!Number.isFinite(s.minfreq)||s.minfreq<1||!Number.isFinite(s.maxfreq)||s.maxfreq<0||(s.maxfreq&&s.maxfreq<s.minfreq))throw Error('Check corpus-frequency limits.');
 const ns=data.n.filter(n=>n<=s.max&&(s.pool!=='20'||n<=10)),meta=data.pools[s.pool];let low=[],high=[];
 for(let i=0;i<data.words.length;i++){
  const w=data.words[i],senses=s.scope==='corpus'?w.senses:meta.senses[i];
  if((s.pos!=='all'&&w.pos!==s.pos)||w.frequency<s.minfreq||(s.maxfreq&&w.frequency>s.maxfreq))continue;
  if(!sets.every(d=>ns.every(n=>Number.isFinite(value(d,i,n,0,s))&&Number.isFinite(value(d,i,n,1,s)))))continue;
  if(senses>=s.top)high.push(i);else if(senses>=1&&senses<=s.bottom)low.push(i);
 }
 const eligible={low:low.length,high:high.length};
 if(s.mode==='balanced'){
  const count=Math.min(s.size,low.length,high.length),sample=(a,g)=>a.slice().sort((i,j)=>(hash(s.seed+'|'+g+'|'+data.words[i].target)-hash(s.seed+'|'+g+'|'+data.words[j].target))||i-j).slice(0,count).sort((a,b)=>a-b);
  low=sample(low,'low');high=sample(high,'high');
 }
 return {low,high,eligible,ns};
}
const api={stats,effect,select,value};if(typeof module!=='undefined')module.exports=api;if(typeof document==='undefined')return;
const data=window.SemcorGoldData,$=id=>document.getElementById(id),colors=['#1976b5','#dc7115','#258950','#a64ca6','#795237','#c13657'];
const labels={prt:'PRT cosine distance',apd:'APD',mse:'MSE',asdm_first:'ASDM: first sample',asdm_other:'ASDM: second sample',asdm_both:'ASDM: combined samples',dispersion_first:'Cosine dispersion: first sample',dispersion_other:'Cosine dispersion: second sample',dispersion_both:'Cosine dispersion: combined samples'};
const fields=['dataset','variant','quantity','pool','scope','metric','pos','max','bottom','top','mode','size','seed','minfreq','maxfreq'];let current=null,ticket=0,activeKeys=new Set();const cache=new Map(),pending=new Map();
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function trim(){while(cache.size>10){const key=[...cache.keys()].find(k=>!activeKeys.has(k));if(key===undefined)break;cache.delete(key);}}
api.register=p=>{
 const raw=atob(p.encoded),bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
 const nIndex=Object.fromEntries(p.n.map((n,i)=>[n,i]));cache.set(p.key,{n:p.n,nIndex,offsets:p.offsets,values:new Float32Array(bytes.buffer),metrics:data.metrics.length});trim();
};
window.SemcorFresh=api;
function load(d,pool){const file=d.files[pool],key=file.key;if(cache.has(key)){const item=cache.get(key);cache.delete(key);cache.set(key,item);return Promise.resolve({...item,model:d.model,layer:d.layer,label:d.label,id:d.id});}
 if(!pending.has(key))pending.set(key,new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=file.path;script.onload=()=>{script.remove();if(!cache.has(key))reject(Error('Missing data after loading '+file.path));else resolve(cache.get(key));};script.onerror=()=>{script.remove();reject(Error('Cannot load offline data '+file.path));};window.PagesData.append(script);}).finally(()=>pending.delete(key)));
 return pending.get(key).then(item=>({...item,model:d.model,layer:d.layer,label:d.label,id:d.id}));}
$('dataset').innerHTML='<option value="all">All six models (common words)</option>'+data.datasets.map(d=>'<option value="'+d.id+'">'+escape(d.label)+'</option>').join('');$('dataset').value='all';
$('metric').innerHTML+=data.metrics.map(m=>'<option value="'+m+'">'+escape(labels[m])+'</option>').join('');
$('max').innerHTML=data.n.map(n=>'<option>'+n+'</option>').join('');$('max').value='20';
$('model-controls').innerHTML=data.models.map((m,i)=>'<label>'+escape(m.name)+'<select id="model-'+i+'">'+m.groups.map(id=>'<option value="'+id+'"'+(id===m.primary?' selected':'')+'>'+escape(data.datasets.find(d=>d.id===id).label.split(' / ')[1])+'</option>').join('')+'</select></label>').join('');
function graph(series,ns,ylabel){
 const finite=series.flatMap(s=>s.values.filter(Number.isFinite));if(!finite.length)return '<p>No estimable values for this selection.</p>';
 const W=630,H=340,L=72,R=20,T=18,B=52;let lo=Math.min(0,...finite),hi=Math.max(0,...finite);if(hi===lo){lo-=.1;hi+=.1;}else{const pad=(hi-lo)*.08;hi+=pad;if(lo<0)lo-=pad;}
 const x=n=>L+(n-ns[0])/(ns[ns.length-1]-ns[0]||1)*(W-L-R),y=v=>T+(hi-v)/(hi-lo)*(H-T-B);let out='<svg viewBox="0 0 '+W+' '+H+'" data-axis-zoom="'+JSON.stringify([ns[0],ns[ns.length-1]===ns[0]?ns[0]+1:ns[ns.length-1],lo,hi,L,R,T,B])+'" role="img" aria-label="'+escape(ylabel)+'"><rect width="100%" height="100%" fill="white"/>';
 for(let t=0;t<=5;t++){const v=lo+(hi-lo)*t/5,yy=y(v);out+='<line x1="'+L+'" x2="'+(W-R)+'" y1="'+yy+'" y2="'+yy+'" stroke="#e1e6e9"/><text x="'+(L-8)+'" y="'+(yy+4)+'" text-anchor="end" font-size="12">'+v.toPrecision(3)+'</text>';}
 for(const n of ns.filter((n,i)=>i===0||i===ns.length-1||n%(ns[ns.length-1]<=10?2:ns[ns.length-1]<=20?5:20)===0)){out+='<text x="'+x(n)+'" y="'+(H-B+22)+'" text-anchor="middle" font-size="12">'+n+'</text>';}
 out+='<text x="'+(W/2)+'" y="'+(H-8)+'" text-anchor="middle" font-size="13">Usages per sample (n)</text><text transform="translate(17 '+(H/2)+') rotate(-90)" text-anchor="middle" font-size="13">'+escape(ylabel)+'</text>';
 for(const s of series){let segment=[];const flush=()=>{if(segment.length)out+='<polyline data-model="'+escape(s.model)+'" data-group="'+s.group+'" fill="none" stroke="'+s.color+'" stroke-width="2" '+(s.group==='low'?'stroke-dasharray="6 4"':'')+' points="'+segment.join(' ')+'"/>';segment=[];};s.values.forEach((v,i)=>{if(Number.isFinite(v))segment.push(x(ns[i])+','+y(v));else flush();});flush();for(let i=0;i<ns.length;i++){if(Number.isFinite(s.values[i]))out+='<circle cx="'+x(ns[i])+'" cy="'+y(s.values[i])+'" r="2" fill="'+s.color+'"><title>'+escape(s.label+' '+s.group+'; n='+ns[i]+'; '+s.values[i])+'</title></circle>';}}
 return out+'</svg>';
}

async function update(){
 const request=++ticket;current=null;api.current=null;$('plots').innerHTML='';$('words').textContent='';$('legend').innerHTML='';$('download-words').disabled=$('download-curves').disabled=true;
 try{
 const s=Object.fromEntries(fields.map(k=>[k,$(k).value]));for(const k of ['max','bottom','top','size','minfreq','maxfreq'])s[k]=Number(s[k]);
 for(const opt of $('max').options)opt.disabled=s.pool==='20'&&Number(opt.value)>10;
 if(s.pool==='20'&&s.max>10){s.max=10;$('max').value='10';}
 $('size').disabled=$('seed').disabled=s.mode==='all';$('all-controls').hidden=s.dataset!=='all';
 const descriptors=s.dataset==='all'?data.models.map((m,i)=>data.datasets.find(d=>d.id===Number($('model-'+i).value))):[data.datasets.find(d=>d.id===Number(s.dataset))];
 activeKeys=new Set(descriptors.map(d=>d.files[s.pool].key));$('status').className='';$('status').textContent='Loading '+descriptors.length+' model(s)…';
 const sets=await Promise.all(descriptors.map(d=>load(d,s.pool)));if(request!==ticket)return;trim();
 const cohort=select(data,sets,s),{low,high,eligible,ns}=cohort,meta=data.pools[s.pool];
 if(!low.length||!high.length)throw Error('No words in one or both groups. Lower maximum n, widen sense thresholds or relax frequency filters.');
 const median=ids=>{const a=ids.map(i=>data.words[i].frequency).sort((a,b)=>a-b),mid=Math.floor(a.length/2);return a.length%2?a[mid]:(a[mid-1]+a[mid])/2;};
 $('status').textContent=sets.length+' model(s), '+s.variant+', '+(s.quantity==='mean'?'mean score':'within-word SD across 100 repetitions')+'. Fixed common cohort: bottom '+low.length+' / '+eligible.low+' eligible; top '+high.length+' / '+eligible.high+' eligible. Median corpus frequency: bottom '+median(low)+', top '+median(high)+'. Gold counts: '+(s.scope==='pool'?'exact selected pool':'full SemCor corpus')+'.';
 $('legend').innerHTML=sets.map(d=>'<span style="color:'+colors[data.models.findIndex(m=>m.key===d.model)]+'">● '+escape(d.label)+'</span>').join('');
 const metrics=s.metric==='primary'?['apd','prt','dispersion_first','dispersion_both']:[s.metric],curves=[];
 $('plots').innerHTML=metrics.map(m=>'<article><h2>'+escape(labels[m])+'</h2><div id="p-'+m+'"></div></article><article><h2>'+escape(labels[m])+' — separation</h2><div id="d-'+m+'"></div></article>').join('');
 for(const metric of metrics){const k=data.metrics.indexOf(metric),scores=[],effects=[];
  sets.forEach(d=>{const sums={},color=colors[data.models.findIndex(m=>m.key===d.model)];
   for(const [group,ids] of [['low',low],['high',high]]){sums[group]=ns.map(n=>stats(ids.map(i=>value(d,i,n,k,s))));scores.push({model:d.model,label:d.label,color,group,values:sums[group].map(a=>a.mean)});}
   const ds=ns.map((n,j)=>n===1&&['dispersion_first','dispersion_other'].includes(metric)?NaN:effect(sums.high[j],sums.low[j]));effects.push({model:d.model,label:d.label,color,group:'high-minus-low',values:ds});
   ns.forEach((n,j)=>{for(const group of ['low','high'])curves.push({model:d.model,representation:d.layer,variant:s.variant,quantity:s.quantity,metric,pos:s.pos,n,group,words:sums[group][j].n,mean:sums[group][j].mean,across_word_sd:sums[group][j].sd,signed_cohens_d:ds[j],repetitions:100,requested_pool:s.pool,gold_count_scope:s.scope,bottom_max:s.bottom,top_min:s.top,selection:s.mode,requested_words_per_group:s.size,seed:s.seed,max_n:s.max,min_corpus_frequency:s.minfreq,max_corpus_frequency:s.maxfreq,annotation_source:'SemCor gold observed synsets',experiment:'semcor_fresh_20261204_v3'});});
  });
  $('p-'+metric).innerHTML=graph(scores,ns,(s.quantity==='mean'?'Mean score':'Mean within-word SD'));$('d-'+metric).innerHTML=graph(effects,ns,(s.quantity==='mean'?'Signed Cohen’s d':'Cohen’s d for repetition SD'));
 }
 const wordRows=[];for(const [group,ids] of [['low',low],['high',high]])for(const i of ids){const w=data.words[i];wordRows.push({target:w.target,lemma:w.lemma,pos:w.pos,group,gold_group_senses:s.scope==='pool'?meta.senses[i]:w.senses,gold_pool_senses:meta.senses[i],gold_corpus_senses:w.senses,corpus_frequency:w.frequency,requested_pool:s.pool,actual_pool:meta.counts[i],pool_seed:meta.seeds[i],synsets_full_corpus:w.synsets.join(';'),gold_count_scope:s.scope,variant:s.variant,quantity:s.quantity,bottom_max:s.bottom,top_min:s.top,selection:s.mode,requested_words_per_group:s.size,seed:s.seed,max_n:s.max,min_corpus_frequency:s.minfreq,max_corpus_frequency:s.maxfreq,models:sets.map(d=>d.model+'/'+d.layer).join(';'),experiment:'semcor_fresh_20261204_v3'});}
 $('words').textContent=wordRows.map(w=>w.group+'\t'+w.target+'\t'+w.gold_group_senses+' group senses\t'+w.corpus_frequency+' corpus usages\t'+w.actual_pool+' pool usages').join('\n');
 current={settings:s,cohort,sets,curves,words:wordRows};api.current=current;
 }catch(e){if(request!==ticket)return;$('status').className='error';$('status').textContent=e.message;$('plots').innerHTML='';}
 if(request===ticket)$('download-words').disabled=$('download-curves').disabled=!current;
}
function download(rows,name){if(!rows.length)return;const columns=Object.keys(rows[0]),cell=v=>'"'+String(typeof v==='number'&&!Number.isFinite(v)?'':v).replaceAll('"','""')+'"',csv=[columns,...rows.map(r=>columns.map(c=>r[c]))].map(r=>r.map(cell).join(',')).join('\r\n')+'\r\n',a=document.createElement('a'),url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
$('download-words').onclick=()=>current&&download(current.words,'semcor_gold_selected_words.csv');$('download-curves').onclick=()=>current&&download(current.curves,'semcor_gold_curves.csv');fields.forEach(id=>$(id).addEventListener('change',update));data.models.forEach((m,i)=>$('model-'+i).addEventListener('change',update));update();
})();
