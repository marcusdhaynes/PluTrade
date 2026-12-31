// The classic Somniel adapter is deferred; React's Cloud Sync view may
// mount before or after it. Observe only the local adapter-ready event.
export const SOMNIEL_READY_EVENT='plutrade-somniel-adapter-ready';

export function bindSomnielAdapter<T>(
 events:EventTarget,
 read:()=>T|null|undefined,
 attach:(adapter:T)=>void|(()=>void),
):()=>void {
 let active=true, attached=false;
 let cleanup:void|(()=>void);
 const onReady=()=>{
  if(!active||attached)return;
  const api=read();
  if(!api)return;
  attached=true;
  events.removeEventListener(SOMNIEL_READY_EVENT,onReady);
  cleanup=attach(api);
 };
 events.addEventListener(SOMNIEL_READY_EVENT,onReady);
 onReady();
 return ()=>{
  if(!active)return;
  active=false;
  events.removeEventListener(SOMNIEL_READY_EVENT,onReady);
  if(typeof cleanup==='function')cleanup();
 };
}
