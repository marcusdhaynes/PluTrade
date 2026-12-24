// Disposable local-only dashboard fixture: no real quotes, account, trade, market API or advice.
import assert from 'node:assert/strict';
const mode=process.argv[2],PORT=19222,sleep=ms=>new Promise(r=>setTimeout(r,ms));
const poll=async(fn,ms=45000)=>{let end=Date.now()+ms,last;do{try{const v=await fn();if(v)return v}catch(e){last=e}await sleep(250)}while(Date.now()<end);throw Error('wait expired '+(last?.message||''));};
const target=await poll(async()=>{let a=await(await fetch('http://127.0.0.1:'+PORT+'/json/list')).json();return a.find(x=>x.url==='http://sur.localhost/index.html'&&x.webSocketDebuggerUrl)});
const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true});});
let id=0,pending=new Map();
ws.addEventListener('message',e=>{let m=JSON.parse(e.data);if(!pending.has(m.id))return;let {ok,no}=pending.get(m.id);pending.delete(m.id);m.error?no(Error(JSON.stringify(m.error))):ok(m.result);});
async function call(method,params={}){let n=++id;return await Promise.race([new Promise((ok,no)=>{pending.set(n,{ok,no});ws.send(JSON.stringify({id:n,method,params}));}),sleep(15000).then(()=>{throw Error('CDP timeout '+method)})]);}
async function evaluate(expression){let r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;}
const exists=sel=>evaluate('!!document.querySelector('+JSON.stringify(sel)+')');
const click=sel=>evaluate('(()=>{const e=document.querySelector('+JSON.stringify(sel)+');if(!e)throw Error("No control "+'+JSON.stringify(sel)+');e.click();return true;})()');
const text=sel=>evaluate('(document.querySelector('+JSON.stringify(sel)+')?.innerText||"")');
const classes=sel=>evaluate('document.querySelector('+JSON.stringify(sel)+')?.getAttribute("class")');
const fixtureName='QA ONLY – synthetic saved chart';
const modal='[role="dialog"][aria-label="Save and restore charts"]';
// This code runs only under CDP test on a disposable profile. Data never enters the executable.
const fixtureSource='('+function(){
 const real=globalThis.fetch.bind(globalThis);
 Object.defineProperty(window,'__qaSyntheticHistory',{value:{calls:0,blocked:0},writable:false});
 globalThis.fetch=(input,init)=>{
  const url=new URL(typeof input==='string'?input:input.url||String(input),location.href);
  const method=String(init?.method||(typeof input==='object'?input.method:'GET')||'GET').toUpperCase();
  if(method==='GET'&&url.origin==='https://api.exchange.coinbase.com'&&url.pathname==='/products/BTC-USD/candles'){
   // Deterministic fictitious candles; not market quotes. Every real remote request is rejected.
   const step=Number(url.searchParams.get('granularity'))||60;
   if(![60,300,900,3600,21600,86400].includes(step))return Promise.reject(Error('Fixture unsupported interval'));
   const end=Math.floor(Date.now()/1000/step)*step-step;
   const rows=Array.from({length:80},(_,i)=>[end-(79-i)*step,999+i,1002+i,1000+i,1000.25+i,1]);
   window.__qaSyntheticHistory.calls++;
   return Promise.resolve(new Response(JSON.stringify(rows),{status:200,headers:{'Content-Type':'application/json'}}));
  }
  if(method==='GET'&&url.origin===location.origin&&!url.pathname.startsWith('/api/'))return real(input,init);
  window.__qaSyntheticHistory.blocked++;return Promise.reject(Error('QA offline: external/provider request refused'));
 };
}.toString()+')()';
async function waitChart(){await poll(()=>evaluate("window.__qaSyntheticHistory?.calls>0 && !!document.querySelector('#plutrade-native-chart-canvas canvas') && !document.querySelector('#chart-data-recovery') && document.querySelector('#chart-top-legend-header')?.innerText.includes('Coinbase')"));}
try{
 await call('Page.enable');await call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
 await poll(()=>exists('#tradingview-app-root'));
 assert.equal(await evaluate('location.origin'),'http://sur.localhost');
 assert.equal(await evaluate("fetch('/api/kraken-history.php').then(x=>x.status)"),404);
 assert.equal(await evaluate("fetch('/sw.js').then(x=>x.status)"),404);
 assert.equal(await evaluate("fetch('/version.json').then(x=>x.json()).then(x=>x.sha)"),'f40926c7dcc2e3983b0c9c274a8a71b89af9b6c6');
 await poll(()=>exists('#chart-data-recovery'));
 console.log('PASS actual immutable canonical dashboard exposes unavailable chart without any live market endpoint');
 const script=await call('Page.addScriptToEvaluateOnNewDocument',{source:fixtureSource});
 await call('Page.reload');await waitChart();
 await call('Page.removeScriptToEvaluateOnNewDocument',{identifier:script.identifier});
 const legend=await text('#chart-top-legend-header');
 assert.match(legend,/BTCUSD.*Coinbase/i);
 // Legend may show the candle beneath the existing mouse position, not the latest candle.
 const shown=legend.match(/O ([\d.]+)\s+H ([\d.]+)\s+L ([\d.]+)\s+C ([\d.]+)/);
 assert.ok(shown,'Chart must display exact OHLC from a fixture candle');
 const [o,h,l,c]=shown.slice(1).map(Number);
 assert.ok(Number.isInteger(o)&&o>=1000&&o<=1079);
 assert.deepEqual([h,l,c],[o+2,o-1,o+.25]);
 console.log('PASS actual Coinbase chart renderer populated only via synthetic QA fixture, no provider HTTP request');
 if(mode==='restart'){
  await click('#desktop-save-chart-btn,button[title="Save and restore charts"]');await poll(()=>exists(modal));
  assert.ok((await text(modal)).includes(fixtureName));
  await click(modal+' button[title="Restore saved chart"]');await poll(async()=>!(await exists(modal)));
  await poll(async()=>String(await evaluate("localStorage.getItem('tv_timeframe')"))==='5m');
  console.log('PASS saved local chart and timeframe retained after actual normal close/relaunch');
 }else{
  await click('#right-tab-watchlist');await poll(()=>exists('#watchlist-panel'));
  await click('#right-tab-news');assert.ok((await text('#right-sidebar-content-pane')).includes('No verified market-news feed is connected'));
  await click('#right-tab-orderbook');await poll(()=>exists('#right-sidebar-content-pane'));
  await click('#right-tab-watchlist');
  // Latest source removed the old percent/log toggle IDs. Use actual present renderer controls.
  await click('button[aria-label="Hide price series"]');await poll(()=>exists('button[aria-label="Show price series"]'));
  await click('button[aria-label="Show price series"]');await poll(()=>exists('button[aria-label="Hide price series"]'));
  await click('button[aria-label="Chart options"]');
  await evaluate('(()=>{const b=[...document.querySelectorAll("button[role=menuitem]")].find(e=>e.innerText.trim()==="Fit all candles");if(!b)throw Error("Fit all candles missing");b.click();return true;})()');
  if(await exists('#tf-btn-5m'))await click('#tf-btn-5m');else{await click('#chart-timeframe-dropdown-trigger');await click('button[aria-label="Choose timeframe 5m"]');}await poll(async()=>String(await evaluate("localStorage.getItem('tv_timeframe')"))==='5m');await waitChart();
  await click('button[aria-label="Edit chart indicators"]');await poll(()=>exists('#indicators-modal-window'));await click('#close-indicators-modal-btn');
  await click('#desktop-save-chart-btn,button[title="Save and restore charts"]');await poll(()=>exists(modal));
  await evaluate('(()=>{const label=[...document.querySelectorAll('+JSON.stringify(modal+' label')+')].find(e=>e.innerText.includes("Chart name"));const input=label?.querySelector("input");if(!input)throw Error("chart name unavailable");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,'+JSON.stringify(fixtureName)+');input.dispatchEvent(new Event("input",{bubbles:true}));return true;})()');
  await evaluate('(()=>{const b=[...document.querySelectorAll('+JSON.stringify(modal+' button')+')].find(e=>e.innerText.trim()==="Save locally");if(!b)throw Error("Save locally unavailable");b.click();return true;})()');
  await poll(async()=>(await text(modal)).includes(fixtureName));
  await click(modal+' button[title="Restore saved chart"]');await poll(async()=>!(await exists(modal)));
  assert.equal(await evaluate("localStorage.getItem('tv_timeframe')"),'5m');
  console.log('PASS actual dashboard sidebar, price-series visibility/fit/timeframe, indicator dialog and local save/restore controls; no orders placed');
 }
}catch(e){try{console.error('QA dashboard diagnostic',JSON.stringify({legend:await text('#chart-top-legend-header'),recovery:await text('#chart-data-recovery'),mode,fixture:await evaluate("window.__qaSyntheticHistory||null")}))}catch{}throw e;}
finally{ws.close();}
