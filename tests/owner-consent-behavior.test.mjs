import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import {createDirectOwnerConsentAdapter} from '../_ownerfixtures/direct-owner-consent-client.mjs';
import {setTimeout as delay} from 'node:timers/promises';
const launch='L'.repeat(43),resultCode='R'.repeat(43),approvalURL='https://shellagram.somniel.com/sso/owner-from-app/start';
function storage(){const m=new Map();return{getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};}
async function waitFor(f){for(let n=0;n<200;n++){if(f())return;await delay(5);}throw Error('Timed out waiting for application state');}
function harness(callback,appId,app){
 const tab=storage(),local=storage(),trace=[],authState={signed:false},url=new URL(callback),data={state:null,posted:null,selected:false};
 const location={get href(){return url.href},get origin(){return url.origin},get pathname(){return url.pathname},get search(){return url.search},get hash(){return url.hash},set hash(v){url.hash=v},assign(v){data.assigned=v;}};
 const elems=new Map(),forms=[];
 function el(id){if(elems.has(id))return elems.get(id);const e={id,dataset:{},style:{},children:[],hidden:false,disabled:false,checked:false,parentNode:null,textContent:'',value:'',listeners:{},classList:{add(){},remove(){},toggle(){}},attrs:new Map(),setAttribute(k,v){this.attrs.set(k,v)},hasAttribute(k){return this.attrs.has(k)},removeAttribute(k){this.attrs.delete(k)},getAttribute(){return 'Telegram'},append(...child){child.forEach(c=>{if(typeof c==='object')c.parentNode=this;this.children.push(c)})},replaceChildren(){this.children=[]},addEventListener(n,f){this.listeners[n]=f},querySelector(sel){return sel==='#keepSignedIn'?el('keepSignedIn'):null},querySelectorAll(sel){return sel==='[data-provider-id]'?[el('oauth-telegram')]:[]},showModal(){this.open=true},close(){this.open=false},submit(){data.posted={action:e.action,method:e.method,launch:e.children[0]?.value};trace.push(['launch'])}};
 elems.set(id,e);return e;}
 const document={readyState:'complete',addEventListener(){},getElementById:el,querySelectorAll:sel=>sel.includes('data-provider-id')?[el('oauth-telegram')]:[],createElement:tag=>el(tag+Math.random()),createTextNode:s=>s,body:el('body')};
 el('oauth-telegram').dataset={provider:'custom:telegram',providerId:'telegram'};el('oauth-telegram').disabled=false;
 function Identity(){this.sessionKey='session';this.signedIn=false;this.providers=async()=>({'custom:telegram':true});this.exchangeCode=async(code,verifier)=>{assert.equal(code,'synthetic-code');assert.match(verifier,/^[-A-Za-z0-9_]{43}$/);this.signedIn=true;authState.signed=true;sessionStorage.setItem('session','synthetic');trace.push(['pkce',verifier]);};this.restore=async()=>{this.signedIn=authState.signed;trace.push(['restore']);return this.signedIn;};this.getUser=async()=>{assert.equal(this.signedIn,true);trace.push(['verified']);return{id:'synthetic-own-user'};};this.authenticatedToken=async({forceRefresh=false}={})=>{trace.push(['token',forceRefresh]);return 'synthetic-bearer';};this.request=async(path,body,token)=>{assert.equal(path,'/functions/v1/somniel-shellagram-owner-intent');assert.equal(token,'synthetic-bearer');assert.equal(body.appId,appId);assert.equal(body.callback,callback);assert.equal(this.signedIn,true);trace.push([body.op]);if(body.op==='begin'){data.state=body.state;return{kind:'approval-required',launch};}assert.equal(body.state,data.state);assert.equal(body.code,resultCode);return{kind:'connected'};};this.useStorage=()=>{};this.signOut=async()=>{this.signedIn=false;authState.signed=false;};this.rpc=async()=>[];}
 // Adapter receives a synthetic identity only. No production network or real credentials.
 const sessionStorage=tab,localStorage=local;
 const panel={VERSION:'test',PROVIDERS:[{id:'telegram',auth:'custom:telegram'}],mountSomnielLogin(_root,opts){_root.setAttribute('data-somniel-login','');data.mountOptions=opts;return {shellagramConsent:opts.shellagramConsent?{takeIntent:(p,e)=>p==='custom:telegram'&&e.isTrusted&&data.selected}:null};},showSomnielSignIn(){},showSomnielAccount(){},refreshSomnielAccount(){},applyProviderAvailability(){}};
 function newPage(href){const next=new URL(href);url.href=next.href; /* URL.href assignment updates the object in place */
  const account=new Identity();
  const owner=()=>createDirectOwnerConsentAdapter({identity:account,storage:tab,appId,callback,approvalURL,officialOwnerApprovalReady:true,postLaunch:({action,launch})=>{data.posted={action,launch,method:'POST'};trace.push(['launch']);}});
  const context=vm.createContext({URL,URLSearchParams,crypto:webcrypto,TextEncoder,btoa,location,history:{replaceState(_s,_t,v){url.href=new URL(v,url).href;}},document,sessionStorage,localStorage,window:{addEventListener(){},dispatchEvent(){}},navigator:{platform:'Synthetic'},Event:class{},CustomEvent:class{},setInterval(){},console});
  const moduleCache=new Map();
  function exportsFor(spec){
   if(spec.includes('direct-owner-consent-client'))return {createDirectOwnerConsentAdapter};
   if(spec.includes('shellagram-owner-consent-config'))return {qualifiedShellagramOwnerConsent:(id,cb)=>id===appId&&cb===callback?{callback,approvalURL,officialOwnerApprovalReady:true}:null};
   if(spec.includes('panel.mjs'))return panel;
   if(spec.includes('identity.mjs'))return {SomnielIdentity:Identity,SHARED_SESSION_KEY:'shared'};
   if(spec.includes('account-manager.mjs'))return {readUsername:async()=> 'synthetic'};
   if(spec.includes('account.mjs'))return {account,oauthURL:(provider,redirect,challenge,opts)=>{data.oauth={provider,redirect,challenge,ownerConsent:opts?.ownerConsent};return 'https://example.invalid/authorize';},SOCIAL_PROVIDERS:['custom:telegram']};
   if(spec.includes('owned-devices'))return {owned:{local:null,load:async()=>{},list:async()=>[],clear(){}}};
   if(spec.includes('native-host-link'))return {completeHostLink:async()=>false,forgetHostLink:async()=>{},pendingHostLink:()=>null,clearPendingHostLink(){}};
   if(spec.includes('viewport-layout'))return {startViewportLayout(){}};
   if(spec.includes('diagnostics-ui'))return {mountDiagnostics(){}};
   return {};
  }
  async function moduleFor(spec){
   if(moduleCache.has(spec))return moduleCache.get(spec);
   let m;
   if(spec.includes('account-ui.mjs')&&app==='Confluence'){m=new vm.SourceTextModule(fs.readFileSync('web/account-ui.mjs','utf8'),{context,importModuleDynamically:importDynamic});moduleCache.set(spec,m);await m.link(moduleFor);return m;}
   const values=exportsFor(spec);m=new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v] of Object.entries(values))this.setExport(k,v)},{context});moduleCache.set(spec,m);await m.link(()=>{throw Error('Unexpected mock dependency')});return m;
  }
  async function importDynamic(spec){const m=await moduleFor(spec);if(m.status!=='evaluated')await m.evaluate();return m;}
  async function start(){const source=fs.readFileSync(app==='PluTrade'?'public/somniel-login.js':'somniel-login.js','utf8');const extra='';const mod=new vm.SourceTextModule(source+extra,{context,importModuleDynamically:importDynamic});await mod.link(moduleFor);await mod.evaluate();await context.window[app+'Somniel'].ready;await delay(30);return context;}
  return {start,account,context,owner};
 }
 return {newPage,trace,data,tab,local,el,callback,location,authState};
}

