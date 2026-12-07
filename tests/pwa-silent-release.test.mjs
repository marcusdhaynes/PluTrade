import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const source=process.env.PLUTRADE_WORKER_TEST_SOURCE??readFileSync(new URL('../public/sw.js',import.meta.url),'utf8');
const scope='https://plutrade.test/';
const old='a'.repeat(40);
const next='b'.repeat(40);
const newest='c'.repeat(40);
const js=sha=>'assets/app-'+sha.slice(0,8)+'.js';
const css=sha=>'assets/app-'+sha.slice(0,8)+'.css';
const entry=sha=>'<meta name="plutrade-build" content="'+sha+'" /><script src="/'+js(sha)+'"></script><link href="/'+css(sha)+'">';
const makeResponse=(body,type,status=200)=>new Response(body,{status,headers:{'Content-Type':type}});

function harness(){
 const routes=new Map(),storage=new Map(),handlers=new Map(),requests=[];
 let claims=0,activations=0,networkDown=false;
 const cache={
   match:async input=>storage.get(typeof input==='string'?input:input.url)?.clone(),
   put:async(input,response)=>{storage.set(typeof input==='string'?input:input.url,response.clone());}
 };
 const caches={open:async()=>cache,keys:async()=>[],delete:async()=>true};
 const self={
   registration:{scope},
   addEventListener:(name,fn)=>handlers.set(name,fn),
   skipWaiting:async()=>{activations++;},
   clients:{claim:async()=>{claims++;},matchAll:async()=>{throw Error('must not access tabs');}}
 };
 const fetch=async(input,options)=>{
   const url=typeof input==='string'?input:input.url;
   requests.push([url,options]);
   if(networkDown)throw Error('offline');
   return routes.get(url)?.()??makeResponse('missing','text/plain',404);
 };
 runInNewContext(source,{self,caches,fetch,URL,Response});
 const bind=(path,body,type,status=200)=>routes.set(scope+path,()=>makeResponse(body,type,status));
 const manifest=sha=>bind('version.json',JSON.stringify({sha}),'application/json');
 const publish=sha=>{
   manifest(sha);
   bind('',entry(sha),'text/html');
   bind(js(sha),'export{}','application/javascript');
   bind(css(sha),':root{}','text/css');
   bind('manifest.webmanifest','{}','application/manifest+json');
   bind('pwa-icon.svg','<svg/>','image/svg+xml');
   bind('logo.png','logo','image/png');
 };
 const signal=(type,options={})=>{
   let result;
   handlers.get(type)({...options,waitUntil:value=>{result=value;},respondWith:value=>{result=value;}});
   return result;
 };
 const prepare=(sha=next,client=scope)=>signal('message',{
   data:{type:'PLUTRADE_PREPARE_WEB_BUILD',sha},
   source:{url:client,navigate(){throw Error('must not reload workspaces');}}
 });
 const navigate=(url=scope)=>signal('fetch',{request:{url,mode:'navigate',method:'GET'}});
 return {publish,manifest,bind,signal,prepare,navigate,requests,routes,cache,disconnect:()=>{networkDown=true;},
     lifecycle:()=>[claims,activations]};
}

test('installs and activates the initial shell, stages an update from two tabs, then offline reopening finds the staged shell',async()=>{
 const h=harness();
 h.publish(old);
 await h.signal('install');
 await h.signal('activate');
 assert.deepEqual(h.lifecycle(),[1,1]);
 h.publish(next);
 h.requests.length=0;
 await Promise.all([h.prepare(),h.prepare(next,scope+'workspace')]);
 assert.equal(h.requests.filter(([url])=>url===scope).length,1);
 assert.deepEqual(h.lifecycle(),[1,1]);
 assert.equal(await (await h.cache.match(scope+js(next))).text(),'export{}');
 assert.equal(await (await h.cache.match(scope+css(next))).text(),':root{}');
 assert.equal(await (await h.cache.match(scope+js(old))).text(),'export{}');
 assert(h.requests.every(([,options])=>options.cache==='no-store'&&options.credentials==='omit'&&options.redirect==='error'));
 h.disconnect();
 assert.equal(await (await h.navigate(scope+'workspace?tab=charts')).text(),entry(next));
});

test('a new natural online navigation uses the live document rather than the offline shell',async()=>{
 const h=harness();
 h.publish(old);
 await h.signal('install');
 h.publish(next);
 assert.equal(await (await h.navigate()).text(),entry(next));
 assert.equal(await (await h.cache.match(scope)).text(),entry(old));
});

test('missing, HTML-fallback or incomplete bundle leaves the previous offline document intact',async()=>{
 const h=harness();
 h.publish(old);
 await h.signal('install');
 for(const [body,type,status] of [['missing','text/plain',404],['<!doctype html>','text/html',200]]){
   h.publish(next);
   h.bind(js(next),body,type,status);
   await h.prepare();
   assert.equal(await (await h.cache.match(scope)).text(),entry(old));
 }
 h.publish(next);
 h.bind('','<meta name="plutrade-build" content="'+next+'" />','text/html');
 await h.prepare();
 assert.equal(await (await h.cache.match(scope)).text(),entry(old));
});

test('rejects stale HTML and a deploy that changed manifests while staging',async()=>{
 const h=harness();
 h.publish(old);
 await h.signal('install');
 h.publish(next);
 h.bind('',entry(old),'text/html');
 await h.prepare();
 assert.equal(await (await h.cache.match(scope)).text(),entry(old));
 h.publish(next);
 let reads=0;
 h.routes.set(scope+'version.json',()=>makeResponse(JSON.stringify({sha:++reads===1?next:newest}),'application/json'));
 await h.prepare();
 assert.equal(reads,2);
 assert.equal(await (await h.cache.match(scope)).text(),entry(old));
});

test('does not handle foreign or private operations or accept invalid revision requests',async()=>{
 const h=harness();
 h.publish(old);
 await h.signal('install');
 h.requests.length=0;
 assert.equal(h.prepare(next,'https://unrelated.test/'),undefined);
 assert.equal(h.prepare(next,scope+'auth/callback'),undefined);
 assert.equal(h.prepare('../version.json'),undefined);
 assert.equal(h.signal('fetch',{request:{url:scope+'api/history',method:'GET',mode:'cors'}}),undefined);
 assert.equal(h.signal('fetch',{request:{url:scope+'assets/sample.js',method:'POST',mode:'cors'}}),undefined);
 assert.equal(h.signal('fetch',{request:{url:'https://exchange.test/book',method:'GET',mode:'cors'}}),undefined);
 assert.equal(h.requests.length,0);
});
