(function(root) {
  'use strict';
  const core=root.SenseExplorer||(typeof require==='function'?require('./sense_explorer.js'):null);
  function quantile(sorted,p) {const a=(sorted.length-1)*p,i=Math.floor(a);return sorted[i]+(a-i)*(sorted[Math.min(i+1,sorted.length-1)]-sorted[i]);}
  function eligible(data,settings) {
    const points=data.n.map((n,j)=>n<=settings.max?j:-1).filter(j=>j>=0);
    if(!points.length)throw Error('No sample sizes in this range.');
    const indices=[],N=data.n.length;
    data.targets.forEach((target,i)=>{
      if(settings.pool==='200'&&data.pools[i]!==200)return;
      if(settings.pool==='20'&&data.pools[i]!==20)return;
      if(points.every(j=>[0,1].every(v=>Array.from({length:8},(_,m)=>m).every(m=>Number.isFinite(data.values[((i*2+v)*8+m)*N+j])))))indices.push(i);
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
      groups.forEach(g=>{g.indices=core.sample(g.indices,count,core.hash(data.key+'|'+settings.seed+'|'+g.name));});
    }
    if(groups.some(g=>!g.indices.length))throw Error('No words in one or more groups at these settings. Reduce maximum n, change the pool or adjust grouping.');
    return {groups,points,eligible:indices.length,cutoffs};
  }
  function summarize(data,indices,variant,metric,points) {
    const means=points.map(()=>0),m2=points.map(()=>0),N=data.n.length;
    indices.forEach((word,k)=>points.forEach((j,a)=>{const value=data.values[((word*2+variant)*8+metric)*N+j],delta=value-means[a];means[a]+=delta/(k+1);m2[a]+=delta*(value-means[a]);}));
    return {count:indices.length,mean:means,sd:m2.map(v=>indices.length>1?Math.sqrt(Math.max(0,v/(indices.length-1))):NaN)};
  }
  const api={eligible,select,summarize,quantile};root.DecoderExplorer=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(typeof document==='undefined')return;
  const $=id=>document.getElementById(id),config=JSON.parse($('decoder-config').textContent),cache=new Map(),pending=new Set();
  let active=null,last=null;
  const esc=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function status(text,error=false){$('d-status').textContent=text;$('d-status').classList.toggle('error',error);}
  function settings(){return {pool:$('d-pool').value,max:Number($('d-max').value),group:$('d-group').value,bottom:Number($('d-bottom').value),top:Number($('d-top').value),mode:$('d-mode').value,size:Number($('d-size').value),seed:$('d-seed').value,quantity:$('d-quantity').value};}
  function clear(){last=null;$('d-plots').replaceChildren();$('d-counts').textContent='';$('d-legend').textContent='';$('d-words').replaceChildren();}
  function options(id,values,labels,preferred){const old=$(id).value;$(id).innerHTML=values.map(v=>`<option value="${esc(v)}">${esc(labels?labels[v]:v)}</option>`).join('');$(id).value=values.includes(old)?old:values.includes(preferred)?preferred:values[0];}
  function load(){
    clear();const wanted=$('d-pool').value==='20'?20:200;
    const entry=config.entries.find(e=>['corpus','method','protocol','model','pos'].every(k=>e[k]===$('d-'+k).value)&&e.requested_pool===wanted);
    active=entry?entry.key:null;
    if(!entry){status('No results for this combination.',true);return;}
    const ns=wanted===20?Array.from({length:10},(_,i)=>String(i+1)):Array.from({length:20},(_,i)=>String(i+1)).concat(['30','40','50','60','70','80','90','100']);
    options('d-max',ns,null,wanted===20?'10':'100');
    if(cache.has(active)){render();return;}
    status('Loading decoder word scores…');if(pending.has(active))return;pending.add(active);
    const key=active,script=document.createElement('script');script.src=entry.path;
    script.onerror=()=>{pending.delete(key);if(active===key)status('Could not load scores. Keep the extracted website files together.',true);};window.PagesData.append(script);
  }
  api.register=(key,data)=>{
    data.values=core.decode(data.values);
    if(data.values.length!==data.targets.length*2*8*data.n.length||['senses','frequencies','pools'].some(k=>data[k].length!==data.targets.length))throw Error('Inconsistent decoder dataset dimensions');
    cache.set(key,data);pending.delete(key);
    while(cache.size>6){const oldest=[...cache.keys()].find(k=>k!==active);cache.delete(oldest);}
    if(key===active)render();
  };
  function cascade(start=0){
    const keys=['corpus','method','protocol','model','pos'];let entries=config.entries;
    keys.forEach((k,i)=>{if(i>=start)options('d-'+k,[...new Set(entries.map(e=>e[k]))],config[k+'s'],k==='pos'?'NOUN':k==='model'?'qwen':k==='method'?'target_span_mean':k==='protocol'?'definition_fixed_padding':null);entries=entries.filter(e=>e[k]===$('d-'+k).value);});load();
  }
  function plot(ns,title,series,limits,showBand){
    const W=600,H=340,L=72,R=18,T=35,B=53,min=ns[0],max=ns[ns.length-1];
    const x=n=>max===min?(L+W-R)/2:L+(n-min)/(max-min)*(W-L-R),y=v=>T+(limits[1]-v)/(limits[1]-limits[0])*(H-T-B);
    let svg=`<svg viewBox="0 0 ${W} ${H}" data-axis-zoom="${JSON.stringify([min,max,limits[0],limits[1],L,R,T,B])}" role="img" aria-label="${esc(title)}"><text x="300" y="22" text-anchor="middle" font-weight="600">${esc(title)}</text>`;
    for(let k=0;k<=4;k++){const v=limits[0]+(limits[1]-limits[0])*k/4;svg+=`<line x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}" stroke="#e6ebef"/><text x="${L-8}" y="${y(v)+4}" text-anchor="end">${Number(v.toPrecision(3))}</text>`;}
    for(const n of [...new Set([min,...[5,10,20,40,60,80,100].filter(n=>n>min&&n<max),max])])svg+=`<text x="${x(n)}" y="${H-B+21}" text-anchor="middle">${n}</text>`;
    svg+=`<path d="M${L},${T}V${H-B}H${W-R}" fill="none" stroke="#456"/><text x="300" y="${H-10}" text-anchor="middle">Usages per sample (n)</text>`;
    series.forEach((s,k)=>{const color=k?'#d88700':'#1688b5';
      if(showBand&&s.count>1){const points=ns.map((n,j)=>`${x(n)},${y(s.mean[j]+s.sd[j])}`).concat(ns.map((n,j)=>`${x(n)},${y(s.mean[j]-s.sd[j])}`).reverse());svg+=`<polygon points="${points.join(' ')}" fill="${color}" opacity=".15"/>`;}
      svg+=`<polyline points="${ns.map((n,j)=>`${x(n)},${y(s.mean[j])}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2" ${k?'stroke-dasharray="7 4"':''}/>`;
      svg+=ns.map((n,j)=>`<circle cx="${x(n)}" cy="${y(s.mean[j])}" r="2" fill="${color}"/>`).join('');
    });
    svg+='</svg>';const card=document.createElement('section');card.className='d-chart';card.innerHTML=svg+'<p class="d-chart-hover">Hover for exact values.</p>';
    card.querySelector('svg').onmousemove=event=>{const r=event.currentTarget.getBoundingClientRect(),position=(event.clientX-r.left)/r.width*W,j=event.currentTarget.axisZoom?event.currentTarget.axisZoom.nearest(ns,event):ns.reduce((a,n,i)=>Math.abs(x(n)-position)<Math.abs(x(ns[a])-position)?i:a,0);if(j===null){card.querySelector('.d-chart-hover').textContent='No sampled n in the displayed x range.';return;}card.querySelector('.d-chart-hover').textContent=`n=${ns[j]} · `+series.map(s=>`${s.name}: ${s.mean[j].toPrecision(5)} (across-word SD ${Number.isFinite(s.sd[j])?s.sd[j].toPrecision(5):'unavailable'})`).join(' · ');};return card;
  }
  function render(){
    clear();const data=cache.get(active);if(!data)return;
    const s=settings();$('d-size').disabled=$('d-seed').disabled=s.mode!=='balanced';$('d-bottom').disabled=$('d-top').disabled=s.group!=='sense';
    let selection;try{selection=select(data,s);}catch(error){status(error.message,true);return;}
    const {groups,points}=selection,ns=points.map(j=>data.n[j]),offset=s.quantity==='variability'?4:0,band=$('d-band').value==='sd',curves=[];
    status(`${data.corpus} · ${config.models[data.model]} · ${config.methods[data.method]} · ${config.protocols[data.protocol]} · ${data.pos}. Fixed words across both variants and every plotted n.`);
    $('d-counts').textContent=`${data.targets.length.toLocaleString()} words in this file; ${selection.eligible.toLocaleString()} eligible through n=${s.max}. `+groups.map(g=>`${g.name}: available ${g.available.toLocaleString()}, selected ${g.indices.length.toLocaleString()}`).join(' · ');
    $('d-legend').textContent=groups.map((g,i)=>`${i?'Orange dashed':'Blue solid'}: ${g.name}`).join(' · ')+` · ${s.quantity==='mean'?'Mean scores':'Mean within-word repetition SD'}.`;
    for(let m=0;m<4;m++){
      const stats=[0,1].map(v=>groups.map(g=>({...summarize(data,g.indices,v,m+offset,points),name:g.name})));
      const limits=collection=>{const extent=collection.flatMap(ss=>ss.flatMap(a=>a.mean.flatMap((v,j)=>{const spread=band&&a.count>1?a.sd[j]:0;return [v-spread,v+spread];}))),lo=Math.min(...extent),hi=Math.max(...extent),pad=(hi-lo)*.06||Math.max(Math.abs(hi)*.06,.001);return [lo-pad,hi+pad];};
      const shared=limits(stats);
      for(let v=0;v<2;v++){
        const title=`${v?'Standardized':'Raw'} · ${config.metrics[data.metrics[m]]}`;
        $('d-plots').appendChild(plot(ns,title,stats[v],$('d-scale').value==='shared'?shared:limits([stats[v]]),band));
        stats[v].forEach((a,g)=>ns.forEach((n,j)=>curves.push([v?'standardized':'raw',data.metrics[m],s.quantity,groups[g].name,n,a.mean[j],Number.isFinite(a.sd[j])?a.sd[j]:'',a.count])));
      }
    }
    groups.forEach(g=>{const p=document.createElement('p');p.textContent=g.name+': '+g.indices.map(i=>`${data.targets[i]} (${data.senses[i]||'unknown'} senses, pool ${data.pools[i]})`).join(', ');$('d-words').appendChild(p);});
    last={data,settings:s,selection,curves};
  }
  function download(name,rows){const text=rows.map(row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\r\n')+'\r\n',url=URL.createObjectURL(new Blob([text],{type:'text/csv'})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  function metadataRow(){const d=last.data,s=last.settings;return [d.model,d.corpus,d.method,d.protocol,d.pos,s.pool,s.max,s.group,s.bottom,s.top,s.mode,s.size,s.seed];}
  const metadataHeader=['model','corpus','representation','protocol','pos','pool_mode','max_n','grouping','bottom_max','top_min','selection','requested_size','seed'];
  $('d-words-download').onclick=()=>{if(!last)return;const {data,selection}=last,meta=metadataRow(),rows=[[...metadataHeader,'target','sense_count','corpus_frequency','actual_pool','group']];selection.groups.forEach(g=>g.indices.forEach(i=>rows.push([...meta,data.targets[i],data.senses[i]||'',data.frequencies[i]||'',data.pools[i],g.name])));download('decoder_selected_words.csv',rows);};
  $('d-curves-download').onclick=()=>{if(last)download('decoder_curves.csv',[[...metadataHeader,'variant','metric','quantity','group','n','mean','across_word_sd','words'],...last.curves.map(row=>metadataRow().concat(row))]);};
  ['corpus','method','protocol','model','pos'].forEach((k,i)=>{$('d-'+k).onchange=()=>cascade(i+1);});
  $('d-pool').onchange=()=>{$('d-max').innerHTML='';load();};
  ['max','group','bottom','top','mode','size','seed','quantity','band','scale'].forEach(k=>{$('d-'+k).onchange=render;});
  cascade();
})(typeof window!=='undefined'?window:globalThis);