async function runFlow(app,callback,appId,marker,requested){
 const h=harness(callback,appId,app);
 const first=h.newPage(callback),ctx=await first.start();h.data.selected=requested;
 ctx.window[app+'Somniel'].open();
 await waitFor(()=>typeof h.el('oauth-telegram').listeners.click==='function');
 await h.el('oauth-telegram').listeners.click({isTrusted:true});
 await waitFor(()=>h.data.assigned);
 const relay=new URL(h.data.assigned);const args=new URLSearchParams(relay.hash.slice(1));
 assert.equal(args.get('owner_consent'),requested?'1':null);assert.equal(args.get(marker),'1');assert.equal(args.get('origin'),new URL(callback).origin);
 // A wrong relay nonce must not trigger the original app exchange.
 await h.newPage(callback+'?'+marker+'='+'X'.repeat(32)+'&code=synthetic-code').start();
 assert.equal(h.trace.some(x=>x[0]==='pkce'),false);
 await h.newPage(callback+'?'+marker+'='+args.get('nonce')+'&code=synthetic-code').start();
 await waitFor(()=>h.trace.some(x=>x[0]==='pkce'));
 if(!requested){assert.equal(h.data.posted,null);assert.equal(h.trace.some(x=>x[0]==='begin'),false);return;}
 await waitFor(()=>h.data.posted);
 assert.deepEqual(h.data.posted,{action:approvalURL,method:'POST',launch});
 assert.ok(h.trace.findIndex(x=>x[0]==='pkce')<h.trace.findIndex(x=>x[0]==='verified'));
 assert.ok(h.trace.findIndex(x=>x[0]==='verified')<h.trace.findIndex(x=>x[0]==='begin'));
 await h.newPage(new URL('wrong/',callback).href+'?shellagram_result='+resultCode+'&shellagram_state='+h.data.state).start();
 assert.equal(h.trace.some(x=>x[0]==='finish'),false);
 await h.newPage(callback+'?shellagram_result='+resultCode+'&shellagram_state='+h.data.state).start();
 await waitFor(()=>h.trace.some(x=>x[0]==='finish'));
 const idx=h.trace.findIndex(x=>x[0]==='finish');
 assert.ok(h.trace.slice(0,idx).some(x=>x[0]==='restore'));
 assert.deepEqual(h.trace[idx-1],['token',true]);
 assert.equal(h.location.origin+h.location.pathname,callback);
}

test('checked PluTrade relay PKCE rejects wrong nonce and requires verified begin; wrong return rejected, exact fresh return',()=>runFlow('PluTrade','https://plutrade.com/','plutrade-live','plutrade_oauth',true));
test('unchecked PluTrade relay PKCE only, no owner consent',()=>runFlow('PluTrade','https://plutrade.com/','plutrade-live','plutrade_oauth',false));