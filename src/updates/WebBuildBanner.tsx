/// <reference types="vite/client" />
import {useEffect} from 'react';

const currentBuild=import.meta.env.VITE_BUILD_SHA || '';

// This check only asks the service worker to prepare the published app shell.
// It must never reload or navigate an active workspace.
export default function WebBuildBanner(){
  useEffect(()=>{
    if(!/^[a-f0-9]{40}$/.test(currentBuild)||!('serviceWorker' in navigator))return;
    let disposed=false;
    let checking=false;
    const check=async()=>{
      const worker=navigator.serviceWorker.controller;
      if(checking||!worker||document.visibilityState!=='visible')return;
      checking=true;
      try{
        const url=new URL(import.meta.env.BASE_URL+'version.json',window.location.origin);
        const response=await fetch(url,{cache:'no-store',credentials:'omit',redirect:'error'});
        if(!response.ok)return;
        const data=await response.json() as {sha?:string};
        if(!disposed&&typeof data.sha==='string'&&/^[a-f0-9]{40}$/.test(data.sha)&&data.sha!==currentBuild){
          worker.postMessage({type:'PLUTRADE_PREPARE_WEB_BUILD',sha:data.sha});
        }
      }catch{/* Network errors leave the current workspace untouched. */}
      finally{checking=false;}
    };
    const refresh=()=>{void check();};
    refresh();
    const timer=window.setInterval(refresh,30000);
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    navigator.serviceWorker.addEventListener('controllerchange',refresh);
    return ()=>{
      disposed=true;
      window.clearInterval(timer);
      window.removeEventListener('focus',refresh);
      document.removeEventListener('visibilitychange',refresh);
      navigator.serviceWorker.removeEventListener('controllerchange',refresh);
    };
  },[]);
  return null;
}
