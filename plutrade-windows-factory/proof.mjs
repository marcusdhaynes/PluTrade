// Actual Windows WebView2 QA, original synthetic formula only, no orders or credentials.
import assert from 'node:assert/strict';const mode=process.argv[2],sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function poll(fn,ms=45000){let end=Date.now()+ms,last;do{try{let v=await fn();if(v)return v}catch(e){last=e}await sleep(250)}while(Date.now()<end);throw Error('wait expired '+(last?.message||''))}
const t=await poll(async()=> (await(await fetch('http://127.0.0.1:19222/json/list')).json()).find(x=>x.url==='http://sur.localhost/index.html'&&x.webSocketDebuggerUrl));
const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise((a,b)=>{ws.addEventListener('open',a,{once:true});ws.addEventListener('error',b,{once:true})});
let n=0,pend=new Map(),served=0,err=null;
async function call(method,params={}){let id=++n;return Promise.race([new Promise((a,b)=>{pend.set(id,{a,b});ws.send(JSON.stringify({id,method,params}))}),sleep(25000).then(()=>{throw Error('CDP timeout '+method)})])}
ws.addEventListener('message',e=>{let m=JSON.parse(e.data);if(m.method==='Fetch.requestPaused'){let p=m.params,u=new URL(p.request.url);if(u.origin==='https://api.exchange.coinbase.com'&&u.pathname==='/products/BTC-USD/candles'&&p.request.method==='GET'){served++;let first=Math.floor(Date.now()/60000)*60-260*60;let bars=Array.from({length:260},(_,i)=>{let c=100+Math.sin(i/5)*6+Math.sin(i/17)*2,o=i?100+Math.sin((i-1)/5)*6+Math.sin((i-1)/17)*2:c;return[first+i*60,Math.min(o,c)-.4,Math.max(o,c)+.4,o,c,100+i]}).reverse();call('Fetch.fulfillRequest',{requestId:p.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'},{name:'Access-Control-Allow-Origin',value:'*'}],body:Buffer.from(JSON.stringify(bars)).toString('base64')}).catch(e=>err=e)}else if(u.origin==='http://sur.localhost'||u.origin==='http://tauri.localhost')call('Fetch.continueRequest',{requestId:p.requestId}).catch(e=>err=e);else call('Fetch.failRequest',{requestId:p.requestId,errorReason:'BlockedByClient'}).catch(e=>err=e);return}if(!pend.has(m.id))return;let{a,b}=pend.get(m.id);pend.delete(m.id);m.error?b(Error('CDP failure')):a(m.result)});
async function ev(expression){let r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error('native expression');return r.result.value}
const exists=s=>ev('!!document.querySelector('+JSON.stringify(s)+')'),click=s=>ev('(()=>{let e=document.querySelector('+JSON.stringify(s)+');if(!e)throw Error("missing");e.click();return true})()');
const btn=(s,t)=>ev('(()=>{let e=[...document.querySelector('+JSON.stringify(s)+').querySelectorAll("button")].find(x=>x.textContent.trim()==='+JSON.stringify(t)+');if(!e)throw Error("missing button");e.click();return true})()');
const input=(s,v)=>ev('(()=>{let e=document.querySelector('+JSON.stringify(s)+');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,'+JSON.stringify(v)+');e.dispatchEvent(new Event("input",{bubbles:true}));return true})()');
const lab='#plutrade-strategy-lab';
try{
 await poll(()=>exists('#tradingview-app-root'));await poll(()=>ev("document.querySelector('#chart-data-recovery')?.innerText.includes('No verified Coinbase candles')"));
 for(const url of ['sw.js','somniel-login.js','api/kraken-history.php'])assert.equal(await ev("fetch("+JSON.stringify(url)+").then(r=>r.status)"),404);
 assert.equal(await ev("fetch('https://fixture.invalid/never').then(()=>false,()=>true)"),true);
 console.log('PASS real local workspace shows unavailable market history, no remote account/server/updater');
 if(mode==='restart'){
  assert.equal(await ev("JSON.parse(localStorage.getItem('tv_watchlists_v4')).some(x=>x.name==='QA OFFLINE ONLY')"),true);
  assert.equal(await ev("localStorage.getItem('tv_timeframe')"),'1m');
  assert.ok(await ev("JSON.parse(localStorage.getItem('plutrade-strategy-lab-v1'))"));
  await click('[aria-label="Open Strategy Lab"]');await poll(()=>exists(lab));await btn(lab,'Load saved');
  assert.equal(await ev("Array.from(document.querySelectorAll('#plutrade-strategy-lab button')).find(x=>x.textContent.trim()==='Run Strategy').disabled"),true);
  console.log('PASS local watchlist, interval and strategy retained; no synthetic candles survive reopen');
 }else{
  if(!await exists('#watchlist-panel')){await click('#right-tab-watchlist');await poll(()=>exists('#watchlist-panel'))}
  await click('#watchlist-selector-dropdown-btn');await poll(()=>exists('#watchlist-dropdown-menu'));await btn('#watchlist-dropdown-menu','New Watchlist...');await poll(()=>exists('#watchlist-create-modal'));await input('#watchlist-create-modal input','QA OFFLINE ONLY');await btn('#watchlist-create-modal','Create List');await poll(()=>ev("JSON.parse(localStorage.getItem('tv_watchlists_v4')||'[]').some(x=>x.name==='QA OFFLINE ONLY')"));
  await click('#tf-btn-1m');await poll(()=>ev("localStorage.getItem('tv_timeframe')==='1m'"));
  await click('[aria-label="Open Strategy Lab"]');await poll(()=>exists(lab));assert.equal(await ev("document.querySelector('#plutrade-strategy-lab').innerText.includes('Research & simulation only')"),true);await btn(lab,'Save locally');await poll(()=>ev("!!localStorage.getItem('plutrade-strategy-lab-v1')"));
  await call('Page.enable');await call('Page.setBypassCSP',{enabled:true});await call('Fetch.enable',{patterns:[{urlPattern:'https://*',requestStage:'Request'},{urlPattern:'http://*',requestStage:'Request'}]});await call('Page.reload');
  await poll(async()=>{if(err)throw err;return served>0&&await ev("!!document.querySelector('#chart-top-legend-header')&&!document.querySelector('#chart-data-recovery')")});assert.ok(await ev("document.querySelector('#chart-workspace-viewport').getBoundingClientRect().height>160"));
  await click('#chart-session-vwap-toggle');assert.equal(await ev("document.querySelector('#chart-session-vwap-toggle').getAttribute('aria-pressed')"),'true');
  await click('[aria-label="Open Strategy Lab"]');await poll(()=>exists(lab));await btn(lab,'Load saved');await btn(lab,'Load Verified History');await poll(()=>ev("!Array.from(document.querySelectorAll('#plutrade-strategy-lab button')).find(x=>x.textContent.trim()==='Run Strategy').disabled"));await btn(lab,'Run Strategy');await poll(()=>ev("document.querySelector('#plutrade-strategy-lab').innerText.includes('Results ·')"));
  await click('[aria-label="Open historical replay"]');let replay='#plutrade-historical-lab';await poll(()=>exists(replay));await btn(replay,'Load Verified History');await poll(()=>exists('[aria-label="Historical replay cursor"]'));const before=await ev("Number(document.querySelector('[aria-label=\"Historical replay cursor\"]').value)");await btn(replay,'+1 Candle');await poll(()=>ev("Number(document.querySelector('[aria-label=\"Historical replay cursor\"]').value)==="+(before+1)));
  assert.ok(served>=3);console.log('PASS actual synthetic chart, VWAP, historical strategy simulation and replay; no orders or live market requests');
 }
}finally{try{await call('Fetch.disable');await call('Page.setBypassCSP',{enabled:false})}catch{}ws.close()}
