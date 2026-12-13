/* Cache only the public app shell. Never cache market, account or API data. */
const CACHE='plutrade-app-shell-v4';
const PREFIX='plutrade-app-shell-';
const scope=self.registration.scope;
const here=new URL(scope);
const shaPattern=/^[a-f0-9]{40}$/;
const shellRevision=html=>html.match(/<meta\s+name="plutrade-build"\s+content="([a-f0-9]{40})"\s*\/?>/i)?.[1];
const inScope=url=>url.origin===here.origin&&url.pathname.startsWith(here.pathname);
const ordinaryPath=path=>!/(?:^|\/)api\//i.test(path)&&!/auth|token|callback|somniel-login/i.test(path);
const mayBeAsset=url=>inScope(url)&&ordinaryPath(url.pathname)&&!url.search&&!url.hash;
const expectedMime=(url,type)=>{
 if(url.pathname.endsWith('.js'))return /\b(?:java|ecma)script\b/i.test(type);
 if(url.pathname.endsWith('.css'))return /^text\/css\b/i.test(type);
 return !/^text\/html\b/i.test(type);
};
async function publicFetch(url){
 const response=await fetch(url,{cache:'no-store',credentials:'omit',redirect:'error'});
 if(!response.ok)throw Error('Public shell unavailable');
 return response;
}
async function revision(){
 const response=await publicFetch(scope+'version.json');
 const data=await response.json();
 if(typeof data.sha!=='string'||!shaPattern.test(data.sha))throw Error('Invalid public revision');
 return data.sha;
}
async function stageShell(cache,expected){
 if(expected){
   const available=await cache.match(scope);
   if(available&&shellRevision(await available.text())===expected)return;
   if(await revision()!==expected)throw Error('Deployment moved before staging');
 }
 const entry=await publicFetch(scope);
 if(!/^text\/html\b/i.test(entry.headers.get('content-type')||''))throw Error('Invalid shell HTML');
 const html=await entry.text();
 const candidate=shellRevision(html);
 if(expected&&candidate!==expected)throw Error('HTML revision disagrees with manifest');
 const assets=[...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)]
   .map(match=>new URL(match[1],scope))
   .filter(url=>mayBeAsset(url)&&url.pathname.startsWith(here.pathname+'assets/'));
 if(!assets.some(url=>url.pathname.endsWith('.js'))||!assets.some(url=>url.pathname.endsWith('.css'))) {
   throw Error('Incomplete public application shell');
 }
 const files=[...new Set([...assets.map(url=>url.href),scope+'manifest.webmanifest',scope+'pwa-icon.svg',scope+'logo.png'])];
 // Read every asset before replacing the offline document. A failed or partial
 // rollout leaves the previous usable shell and the active workspace alone.
 // Consume each response before starting another request. Chromium limits
 // response bodies in flight during service worker installation. Immutable
 // bundle writes are safe even if the release changes before publication.
 for(const href of files){
   const response=await publicFetch(href);
   if(!expectedMime(new URL(href),response.headers.get('content-type')||''))throw Error('Unexpected shell asset type');
   await cache.put(href,response);
 }
 if(candidate&&await revision()!==candidate)throw Error('Deployment moved during staging');
 await cache.put(scope,new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8'}}));
}
let pending;
self.addEventListener('message',event=>{
 const {type,sha}=event.data||{};
 if(type!=='PLUTRADE_PREPARE_WEB_BUILD'||typeof sha!=='string'||!shaPattern.test(sha)||!event.source?.url)return;
 const source=new URL(event.source.url);
 if(!inScope(source)||!ordinaryPath(source.pathname))return;
 // Serialize across tabs. There is intentionally no client reload, focus or
 // navigation request; the browser picks up the release on ordinary navigation.
 if(!pending){
   pending=caches.open(CACHE).then(cache=>stageShell(cache,sha)).catch(()=>{})
     .finally(()=>{pending=undefined;});
 }
 event.waitUntil(pending);
});
self.addEventListener('install',event=>{
 event.waitUntil(caches.open(CACHE).then(cache=>stageShell(cache)).then(()=>self.skipWaiting()).catch(error=>{
   console.error('PluTrade app shell install failed:',error);
   throw error;
 }));
});
self.addEventListener('activate',event=>{
 event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>
  key.startsWith(PREFIX)&&key!==CACHE).map(key=>caches.delete(key))))
  .then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
 const req=event.request;
 if(req.method!=='GET')return;
 const url=new URL(req.url);
 if(!inScope(url)||!ordinaryPath(url.pathname))return;
 if(req.mode==='navigate'){
   // An online navigation gets the current version. An offline navigation only
   // gets a shell whose entry assets were successfully staged.
   event.respondWith(fetch(req,{cache:'no-store'}).catch(async()=>{
     const cache=await caches.open(CACHE);
     return (await cache.match(scope))||new Response('PluTrade offline app shell unavailable.',{status:503});
   }));
   return;
 }
 if(!/\.(?:js|css|png|jpe?g|svg|woff2?|webmanifest)$/i.test(url.pathname))return;
 event.respondWith(caches.open(CACHE).then(async cache=>{
   const cached=await cache.match(req);
   if(cached)return cached;
   const response=await fetch(req);
   if(response.ok&&response.type!=='opaque'&&expectedMime(url,response.headers.get('content-type')||'')){
     const copy=response.clone();void cache.put(req,copy).catch(()=>{});
   }
   return response;
 }).catch(()=>fetch(req)));
});
