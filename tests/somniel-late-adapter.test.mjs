import test from 'node:test';
import assert from 'node:assert/strict';
import {bindSomnielAdapter,SOMNIEL_READY_EVENT} from '../src/services/somnielMount.ts';
test('opening Cloud Sync before slow adapter arrives mounts once and cleans up',async()=>{
 const events=new EventTarget();let adapter,mounts=0,subscriptions=0,cleanup=0;
 const dispose=bindSomnielAdapter(events,()=>adapter,api=>{api.mountInto();subscriptions++;return()=>cleanup++;});
 assert.equal(mounts,0);
 await new Promise(resolve=>setTimeout(resolve,50));
 adapter={mountInto(){mounts++;}};
 events.dispatchEvent(new Event(SOMNIEL_READY_EVENT));events.dispatchEvent(new Event(SOMNIEL_READY_EVENT));
 assert.equal(mounts,1);assert.equal(subscriptions,1);dispose();dispose();assert.equal(cleanup,1);
 events.dispatchEvent(new Event(SOMNIEL_READY_EVENT));assert.equal(mounts,1);
});
test('adapter already present mounts once; closed panel never mounts on late arrival',()=>{
 const events=new EventTarget();let mounts=0,adapter={};const dispose=bindSomnielAdapter(events,()=>adapter,()=>{mounts++;});
 events.dispatchEvent(new Event(SOMNIEL_READY_EVENT));assert.equal(mounts,1);dispose();
 adapter=undefined;const canceled=bindSomnielAdapter(events,()=>adapter,()=>{mounts++;});canceled();adapter={};
 events.dispatchEvent(new Event(SOMNIEL_READY_EVENT));assert.equal(mounts,1);
});
