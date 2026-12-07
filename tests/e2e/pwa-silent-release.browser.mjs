import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {test} from 'node:test';
import {chromium} from '@playwright/test';

const worker=readFileSync(new URL('../../public/sw.js',import.meta.url));
const old='a'.repeat(40),next='b'.repeat(40);
const hashed=sha=>sha.slice(0,8);
const html=sha=>'<html><head><meta name="plutrade-build" content="'+sha+'" />'
 +'<link href="/assets/app-'+hashed(sha)+'.css" rel="stylesheet"></head><body>'
 +'<textarea id="draft"></textarea><script src="/assets/app-'+hashed(sha)+'.js"></script></body></html>';

test('two open Chromium workspaces keep their drafts while a new shell stages and reopens offline',async()=>{
 let published=old;
 const requests=[];
 const server=createServer((req,res)=>{
   const url=new URL(req.url,'http://127.0.0.1');
   requests.push(url.pathname);
   const respond=(type,data,status=200)=>res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store'}).end(data);
   if(url.pathname==='/sw.js')return respond('application/javascript',worker);
   if(url.pathname==='/version.json')return respond('application/json',JSON.stringify({sha:published}));
   if(url.pathname==='/manifest.webmanifest')return respond('application/manifest+json','{}');
   if(url.pathname==='/pwa-icon.svg')return respond('image/svg+xml','<svg xmlns="http://www.w3.org/2000/svg"/>');
   if(url.pathname==='/logo.png')return respond('image/png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/KXQAAAAASUVORK5CYII=','base64'));
   const asset=url.pathname.match(/^\/assets\/app-([ab]{8})\.(js|css)$/);
   if(asset?.[2]==='js')return respond('application/javascript','window.__shell='+JSON.stringify(asset[1])+';');
   if(asset?.[2]==='css')return respond('text/css','body { color: black; }');
   if(url.pathname==='/')return respond('text/html',html(published));
   return respond('text/plain','not found',404);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch().catch(error=>{server.close();throw error;});
 try{
   const origin='http://127.0.0.1:'+server.address().port+'/';
   const context=await browser.newContext();
   const first=await context.newPage();
   const cdp=await context.newCDPSession(first);
   cdp.on('ServiceWorker.workerErrorReported',event=>console.error('ServiceWorker error:',JSON.stringify(event)));
   await cdp.send('ServiceWorker.enable');
   context.on('console',msg=>{if(msg.type()==='error')console.error(msg.text());});
   await first.goto(origin);
   await first.evaluate(()=>navigator.serviceWorker.register('/sw.js'));
   await first.waitForFunction(()=>!!navigator.serviceWorker.controller,undefined,{timeout:12000}).catch(async error=>{
     const registration=await first.evaluate(async()=>{
       const sw=await navigator.serviceWorker.getRegistration();
       return {scope:sw?.scope,active:sw?.active?.state,waiting:sw?.waiting?.state,installing:sw?.installing?.state};
     });
     console.error('Worker bootstrap:',{requests,registration});
     throw error;
   });
   const second=await context.newPage();
   await second.goto(origin);
   await second.waitForFunction(()=>!!navigator.serviceWorker.controller);
   await first.locator('#draft').fill('order draft');
   await second.locator('#draft').fill('journal draft');
   let navigations=0;
   for(const page of [first,second])page.on('framenavigated',frame=>{if(frame===page.mainFrame())navigations++;});
   published=next;
   await Promise.all([first,second].map(page=>page.evaluate(sha=>
     navigator.serviceWorker.controller.postMessage({type:'PLUTRADE_PREPARE_WEB_BUILD',sha}),next)));
   await first.waitForFunction(async sha=>{
     const cached=await caches.match(location.origin+'/');
     return (await cached?.text())?.includes(sha);
   },next);
   assert.equal(navigations,0);
   assert.equal(await first.locator('#draft').inputValue(),'order draft');
   assert.equal(await second.locator('#draft').inputValue(),'journal draft');
   assert.equal(await first.evaluate(()=>window.__shell),hashed(old));
   assert.equal(await second.evaluate(()=>window.__shell),hashed(old));
   await context.setOffline(true);
   const reopened=await context.newPage();
   await reopened.goto(origin);
   assert.equal(await reopened.evaluate(()=>window.__shell),hashed(next));
   assert.equal(await first.locator('#draft').inputValue(),'order draft');
 } finally {
   await browser.close();
   await new Promise(resolve=>server.close(resolve));
 }
});
