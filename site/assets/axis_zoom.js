/* Display-only axis zoom for the site's SVG research charts. No score processing. */
(function(root){'use strict';
 const NS='http://www.w3.org/2000/svg';let serial=0;
 function valid(a){return Array.isArray(a)&&a.length===2&&a.every(Number.isFinite)&&Number.isFinite(a[1]-a[0])&&a[1]>a[0]&&(a[1]-a[0])>Math.max(Math.abs(a[0]),Math.abs(a[1]))*Number.EPSILON*8;}
 function scale(v,from,to){return to[0]+(v-from[0])/(from[1]-from[0])*(to[1]-to[0]);}
 function zoom(range,factor,anchor){return [anchor+(range[0]-anchor)*factor,anchor+(range[1]-anchor)*factor];}
 const api={valid,scale,zoom};root.AxisZoom=api;if(typeof module==='object')module.exports=api;
 if(typeof document==='undefined')return;
 const style=document.createElement('style');style.textContent='.axis-zoom-controls{font:13px/1.4 system-ui,sans-serif;margin:8px 0 16px;padding:10px;border:1px solid #cbd6e2;border-radius:7px;background:#f6f9fc}.axis-zoom-controls .az-toolbar,.axis-zoom-controls .az-fields{display:flex;flex-wrap:wrap;gap:7px;align-items:end}.axis-zoom-controls label{display:flex;flex-direction:column;gap:2px}.axis-zoom-controls input{width:9em;max-width:100%;font:inherit;padding:4px}.axis-zoom-controls select,.axis-zoom-controls button{font:inherit;padding:5px}.axis-zoom-controls summary{cursor:pointer;margin:8px 0}.axis-zoom-controls p{margin:6px 0 0;font:inherit}.axis-zoom-controls .az-error{color:#a12720}svg[data-axis-zoom]{touch-action:pan-y}svg[data-axis-zoom] .az-selection{fill:#2174b8;fill-opacity:.13;stroke:#2174b8;stroke-dasharray:4 3;pointer-events:none}';document.head.appendChild(style);
 const node=(name,attrs={})=>{const el=document.createElementNS(NS,name);for(const [k,v]of Object.entries(attrs))el.setAttribute(k,v);return el;};
 const format=v=>Number(v.toPrecision(10)).toString(),tick=v=>Number(v.toPrecision(4)).toString();
 function attach(svg){
  if(svg.axisZoom)return;const a=JSON.parse(svg.dataset.axisZoom),[xmin,xmax,ymin,ymax,L,R,T,B]=a,{width:W,height:H}=svg.viewBox.baseVal;
  const original={x:xmin===xmax?[xmin-.5,xmax+.5]:[xmin,xmax],y:[ymin,ymax]};
  if(!valid(original.x)||!valid(original.y))return;
  let view={x:[...original.x],y:[...original.y]},drag=null;const id='axis-zoom-'+(++serial),right=W-R,bottom=H-B;
  const clip=node('clipPath',{id,clipPathUnits:'userSpaceOnUse'});clip.append(node('rect',{x:L,y:T,width:right-L,height:bottom-T}));const defs=node('defs');defs.append(clip);svg.prepend(defs);
  const graphics=node('g',{'clip-path':'url(#'+id+')',class:'az-data'}),oldTicks=node('g',{class:'az-original-ticks'}),ticks=node('g',{class:'az-ticks'});
  const shapes=[];
  for(const el of [...svg.children]){
   if(['polyline','polygon','circle'].includes(el.tagName)){
    const item={el};if(el.tagName==='circle'){item.cx=+el.getAttribute('cx');item.cy=+el.getAttribute('cy');}else item.points=el.getAttribute('points').trim().split(/\s+/).map(p=>p.split(',').map(Number));
    shapes.push(item);graphics.append(el);
   }else if(el.tagName==='line'&&!el.classList.contains('hover-line'))oldTicks.append(el);
   else if(el.tagName==='text'){
    const x=+el.getAttribute('x'),y=+el.getAttribute('y');
    if((Math.abs(x-(L-8))<1&&y>=T-1&&y<=bottom+5)||(y>=bottom+16&&y<=bottom+25))oldTicks.append(el);
   }
  }
  // Insert data above the background/grid and below title/axis annotations.
  svg.append(oldTicks,ticks,graphics);
  const selection=node('rect',{class:'az-selection',visibility:'hidden'});svg.append(selection);
  const controls=document.createElement('div');controls.className='axis-zoom-controls';controls.innerHTML='<div class="az-toolbar"><label>Zoom axes<select data-az="axes"><option value="both">X and Y</option><option value="x">X only</option><option value="y">Y only</option></select></label><button type="button" data-az="in">Zoom in</button><button type="button" data-az="out">Zoom out</button><button type="button" data-az="reset">Reset axes</button></div><details><summary>Exact axis ranges</summary><div class="az-fields"><label>X minimum<input data-az="xmin" type="number" step="any"></label><label>X maximum<input data-az="xmax" type="number" step="any"></label><label>Y minimum<input data-az="ymin" type="number" step="any"></label><label>Y maximum<input data-az="ymax" type="number" step="any"></label><button type="button" data-az="apply">Apply ranges</button></div></details><p>Drag a region to zoom, or Shift + mouse wheel. Double-click to reset. Each plot zooms independently; changing the data selection resets its axes. Display only: words, scores, knees and downloads stay fixed.</p><p data-az="status" role="status" aria-live="polite"></p>';
  svg.after(controls);const get=name=>controls.querySelector('[data-az="'+name+'"]');
  for(const name of ['xmin','xmax','ymin','ymax','axes'])get(name).setAttribute('aria-label',(svg.getAttribute('aria-label')||'Chart')+' · '+name);
  const xy=event=>{const p=svg.createSVGPoint();p.x=event.clientX;p.y=event.clientY;const m=svg.getScreenCTM();return m?p.matrixTransform(m.inverse()):{x:L,y:T};};
  const clamp=p=>({x:Math.max(L,Math.min(right,p.x)),y:Math.max(T,Math.min(bottom,p.y))});
  const inside=p=>p.x>=L&&p.x<=right&&p.y>=T&&p.y<=bottom;
  const px=n=>scale(n,view.x,[L,right]),py=n=>scale(n,view.y,[bottom,T]);
  const valueX=x=>scale(x,[L,right],view.x),valueY=y=>scale(y,[bottom,T],view.y);
  function sync(){for(const axis of ['x','y']){get(axis+'min').value=format(view[axis][0]);get(axis+'max').value=format(view[axis][1]);}svg.dataset.zoomX=JSON.stringify(view.x);svg.dataset.zoomY=JSON.stringify(view.y);}
  function draw(){
   const same=['x','y'].every(k=>view[k].every((v,i)=>v===original[k][i]));oldTicks.setAttribute('visibility',same?'visible':'hidden');ticks.replaceChildren();
   if(!same){for(let i=0;i<=5;i++){
    const vx=view.x[0]+(view.x[1]-view.x[0])*i/5,vy=view.y[0]+(view.y[1]-view.y[0])*i/5;
    ticks.append(node('line',{x1:L,x2:right,y1:py(vy),y2:py(vy),stroke:'#e1e6e9'}));
    for(const [x,y,text,anchor]of [[px(vx),bottom+21,tick(vx),'middle'],[L-8,py(vy)+4,tick(vy),'end']]){const t=node('text',{x,y,'text-anchor':anchor,'font-size':12});t.textContent=text;ticks.append(t);}
   }}
   for(const s of shapes){if(s.points)s.el.setAttribute('points',s.points.map(([x,y])=>[px(scale(x,[L,right],original.x)),py(scale(y,[bottom,T],original.y))].join(',')).join(' '));else{s.el.setAttribute('cx',px(scale(s.cx,[L,right],original.x)));s.el.setAttribute('cy',py(scale(s.cy,[bottom,T],original.y)));}}
   const hover=svg.querySelector('.hover-line');if(hover)hover.setAttribute('visibility','hidden');sync();
  }
  function set(next){if(!valid(next.x)||!valid(next.y)){get('status').textContent='Enter finite axis bounds with minimum smaller than maximum.';get('status').className='az-error';return false;}view={x:[...next.x],y:[...next.y]};get('status').textContent='';get('status').className='';draw();return true;}
  function reset(){set(original);}
  function zoomBy(factor,p={x:(L+right)/2,y:(T+bottom)/2}){const mode=get('axes').value;set({x:mode==='y'?view.x:zoom(view.x,factor,valueX(p.x)),y:mode==='x'?view.y:zoom(view.y,factor,valueY(p.y))});}
  get('in').onclick=()=>zoomBy(.5);get('out').onclick=()=>zoomBy(2);get('reset').onclick=reset;
  get('apply').onclick=()=>set({x:[get('xmin').valueAsNumber,get('xmax').valueAsNumber],y:[get('ymin').valueAsNumber,get('ymax').valueAsNumber]});
  for(const name of ['xmin','xmax','ymin','ymax'])get(name).addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();get('apply').click();}});
  svg.addEventListener('wheel',event=>{const p=xy(event);const delta=event.deltaY||event.deltaX;if(!event.shiftKey||!inside(p)||!delta)return;event.preventDefault();zoomBy(delta<0?.8:1.25,p);},{passive:false});
  svg.addEventListener('dblclick',e=>{if(inside(xy(e))){e.preventDefault();reset();}});
  svg.addEventListener('pointerdown',e=>{if(e.button!==0||e.isPrimary===false||e.pointerType==='touch')return;const p=xy(e);if(!inside(p))return;drag={p,id:e.pointerId};svg.setPointerCapture(e.pointerId);e.preventDefault();});
  svg.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;const p=clamp(xy(e)),mode=get('axes').value;selection.setAttribute('visibility','visible');selection.setAttribute('x',mode==='y'?L:Math.min(drag.p.x,p.x));selection.setAttribute('y',mode==='x'?T:Math.min(drag.p.y,p.y));selection.setAttribute('width',mode==='y'?right-L:Math.abs(p.x-drag.p.x));selection.setAttribute('height',mode==='x'?bottom-T:Math.abs(p.y-drag.p.y));});
  function cancel(){selection.setAttribute('visibility','hidden');drag=null;}
  svg.addEventListener('pointerup',e=>{if(!drag||drag.id!==e.pointerId)return;const start=drag.p,p=clamp(xy(e)),mode=get('axes').value;cancel();if(svg.hasPointerCapture(e.pointerId))svg.releasePointerCapture(e.pointerId);if((mode!=='y'&&Math.abs(start.x-p.x)<5)||(mode!=='x'&&Math.abs(start.y-p.y)<5))return;set({x:mode==='y'?view.x:[valueX(Math.min(start.x,p.x)),valueX(Math.max(start.x,p.x))],y:mode==='x'?view.y:[valueY(Math.max(start.y,p.y)),valueY(Math.min(start.y,p.y))]});});
  svg.addEventListener('pointercancel',cancel);svg.addEventListener('lostpointercapture',cancel);
  svg.axisZoom={get current(){return {x:[...view.x],y:[...view.y]};},get original(){return {x:[...original.x],y:[...original.y]};},set,reset,pixelX:px,nearest(ns,event){const p=xy(event),visible=ns.map((n,i)=>({n,i})).filter(a=>a.n>=view.x[0]&&a.n<=view.x[1]);return visible.length?visible.reduce((a,b)=>Math.abs(px(a.n)-p.x)<=Math.abs(px(b.n)-p.x)?a:b).i:null;}};
  sync();
 }
 api.attach=attach;
 function scan(root){if(root.nodeType!==1&&root.nodeType!==9)return;if(root.matches?.('svg[data-axis-zoom]'))attach(root);root.querySelectorAll('svg[data-axis-zoom]').forEach(attach);}
 const observer=new MutationObserver(records=>{for(const r of records)for(const n of r.addedNodes)scan(n);});observer.observe(document.documentElement,{childList:true,subtree:true});scan(document);
})(typeof window==='undefined'?globalThis:window);
