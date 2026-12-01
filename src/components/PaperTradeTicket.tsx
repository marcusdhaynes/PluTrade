import {DEFAULT_DYNAMIC_TRAIL,validDynamicTrail,type DynamicTrailingSettings} from '../services/dynamicTrailing';
import React,{useEffect,useMemo,useState,useRef} from 'react';
import {X,ChevronDown,ChevronUp,Plus,ArrowLeftRight,Settings2,Info} from 'lucide-react';
import type {Asset,OrderBookItem} from '../types';
import type {PaperPortfolio} from '../services/paperTrading';
import {accountLeverage,isFreshPaperQuote,paperCommission,paperQuotePrice,paperMarkPrice,freshExecutionBook} from '../services/paperTrading';
import type {PaperOrderKind,PaperOrderRequest,PaperOrderSide,PaperTimeInForce,PaperExitMode} from '../services/paperOrders';
import {estimatePaperQty,paperRiskSizedQty,exitPriceFromValue,exitValueFromPrice,withOrderReservations} from '../services/paperOrders';

import type {ChartEntryTrail} from '../services/chartExitEditing';
interface Props{
  blocked?:boolean;
  open:boolean;onClose:()=>void;asset:Asset;portfolio:PaperPortfolio;
  onSubmit:(order:PaperOrderRequest)=>string|null;
  bids:OrderBookItem[];asks:OrderBookItem[];
  error:string;onOpenAccount:()=>void;
  quickSize?:{mode:'equity'|'cash';value:number};
  preparedExits?:Partial<Record<'sl'|'tp',{mode:PaperExitMode;value:string}>>;
  preparedTrail?:ChartEntryTrail;
  quickFocus?:'sl'|'tp';quickOpenSequence?:number;
  onSaveSetup?:()=>void; onSetupCleared?:()=>void; resetSetupSequence?:number; setupScope?:string;
}
const controls='w-full rounded-md border border-[#464646] bg-[#1b1b1d] px-2 py-1.5 outline-none focus:border-[#3977ff] text-[#e8eaf0] text-xs';
const pct=(v:number)=>Number.isFinite(v)?v.toLocaleString('en-US',{maximumFractionDigits:5}):'—';
const options:Record<'tp'|'sl',{mode:PaperExitMode;label:string}[]>={
  tp:[{mode:'price',label:'Price'},{mode:'ticks',label:'Ticks'},{mode:'percent',label:'% Price'},
      {mode:'money',label:'Reward (Account Currency)'},{mode:'balance',label:'Reward % Balance'}],
  sl:[{mode:'price',label:'Price'},{mode:'ticks',label:'Ticks'},{mode:'percent',label:'% Price'},
      {mode:'money',label:'Risk (Account Currency)'},{mode:'balance',label:'Risk % Balance'}],
};
function ExitField({kind,entry,qty,balance,side,tick,enabled,setEnabled,mode,setMode,value,setValue}:{
  kind:'tp'|'sl';entry:number;qty:number;balance:number;side:PaperOrderSide;tick:number;
  enabled:boolean;setEnabled:(v:boolean)=>void;mode:PaperExitMode;setMode:(v:PaperExitMode)=>void;
  value:string;setValue:(v:string)=>void;
}){
  const [menu,setMenu]=useState(false);
  const target=enabled?exitPriceFromValue(entry,qty,side,kind,mode,Number(value),tick,balance):undefined;
  const money=target&&qty?Math.abs(target-entry)*qty:0;
  const updateMode=(next:PaperExitMode)=>{
    if(target&&target>0)setValue(String(Number(exitValueFromPrice(entry,qty,side,kind,next,target,tick,balance).toPrecision(9))));
    setMode(next);setMenu(false);
  };
  return <div className="space-y-1.5">
    <div className="flex items-center justify-between">
      <div className="relative">
        <button type="button" onClick={()=>setMenu(v=>!v)} className="flex items-center gap-1 text-[11px] text-[#b2b6c0] hover:text-white">
          {kind==='tp'?'Take Profit':'Stop Loss'} {options[kind].find(x=>x.mode===mode)?.label}<ChevronDown size={12}/>
        </button>
        {menu&&<div className="absolute z-[80] left-0 top-full mt-1 min-w-[177px] rounded-md bg-[#202123] border border-[#383a3e] p-1 shadow-xl">
          {options[kind].map(o=><button key={o.mode} type="button" aria-pressed={o.mode===mode} onClick={()=>updateMode(o.mode)}
            className={`w-full text-left px-2 py-1.5 text-[11px] rounded hover:bg-[#32363d] ${o.mode===mode?'bg-[#eeeeef] text-[#111]':'text-[#d8dae0]'}`}>{o.label}</button>)}
        </div>}
      </div>
      <button type="button" role="switch" aria-label={kind==='tp'?'Enable take profit':'Enable stop loss'} aria-checked={enabled}
        className={`relative w-9 h-5 rounded-full ${enabled?'bg-[#efefef]':'bg-[#44464b]'}`} onClick={()=>setEnabled(!enabled)}>
        <span className={`absolute top-0.5 w-4 h-4 rounded-full shadow ${enabled?'right-0.5 bg-[#1a1c22]':'left-0.5 bg-[#81848b]'}`}/>
      </button>
    </div>
    <div className={`flex items-center gap-1 rounded-md border border-[#414348] h-9 px-2 ${enabled?'bg-[#141516]':'opacity-45 bg-[#252528]'}`}>
      <input type="number" step="any" min="0" disabled={!enabled} value={value} onChange={e=>setValue(e.target.value)}
        aria-label={kind==='tp'?'Take-profit value':'Stop-loss value'}
        className="bg-transparent outline-none flex-1 min-w-0 text-xs text-[#f6f7fa]"/>
      <ArrowLeftRight size={12} className="text-[#7c8190]"/>
      <span className="text-[10px] text-[#adb2bb] truncate max-w-24" title={target?'Price: '+pct(target):''}>{target&&target>0?
        `${pct(money)} ${mode==='money'?'': 'value'}`:'—'}</span>
    </div>
    {enabled&&<div className="text-right text-[10px] text-[#8b96ac]">Target: {target&&target>0?pct(target):'Invalid target'} · {pct(money)} at risk/reward</div>}
  </div>;
}
export const PaperTradeTicket:React.FC<Props>=({open,onClose,asset,portfolio,onSubmit,bids,asks,error,blocked=false,onOpenAccount,quickSize,preparedExits,preparedTrail,quickFocus,quickOpenSequence,onSaveSetup,onSetupCleared,resetSetupSequence,setupScope})=>{
  const [side,setSide]=useState<PaperOrderSide>('Long');
  const [kind,setKind]=useState<PaperOrderKind>('market');
  const [sizeMode,setSizeMode]=useState<'equity'|'cash'|'balance'|'units'|'notional'|'riskMoney'|'riskBalance'>('balance');
  const [sizeInput,setSizeInput]=useState('99');
  const [priceInput,setPriceInput]=useState('');
  const [limitPriceInput,setLimitPriceInput]=useState('');
  const [priceMode,setPriceMode]=useState<'price'|'offset'>('price');
  const [reviewOpen,setReviewOpen]=useState(false);
  const [oneClick,setOneClick]=useState(()=>{
    try { return localStorage.getItem('plutrade_paper_one_click_v1')==='true'; }
    catch { return false; }
  });
  const [tif,setTif]=useState<PaperTimeInForce>('Week');
  const [dom,setDom]=useState(false);
  const [tpEnabled,setTpEnabled]=useState(false);
  const [slEnabled,setSlEnabled]=useState(false);
  const [trailingEnabled,setTrailingEnabled]=useState(false);
  const [trailingPercent,setTrailingPercent]=useState('0.50');
  const [dynamicEnabled,setDynamicEnabled]=useState(false);
  const [dynamicSettings,setDynamicSettings]=useState<DynamicTrailingSettings>({...DEFAULT_DYNAMIC_TRAIL});
  const [tpMode,setTpMode]=useState<PaperExitMode>('percent');
  const [slMode,setSlMode]=useState<PaperExitMode>('percent');
  const [tpValue,setTpValue]=useState('2.10');
  const [slValue,setSlValue]=useState('0.13');
  const [extraTps,setExtraTps]=useState<Array<{id:number;price:string;share:string}>>([]);
  const [exitsOpen,setExitsOpen]=useState(true);
  const [settingsOpen,setSettingsOpen]=useState(true);
  const [sizeMenu,setSizeMenu]=useState(false);
  const [errorLocal,setErrorLocal]=useState('');
  const venue=asset.source||asset.exchange;
  const savedSetup=useRef<null|(()=>void)>(null);
  const savedQuick=useRef('');
  const quickKey=JSON.stringify([quickSize,preparedExits,preparedTrail]);
  useEffect(()=>{savedSetup.current=null;onSetupCleared?.();},[setupScope,asset.symbol,venue]);
  useEffect(()=>{if(savedSetup.current&&savedQuick.current!==quickKey){savedSetup.current=null;onSetupCleared?.();}},[quickKey]);
  useEffect(()=>{if(resetSetupSequence===undefined)return;savedSetup.current=null;setKind('market');setSide('Long');setPriceInput('');setLimitPriceInput('');setTpEnabled(false);setSlEnabled(false);setTrailingEnabled(false);setDynamicEnabled(false);setExtraTps([]);setReviewOpen(false);setSizeInput(String(quickSize?.value??99));setSizeMode(quickSize?.mode||'equity');setTif('Week');setPriceMode('price');setErrorLocal('');},[resetSetupSequence]);
  useEffect(()=>{setPriceInput('');setLimitPriceInput('');setErrorLocal('');setKind('market');setDom(false);setExtraTps([]);setReviewOpen(false);},[asset.symbol,venue]);
  // Mobile shortcuts prefill an equity-based size and reveal all SL/TP modes.
  // A shortcut only opens the reviewed order form; it never submits an order.
  useEffect(()=>{
    if(!open)return;
    if(savedSetup.current&&savedQuick.current===quickKey){savedSetup.current();setDom(false);setReviewOpen(false);return;}
    if(savedSetup.current){savedSetup.current=null;onSetupCleared?.();}
    setSizeMode(quickSize?.mode||'equity');
    setSizeInput(String(quickSize?.value??99));
    // Saved SL and TP settings are independent. Opening the entry form never
    // applies a stop, creates a position, or submits an order by itself.
    if(preparedExits?.sl){
      setSlEnabled(true);
      setSlMode(preparedExits.sl.mode);
      setSlValue(preparedExits.sl.value);
    }else setSlEnabled(quickFocus==='sl');
    if(preparedExits?.tp){
      setTpEnabled(true);
      setTpMode(preparedExits.tp.mode);
      setTpValue(preparedExits.tp.value);
    }else setTpEnabled(quickFocus==='tp');
    setTrailingEnabled(preparedTrail?.mode==='trailing');
    if(preparedTrail?.mode==='trailing')setTrailingPercent(String(preparedTrail.percent));
    setDynamicEnabled(preparedTrail?.mode==='intelligent');
    if(preparedTrail?.mode==='intelligent')setDynamicSettings({...DEFAULT_DYNAMIC_TRAIL,intrabar:true});
    setExitsOpen(!!preparedExits?.sl||!!preparedExits?.tp||!!quickFocus||!!(preparedTrail&&preparedTrail.mode!=='off'));
    setDom(false);
    setReviewOpen(false);
  },[open,quickOpenSequence,quickKey]);
  useEffect(()=>{
    try {localStorage.setItem('plutrade_paper_one_click_v1',String(oneClick));}
    catch { /* browser storage can be disabled */ }
  },[oneClick]);
  useEffect(()=>{
    if(!open)return;
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();};
    window.addEventListener('keydown',key);
    return()=>window.removeEventListener('keydown',key);
  },[open,onClose]);
  const live=isFreshPaperQuote(asset);
  const book=freshExecutionBook(asset);
  const mark=Number(asset.price);
  const tick=10**(-Math.min(Math.max(asset.digits||2,0),10));
  const triggerPrice=kind==='market'?paperQuotePrice(portfolio.settings,asset,side,'entry'):priceMode==='offset'?
    mark+Number(priceInput)*tick:Number(priceInput);
  const entry=kind==='stop-limit'?Number(limitPriceInput):triggerPrice;
  const base=withOrderReservations(portfolio);
  const leverage=accountLeverage(portfolio.settings,asset);
  const fraction=Number(sizeInput)||0;
  // Cash-risk sizing requires a known stop distance independent of quantity.
  // A fixed cash/percent-of-balance stop has circular sizing semantics, so it
  // cannot be selected as a distance input for risk-based quantity.
  const fixedSizingStop=slEnabled && ['price','ticks','percent'].includes(slMode)?
    exitPriceFromValue(entry,1,side,'sl',slMode,Number(slValue),tick,base.account.balance):undefined;
  const trailingSizingStop=trailingEnabled&&Number(trailingPercent)>0&&Number(trailingPercent)<100?
    entry*(side==='Long'?1-Number(trailingPercent)/100:1+Number(trailingPercent)/100):undefined;
  const sizingStop=fixedSizingStop===undefined?trailingSizingStop:trailingSizingStop===undefined?fixedSizingStop:
    side==='Long'?Math.max(fixedSizingStop,trailingSizingStop):Math.min(fixedSizingStop,trailingSizingStop);
  const qty=useMemo(()=>{
    if(!Number.isFinite(entry)||entry<=0)return 0;
    if(sizeMode==='balance')return estimatePaperQty(base,asset,fraction,entry,'balance');
    if(sizeMode==='equity'){
      // Available equity is the currently unreserved free margin; it is NOT
      // starting balance or total account equity. Keep exact fractional %.
      if(fraction<=0||fraction>100)return 0;
      return estimatePaperQty(base,asset,fraction,entry,'available');
    }
    if(sizeMode==='cash'){
      // Cash is the requested margin/collateral budget in account currency.
      // Reject excess, rather than silently sizing to a larger or smaller lot.
      if(fraction<=0||fraction>base.account.availableFunds||base.account.availableFunds<=0)return 0;
      return estimatePaperQty(base,asset,fraction/base.account.availableFunds*100,entry,'available');
    }
    if(sizeMode==='units')return Number(sizeInput)||0;
    if(sizeMode==='notional')return (Number(sizeInput)||0)/entry;
    const budget=sizeMode==='riskBalance'?base.account.balance*fraction/100:fraction;
    return sizingStop?paperRiskSizedQty(entry,sizingStop,budget):0;
  },[base.account.availableFunds,base.account.balance,portfolio.settings,asset.symbol,mark,entry,fraction,sizeMode,sizingStop]);
  const exposure=qty*entry;
  const margin=exposure/leverage;
  const fee=paperCommission(portfolio.settings,asset,qty,entry);
  const tp=tpEnabled?exitPriceFromValue(entry,qty,side,'tp',tpMode,Number(tpValue),tick,base.account.balance):undefined;
  const sl=slEnabled?exitPriceFromValue(entry,qty,side,'sl',slMode,Number(slValue),tick,base.account.balance):undefined;
  const trailingNumber=Number(trailingPercent);
  const validTrailing=!trailingEnabled||(trailingPercent.trim()!==''&&
    Number.isFinite(trailingNumber)&&trailingNumber>0&&trailingNumber<100);
  const trailingStop=trailingEnabled&&validTrailing&&entry>0?
    entry*(side==='Long'?1-trailingNumber/100:1+trailingNumber/100):undefined;
  // Both protective stops can be enabled; whichever is tighter applies.
  const protectiveStop=sl===undefined?trailingStop:trailingStop===undefined?sl:
    side==='Long'?Math.max(sl,trailingStop):Math.min(sl,trailingStop);
  const allocated=extraTps.reduce((sum,l)=>sum+(Number(l.share)||0),0);
  const levels=tpEnabled&&tp&&extraTps.length?
    [{price:tp,sharePercent:100-allocated},...extraTps.map(l=>({price:Number(l.price),sharePercent:Number(l.share)}))]:undefined;
  const validLevels=!levels||(allocated<100 && extraTps.every(l=>Number(l.price)>0 && Number(l.share)>0) &&
    levels.every(l=>side==='Long'?l.price>entry:l.price<entry));
  const reward=tp&&qty?(levels?
    levels.reduce((sum,l)=>sum+Math.abs(l.price-entry)*qty*l.sharePercent/100,0):
    Math.abs(tp-entry)*qty):0;
  const risk=protectiveStop&&qty?Math.abs(entry-protectiveStop)*qty:0;
  const rr=risk>0?reward/risk:0;
  const cash=portfolio.settings.currency;
  const sizeLabels={equity:'% Available Equity',cash:'Cash Margin '+cash,balance:'% Balance',units:'Units',notional:'Notional '+cash,
    riskMoney:'Risk '+cash,riskBalance:'Risk % Balance'};
  const chooseSizeMode=(mode:typeof sizeMode)=>{
    if(mode==='equity')setSizeInput(String(pct(base.account.availableFunds?margin/base.account.availableFunds*100:0)));
    else if(mode==='cash')setSizeInput(String(Number(margin.toPrecision(10))||0));
    else if(mode==='balance')setSizeInput(String(pct(base.account.balance?margin/base.account.balance*100:0)));
    else if(mode==='units')setSizeInput(String(Number(qty.toPrecision(10))||0));
    else if(mode==='notional')setSizeInput(String(Number(exposure.toPrecision(10))||0));
    else {
      // Switching units preserves the monetary risk when a stop already exists.
      // If none exists, offer a useful 1% sizing target and protective stop.
      const riskForCurrent=qty&&sizingStop?qty*Math.abs(entry-sizingStop):0;
      if(!sizingStop){setSlEnabled(true);setSlMode('percent');setSlValue('1');}
      setSizeInput(String(Number((mode==='riskMoney'?
        riskForCurrent||base.account.balance*.01:
        base.account.balance?riskForCurrent/base.account.balance*100||1:1).toPrecision(9))));
    }
    setSizeMode(mode);setSizeMenu(false);
  };
  const validStopTrigger=(kind!=='stop'&&kind!=='stop-limit') ||
    (side==='Long'?triggerPrice>paperMarkPrice(asset,'Short'):triggerPrice<paperMarkPrice(asset,'Long'));
  const validQuickSizing=(sizeMode!=='equity'||fraction<=100)&&
    (sizeMode!=='cash'||fraction<=base.account.availableFunds)&&fraction>0;
  const canSubmit=!blocked&&live&&validQuickSizing&&qty>0&&Number.isFinite(qty)&&entry>0&&validStopTrigger&&
    (kind==='market'||(priceInput.trim()!==''&&Number.isFinite(triggerPrice)&&triggerPrice>0))&&
    (kind!=='stop-limit'||(Number(limitPriceInput)>0&&Number.isFinite(Number(limitPriceInput))))&&
    margin+fee<=base.account.availableFunds+1e-7&&
    (!tpEnabled||(!!tp&&(side==='Long'?tp>entry:tp<entry)))&&
    (!slEnabled||(!!sl&&(side==='Long'?sl<entry:sl>entry)))&&
    validTrailing&&(!dynamicEnabled||validDynamicTrail(dynamicSettings))&&
    !(trailingEnabled&&dynamicEnabled)&&validLevels&&asset.currency===cash;
  const execute=()=>{
    setErrorLocal('');
    const reason=onSubmit({side,kind,qty,price:kind==='market'?undefined:triggerPrice,
      limitPrice:kind==='stop-limit'?entry:undefined,tp,sl,timeInForce:tif,
      trailingStopPercent:trailingEnabled?trailingNumber:undefined,
      dynamicTrailing:dynamicEnabled?dynamicSettings:undefined,
      takeProfitLevels:levels});
    if(reason){setErrorLocal(reason);setReviewOpen(false);}
    else {savedSetup.current=null;onSetupCleared?.();setReviewOpen(false);onClose();}
  };
  const submit=()=>{
    if(!canSubmit)return;
    if(!oneClick){setReviewOpen(true);return;}
    execute();
  };
  const saveSetup=()=>{
    if(!sizeInput.trim()||!Number.isFinite(Number(sizeInput))||Number(sizeInput)<=0){setErrorLocal('Enter a positive order size.');return;}
    if((sizeMode==='equity'||sizeMode==='balance'||sizeMode==='riskBalance')&&Number(sizeInput)>100){setErrorLocal('Percentage must not exceed 100.');return;}
    if(kind!=='market'&&(!priceInput.trim()||!Number.isFinite(Number(priceInput))||(priceMode==='price'&&Number(priceInput)<=0))){setErrorLocal('Enter a valid entry price.');return;}
    if(kind==='stop-limit'&&(!limitPriceInput.trim()||!Number.isFinite(Number(limitPriceInput))||Number(limitPriceInput)<=0)){setErrorLocal('Enter a valid limit price.');return;}
    if((tpEnabled&&(!tpValue.trim()||!Number.isFinite(Number(tpValue))||Number(tpValue)<=0))||(slEnabled&&(!slValue.trim()||!Number.isFinite(Number(slValue))||Number(slValue)<=0))||!validTrailing||(dynamicEnabled&&!validDynamicTrail(dynamicSettings))){setErrorLocal('Check the exit values before saving.');return;}
    savedQuick.current=quickKey;
    savedSetup.current=()=>{setSide(side);setKind(kind);setSizeMode(sizeMode);setSizeInput(sizeInput);setPriceInput(priceInput);setLimitPriceInput(limitPriceInput);setPriceMode(priceMode);setTif(tif);setTpEnabled(tpEnabled);setSlEnabled(slEnabled);setTpMode(tpMode);setSlMode(slMode);setTpValue(tpValue);setSlValue(slValue);setTrailingEnabled(trailingEnabled);setTrailingPercent(trailingPercent);setDynamicEnabled(dynamicEnabled);setDynamicSettings(dynamicSettings);setExtraTps(extraTps);setExitsOpen(tpEnabled||slEnabled||trailingEnabled||dynamicEnabled);};
    setErrorLocal('');onSaveSetup?.();onClose();
  };
  if(!open)return null;
  return <aside id="paper-order-window" role="dialog" aria-label="Paper Trading order entry" aria-modal="false"
    className="fixed right-0 top-0 md:top-8 bottom-0 z-[1800] w-full sm:w-[310px] bg-[#151515] border-l border-[#35363a] text-[#e9ecf2] shadow-[-14px_0_50px_#000a] flex flex-col font-sans animate-in slide-in-from-right-4 duration-200">
    <div className="flex items-center gap-2 px-3 h-12 shrink-0 border-b border-[#27282b]">
      <div className="bg-[#f3f5fa] text-[#151921] rounded w-6 h-6 grid place-items-center font-bold text-xs">C</div>
      <div className="flex-1 min-w-0"><div className="truncate font-semibold text-xs">Order · {asset.symbol}</div>
        <div className="truncate text-[10px] text-[#9aa3b5]">{venue} · {portfolio.account.name}</div></div>
      <button type="button" title="Account settings" onClick={onOpenAccount}><Settings2 size={16}/></button>
      <button type="button" title="Close order panel" onClick={onClose}><X size={19}/></button>
    </div>
    <div id="paper-order-body" className="flex-1 min-h-0 overflow-y-auto px-3 pb-5">
      <div className="flex rounded-lg bg-[#262629] p-1 my-2 text-xs">
        <button aria-pressed={!dom} onClick={()=>setDom(false)} className={`flex-1 h-7 rounded ${!dom?'bg-[#46464b] text-white':'text-[#a8abb4]'}`}>Order</button>
        <button aria-pressed={dom} onClick={()=>setDom(true)} className={`flex-1 h-7 rounded ${dom?'bg-[#46464b] text-white':'text-[#a8abb4]'}`}>DOM</button>
      </div>
      {dom?<div className="space-y-3 text-xs">
        <h3 className="text-[#e2e5ec] font-semibold">Market Depth · {asset.symbol}</h3>
        {bids.length&&asks.length?<>
          <div className="grid grid-cols-2 text-[#9fa5ae]"><span>Bid</span><span className="text-right">Ask</span></div>
          {Array.from({length:Math.min(10,Math.max(bids.length,asks.length))},(_,i)=><div key={i} className="grid grid-cols-2 border-b border-[#35363a] py-1 font-mono">
            <span className="text-[#ce6b73]">{bids[i]?pct(Number(bids[i].price)):'—'}</span>
            <span className="text-right text-[#6fa2ff]">{asks[i]?pct(Number(asks[i].price)):'—'}</span>
          </div>)}
        </>:<p className="py-5 leading-relaxed text-[#9da5b5]">This feed does not supply verified Level 2 order-book depth. No simulated DOM is shown. Select Order to place a paper trade from a verified last price.</p>}
      </div>:<>
        <div className="grid grid-cols-2 gap-1 mt-3 rounded-lg bg-[#27272a] p-0.5">
          {(['Short','Long'] as const).map(s=><button key={s} aria-pressed={side===s} onClick={()=>{setSide(s);setReviewOpen(false);}}
            className={`rounded-md py-1.5 px-2 flex flex-col ${side===s?s==='Long'?'bg-[#1744a3]':'bg-[#702a30]':'hover:bg-[#343539]'}`}>
            <span className="text-[10px]">{s==='Long'?'Buy':'Sell'}</span>
            <span className="text-sm font-mono">{asset.quoteStatus!=='unavailable'&&asset.quoteUpdatedAt&&Number.isFinite(mark)&&mark>0?pct(mark):'—'}</span>
          </button>)}
        </div>
        <p className="text-right text-[10px] text-[#959aa5] mt-1">{book?'Simulated at observed bid/ask + configured slippage.':'No fresh verified depth · modeled last-trade execution.'}</p>
        <div className="grid grid-cols-4 mt-3 border-b-2 border-[#55565a]">
          {(['market','limit','stop','stop-limit'] as const).map(k=><button key={k} aria-pressed={kind===k} onClick={()=>{setKind(k);setPriceInput('');setLimitPriceInput('');setErrorLocal('');setReviewOpen(false);}}
            className={`text-xs py-2 capitalize border-b-2 -mb-[2px] ${k===kind?'border-[#f1f1f2] text-white':'border-transparent text-[#a3a4ac]'}`}>{k==='stop-limit'?'Stop-Limit':k[0].toUpperCase()+k.slice(1)}</button>)}
        </div>
        {kind!=='market'&&<label className="block mt-3 text-[11px] text-[#b5bbc5]">{kind==='limit'?'Limit Price':kind==='stop'?'Stop Trigger Price':'Stop Trigger Price'}
          <div className="flex gap-1 mt-1">
            <input className={controls} type="number" step="any" aria-label="Entry price" value={priceInput}
              onChange={e=>setPriceInput(e.target.value)} placeholder={priceMode==='price'?'Price':'Ticks From Last'}/>
            <select aria-label="Entry price input mode" className="bg-[#292a2e] border border-[#464646] text-[10px] rounded p-1"
              value={priceMode} onChange={e=>{setPriceMode(e.target.value as 'price'|'offset');setPriceInput('');}}>
              <option value="price">Price</option><option value="offset">Ticks</option>
            </select>
          </div>
          {priceMode==='offset'&&<span className="text-[10px] text-[#98a4b5]">Signed tick offset from observed last · calculated trigger {pct(triggerPrice)}</span>}
          {!validStopTrigger&&priceInput.trim()!==''&&<span role="alert" className="text-[10px] text-[#ff9ca5] block">Buy stops must be above last price; sell stops must be below.</span>}
        </label>
        }
        {kind==='stop-limit'&&<label className="block mt-2 text-[11px] text-[#b5bbc5]">Limit Execution Price
          <input className={`mt-1 ${controls}`} type="number" min="0" step="any" aria-label="Stop-limit limit price"
            value={limitPriceInput} onChange={e=>setLimitPriceInput(e.target.value)}/>
          <span className="text-[10px] text-[#98a4b5]">The stop activates a limit order. It fills only at this limit or better.</span>
        </label> }
        <div className="mt-4">
          <div className="relative mb-1">
            <button className="flex items-center gap-1 text-[11px] text-[#b8bfca]" onClick={()=>setSizeMenu(v=>!v)}>
              {sizeLabels[sizeMode]}<ChevronDown size={12}/></button>
            {sizeMenu&&<div className="absolute top-full left-0 z-[90] bg-[#252528] border border-[#44464b] rounded shadow-xl min-w-[144px]">
              {(['equity','cash','units','notional','balance','riskMoney','riskBalance'] as const).map(m=><button type="button" aria-pressed={m===sizeMode} onClick={()=>chooseSizeMode(m)} key={m}
                className="block text-left w-full px-3 py-2 hover:bg-[#3c3e44] text-xs">{sizeLabels[m]}</button>)}</div>}
          </div>
          <div className="flex items-center gap-1 border rounded-md border-[#44464b] bg-[#191a1d] h-9 px-2">
            <input aria-label="Order size" className="bg-transparent flex-1 min-w-0 outline-none text-xs" type="number" min="0" step="any"
              value={sizeInput} onChange={e=>setSizeInput(e.target.value)}/>
            <ArrowLeftRight size={13} className="text-[#9da4b1]"/>
            <span className="text-[11px] text-[#bac2d0]">{pct(exposure)} {cash}</span>
          </div>
          {(sizeMode==='equity'||sizeMode==='balance'||sizeMode==='riskBalance')&&<>
            <input type="range" aria-label="Percentage of balance" className="w-full mt-2 accent-[#dee2eb]" min="0" max="100" step="1"
              value={Math.min(100,Math.max(0,Number(sizeInput)||0))} onChange={e=>setSizeInput(e.target.value)}/>
            <div className="flex justify-between text-[10px] text-[#7d8491]">
              {((sizeMode==='equity'||sizeMode==='balance')?[0,25,50,75,99,100]:[0,0.5,1,2,5,10]).map(x=><button key={x} onClick={()=>setSizeInput(String(x))} className="hover:text-white">{x}%</button>)}
            </div>
          </>}
          {(sizeMode==='riskMoney'||sizeMode==='riskBalance')&&!sizingStop&&<p role="alert" className="text-[10px] text-[#ff9a9a] mt-1">Select a fixed price/tick/% stop loss or enable a trailing stop to calculate risk-based units.</p>}
          <p className="text-[10px] text-[#a1a9b8] mt-2">
            Available equity {pct(base.account.availableFunds)} {cash} · {leverage}× leverage · Margin {pct(margin)} {cash}
          </p>
          {sizeMode==='cash'&&fraction>base.account.availableFunds&&
            <p role="alert" className="text-[10px] text-[#ff9a9a]">Cash margin exceeds available equity.</p>}
        </div>
        <div className="mt-5" id="paper-ticket-exits">
          <button className="w-full flex items-center justify-between text-xs font-semibold mb-3" onClick={()=>setExitsOpen(v=>!v)}>
            Exits {exitsOpen?<ChevronUp size={15}/>:<ChevronDown size={15}/>}</button>
          {exitsOpen&&<div className="space-y-4">
            <ExitField kind="tp" entry={entry} qty={qty} balance={base.account.balance} side={side} tick={tick}
              enabled={tpEnabled} setEnabled={setTpEnabled} mode={tpMode} setMode={setTpMode} value={tpValue} setValue={setTpValue}/>
            <ExitField kind="sl" entry={entry} qty={qty} balance={base.account.balance} side={side} tick={tick}
              enabled={slEnabled} setEnabled={setSlEnabled} mode={slMode} setMode={setSlMode} value={slValue} setValue={setSlValue}/>
            <div className="space-y-1.5 border-t border-[#33363a] pt-3">
              <div className="flex items-center justify-between">
                <label htmlFor="paper-trailing-stop-toggle" className="text-[11px] text-[#b2b6c0] cursor-pointer">
                  Trailing Stop Loss
                </label>
                <button id="paper-trailing-stop-toggle" type="button" role="switch"
                  aria-checked={trailingEnabled} aria-label="Enable trailing stop loss"
                  className={`relative w-9 h-5 rounded-full ${trailingEnabled?'bg-[#efefef]':'bg-[#44464b]'}`}
                  onClick={()=>{
                    setTrailingEnabled(v=>{
                      if(!v)setDynamicEnabled(false);
                      return !v;
                    });
                  }}>
                  <span className={`absolute top-0.5 w-4 h-4 rounded-full shadow ${trailingEnabled?'right-0.5 bg-[#1a1c22]':'left-0.5 bg-[#81848b]'}`}/>
                </button>
              </div>
              <label className="block text-[11px] text-[#9fa8b9]">
                Trail Distance (% of Price)
                <div className={`mt-1 flex items-center gap-2 rounded-md border border-[#414348] h-9 px-2 ${trailingEnabled?'bg-[#141516]':'opacity-45 bg-[#252528]'}`}>
                  <input type="number" min="0" max="99.9999" step="any"
                    aria-label="Trailing stop distance percent"
                    disabled={!trailingEnabled} value={trailingPercent}
                    onChange={e=>setTrailingPercent(e.target.value)}
                    className="bg-transparent outline-none flex-1 min-w-0 text-xs text-[#f6f7fa]"/>
                  <span className="text-xs text-[#b4bac6]">%</span>
                </div>
              </label>
              {trailingEnabled&&<>
                {validTrailing?
                  <p className="text-[10px] text-[#8faac5]">
                    Initial trail: {trailingStop?trailingStop.toLocaleString(undefined,{maximumFractionDigits:10}):'—'}
                    {' · '}Follows {side==='Long'?'rising':'falling'} prices only.
                    {slEnabled?' The tighter of fixed and trailing stops applies.':''}
                  </p>:
                  <p role="alert" className="text-[10px] text-[#ff9ba8]">Enter a distance greater than 0% and less than 100%.</p>}
              </>}
            </div>
            <div className="space-y-2 border-t border-[#33363a] pt-3">
              <div className="flex items-center justify-between">
                <label htmlFor="paper-dynamic-trail-toggle" className="text-[11px] text-[#ffd096]">
                  Intelligent Trailing / Advanced ATR
                </label>
                <button type="button" id="paper-dynamic-trail-toggle" role="switch"
                  aria-label="Enable dynamic ATR trailing stop" aria-checked={dynamicEnabled}
                  className={`relative w-9 h-5 rounded-full ${dynamicEnabled?'bg-[#efce89]':'bg-[#44464b]'}`}
                  onClick={()=>{
                    setDynamicEnabled(value=>{
                      if(!value){setTrailingEnabled(false);setDynamicSettings({...DEFAULT_DYNAMIC_TRAIL,intrabar:true});}
                      return !value;
                    });
                  }}>
                  <span className={`absolute top-0.5 w-4 h-4 rounded-full shadow ${dynamicEnabled?'right-0.5 bg-[#332617]':'left-0.5 bg-[#81848b]'}`}/>
                </button>
              </div>
              {dynamicEnabled&&<label className="flex items-center justify-between text-[11px]">Intelligent Trailing <input type="checkbox" aria-label="Intelligent Trailing" checked={!!dynamicSettings.intrabar} onChange={e=>setDynamicSettings({...DEFAULT_DYNAMIC_TRAIL,intrabar:e.target.checked})}/></label>}
              {dynamicEnabled&&!dynamicSettings.intrabar&&<div className="grid grid-cols-2 gap-2">
                <label className="text-[10px] text-[#abb6c8]">ATR Period
                  <input aria-label="Ticket dynamic ATR period" type="number" min="2" max="100" step="1"
                    value={dynamicSettings.period}
                    onChange={e=>setDynamicSettings(v=>({...v,period:Number(e.target.value)}))}
                    className={controls}/></label>
                <label className="text-[10px] text-[#abb6c8]">Lookback Bars
                  <input aria-label="Ticket dynamic lookback" type="number" min="2" max="100" step="1"
                    value={dynamicSettings.lookback}
                    onChange={e=>setDynamicSettings(v=>({...v,lookback:Number(e.target.value)}))}
                    className={controls}/></label>
                <label className="text-[10px] text-[#abb6c8]">ATR Multiplier
                  <input aria-label="Ticket dynamic multiplier" type="number" min=".25" max="10" step=".25"
                    value={dynamicSettings.multiplier}
                    onChange={e=>setDynamicSettings(v=>({...v,multiplier:Number(e.target.value)}))}
                    className={controls}/></label>
                <label className="text-[10px] text-[#abb6c8]">Timeframe
                  <select aria-label="Ticket dynamic timeframe" value={dynamicSettings.timeframe}
                    onChange={e=>setDynamicSettings(v=>({...v,timeframe:e.target.value as DynamicTrailingSettings['timeframe']}))}
                    className={controls}>
                    {['1m','5m','15m','1h','4h','1D'].map(tf=><option key={tf} value={tf}>{tf}</option>)}
                  </select>
                </label>
                <p className="col-span-2 text-[10px] text-[#9badc5]">
                  Uses verified completed candles only. The dynamic level is unavailable until enough history is collected. Add a fixed SL above if you need immediate simulated protection; it remains the floor/ceiling as ATR tightens. Not a broker-native stop.
                </p>
              </div>}
            </div>
            {tpEnabled&&<>
              {extraTps.map((l,i)=><div key={l.id} className="flex gap-1 items-end">
                <label className="flex-1 min-w-0 text-[10px] text-[#abb5c5]">TP level {i+2} price
                  <input type="number" step="any" min="0" value={l.price} aria-label={'TP level '+(i+2)+' price'}
                    onChange={e=>setExtraTps(prev=>prev.map(x=>x.id===l.id?{...x,price:e.target.value}:x))}
                    className={controls}/></label>
                <label className="w-20 text-[10px] text-[#abb5c5]">Close %
                  <input type="number" min="0" max="99" step="any" value={l.share}
                    aria-label={'TP level '+(i+2)+' percent'}
                    onChange={e=>setExtraTps(prev=>prev.map(x=>x.id===l.id?{...x,share:e.target.value}:x))}
                    className={controls}/></label>
                <button title="Remove this take profit level" className="h-8 px-1.5 text-[#eb8c98]"
                  onClick={()=>setExtraTps(prev=>prev.filter(x=>x.id!==l.id))}><X size={14}/></button>
              </div>)}
              {extraTps.length>0&&<p className="text-[10px] text-[#99a1b0]">
                Primary target closes {pct(100-allocated)}%; additional levels close {pct(allocated)}%.</p>}
              {!validLevels&&<p className="text-[10px] text-[#ffb3bf]">
                Each TP must be profitable, and extra targets must total less than 100%.</p>}
              {extraTps.length<5&&<button type="button" className="text-[11px] text-[#7ca8ff] flex items-center gap-1"
                onClick={()=>{
                  const price=tp&&entry?tp+(tp-entry)*.5*(extraTps.length+1):entry;
                  setExtraTps(prev=>[...prev,{id:Date.now()+prev.length,price:price>0?String(Number(price.toPrecision(10))):'',share:'25'}]);
                }}><Plus size={13}/> Add Level</button>}
            </>}
            {tpEnabled&&(slEnabled||trailingEnabled)&&risk>0&&<p className="flex justify-between text-[11px] text-[#c7cbd5]">
              <span>Risk / Reward</span><strong>{pct(rr)}</strong></p>}
          </div>}
        </div>
        {kind!=='market'&&<div className="mt-5">
          <button className="w-full flex items-center justify-between text-xs font-semibold mb-2" onClick={()=>setSettingsOpen(v=>!v)}>
            Extra Settings {settingsOpen?<ChevronUp size={15}/>:<ChevronDown size={15}/>}</button>
          {settingsOpen&&<label className="block text-[11px] text-[#adb4c1]">Time in Force
            <select className={`mt-1 ${controls}`} value={tif} onChange={e=>setTif(e.target.value as PaperTimeInForce)}>
              <option value="Day">Day (24 Hours)</option><option value="Week">Week (7 Days)</option><option value="GTC">Good Till Cancelled</option>
            </select></label>}
        </div>}
        <div id="paper-order-info" className="mt-4 rounded-md border border-[#383b41] bg-[#1e1e21] p-3 text-[11px] space-y-1.5" aria-label="Order Info">
          <strong className="block text-[#e0e3ed]">Order Info</strong>
          <div className="flex justify-between"><span>Leverage</span><span>{leverage}×</span></div>
          <div className="flex justify-between"><span>Tick Size</span><span>{pct(tick)} {asset.currency}</span></div>
          <div className="flex justify-between"><span>Trade Value</span><span>{pct(exposure)} {cash}</span></div>
          <div className="flex justify-between"><span>Initial Margin</span><span>{pct(margin)} {cash}</span></div>
          <div className="flex justify-between"><span>Available Funds</span><span>{pct(base.account.availableFunds)} {cash}</span></div>
          <div className="flex justify-between"><span>Est. Commission</span><span>{pct(fee)} {cash}</span></div>
          {(slEnabled||trailingEnabled)&&<div className="flex justify-between"><span>Risk Before Slippage</span><span>{pct(risk)} {cash}</span></div>}
          {tpEnabled&&<div className="flex justify-between"><span>Potential Reward</span><span>{pct(reward)} {cash}</span></div>}
          {tpEnabled&&risk>0&&<div className="flex justify-between"><span>Reward / Risk</span><span>{pct(rr)}×</span></div>}
        </div>
        <div className="mt-3 text-[10px] text-[#949ba9]">
          Est. opening commission: {pct(fee)} {cash}. {book?'Market fills use observed bid/ask.':'Market fills use the modeled last trade.'} Prices may change before submission.
        </div>
        {(errorLocal||error)&&<p role="alert" className="mt-2 p-2 bg-[#431e29] rounded text-[11px] text-[#ffbbc5]">{errorLocal||error}</p>}
        {asset.currency!==cash&&<p className="text-[11px] text-[#efb578] mt-2">
          This market is quoted in {asset.currency}; account uses {cash}. Switch to a matching paper account.</p>}
        {blocked&&<p role="alert" className="text-[11px] text-[#ffbbc5]">This paper account is locked or read-only. Check account recovery or another open tab.</p>}
        {!live&&<p className="text-[11px] text-[#e1b06f] mt-2">A verified recent exchange trade is required before submitting this order. Ticker and snapshot prices are display-only.</p>}
        <label className="mt-3 flex items-center justify-between text-[11px] text-[#b9bec8] cursor-pointer">
          <span>One-Click Paper Execution</span>
          <input type="checkbox" aria-label="One-click paper trading" checked={oneClick}
            onChange={e=>setOneClick(e.target.checked)} className="accent-[#3977ff]"/>
        </label>
        <p className="text-[10px] text-[#8c94a2] mt-1">{oneClick?'Orders submit immediately.':'Review and confirm before simulated execution.'}</p>
        <button type="button" id="paper-order-submit" onClick={submit} disabled={!canSubmit}
          className={`w-full min-h-14 rounded-lg text-sm font-bold mt-5 px-3 ${side==='Long'?'bg-[#2862fb]':'bg-[#bb394e]'} text-white disabled:bg-[#333437] disabled:text-[#8d939c] disabled:cursor-not-allowed`}>
          {live&&qty>0&&canSubmit?<><div>{side==='Long'?'Buy':'Sell'}</div>
            <div className="font-normal text-[10px] mt-0.5">{pct(qty)} {asset.symbol} · {kind.toUpperCase()}{kind!=='market'?' @ '+pct(triggerPrice):''}</div>
          </>: 'Enter Valid Order'}
        </button>
      </>}
    </div>
    {onSaveSetup&&!dom&&<footer id="compact-order-actions" className="hidden"><button type="button" onClick={saveSetup}>Save</button><button type="button" aria-label={side==='Long'?'Submit Buy Order':'Submit Sell Order'} disabled={!canSubmit} onClick={submit}>{side==='Long'?'Buy':'Sell'}</button></footer>}
    {reviewOpen&&<div className="absolute inset-0 z-50 flex flex-col bg-[#191b20] border-l border-[#4a4e58] text-[#edf0f7]">
      <header className="flex items-center justify-between px-4 h-14 border-b border-[#383c44]">
        <strong className="text-sm">Review Simulated {side==='Long'?'Buy':'Sell'} Order</strong>
        <button type="button" title="Cancel order review" onClick={()=>setReviewOpen(false)}><X size={18}/></button>
      </header>
      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        <p className="text-[#9da6b4]">No real funds are involved. The price used at execution can change with the market.</p>
        <div className="space-y-3 rounded-lg bg-[#24262c] border border-[#424753] p-4">
          <div className="flex justify-between"><span>Market</span><strong>{venue}:{asset.symbol}</strong></div>
          <div className="flex justify-between"><span>Action</span><strong>{side==='Long'?'Buy':'Sell'} {kind.toUpperCase()}</strong></div>
          <div className="flex justify-between"><span>Quantity</span><strong>{pct(qty)} units</strong></div>
          {kind!=='market'&&<div className="flex justify-between"><span>Trigger / price</span><strong>{pct(triggerPrice)}</strong></div>}
          {kind==='stop-limit'&&<div className="flex justify-between"><span>Limit</span><strong>{pct(entry)}</strong></div>}
          <div className="flex justify-between"><span>Trade Value</span><strong>{pct(exposure)} {cash}</strong></div>
          <div className="flex justify-between"><span>Margin / leverage</span><strong>{pct(margin)} {cash} / {leverage}×</strong></div>
          <div className="flex justify-between"><span>Commission</span><strong>{pct(fee)} {cash}</strong></div>
          {tp!==undefined&&<div className="flex justify-between"><span>Take Profit</span><strong>{pct(tp)}</strong></div>}
          {protectiveStop!==undefined&&<div className="flex justify-between"><span>Stop Loss</span><strong>{pct(protectiveStop)}</strong></div>}
          {dynamicEnabled&&<div className="flex justify-between text-[#ffd096]"><span>Dynamic Chandelier</span><strong>ATR {dynamicSettings.period} × {dynamicSettings.multiplier} · {dynamicSettings.timeframe} (warms on closed bars)</strong></div>}
          {kind!=='market'&&<div className="flex justify-between"><span>Time in Force</span><strong>{tif}</strong></div>}
        </div>
        {!canSubmit&&<p role="alert" className="text-[#ffb1b6]">The quote, size, margin or exits are no longer valid. Cancel and review the ticket.</p>}
      </div>
      <div className="p-4 border-t border-[#383c44] flex flex-col gap-2">
        <button type="button" disabled={!canSubmit} onClick={execute}
          className="bg-[#2962ff] disabled:bg-[#444a57] text-white text-sm font-semibold rounded-lg py-3">Confirm {side==='Long'?'Buy':'Sell'} · Paper Trading</button>
        <button type="button" onClick={()=>setReviewOpen(false)} className="border border-[#575d68] rounded-lg py-2 text-xs">Back to Order</button>
      </div>
    </div>}
  </aside>;
};
