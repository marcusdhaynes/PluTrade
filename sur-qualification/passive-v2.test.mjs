// Standalone synthetic qualification: not connected to the app or production.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash,generateKeyPairSync,sign,verify } from 'node:crypto';
const FEED='https://plutrade.fixture.invalid/sur-v2/stable.json';
const BASE='https://plutrade.fixture.invalid/sur-v2/objects/';
const HOUR=3600000, LIMIT=16384;
const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const hash=b=>createHash('sha256').update(b).digest('hex');
const bytes=x=>Buffer.from(JSON.stringify(x));
const exact=(x,keys)=>x && typeof x==='object' && !Array.isArray(x) &&
  Object.keys(x).sort().join(',')===keys.slice().sort().join(',');
const decode=b=>{const x=JSON.parse(b);assert.deepEqual(bytes(x),b);return x};
function fixture(revision=2, payload={schema:1,revision,notice:'release-available'},patch={}){
 const object=bytes(payload);
 const m={schema:1,app:'plutrade',channel:'passive-fixture',key:'fixture-plutrade-v2',
  revision,filename:'release-notice.json',sha256:hash(object),size:object.length,...patch};
 const raw=bytes(m), sig=sign('sha256',raw,privateKey);
 return {raw,sig,object,requests:[],get(url,headers){
  this.requests.push({url,headers});
  return url===FEED?{status:200,url,raw:this.raw,sig:this.sig,etag:'"fixture-'+revision+'"'}:
   {status:200,url,object:this.object};
 }};
}
function fresh(){return {current:{schema:1,revision:1,notice:'release-available'},highest:1,lastCheck:-Infinity,etag:null,pending:null,userData:{journal:'synthetic-journal',paperPositions:[{id:'synthetic-paper'}]}}}
const active={foreground:true,online:true,busy:false,metered:true,charging:false};
function poll(store,transport,now,gates,stillActive=()=>true) {
 if(!gates.foreground||!gates.online||gates.busy||!stillActive())return 'deferred';
 if(now<store.lastCheck||now-store.lastCheck<6*HOUR)return 'throttled';
 // Persist attempt first, including rejected responses, before any network request.
 store.lastCheck=now;
 const r=transport.get(FEED,store.etag?{'If-None-Match':store.etag}:{});
 if(r.url!==FEED)return 'origin';
 if(r.status===304)return store.etag?'unchanged':'rejected';
 if(r.status!==200)return 'rejected';
 try{
  assert(r.raw.length<=LIMIT&&r.sig.length<=72);
  assert(verify('sha256',r.raw,publicKey,r.sig));
  const m=decode(r.raw);
  assert(exact(m,['schema','app','channel','key','revision','filename','sha256','size']));
  assert(m.schema===1&&m.app==='plutrade'&&m.channel==='passive-fixture'&&m.key==='fixture-plutrade-v2');
  assert(Number.isSafeInteger(m.revision)&&m.revision>store.highest&&m.filename==='release-notice.json');
  assert(/^[0-9a-f]{64}$/.test(m.sha256)&&Number.isSafeInteger(m.size)&&m.size>0&&m.size<=LIMIT);
  if(!stillActive())return 'cancelled';
  // One tiny passive object only; substantially stricter than metered/charging ceilings.
  const url=BASE+m.sha256, o=transport.get(url,{});
  if(!stillActive())return 'cancelled';
  assert(o.status===200&&o.url===url&&o.object.length===m.size&&hash(o.object)===m.sha256);
  const data=decode(o.object);
  assert(exact(data,['schema','revision','notice'])&&data.schema===1&&data.revision===m.revision&&data.notice==='release-available');
  assert(typeof r.etag==='string'&&/^"[a-zA-Z0-9-]{1,64}"$/.test(r.etag));
  store.pending=data; store.highest=m.revision; store.etag=r.etag;
  return 'staged';
 }catch{return 'rejected'}
}
function coldLaunch(store,healthy){
 if(store.pending){if(healthy)store.current=store.pending;store.pending=null}
 return store.current;
}
test('only on next healthy cold launch; durable account snapshot untouched',()=>{
 const s=fresh(), f=fixture(), snapshot=structuredClone(s.userData);
 assert.equal(poll(s,f,1,active),'staged'); assert.equal(s.current.revision,1);
 assert.deepEqual(s.userData,snapshot); assert.equal(coldLaunch(s,true).revision,2);
 assert.deepEqual(s.userData,snapshot); assert.equal(f.requests.length,2);
 assert(f.requests.every(r=>!('Authorization' in r.headers)&&!('Cookie' in r.headers)));
});
test('offline, closed, busy, and cancellation are passive',()=>{
 for(const patch of [{online:false},{foreground:false},{busy:true}]){
  const s=fresh(),f=fixture();assert.equal(poll(s,f,1,{...active,...patch}),'deferred');assert.equal(f.requests.length,0)
 }
 let calls=0;const s=fresh(),f=fixture();assert.equal(poll(s,f,1,active,()=>++calls<3),'cancelled');
 assert.equal(s.current.revision,1);assert.equal(s.pending,null);
});
test('conditional request after persisted 6 hours; unchanged no object',()=>{
 const s=fresh(),f=fixture();assert.equal(poll(s,f,1,active),'staged');
 const reopened=structuredClone(s); assert.equal(poll(reopened,f,2,active),'throttled');
 const t={requests:[],get(url,headers){this.requests.push({url,headers});return {status:304,url}}};
 assert.equal(poll(reopened,t,1+6*HOUR,active),'unchanged');assert.equal(t.requests.length,1);
 assert.equal(t.requests[0].headers['If-None-Match'],'"fixture-2"');
 assert(Buffer.byteLength(JSON.stringify(t.requests[0]))<1200);
});
test('invalid signature, other app, executable paths, unexpected schema or data rejected',()=>{
 const cases=[
  fixture(2,undefined,{app:'other'}),fixture(2,undefined,{filename:'index.html'}),
  fixture(2,undefined,{extra:'https://other.invalid/'}),fixture(2,{schema:1,revision:2,notice:'<script>bad</script>'}),
  fixture(2,{schema:1,revision:2,notice:'release-available',order:'forbidden'}),fixture(2,undefined,{size:LIMIT+1})];
 const badsig=fixture();badsig.sig=Buffer.alloc(64);cases.push(badsig);
 for(const f of cases){const s=fresh();assert.equal(poll(s,f,1,active),'rejected');assert.equal(s.pending,null)}
});
test('tampered object and redirects rejected',()=>{
 for(const target of [FEED,BASE]){
  const f=fixture(),get=f.get.bind(f);f.get=(url,headers)=>{const r=get(url,headers);return url.startsWith(target)?{...r,url:'https://other.fixture.invalid/'}:r};
  const s=fresh();assert.notEqual(poll(s,f,1,active),'staged');assert.equal(s.pending,null);
 }
 const f=fixture();f.object=Buffer.from('tampered');const s=fresh();assert.equal(poll(s,f,1,active),'rejected');
});
test('failed health rolls back without resetting user data, rejects replay',()=>{
 const s=fresh(),before=structuredClone(s.userData);assert.equal(poll(s,fixture(),1,active),'staged');
 assert.equal(coldLaunch(s,false).revision,1);assert.deepEqual(s.userData,before);
 assert.equal(poll(s,fixture(),1+6*HOUR,active),'rejected');assert.equal(s.highest,2);
 assert.equal(poll(s,fixture(3),1+12*HOUR,active),'staged');assert.equal(coldLaunch(s,true).revision,3);
});
test('wrong object identity and duplicate/noncanonical manifest rejection',()=>{
 const f=fixture(); f.raw=Buffer.from(f.raw.toString().replace('"schema":1','"schema":1,"schema":1')); f.sig=sign('sha256',f.raw,privateKey);
 assert.equal(poll(fresh(),f,1,active),'rejected');
 assert.equal(poll(fresh(),fixture(2,{schema:1,revision:1,notice:'release-available'}),1,active),'rejected');
});
