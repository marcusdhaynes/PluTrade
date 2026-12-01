import type {Asset,OHLCV,PaperPosition,Timeframe} from '../types';
import type {PaperFill} from './paperTrading';
import {marketIdentity} from './marketIdentity';
import {candleBucketStart} from './candleTimeframes';
import {customBucketStart,type CustomInterval} from './customChartIntervals';

export interface TradeMarkerSettings {
  enabled:boolean; entries:boolean; exits:boolean;
  entryColor:string;exitColor:string;entrySize:number;exitSize:number;stroke:number;opacity:number;
}
export const TRADE_MARKER_SETTINGS_KEY='plutrade_trade_markers_v1';
export const DEFAULT_TRADE_MARKERS:TradeMarkerSettings={
  enabled:true,entries:true,exits:true,entryColor:'#00c853',exitColor:'#ff4050',
  entrySize:4,exitSize:4,stroke:1,opacity:1,
};
const numberWithin=(v:unknown,min:number,max:number,fallback:number)=>
  typeof v==='number'&&Number.isFinite(v)?Math.min(max,Math.max(min,v)):fallback;
const color=(v:unknown,fallback:string)=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)?v:fallback;
export function normalizeTradeMarkers(raw:unknown):TradeMarkerSettings{
  const v=(raw&&typeof raw==='object'?raw:{}) as Partial<TradeMarkerSettings>&{size?:number},d=DEFAULT_TRADE_MARKERS;
  // Preserve the user's existing shared diameter when upgrading to separate controls.
  const legacySize=numberWithin(v.size,2,10,d.entrySize);
  return {enabled:typeof v.enabled==='boolean'?v.enabled:d.enabled,
    entries:typeof v.entries==='boolean'?v.entries:d.entries,exits:typeof v.exits==='boolean'?v.exits:d.exits,
    entryColor:color(v.entryColor,d.entryColor),exitColor:color(v.exitColor,d.exitColor),
    entrySize:numberWithin(v.entrySize,2,10,legacySize),exitSize:numberWithin(v.exitSize,2,10,legacySize),
    stroke:numberWithin(v.stroke,.5,2,d.stroke),
    opacity:numberWithin(v.opacity,.1,1,d.opacity)};
}
/** Keep even the smallest marker hollow, with its requested outer diameter. */
export function tradeMarkerGeometry(size:number,stroke:number){
  const outline=Math.min(stroke,size*.5);
  return {radius:(size-outline)/2,outline};
}
export function loadTradeMarkers():TradeMarkerSettings{
  try{return normalizeTradeMarkers(JSON.parse(localStorage.getItem(TRADE_MARKER_SETTINGS_KEY)||'null'));}
  catch{return {...DEFAULT_TRADE_MARKERS};}
}
export interface ChartFillMarker {id:string;kind:'entry'|'exit';time:number;price:number;timestamp:number}
export function indexMarketFillMarkers(fills:readonly PaperFill[],positions:readonly PaperPosition[],catalog:readonly Asset[]):Map<string,ChartFillMarker[]>{
  const positionKeys=new Map(positions.map(p=>[p.id,marketIdentity(p)]));
  const index=new Map<string,ChartFillMarker[]>();
  if(!fills.length)return index;
  const legacyKeys=new Map<string,Set<string>>();
  const venueKey=(symbol:string,exchange:string)=>JSON.stringify([symbol,exchange]);
  for(const asset of catalog){
    const venue=venueKey(asset.symbol,asset.source||asset.exchange);
    let keys=legacyKeys.get(venue);if(!keys){keys=new Set();legacyKeys.set(venue,keys);}
    keys.add(marketIdentity(asset));
  }
  // Classify fills once, by immutable market identity. Never guess ambiguous history.
  for(const f of fills){
    const venue=venueKey(f.symbol,f.exchange),candidates=legacyKeys.get(venue);
    const key=f.marketKey||positionKeys.get(f.positionId)||(candidates?.size===1?[...candidates][0]:undefined);
    if(!key||!key.startsWith(f.symbol+'|'+f.exchange+'|'))continue;
    const kind=f.fillKind??(/^Open\b/i.test(f.note)?'entry':/^(Partial close|Close)\b/i.test(f.note)?'exit':undefined);
    if((kind!=='entry'&&kind!=='exit')||!Number.isFinite(f.price)||f.price<=0||!Number.isFinite(f.timestamp)||f.timestamp<=0)continue;
    let list=index.get(key);if(!list){list=[];index.set(key,list);}
    list.push({id:f.id,kind,time:Math.floor(f.timestamp/1000),price:f.price,timestamp:f.timestamp});
  }
  for(const list of index.values())list.sort((a,b)=>a.time-b.time);
  return index;
}
export function marketFillMarkers(fills:readonly PaperFill[],positions:readonly PaperPosition[],catalog:readonly Asset[],market:Asset):ChartFillMarker[]{
  return indexMarketFillMarkers(fills,positions,catalog).get(marketIdentity(market))||[];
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
