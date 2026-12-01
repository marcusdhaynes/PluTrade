import React,{useEffect,useRef,useState} from 'react';

type HSV={h:number;s:number;v:number};
const clamp=(n:number)=>Math.max(0,Math.min(1,n));
function toHSV(hex:string):HSV{
  const valid=/^#[0-9a-f]{6}$/i.test(hex)?hex:'#2962ff';
  const [r,g,b]=[1,3,5].map(i=>parseInt(valid.slice(i,i+2),16)/255);
  const max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min;
  let h=0;if(d)h=max===r?(g-b)/d:max===g?(b-r)/d+2:(r-g)/d+4;
  return {h:((h*60+360)%360),s:max?d/max:0,v:max};
}
function toHex({h,s,v}:HSV){
  const k=(n:number)=>(n+h/60)%6;
  const f=(n:number)=>v-v*s*Math.max(0,Math.min(k(n),4-k(n),1));
  return '#'+[5,3,1].map(n=>Math.round(clamp(f(n))*255).toString(16).padStart(2,'0')).join('');
}
const rainbow='linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)';
export function CompactSpectrumPicker({value,onChange,label='Drawing color'}:{value:string;onChange:(color:string)=>void;label?:string}){
  const [hsv,setHSV]=useState(()=>toHSV(value));
  const [hex,setHex]=useState(value);
  const state=useRef(hsv);const last=useRef(value);
  useEffect(()=>{if(value===last.current)return;last.current=value;const n=toHSV(value);state.current=n;setHSV(n);setHex(value);},[value]);
  const change=(patch:Partial<HSV>)=>{
    const next={...state.current,...patch};state.current=next;setHSV(next);
    const color=toHex(next);last.current=color;setHex(color);onChange(color);
  };
  const pointer=(e:React.PointerEvent<HTMLElement>,kind:'sv'|'hue')=>{
    const bounds=e.currentTarget.getBoundingClientRect();
    if(!bounds.width||!bounds.height)return;
    const x=clamp((e.clientX-bounds.left)/bounds.width);
    const y=clamp((e.clientY-bounds.top)/bounds.height);
    change(kind==='hue'?{h:x*359.999}:{s:x,v:1-y});
  };
  const handlers=(kind:'sv'|'hue')=>({
    onPointerDown:(e:React.PointerEvent<HTMLElement>)=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId);pointer(e,kind);},
    onPointerMove:(e:React.PointerEvent<HTMLElement>)=>{if(e.currentTarget.hasPointerCapture(e.pointerId))pointer(e,kind);},
    onPointerUp:(e:React.PointerEvent<HTMLElement>)=>{if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);},
  });
  const hexChange=(text:string)=>{
    setHex(text);
    if(/^#[0-9a-f]{6}$/i.test(text)){const n=toHSV(text);state.current=n;setHSV(n);last.current=text;onChange(text);}
  };
  return <div className="flex w-full min-w-0 flex-col gap-1 select-none" onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}>
    <div data-spectrum="sv" role="slider" tabIndex={0} aria-label={label+' saturation and brightness'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(hsv.s*100)} aria-valuetext={Math.round(hsv.s*100)+'% saturation, '+Math.round(hsv.v*100)+'% brightness'}
      className="relative h-[52px] w-full touch-none cursor-crosshair rounded-[3px] border border-[#526079] outline-none focus-visible:ring-1 focus-visible:ring-[#83aaff]"
      style={{background:'linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,hsl('+hsv.h+',100%,50%))'}}
      {...handlers('sv')} onKeyDown={e=>{const step=e.shiftKey ? .1 : .02;const p:Partial<HSV>={};if(e.key==='ArrowLeft')p.s=clamp(hsv.s-step);else if(e.key==='ArrowRight')p.s=clamp(hsv.s+step);else if(e.key==='ArrowUp')p.v=clamp(hsv.v+step);else if(e.key==='ArrowDown')p.v=clamp(hsv.v-step);else return;e.preventDefault();e.stopPropagation();change(p);}}>
      <span className="pointer-events-none absolute h-[8px] w-[8px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white shadow-[0_0_0_1px_#000]" style={{left:(hsv.s*100)+'%',top:((1-hsv.v)*100)+'%'}}/>
    </div>
    <div data-spectrum="hue" role="slider" tabIndex={0} aria-label={label+' hue'} aria-valuemin={0} aria-valuemax={359} aria-valuenow={Math.floor(hsv.h)}
      className="relative h-[12px] w-full touch-none cursor-crosshair rounded-[3px] border border-[#526079] outline-none focus-visible:ring-1 focus-visible:ring-[#83aaff]" style={{background:rainbow}} {...handlers('hue')}
      onKeyDown={e=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();e.stopPropagation();change({h:(hsv.h+(['ArrowRight','ArrowUp'].includes(e.key)?1:-1)*(e.shiftKey?15:1)+360)%360});}}>
      <span className="absolute inset-y-0 w-[5px] -translate-x-1/2 rounded-[2px] border border-white shadow-[0_0_0_1px_#000] pointer-events-none" style={{left:(hsv.h/360*100)+'%'}}/>
    </div>
    <div className="flex h-[18px] items-center gap-1">
      <span className="h-4 w-4 shrink-0 rounded-[3px] border border-[#526079]" style={{background:value}} aria-hidden="true"/>
      <input aria-label={label+' hex'} maxLength={7} value={hex} onChange={e=>hexChange(e.target.value)} onBlur={()=>setHex(last.current)} spellCheck={false} className="min-w-0 flex-1 h-full rounded-[3px] border border-[#445267] bg-[#111a27] px-1 text-center font-mono text-[10px] text-[#d1d4dc] outline-none focus:border-[#709fff]"/>
    </div>
  </div>;
}
