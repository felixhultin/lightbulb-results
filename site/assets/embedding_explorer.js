/* Kneedle implementation adapted from kneed 0.8.5 (knee_locator.py).
Copyright (c) 2017, Kevin Arvai. All rights reserved.
Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:
1. Redistributions of source code must retain the above copyright notice, this
list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
this list of conditions and the following disclaimer in the documentation and/or
other materials provided with the distribution.
3. Neither the name of the copyright holder nor the names of its contributors
may be used to endorse or promote products derived from this software without
specific prior written permission.
THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN
IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
*/
(function(root) {
  'use strict';
  const core=root.SenseExplorer||(typeof require==='function'?require('./sense_explorer.js'):null);
  function quantile(sorted,p) {const a=(sorted.length-1)*p,i=Math.floor(a);return sorted[i]+(a-i)*(sorted[Math.min(i+1,sorted.length-1)]-sorted[i]);}
  function eligible(data,settings) {
    const points=data.n.map((n,j)=>n<=settings.max?j:-1).filter(j=>j>=0);
    if(!points.length)throw Error('No sample sizes in this range.');
    const indices=[],N=data.n.length,K=(data.metrics||[0,1,2,3]).length,Q=K*2;
    data.targets.forEach((target,i)=>{
      if(settings.allowedTargets&&!settings.allowedTargets.has(target))return;
      if(settings.pool==='200'&&data.pools[i]!==200)return;
      if(settings.pool==='20'&&data.pools[i]!==20)return;
      if(points.every(j=>[0,1].every(v=>Array.from({length:Q},(_,m)=>m).every(m=>Number.isFinite(data.values[((i*2+v)*Q+m)*N+j])))))indices.push(i);
    });
    return {indices,points};
  }
  function select(data,settings) {
    const {indices,points}=eligible(data,settings);let groups,cutoffs=null;
    if(settings.group==='all')groups=[{name:'All words',indices}];
    else if(settings.group==='sense') {
      if(!Number.isInteger(settings.bottom)||!Number.isInteger(settings.top)||settings.bottom<1||settings.top<=settings.bottom)throw Error('Top minimum must exceed the positive integer bottom maximum.');
      groups=[{name:`Top: ≥${settings.top} senses`,indices:indices.filter(i=>data.senses[i]>=settings.top)},
              {name:`Bottom: ≤${settings.bottom} senses`,indices:indices.filter(i=>data.senses[i]>=1&&data.senses[i]<=settings.bottom)}];
    } else if(settings.group==='frequency') {
      const known=indices.filter(i=>data.frequencies[i]>0),values=known.map(i=>data.frequencies[i]).sort((a,b)=>a-b);
      if(values.length<3)throw Error('Too few words with corpus-specific frequency counts.');
      cutoffs=[quantile(values,1/3),quantile(values,2/3)];
      if(cutoffs[0]>=cutoffs[1])throw Error('Frequency cutoffs coincide; choose another group or pool.');
      groups=[{name:`Higher frequency: >${cutoffs[1].toFixed(2)}`,indices:known.filter(i=>data.frequencies[i]>cutoffs[1])},
              {name:`Lower frequency: ≤${cutoffs[0].toFixed(2)}`,indices:known.filter(i=>data.frequencies[i]<=cutoffs[0])}];
    } else throw Error('Unknown word grouping.');
    groups=groups.map(g=>({...g,available:g.indices.length}));
    if(settings.mode==='balanced') {
      if(!Number.isInteger(settings.size)||settings.size<1)throw Error('Sample size must be a positive integer.');
      const count=Math.min(settings.size,...groups.map(g=>g.available));
      groups.forEach(g=>{g.indices=core.sample(g.indices,count,core.hash([data.corpus,data.pos,settings.pool,settings.max].join('|')+'|'+settings.seed+'|'+g.name));});
    }
    if(groups.some(g=>!g.indices.length))throw Error('No words in one or more groups at these settings. Reduce maximum n, change the pool or adjust grouping.');
    return {groups,points,eligible:indices.length,cutoffs};
  }
  function summarize(data,indices,variant,metric,points) {
    const means=points.map(()=>0),m2=points.map(()=>0),N=data.n.length,Q=(data.metrics||[0,1,2,3]).length*2;
    indices.forEach((word,k)=>points.forEach((j,a)=>{const value=data.values[((word*2+variant)*Q+metric)*N+j],delta=value-means[a];means[a]+=delta/(k+1);m2[a]+=delta*(value-means[a]);}));
    return {count:indices.length,mean:means,sd:m2.map(v=>indices.length>1?Math.sqrt(Math.max(0,v/(indices.length-1))):NaN)};
  }
  function sharedSelect(datasets,settings){
    if(!datasets.length)throw Error('Select at least one model.');
    const sets=datasets.map(d=>new Set(eligible(d,settings).indices.map(i=>d.targets[i])));
    const common=new Set([...sets[0]].filter(t=>sets.every(set=>set.has(t))));
    return select(datasets[0],{...settings,allowedTargets:common});
  }
  function pairedSelect(first,second,settings){return sharedSelect([first,second],settings);}
  // Match plotting.find_metric_group_stability_start_n(mode='kneed'):
  // endpoint direction, preferred curvature then fallback, S=1, first knee.
  function stabilization(ns,values,sensitivity=1){
    if(!Number.isFinite(sensitivity)||sensitivity<=0)throw Error('Kneedle sensitivity must be a positive number.');
    if(ns.length!==values.length||ns.some((n,i)=>!Number.isFinite(n)||(i&&n<=ns[i-1])))throw Error('Sample sizes must be finite and strictly increasing.');
    if(ns.length<3||values.some(v=>!Number.isFinite(v)))return null;
    const lo=Math.min(...values),hi=Math.max(...values);if(hi===lo)return null;
    const direction=values[values.length-1]>=values[0]?'increasing':'decreasing',N=ns.length;
    const xs=ns.map(n=>(n-ns[0])/(ns[N-1]-ns[0])),ys=values.map(v=>(v-lo)/(hi-lo));
    let step=0;for(let i=1;i<N;i++)step+=xs[i]-xs[i-1];step=Math.abs(step/(N-1));
    for(const curve of direction==='increasing'?['concave','convex']:['convex','concave']){
      let transformed=ys.slice();
      if(direction==='decreasing'&&curve==='concave')transformed.reverse();
      else if(direction==='decreasing'&&curve==='convex')transformed=ys.map(v=>1-v);
      else if(direction==='increasing'&&curve==='convex')transformed=ys.map(v=>1-v).reverse();
      const diff=transformed.map((v,i)=>v-xs[i]),maxima=new Set(),minima=new Set();
      diff.forEach((v,i)=>{const a=diff[Math.max(0,i-1)],b=diff[Math.min(N-1,i+1)];if(v>=a&&v>=b)maxima.add(i);if(v<=a&&v<=b)minima.add(i);});
      if(!maxima.size)continue;
      let threshold=0,thresholdIndex=0;const first=Math.min(...maxima);
      for(let i=first;i<N-1;i++){
        if(maxima.has(i)){threshold=diff[i]-sensitivity*step;thresholdIndex=i;}
        if(minima.has(i))threshold=0;
        if(diff[i+1]<threshold){
          const reverse=(curve==='convex'&&direction==='increasing')||(curve==='concave'&&direction==='decreasing');
          const index=reverse?N-1-thresholdIndex:thresholdIndex;
          return {n:ns[index],value:values[index],index,direction,curve,sensitivity};
        }
      }
    }
    return null;
  }
  const api={eligible,select,summarize,quantile,pairedSelect,sharedSelect,stabilization};root.EmbeddingExplorer=api;root.DecoderExplorer=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(typeof document==='undefined')return;
  const $=id=>document.getElementById(id),config=JSON.parse($('embedding-config').textContent),cache=new Map(),pending=new Set();
  let activeKeys=[],last=null;
  Object.defineProperty(api,'current',{get:()=>last});
  const modelOrder=Object.keys(config.models),modelColors=['#1688b5','#d88700','#7553a8','#238453','#c43c55','#3a4b60'];
  const colorFor=model=>modelColors[modelOrder.indexOf(model)%modelColors.length];
  const allChoices=new Map(),allControls=document.createElement('fieldset');
  allControls.id='d-all-controls';allControls.className='decoder-controls';allControls.hidden=true;
  allControls.style.margin='1rem 0';
  document.querySelector('.decoder-controls').after(allControls);
  const stabilityControls=document.createElement('div');stabilityControls.style.display='contents';
  stabilityControls.innerHTML='<label>Stabilization points<select id="d-stability"><option value="kneed">Kneedle curve knees</option><option value="none">Hidden</option></select></label><label>Kneedle sensitivity S<input id="d-sensitivity" type="number" min="0.01" step="0.01" value="1" style="width:6rem"></label>';
  document.querySelector('.decoder-controls').appendChild(stabilityControls);
  const stabilityPanel=document.createElement('section');stabilityPanel.id='d-stability-panel';
  stabilityPanel.innerHTML='<h2>Stabilization points</h2><p>Kneedle identifies a bend in each displayed group curve, using the same definition as the stability heatmaps (default S=1). Rings mark detected knees. These are curve-shape estimates, not proof of a plateau. Points use the selected words, quantity and plotted n range; changing those settings can change the knees. Larger S is more conservative. Joint n is the later of a model’s two group knees, and is unavailable if either knee is missing. Raw and standardized variants are calculated separately.</p><p><button id="d-stability-download" disabled>Download stabilization points</button></p><div id="d-stability-table" style="overflow:auto"></div>';
  $('d-plots').after(stabilityPanel);
  const esc=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function status(text,error=false){$('d-status').textContent=text;$('d-status').classList.toggle('error',error);}
  function settings(){return {pool:$('d-pool').value,max:Number($('d-max').value),group:$('d-group').value,bottom:Number($('d-bottom').value),top:Number($('d-top').value),mode:$('d-mode').value,size:Number($('d-size').value),seed:$('d-seed').value,quantity:$('d-quantity').value,stability:$('d-stability').value,sensitivity:Number($('d-sensitivity').value)};}
  function clear(){last=null;$('d-plots').replaceChildren();$('d-counts').textContent='';$('d-legend').textContent='';$('d-words').replaceChildren();$('d-stability-table').replaceChildren();$('d-stability-download').disabled=true;}
  function options(id,values,labels,preferred){const old=$(id).value;$(id).innerHTML=values.map(v=>`<option value="${esc(v)}">${esc(labels?labels[v]:v)}</option>`).join('');$(id).value=values.includes(old)?old:values.includes(preferred)?preferred:values[0];}
  function allEntries(rows){
    const entries=[],parts=['<legend>All models: choose each layer or representation</legend>'];
    modelOrder.forEach((model,index)=>{
      const available=rows.filter(e=>e.model===model),old=allChoices.get(model)||{},methods=[...new Set(available.map(e=>e.method))];
      const preferred=['llama','qwen'].includes(model)?'target_span_mean':'last';
      const method=methods.includes(old.method)?old.method:methods.includes(preferred)?preferred:methods[0];
      const protocols=[...new Set(available.filter(e=>e.method===method).map(e=>e.protocol))];
      const protocol=protocols.includes(old.protocol)?old.protocol:protocols.includes('definition_fixed_padding')?'definition_fixed_padding':protocols[0];
      allChoices.set(model,{method,protocol});
      const entry=available.find(e=>e.method===method&&e.protocol===protocol);if(entry)entries.push(entry);
      parts.push(`<label>${esc(config.models[model])}<select data-all-model="${esc(model)}" data-choice="method" id="d-all-method-${index}">${methods.map(v=>`<option value="${esc(v)}"${v===method?' selected':''}>${esc(config.methods[v])}</option>`).join('')}</select></label>`);
      if(protocols.length>1)parts.push(`<label>${esc(config.models[model])}: definition version<select data-all-model="${esc(model)}" data-choice="protocol" id="d-all-protocol-${index}">${protocols.map(v=>`<option value="${esc(v)}"${v===protocol?' selected':''}>${esc(config.protocols[v])}</option>`).join('')}</select></label>`);
    });
    allControls.innerHTML=parts.join('');
    allControls.querySelectorAll('select').forEach(input=>input.onchange=()=>{
      const old=allChoices.get(input.dataset.allModel)||{};
      allChoices.set(input.dataset.allModel,{...old,[input.dataset.choice]:input.value,...(input.dataset.choice==='method'?{protocol:null}:{})});load();
    });
    return entries;
  }
  function load(){
    clear();const wanted=$('d-pool').value==='20'?20:200;
    const rows=config.entries.filter(e=>e.corpus===$('d-corpus').value&&e.pos===$('d-pos').value&&e.requested_pool===wanted);
    const all=$('d-model2').value==='all';let entries;
    if(all){
      entries=allEntries(rows);
      if(entries.length!==modelOrder.length){activeKeys=[];status('Missing results for one or more models in this corpus/POS/pool. Choose another combination.',true);return;}
    }else{
      const entry=rows.find(e=>['method','protocol','model'].every(k=>e[k]===$('d-'+k).value));
      if(!entry){activeKeys=[];status('No results for this combination.',true);return;}
      const entry2=$('d-model2').value?rows.find(e=>e.model===$('d-model2').value&&e.method===$('d-method2').value&&e.protocol===$('d-protocol2').value):null;
      entries=[entry,entry2].filter(Boolean);
    }
    activeKeys=entries.map(e=>e.key);
    const ns=entries[0].n.filter(n=>entries.every(e=>e.n.includes(n))).map(String);
    options('d-max',ns,null,wanted===20?'10':'100');
    for(const item of entries){
      if(cache.has(item.key)||pending.has(item.key))continue;
      pending.add(item.key);const key=item.key,script=document.createElement('script');script.src=item.path;
      script.onerror=()=>{pending.delete(key);if(activeKeys.includes(key))status('Could not load scores. Keep the extracted website files together.',true);};window.PagesData.append(script);
    }
    render();
  }
  api.register=(key,data)=>{
    data.values=core.decode(data.values);
    if(data.values.length!==data.targets.length*2*data.metrics.length*2*data.n.length||['senses','frequencies','pools'].some(k=>data[k].length!==data.targets.length))throw Error('Inconsistent embedding dataset dimensions');
    cache.set(key,data);pending.delete(key);
    while(cache.size>Math.max(6,activeKeys.length)){
      const oldest=[...cache.keys()].find(k=>!activeKeys.includes(k));if(oldest===undefined)break;cache.delete(oldest);
    }
    if(activeKeys.includes(key))render();
  };
  function cascade(start=0){
    const keys=['corpus','model','method','protocol','pos'];let entries=config.entries.filter(e=>e.requested_pool===($('d-pool').value==='20'?20:200));
    keys.forEach((k,i)=>{if(i>=start)options('d-'+k,[...new Set(entries.map(e=>e[k]))],config[k+'s'],k==='pos'?'NOUN':k==='model'?'FacebookAI_xlm-roberta-base':k==='method'?(['llama','qwen'].includes($('d-model').value)?'target_span_mean':'last'):k==='protocol'?'definition_fixed_padding':null);entries=entries.filter(e=>e[k]===$('d-'+k).value);});
    $('d-protocol').closest('label').hidden=$('d-protocol').options.length<=1;
    comparisonOptions();load();
  }
  function comparisonOptions(){
    let rows=config.entries.filter(e=>e.corpus===$('d-corpus').value&&e.pos===$('d-pos').value&&e.requested_pool===($('d-pool').value==='20'?20:200));
    options('d-model2',['','all',...new Set(rows.map(e=>e.model))],{'':'None','all':'All six models',...config.models});
    const chosen=$('d-model2').value,all=chosen==='all';
    allControls.hidden=!all;
    for(const id of ['model','method','protocol'])$('d-'+id).closest('label').hidden=all||(id==='protocol'&&$('d-protocol').options.length<=1);
    for(const id of ['method2','protocol2'])$('d-'+id).closest('label').hidden=all;

    for(const k of ['method','protocol']){
      rows=rows.filter(e=>e.model===chosen);
      options('d-'+k+'2',[...new Set(rows.map(e=>e[k]))],config[k+'s'],k==='method'?(['llama','qwen'].includes(chosen)?'target_span_mean':'last'):'definition_fixed_padding');
      $('d-'+k+'2').disabled=!chosen;rows=rows.filter(e=>e[k]===$('d-'+k+'2').value);
    }
    $('d-protocol2').closest('label').hidden=all||$('d-protocol2').options.length<=1;
  }
  function plot(ns,title,series,limits,showBand){
    const W=600,H=340,L=72,R=18,T=35,B=53,min=ns[0],max=ns[ns.length-1];
    const x=n=>max===min?(L+W-R)/2:L+(n-min)/(max-min)*(W-L-R),y=v=>T+(limits[1]-v)/(limits[1]-limits[0])*(H-T-B);
    let svg=`<svg viewBox="0 0 ${W} ${H}" data-axis-zoom="${JSON.stringify([min,max,limits[0],limits[1],L,R,T,B])}" role="img" aria-label="${esc(title)}"><text x="300" y="22" text-anchor="middle" font-weight="600">${esc(title)}</text>`;
    for(let k=0;k<=4;k++){const v=limits[0]+(limits[1]-limits[0])*k/4;svg+=`<line x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}" stroke="#e6ebef"/><text x="${L-8}" y="${y(v)+4}" text-anchor="end">${Number(v.toPrecision(3))}</text>`;}
    for(const n of [...new Set([min,...[5,10,20,40,60,80,100].filter(n=>n>min&&n<max),max])])svg+=`<text x="${x(n)}" y="${H-B+21}" text-anchor="middle">${n}</text>`;
    svg+=`<path d="M${L},${T}V${H-B}H${W-R}" fill="none" stroke="#456"/><text x="300" y="${H-10}" text-anchor="middle">Usages per sample (n)</text>`;
    series.forEach(s=>{const color=colorFor(s.model);
      if(showBand&&s.count>1){const points=ns.map((n,j)=>`${x(n)},${y(s.mean[j]+s.sd[j])}`).concat(ns.map((n,j)=>`${x(n)},${y(s.mean[j]-s.sd[j])}`).reverse());svg+=`<polygon points="${points.join(' ')}" fill="${color}" opacity=".10"/>`;}
      svg+=`<polyline data-model="${esc(s.model)}" data-group="${esc(s.group)}" points="${ns.map((n,j)=>`${x(n)},${y(s.mean[j])}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2" ${s.dashed?'stroke-dasharray="7 4"':''}/>`;
      svg+=ns.map((n,j)=>`<circle cx="${x(n)}" cy="${y(s.mean[j])}" r="2" fill="${color}"/>`).join('');
      if(s.knee)svg+=`<circle class="d-knee" data-model="${esc(s.model)}" data-group="${esc(s.group)}" data-n="${s.knee.n}" cx="${x(s.knee.n)}" cy="${y(s.knee.value)}" r="6" fill="white" stroke="${color}" stroke-width="2.5"><title>${esc(s.name)}: knee n=${s.knee.n}, value=${s.knee.value.toPrecision(6)}</title></circle>`;
    });
    svg+='</svg>';const card=document.createElement('section');card.className='d-chart';card.innerHTML=svg+'<p class="d-chart-hover">Hover for exact values.</p>';
    card.querySelector('svg').onmousemove=event=>{const r=event.currentTarget.getBoundingClientRect(),position=(event.clientX-r.left)/r.width*W,j=event.currentTarget.axisZoom?event.currentTarget.axisZoom.nearest(ns,event):ns.reduce((a,n,i)=>Math.abs(x(n)-position)<Math.abs(x(ns[a])-position)?i:a,0);if(j===null){card.querySelector('.d-chart-hover').textContent='No sampled n in the displayed x range.';return;}card.querySelector('.d-chart-hover').textContent=`n=${ns[j]} · `+series.map(s=>`${s.name}: ${s.mean[j].toPrecision(5)} (across-word SD ${Number.isFinite(s.sd[j])?s.sd[j].toPrecision(5):'unavailable'})`).join(' · ');};return card;
  }
  function render(){
    clear();const datasets=activeKeys.map(key=>cache.get(key));if(!datasets.length||datasets.some(d=>!d)){status('Loading embedding scores…');return;}
    const data=datasets[0],other=datasets[1]||null,s=settings();
    $('d-size').disabled=$('d-seed').disabled=s.mode!=='balanced';$('d-bottom').disabled=$('d-top').disabled=s.group!=='sense';
    let selection;try{selection=sharedSelect(datasets,s);}catch(error){status(error.message,true);return;}
    $('d-stability-panel').hidden=s.stability==='none';$('d-sensitivity').disabled=s.stability==='none';
    if(s.stability!=='none'&&(!Number.isFinite(s.sensitivity)||s.sensitivity<=0)){status('Kneedle sensitivity must be a positive number.',true);return;}
    const {groups,points}=selection,ns=points.map(j=>data.n[j]),band=$('d-band').value==='sd',curves=[],stabilityRows=[];
    const names=datasets.map(d=>`${config.models[d.model]} / ${config.methods[d.method]} / ${config.protocols[d.protocol]}`);
    const scope=datasets.length===2?'both models, ':datasets.length>2?`all ${datasets.length} models, `:'';
    status(`${data.corpus} · ${data.pos} · ${names.join(' versus ')}. Fixed words across ${scope}both variants and every plotted n.`);
    $('d-counts').textContent=`${selection.eligible.toLocaleString()} shared eligible words through n=${s.max}. `+groups.map(g=>`${g.name}: available ${g.available.toLocaleString()}, selected ${g.indices.length.toLocaleString()}`).join(' · ');
    if(datasets.length>1)$('d-counts').textContent+=' · Eligible separately: '+datasets.map(d=>`${config.models[d.model]} ${eligible(d,s).indices.length.toLocaleString()}`).join('; ')+'.';
    $('d-legend').innerHTML=datasets.map(d=>`<span style="display:inline-block;margin:0 1rem .4rem 0"><span style="display:inline-block;width:1.5rem;border-top:3px solid ${colorFor(d.model)};vertical-align:middle"></span> ${esc(config.models[d.model])} / ${esc(config.methods[d.method])}</span>`).join(' ')+`<br>${groups.map((g,i)=>`${i?'Dashed':'Solid'}: ${esc(g.name)}`).join(' · ')} · ${s.quantity==='mean'?'Mean scores':'Mean within-word repetition SD'}.`;
    const targetMaps=datasets.map(d=>new Map(d.targets.map((t,i)=>[t,i])));
    const metrics=data.metrics.filter(m=>datasets.every(d=>d.metrics.includes(m)));
    for(const metric of metrics){
      const stats=[0,1].map(v=>datasets.flatMap((d,a)=>groups.map(g=>{
        const indices=g.indices.map(i=>targetMaps[a].get(data.targets[i])),positions=ns.map(n=>d.n.indexOf(n)),mi=d.metrics.indexOf(metric)+(s.quantity==='variability'?d.metrics.length:0);
        return {...summarize(d,indices,v,mi,positions),name:`${config.models[d.model]} / ${config.methods[d.method]} · ${g.name}`,dashed:groups.indexOf(g)>0,group:g.name,model:d.model,method:d.method,protocol:d.protocol};
      })));
      stats.forEach(series=>series.forEach(a=>{a.knee=s.stability==='kneed'?stabilization(ns,a.mean,s.sensitivity):null;}));
      const limits=collection=>{const extent=collection.flatMap(ss=>ss.flatMap(a=>a.mean.flatMap((v,j)=>{const spread=band&&a.count>1?a.sd[j]:0;return [v-spread,v+spread];}))),lo=Math.min(...extent),hi=Math.max(...extent),pad=(hi-lo)*.06||Math.max(Math.abs(hi)*.06,.001);return [lo-pad,hi+pad];};
      const shared=limits(stats);
      for(let v=0;v<2;v++){
        const title=`${v?'Standardized':'Raw'} · ${config.metrics[metric]}`;
        $('d-plots').appendChild(plot(ns,title,stats[v],$('d-scale').value==='shared'?shared:limits([stats[v]]),band));
        stats[v].forEach(a=>{
          const own=stats[v].filter(b=>b.model===a.model&&b.method===a.method&&b.protocol===a.protocol);
          const joint=groups.length===2&&own.every(b=>b.knee)?Math.max(...own.map(b=>b.knee.n)):'';
          const method=s.stability==='kneed'?'kneed':'none',sensitivity=method==='kneed'?s.sensitivity:'';
          const kneeN=a.knee?a.knee.n:'',kneeValue=a.knee?a.knee.value:'';
          ns.forEach((n,j)=>curves.push([a.model,a.method,a.protocol,v?'standardized':'raw',metric,s.quantity,a.name,n,a.mean[j],Number.isFinite(a.sd[j])?a.sd[j]:'',a.count,method,sensitivity,kneeN,kneeValue,joint]));
          if(method==='kneed')stabilityRows.push({model:a.model,representation:a.method,protocol:a.protocol,variant:v?'standardized':'raw',metric,quantity:s.quantity,group:a.group,words:a.count,curve_min_n:ns[0],curve_max_n:ns[ns.length-1],stabilization_method:method,sensitivity,knee_n:kneeN,knee_value:kneeValue,joint_knee_n:joint,direction:a.knee?a.knee.direction:'',curvature:a.knee?a.knee.curve:'',status:a.knee?'Detected':'Not detected'});
        });
      }
    }
    groups.forEach(g=>{const p=document.createElement('p');p.textContent=g.name+': '+g.indices.map(i=>`${data.targets[i]} (${data.senses[i]||'unknown'} senses, pool ${data.pools[i]})`).join(', ');$('d-words').appendChild(p);});
    if(stabilityRows.length){
      const headings=['Metric','Variant','Model / representation','Group','Knee n','Value at knee','Joint n','Status'];
      $('d-stability-table').innerHTML='<div style="max-height:28rem;overflow:auto"><table><caption>Knees of the displayed '+(s.quantity==='mean'?'mean-score':'mean repetition-SD')+' curves; S='+s.sensitivity+'</caption><thead><tr>'+headings.map(h=>'<th scope="col">'+h+'</th>').join('')+'</tr></thead><tbody>'+stabilityRows.map(r=>'<tr data-model="'+esc(r.model)+'" data-metric="'+esc(r.metric)+'" data-variant="'+r.variant+'">'+[config.metrics[r.metric],r.variant,config.models[r.model]+' / '+config.methods[r.representation],r.group,r.knee_n===''?'—':r.knee_n,r.knee_value===''?'—':Number(r.knee_value.toPrecision(6)),r.joint_knee_n===''?'—':r.joint_knee_n,r.status].map(x=>'<td>'+esc(x)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
      $('d-stability-download').disabled=false;
    }
    last={data,other,datasets,settings:s,selection,curves,stabilization:stabilityRows};
  }
  function download(name,rows){const text=rows.map(row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\r\n')+'\r\n',url=URL.createObjectURL(new Blob([text],{type:'text/csv'})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  function metadataRow(){const d=last.data,s=last.settings,o=last.other;return [d.model,d.corpus,d.method,d.protocol,d.pos,s.pool,s.max,s.group,s.bottom,s.top,s.mode,s.size,s.seed,o?o.model:'',o?o.method:'',o?o.protocol:'',last.datasets.map(x=>x.model).join(' | '),last.datasets.map(x=>x.method).join(' | '),last.datasets.map(x=>x.protocol).join(' | ')];}
  const metadataHeader=['primary_model','corpus','primary_representation','primary_protocol','pos','pool_mode','max_n','grouping','bottom_max','top_min','selection','requested_size','seed','comparison_model','comparison_representation','comparison_protocol','plotted_models','plotted_representations','plotted_protocols'];
  $('d-words-download').onclick=()=>{
    if(!last)return;
    const {data,other,datasets,selection}=last,meta=metadataRow(),maps=datasets.map(d=>new Map(d.targets.map((t,i)=>[t,i])));
    const rows=[[...metadataHeader,'target','sense_count','corpus_frequency','actual_pool','comparison_actual_pool','group',...datasets.map(d=>'actual_pool_'+d.model)]];
    selection.groups.forEach(g=>g.indices.forEach(i=>{
      const pools=datasets.map((d,j)=>d.pools[maps[j].get(data.targets[i])]);
      rows.push([...meta,data.targets[i],data.senses[i]||'',data.frequencies[i]||'',data.pools[i],other?pools[1]:'',g.name,...pools]);
    }));download('embedding_selected_words.csv',rows);
  };
  $('d-curves-download').onclick=()=>{if(last)download('embedding_curves.csv',[[...metadataHeader,'model','representation','protocol','variant','metric','quantity','group','n','mean','across_word_sd','words','stabilization_method','stabilization_sensitivity','knee_n','knee_value','joint_knee_n'],...last.curves.map(row=>metadataRow().concat(row))]);};
  $('d-stability-download').onclick=()=>{if(last&&last.stabilization.length){const keys=Object.keys(last.stabilization[0]);download('embedding_stabilization.csv',[[...metadataHeader,...keys],...last.stabilization.map(row=>metadataRow().concat(keys.map(k=>row[k])))]);}};
  ['corpus','model','method','protocol','pos'].forEach((k,i)=>{$('d-'+k).onchange=()=>cascade(i+1);});
  $('d-model2').onchange=$('d-method2').onchange=()=>{comparisonOptions();load();};$('d-protocol2').onchange=load;
  $('d-pool').onchange=()=>{$('d-max').innerHTML='';cascade();};
  ['max','group','bottom','top','mode','size','seed','quantity','band','scale','stability','sensitivity'].forEach(k=>{$('d-'+k).onchange=render;});
  cascade();
  const requested=new URLSearchParams(root.location.search).get('model');
  if(requested&&[...$('d-model').options].some(o=>o.value===requested)){$('d-model').value=requested;cascade(2);}
})(typeof window!=='undefined'?window:globalThis);
