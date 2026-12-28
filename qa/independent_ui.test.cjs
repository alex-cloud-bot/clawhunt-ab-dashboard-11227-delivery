'use strict';
/* Independent functional acceptance harness, not a real browser or layout test.
   Evaluates actual delivered JS and events against separately computed expectations. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const app = read('reference/app.js'), html = read('reference/index.html'), css = read('reference/styles.css');
const data = read('data/experiment.csv');
const { parseCSV, summarize, groupRows, rateGeometry, ciGeometry, trendGeometry } = require('../reference/app.js');
const cases = fname => read('data/test-cases/' + fname);
const hdr = 'date,device,variant,shoppers,buyers\n';
const near=(a,b,tol=1e-8)=>assert(Math.abs(a-b)<=tol,`${a} != ${b}`);
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
const csvHtml = html.match(/<script[^>]*id="fixture"[^>]*>([\s\S]*?)<\/script>/)[1];
function harness(){
  const nodes=Object.fromEntries(ids.map(id=>[id,{textContent:'',innerHTML:'',value:'',hidden:false,style:{},attrs:{},validity:{badInput:false},files:[],handlers:{},addEventListener(evt,fn){(this.handlers[evt]??=[]).push(fn)},setAttribute(name,val){this.attrs[name]=String(val)}}]));
  nodes.fixture.textContent=csvHtml;
  const doc={getElementById(id){assert(nodes[id],`missing id: ${id}`);return nodes[id]}};
  vm.runInNewContext(app,{document:doc});
  const run=(id,evt)=>{assert(nodes[id].handlers[evt]?.length,`missing ${id} ${evt}`);return nodes[id].handlers[evt].map(fn=>fn())};
  const t=id=>nodes[id].textContent;
  const change=(id,value)=>{nodes[id].value=value;run(id,'change')};
  const filter=(device,from,to)=>{change('device',device);change('from',from);change('to',to)};
  const click=id=>run(id,'click');
  const upload=async(name,text,size=Buffer.byteLength(text))=>{nodes.csv.files=[{name,size,text:async()=>text}];await Promise.all(run('csv','change'))};
  const snapshot=()=>JSON.stringify({source:t('source'),scope:t('scope'),device:nodes.device.value,from:nodes.from.value,to:nodes.to.value,metrics:['a-rate','b-rate','effect','lift','total','table-an','table-ak','table-ar','table-bn','table-bk','table-br','interval','meaning','trend-first','trend-last'].map(t),bars:[nodes['a-bar'].style.width,nodes['b-bar'].style.width],ci:[nodes['ci-band'].style.left,nodes['ci-band'].style.width,nodes['ci-point'].style.left],trend:[nodes['trend-a'].attrs.d,nodes['trend-b'].attrs.d],strata:nodes['strata-rows'].innerHTML});
  return {nodes,t,run,change,filter,click,upload,snapshot};
}
function numbers(h, expected){
  // exact displayed integer counts and two-decimal formatting, independent values
  for(const [id,val] of Object.entries(expected)) {
    assert.equal(h.t(id),val,id);
  }
  for(const id of ['a-rate','b-rate','effect','lift','interval']) assert(!/NaN|Infinity/.test(h.t(id)),id);
}
function chartChecks(h,{a,b,ci,dailyA,dailyB,ceiling}){
  const n=h.nodes;
  assert.equal(h.t('chart-a-rate'),h.t('a-rate'));assert.equal(h.t('chart-b-rate'),h.t('b-rate'));
  near(parseFloat(n['a-bar'].style.width),a*100/ceiling);
  near(parseFloat(n['b-bar'].style.width),b*100/ceiling);
  assert.equal(h.t('axis-max'),ceiling+'%');
  if(ci){
    assert(!n['ci-graphic'].hidden);let start=parseFloat(n['ci-band'].style.left), end=start+parseFloat(n['ci-band'].style.width), point=parseFloat(n['ci-point'].style.left);
    assert(start<=point&&point<=end);assert(start<50&&end>50);assert.equal(n['ci-zero'].style.left,'50%');
  } else assert(n['ci-graphic'].hidden);
  if(dailyA!==undefined){
    assert.equal(n['trend-a'].attrs.d,dailyA);assert.equal(n['trend-b'].attrs.d,dailyB);
  }
}
test('P1 static integrity: embedded CSV exact, unique IDs, local references and no external requests/third-party script dependencies',()=>{
  assert.equal(csvHtml.trim(),data.trim());assert.equal(ids.length,new Set(ids).size);
  const references=[...html.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/gi)].map(m=>m[1]);
  for (const target of references) {
    if(target.startsWith('#')){assert(ids.includes(target.slice(1)),target);continue}
    assert(!/^(?:[a-z][a-z0-9+.-]*:|\/|\\)/i.test(target),target);
    assert(fs.existsSync(path.join(root,'reference',target)),target);
  }
  assert(!/@import\b|url\s*\(/i.test(css),'CSS dependency');
  assert(!/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|localStorage|sessionStorage|indexedDB)\b/.test(app),'network/storage API');
  assert(/@media\s*\(max-width:\s*410px\)/.test(css));assert(/:focus-visible/.test(css));
  for (const id of ['device','from','to']) assert(new RegExp(`<label[^>]*for="${id}"`).test(html),id);
});
test('N1/N2/F2/F3: exact displays, actual chosen controls, chart geometry and detailed count consistency',()=>{
  const h=harness();
  numbers(h,{'a-rate':'11.00%','b-rate':'13.00%','effect':'+2.00 pp','lift':'+18.18%','table-an':'2,000','table-ak':'220','table-bn':'2,000','table-bk':'260','total':'4,000'});
  assert.match(h.t('interval'),/−0\.01.*\+4\.01/);assert.match(h.nodes.verdict.className,/neutral/);
  chartChecks(h,{a:11,b:13,ci:true,ceiling:15});
  const baseline=h.snapshot();
  h.filter('mobile','2026-12-02','2026-12-03');
  numbers(h,{'a-rate':'9.50%','b-rate':'12.33%','effect':'+2.83 pp','lift':'+29.82%','table-an':'600','table-ak':'57','table-bn':'600','table-bk':'74','total':'1,200'});
  assert.match(h.t('interval'),/−0\.69.*\+6\.36/);
  // Independently computed daily rates: 27/300=9%,30/300=10%;34? actual B 36/300=12%,38/300=12.6667%; upper axis 15%.
  const y=p=>(172-164*p/15).toFixed(2);
  chartChecks(h,{a:9.5,b:74/600*100,ci:true,ceiling:15,dailyA:`M8.00,${y(9)} L592.00,${y(10)}`,dailyB:`M8.00,${y(12)} L592.00,${y(38/300*100)}`});
  assert.match(h.nodes['strata-rows'].innerHTML,/27 \/ 300/);assert.match(h.nodes['strata-rows'].innerHTML,/38 \/ 300/);
  assert.equal((h.nodes['strata-rows'].innerHTML.match(/<tr>/g)||[]).length,2);
  h.click('reset');assert.equal(h.snapshot(),baseline);
  h.change('device','desktop');numbers(h,{'a-rate':'14.00%','b-rate':'14.50%','effect':'+0.50 pp','lift':'+3.57%'});
  h.change('device','mobile');numbers(h,{'a-rate':'9.00%','b-rate':'12.00%','effect':'+3.00 pp','lift':'+33.33%'});assert.match(h.nodes.verdict.className,/up/);
});
test('F4/F5/F6 actual asynchronous file handler; replacement data, atomic reject including malformed all-empty row; empty + reset + restore',async()=>{
  const h=harness();
  await h.upload('experiment.csv',data);assert.match(h.t('source'),/experiment\.csv/);numbers(h,{effect:'+2.00 pp'});
  await h.upload('valid-replacement.csv',cases('valid-replacement.csv'));
  numbers(h,{'a-rate':'15.00%','b-rate':'20.00%','effect':'+5.00 pp','lift':'+33.33%','total':'400','table-ak':'30','table-bk':'40'});
  assert.match(h.t('interval'),/−2\.43.*\+12\.43/);assert.equal(h.nodes.from.value,'2026-12-05');assert.equal(h.nodes.to.value,'2026-12-06');
  h.filter('mobile','2026-12-05','2026-12-05');numbers(h,{'a-rate':'20.00%','b-rate':'25.00%','lift':'+25.00%','total':'200'});
  const good=h.snapshot();
  for(const name of ['invalid-buyers.csv','invalid-date.csv','invalid-duplicate.csv']){
    await h.upload(name,cases(name));assert(!h.nodes['import-error'].hidden);assert.match(h.t('import-error'),/导入失败/);assert.equal(h.snapshot(),good);
  }
  const invalid=['',hdr,hdr+'2026-12-05,mobile,A,1',hdr+'2026-12-05,mobile,C,2,1',hdr+'2026-12-05,all,A,2,1',hdr+'2026-12-05,<img>,A,2,1',hdr+'2026-12-05,mobile,A,-1,0',hdr+'2026-12-05,mobile,A,2.5,1',hdr+'2026-12-05,mobile,A,9007199254740992,1',hdr+'2026-12-05,mobile,A,2,1\n,,,,',hdr+'2026-12-05,"mobile,A,2,1',hdr+'2026-12-05,"mobile"x,A,2,1','wrong,header\n1,2'];
  for(const body of invalid){await h.upload('bad.csv',body);assert(!h.nodes['import-error'].hidden,body);assert.equal(h.snapshot(),good,body)}
  await h.upload('too-large.csv',data,2*1024*1024+1);assert.equal(h.snapshot(),good);assert.match(h.t('import-error'),/2 MB/);
  h.filter('desktop','2026-12-05','2026-12-05');numbers(h,{'a-rate':'—','b-rate':'—','effect':'—','lift':'—','total':'0'});assert(h.nodes['trend-frame'].hidden);assert.equal(h.nodes['trend-a'].attrs.d,'');assert(h.nodes['ci-graphic'].hidden);assert.match(h.nodes['strata-rows'].innerHTML,/没有匹配/);
  h.click('reset');numbers(h,{'effect':'+5.00 pp','total':'400'});assert.match(h.t('source'),/valid-replacement/);
  h.filter('all','2026-12-06','2026-12-05');assert(!h.nodes['filter-error'].hidden);numbers(h,{effect:'—'});h.click('reset');assert(h.nodes['filter-error'].hidden);numbers(h,{effect:'+5.00 pp'});
  h.click('restore');numbers(h,{effect:'+2.00 pp'});assert.match(h.t('source'),/fixture\.csv/);
});
test('N4/N5/F7/F8: missing or zero denominator, sparse, A real zero; no false trend rate',async()=>{
  const h=harness();
  for(const [file,expected,kind] of [
    ['zero-denominator.csv',{'a-rate':'—','b-rate':'12.00%','effect':'—','lift':'—'},'missing'],
    ['missing-variant.csv',{'a-rate':'10.00%','b-rate':'—','effect':'—','lift':'—'},'missing'],
    ['sparse.csv',{'a-rate':'5.00%','b-rate':'10.00%','effect':'+5.00 pp','lift':'+100.00%'},'sparse'],
    ['baseline-zero-rate.csv',{'a-rate':'0.00%','b-rate':'10.00%','effect':'+10.00 pp','lift':'—'},'sparse']
  ]){
    await h.upload(file,cases(file));numbers(h,expected);assert.match(h.nodes.verdict.className,new RegExp(kind));assert(h.nodes['ci-graphic'].hidden);assert.match(h.t('interval'),/不可用/);
    if(expected['a-rate']==='—'){assert.match(h.nodes['a-track'].className,/missing/);assert.equal(h.nodes['trend-a'].attrs.d,'')}
    if(expected['b-rate']==='—'){assert.match(h.nodes['b-track'].className,/missing/);assert.equal(h.nodes['trend-b'].attrs.d,'')}
    if(expected['a-rate']==='0.00%'){assert(!/missing/.test(h.nodes['a-track'].className));assert.match(h.nodes['trend-a'].attrs.d,/172\.00/)}
  }
});
test('Concurrency: old pending File.text result cannot overwrite newer valid import or restored example',async()=>{
  const h=harness();let resolve;
  h.nodes.csv.files=[{name:'old.csv',size:100,text:()=>new Promise(r=>{resolve=r})}];const first=Promise.all(h.run('csv','change'));
  await h.upload('newer.csv',cases('valid-replacement.csv'));const actual=h.snapshot();
  resolve(cases('sparse.csv'));await first;assert.equal(h.snapshot(),actual);
  h.nodes.csv.files=[{name:'pending.csv',size:100,text:()=>new Promise(r=>{resolve=r})}];const second=Promise.all(h.run('csv','change'));h.click('restore');resolve(cases('sparse.csv'));await second;numbers(h,{effect:'+2.00 pp'});
});
test('Randomized independent count-based variance and segment/group/trend conservation, 100 deterministic cases',()=>{
  let state=55927;const random=(n)=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state%n};
  for(let i=0;i<100;i++){
    const rows=[];
    for(let d=1;d<=5;d++)for(const device of ['mobile','desktop'])for(const variant of ['A','B']){
      if(random(9)===0)continue;let n=random(50),k=random(n+1);rows.push({date:`2026-12-0${d}`,device,variant,n,k});
    }
    const device=['all','mobile','desktop'][random(3)],start=1+random(5),end=start+random(6-start),from=`2026-12-0${start}`,to=`2026-12-0${end}`;
    const subset=rows.filter(r=>(device==='all'||r.device===device)&&r.date>=from&&r.date<=to);
    const totals=['A','B'].map(v=>[subset.filter(r=>r.variant===v).reduce((s,r)=>s+r.k,0),subset.filter(r=>r.variant===v).reduce((s,r)=>s+r.n,0)]);
    const result=summarize(rows,{device,from,to});assert.equal(result.rowCount,subset.length);
    const [[ka,na],[kb,nb]]=totals;
    assert.deepEqual(result.arms.map(a=>[a.k,a.n]),totals);
    const daily=groupRows(subset,'daily'), strata=groupRows(subset,'strata');
    for(const grp of [daily,strata])for(let a=0;a<2;a++)assert.deepEqual([grp.reduce((s,r)=>s+r.arms[a].k,0),grp.reduce((s,r)=>s+r.arms[a].n,0)],totals[a]);
    if(!na||!nb){assert.equal(result.effect,null);assert.equal(result.lo,null);continue}
    const effect=100*(kb*na-ka*nb)/(na*nb);near(result.effect,effect);
    if(ka===0)assert.equal(result.relative,null);else near(result.relative,100*(kb*na-ka*nb)/(ka*nb));
    if(Math.min(ka,na-ka,kb,nb-kb)<5){assert.equal(result.kind,'sparse');assert.equal(result.lo,null)}
    else {const margin=196*Math.sqrt(ka*(na-ka)/na**3+kb*(nb-kb)/nb**3);near(result.lo,effect-margin);near(result.hi,effect+margin);const g=ciGeometry(result);assert(g.start>=0&&g.start+g.width<=100+1e-10&&g.start<=g.point&&g.point<=g.start+g.width)}
    const g=rateGeometry(result.arms);assert(g.widths.every(w=>w>=0&&w<=100+1e-10));
  }
});
test('Calendar trend missing dates/arm gaps + many strata paging; validated device labels prevent injection',async()=>{
  const h=harness();const csv=hdr+'2026-12-01,mobile,A,20,5\n2026-12-01,mobile,B,20,6\n2026-12-03,mobile,A,20,4\n2026-12-03,mobile,B,0,0\n2026-12-04,mobile,A,20,5\n2026-12-04,mobile,B,20,5';
  await h.upload('<img src=x>.csv',csv);assert.match(h.t('source'),/<img src=x>\.csv/);assert(!h.nodes.source.innerHTML.includes('<img'));assert.match(h.nodes['trend-a'].attrs.d,/^M[^ ]+ M[^ ]+ L/);assert.match(h.nodes['trend-b'].attrs.d,/^M[^ ]+ M[^ ]+$/);
  let many=hdr;for(let day=1;day<=15;day++)for(const v of ['A','B'])many+=`2026-12-${String(day).padStart(2,'0')},mobile,${v},20,5\n`;
  await h.upload('many.csv',many); assert(!h.nodes.pager.hidden);assert.equal((h.nodes['strata-rows'].innerHTML.match(/<tr>/g)||[]).length,12);assert(h.nodes['prev-page'].disabled);h.click('next-page');assert.equal((h.nodes['strata-rows'].innerHTML.match(/<tr>/g)||[]).length,3);assert(h.nodes['next-page'].disabled);h.click('prev-page');assert.equal((h.nodes['strata-rows'].innerHTML.match(/<tr>/g)||[]).length,12);
});
