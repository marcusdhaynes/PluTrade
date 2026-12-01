import type {Asset,OHLCV,PaperPosition,Timeframe} from '../types';
import type {PaperFill} from './paperTrading';
import {marketIdentity} from './marketIdentity';
import {candleBucketStart} from './candleTimeframes';
import {customBucketStart,type CustomInterval} from './customChartIntervals';

export interface TradeMarkerSettings {
  enabled:boolean; entries:boolean; exits:boolean;
  entryColor:string;exitColor:string;size:number;stroke:number;opacity:number;
}
export const TRADE_MARKER_SETTINGS_KEY='plutrade_trade_markers_v1';
export const DEFAULT_TRADE_MARKERS:TradeMarkerSettings={
  enabled:true,entries:true,exits:true,entryColor:'#00c853',exitColor:'#ff4050',
  size:4,stroke:1,opacity:1,
};
const numberWithin=(v:unknown,min:number,max:number,fallback:number)=>
  typeof v==='number'&&Number.isFinite(v)?Math.min(max,Math.max(min,v)):fallback;
const color=(v:unknown,fallback:string)=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)?v:fallback;
export function normalizeTradeMarkers(raw:unknown):TradeMarkerSettings{
  const v=(raw&&typeof raw==='object'?raw:{}) as Partial<TradeMarkerSettings>,d=DEFAULT_TRADE_MARKERS;
  return {enabled:typeof v.enabled==='boolean'?v.enabled:d.enabled,
    entries:typeof v.entries==='boolean'?v.entries:d.entries,exits:typeof v.exits==='boolean'?v.exits:d.exits,
    entryColor:color(v.entryColor,d.entryColor),exitColor:color(v.exitColor,d.exitColor),
    size:numberWithin(v.size,2,10,d.size),stroke:numberWithin(v.stroke,.5,2,d.stroke),
    opacity:numberWithin(v.opacity,.1,1,d.opacity)};
}
export function loadTradeMarkers():TradeMarkerSettings{
  try{return normalizeTradeMarkers(JSON.parse(localStorage.getItem(TRADE_MARKER_SETTINGS_KEY)||'null'));}
  catch{return {...DEFAULT_TRADE_MARKERS};}
}
export interface ChartFillMarker {id:string;kind:'entry'|'exit';time:number;price:number;timestamp:number}
export function marketFillMarkers(fills:readonly PaperFill[],positions:readonly PaperPosition[],catalog:readonly Asset[],market:Asset):ChartFillMarker[]{
  const key=marketIdentity(market);
  const positionKeys=new Map(positions.map(p=>[p.id,marketIdentity(p)]));
  const legacyKeys=new Set(catalog.filter(a=>a.symbol===market.symbol&&(a.source||a.exchange)===(market.source||market.exchange)).map(marketIdentity));
  // Never place an unbound historic fill on the wrong venue, contract or DEX pool.
  return fills.flatMap(f=>{
    if(f.symbol!==market.symbol||f.exchange!==(market.source||market.exchange))return [];
    const bound=f.marketKey||positionKeys.get(f.positionId);
    if(bound?bound!==key:legacyKeys.size!==1||!legacyKeys.has(key))return [];
    const kind=f.fillKind??(/^Open\b/i.test(f.note)?'entry':/^(Partial close|Close)\b/i.test(f.note)?'exit':undefined);
    if((kind!=='entry'&&kind!=='exit')||!Number.isFinite(f.price)||f.price<=0||!Number.isFinite(f.timestamp)||f.timestamp<=0)return [];
    return [{id:f.id,kind,time:Math.floor(f.timestamp/1000),price:f.price,timestamp:f.timestamp}];
  }).sort((a,b)=>a.time-b.time);
}
export function visibleCandleMarkers(markers:readonly ChartFillMarker[],candles:readonly OHLCV[],tf:Timeframe,custom?:CustomInterval|null):ChartFillMarker[]{
  if(!candles.length||!markers.length)return [];
  const times=new Set(candles.map(c=>c.time));
  return markers.flatMap(m=>{
    const time=custom?customBucketStart(m.time,custom):candleBucketStart(m.time,tf);
    // Never clamp a fill outside available data or across a missing candle.
    return times.has(time)?[{...m,time}]:[];
  });
}
