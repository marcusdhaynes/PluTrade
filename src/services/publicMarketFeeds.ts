import type { Asset, OHLCV, Timeframe, TradeItem } from '../types';
import { marketFetch } from './marketApi';
import { candleBucketStart,resampleVerifiedCandles } from './candleTimeframes';
import {createCoinbaseDepthState,acceptCoinbaseLevel2,coinbaseDepthRows} from './orderDepth';
import {createTradeReplayGuard,marketEvent,parseCoinbaseMatchEvent,type MarketEvent,type MarketEventMetadata} from './marketEvents';

export type PublicCallbacks = {
  onPriceUpdate: (price: number, change?: number, changePct?: number, origin?: 'stream'|'ticker'|'snapshot',book?:Asset['executionBook']) => void;
  onMarketEvent?: (event:MarketEvent)=>void;
  onCandleTick: (candle: OHLCV, isClosed: boolean) => void;
  onOrderBook: (book: { bids: any[]; asks: any[] }) => void;
  onTrade: (trade: TradeItem) => void;
  onStatusChange: (status: { connected: boolean; provider: string; latencyMs: number }) => void;
};
const sourceOf = (a: Asset) => (a.source || a.exchange).trim().toLowerCase();
const marketOf = (a: Asset) => a.symbol.toUpperCase();
const isKrakenDerivative = (a: Asset) =>
  sourceOf(a).startsWith('kraken') && (a.marketType === 'swap' || a.marketType === 'futures');
const supported = (a: Asset) =>
  ['kraken', 'kraken futures', 'coinbase', 'binance', 'binance.us', 'okx', 'bybit', 'hyperliquid (hyperliquid)'].includes(sourceOf(a));
const futureSymbol = (s: string) => {
  if (s.startsWith('PF_') || s.startsWith('PI_') || s.startsWith('FF_')) return s;
  const b = s.replace(/\.P$/, '');
  return b === 'BTCUSD' || b === 'XBTUSD' ? 'PI_XBTUSD' : b.startsWith('FF_') ? b : 'PF_' + b;
};
const coinbaseSymbol = (s: string) => s.includes('-') ? s :
  s.endsWith('USDT') ? s.slice(0, -4) + '-USDT' : s.endsWith('USD') ? s.slice(0, -3) + '-USD' : '';
const delaySeconds: Record<string, number> = { '1s': 1, '5s': 5, '15s': 15, '30s': 30,
  '1m': 60, '3m': 180, '5m': 300, '15m': 900, '30m': 1800, '45m': 2700,
  '1h': 3600, '2h': 7200, '3h': 10800, '4h': 14400, '1D': 86400, '1W': 604800,
  '1M': 2592000, '3M': 7776000, '12M': 31536000 };
const binanceBar: Record<string, string> = {
  '1s':'1s','5s':'1s','15s':'1s','30s':'1s','1m':'1m','3m':'3m','5m':'5m',
  '15m':'15m','30m':'30m','45m':'15m','1h':'1h','2h':'1h','3h':'1h',
  '4h':'4h','1D':'1d','1W':'1w','1M':'1M','3M':'1M','12M':'1M',
};
const coinbaseBar: Record<string, number> = {
  '1m':60,'3m':60,'5m':300,'15m':900,'30m':900,'45m':900,
  '1h':3600,'2h':3600,'3h':3600,'4h':3600,
  '1D':86400,'1W':86400,'1M':86400,'3M':86400,
};
const okxBar: Record<string, string> = {
  '1m':'1m','3m':'3m','5m':'5m','15m':'15m','30m':'30m','45m':'15m',
  '1h':'1H','2h':'2H','3h':'1H','4h':'4H',
  '1D':'1D','1W':'1W','1M':'1M','3M':'1M','12M':'1M',
};
const bybitBar: Record<string, string> = {
  '1m':'1','3m':'3','5m':'5','15m':'15','30m':'30','45m':'15',
  '1h':'60','2h':'120','3h':'60','4h':'240','1D':'D','1W':'W',
  '1M':'M','3M':'M','12M':'M',
};
export const krakenBar: Record<string, number> = {
  '1m':1,'3m':1,'5m':5,'15m':15,'30m':30,'45m':15,
  '1h':60,'2h':60,'3h':60,'4h':240,
  // Kraken 15-day bars do not align to UTC month boundaries. Use native days
  // and let the calendar validator require every constituent bar.
  '1D':1440,'1W':10080,'1M':1440,'3M':1440,'12M':1440,
};
const krakenFuturesBar: Record<string, string> = {
  '1m':'1m','3m':'1m','5m':'5m','15m':'15m','30m':'30m','45m':'15m',
  '1h':'1h','2h':'1h','3h':'1h','4h':'4h',
  '1D':'1d','1W':'1w','1M':'1d','3M':'1d','12M':'1d',
};
const api = async (url: string) => {
  const r = await marketFetch(url, { signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
};
const nativePeriod=(value:string):number|'1M'=>{
  if(value==='1M'||value==='M')return '1M';
  if(value==='D'||value==='1D'||value==='1d')return 86400;
  if(value==='W'||value==='1W'||value==='1w')return 604800;
  const unit=value.slice(-1),num=Number(value.slice(0,-1));
  if(Number.isFinite(num)&&num>0){
    if(unit==='s')return num;
    if(unit==='m')return num*60;
    if(unit==='h'||unit==='H')return num*3600;
    if(unit==='d')return num*86400;
  }
  const mins=Number(value);return Number.isFinite(mins)&&mins>0?mins*60:0;
};
const formatVolume = (n: number) => !Number.isFinite(n) ? '—' :
  n >= 1e9 ? (n/1e9).toFixed(2)+'B' : n >= 1e6 ? (n/1e6).toFixed(2)+'M' :
  n >= 1e3 ? (n/1e3).toFixed(1)+'K' : n.toFixed(2);
const toQuote = (a: Asset, price: number, open: number, high: number, low: number, vol: number): Partial<Asset> | null => {
  if (![price, open].every(Number.isFinite) || price <= 0 || open <= 0) return null;
  const digits = Math.min(Math.max(0, a.digits), 10);
  return { price: Number(price.toFixed(digits)), change24h: Number((price - open).toFixed(digits)),
    changePercent24h: Number(((price/open - 1)*100).toFixed(2)),
    high24h: Number.isFinite(high) && high > 0 ? high : price,
    low24h: Number.isFinite(low) && low > 0 ? low : price, volume24h: formatVolume(vol),
    quoteStatus: 'delayed', quoteUpdatedAt: Date.now() };
};
let krakenFuturesCache: { at: number; tickers: any[] } | null = null;
let krakenFuturesRequest: Promise<any[]> | null = null;
async function getKrakenFuturesTickers(): Promise<any[]> {
  if (krakenFuturesCache && Date.now() - krakenFuturesCache.at < 5000) return krakenFuturesCache.tickers;
  if (krakenFuturesRequest) return krakenFuturesRequest;
  krakenFuturesRequest = api('https://futures.kraken.com/derivatives/api/v3/tickers')
    .then(r => { const tickers = r.tickers || []; krakenFuturesCache = { at: Date.now(), tickers }; return tickers; })
    .finally(() => { krakenFuturesRequest = null; });
  return krakenFuturesRequest;
}
let hyperCache: Record<string, {at: number; data: any}> = {};
const hyperInfo = async (type: string): Promise<any> => {
  const cached = hyperCache[type];
  if (cached && Date.now() - cached.at < 5000) return cached.data;
  const res = await fetch('https://api.hyperliquid.xyz/info', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({type}),
    signal: AbortSignal.timeout(9000) });
  if (!res.ok) throw new Error('Hyperliquid info HTTP ' + res.status);
  const data = await res.json();
  hyperCache[type] = {at: Date.now(), data};
  return data;
};
/** Exact-market public quote lookup, with no cross-exchange substitutions. */
export async function fetchPublicQuote(a: Asset): Promise<Partial<Asset> | null> {
  const source = sourceOf(a), s = marketOf(a);
  try {
    if (a.pairAddress && a.chainId) {
      const result = await api('https://api.dexscreener.com/latest/dex/pairs/' +
        encodeURIComponent(a.chainId) + '/' + encodeURIComponent(a.pairAddress));
      const pool = (result.pairs || []).find((p: any) => p.pairAddress?.toLowerCase() === a.pairAddress?.toLowerCase());
      const price = Number(pool?.priceUsd), change = Number(pool?.priceChange?.h24) || 0;
      if (!Number.isFinite(price) || price <= 0) return null;
      return { price, change24h: price - price/(1+change/100), changePercent24h: change,
        volume24h: formatVolume(Number(pool?.volume?.h24)), quoteStatus: 'delayed',
        quoteUpdatedAt: Date.now() };
    }
    if (source === 'hyperliquid (hyperliquid)') {
      const spot = a.marketType === 'spot';
      const [meta, contexts] = await hyperInfo(spot ? 'spotMetaAndAssetCtxs' : 'metaAndAssetCtxs');
      const i = spot ? (a.feedSymbol?.startsWith('@') ? Number(a.feedSymbol.slice(1)) :
        meta.universe?.findIndex((m: any) => m.name === a.feedSymbol)) :
        meta.universe?.findIndex((m: any) => m.name === a.feedSymbol);
      const ctx = contexts?.[i], price = Number(ctx?.markPx || ctx?.midPx);
      const previous = Number(ctx?.prevDayPx) || price;
      return ctx ? toQuote(a, price, previous, price, price, Number(ctx?.dayNtlVlm)) : null;
    }
    if (source.startsWith('kraken')) {
      if (isKrakenDerivative(a)) {
        const row = (await getKrakenFuturesTickers()).find((t: any) => t.symbol?.toUpperCase() === futureSymbol(s));
        if (!row) return null;
        const price = Number(row.last) || Number(row.markPrice), pct = Number(row.change24h) || 0;
        return toQuote(a, price, price / (1 + pct/100), Number(row.high24h), Number(row.low24h), Number(row.vol24h));
      }
      const t = Object.values((await api('https://api.kraken.com/0/public/Ticker?pair=' + encodeURIComponent(s))).result || {})[0] as any;
      return t?.c ? toQuote(a, Number(t.c[0]), Number(t.o), Number(t.h?.[1]), Number(t.l?.[1]), Number(t.v?.[1])) : null;
    }
    if (source === 'coinbase') {
      const id = coinbaseSymbol(s);
      if (!id) return null;
      const [stats, tick] = await Promise.all([
        api('https://api.exchange.coinbase.com/products/' + encodeURIComponent(id) + '/stats'),
        api('https://api.exchange.coinbase.com/products/' + encodeURIComponent(id) + '/ticker'),
      ]);
      return toQuote(a, Number(tick.price), Number(stats.open), Number(stats.high), Number(stats.low), Number(stats.volume));
    }
    if (source === 'binance' || source === 'binance.us') {
      const host = source === 'binance' ? 'https://data-api.binance.vision' : 'https://api.binance.us';
      const t = await api(host + '/api/v3/ticker/24hr?symbol=' + encodeURIComponent(s));
      return toQuote(a, Number(t.lastPrice), Number(t.openPrice), Number(t.highPrice), Number(t.lowPrice), Number(t.quoteVolume));
    }
    if (source === 'okx') {
      const t = (await api('https://www.okx.com/api/v5/market/ticker?instId=' + encodeURIComponent(s))).data?.[0];
      return t ? toQuote(a, Number(t.last), Number(t.open24h), Number(t.high24h), Number(t.low24h), Number(t.volCcy24h)) : null;
    }
    if (source === 'bybit') {
      const category = a.marketType === 'spot' ? 'spot' : 'linear';
      const t = (await api('https://api.bybit.com/v5/market/tickers?category=' + category + '&symbol=' + encodeURIComponent(s))).result?.list?.[0];
      if (!t) return null;
      const p = Number(t.lastPrice), pct = Number(t.price24hPcnt);
      return toQuote(a, p, p/(1+pct), Number(t.highPrice24h), Number(t.lowPrice24h), Number(t.turnover24h));
    }
  } catch (e) { console.debug('Unavailable public quote', a.source, a.symbol, e); }
  return null;
}
const cleanCandles = (candles: OHLCV[]) =>
  [...new Map(candles.filter(c => [c.time,c.open,c.high,c.low,c.close,c.volume].every(Number.isFinite)
    && c.time > 0 && c.low > 0 && c.open > 0 && c.close > 0
    && c.high >= Math.max(c.open,c.close) && c.low <= Math.min(c.open,c.close))
    .map(c => [c.time, c])).values()].sort((a,b)=>a.time-b.time);
/** Market-specific historical candles. Never synthesize a derivative from a spot chart. */
export async function fetchPublicHistory(a: Asset, timeframe: Timeframe): Promise<OHLCV[]> {
  const source = sourceOf(a), s = marketOf(a);
  const finish = (bars:OHLCV[],sourcePeriod:number|'1M'=0) => resampleVerifiedCandles(cleanCandles(bars),timeframe,sourcePeriod);
  // Seconds are only available from venues with an actual 1-second historical feed.
  if (['1s','5s','15s','30s'].includes(timeframe) &&
      source!=='binance' && source!=='binance.us')return [];
  // The public Coinbase/DEX APIs limit the history returned per request.
  // Do not mislabel a partial 300-day history as a complete 12-month bar.
  if(timeframe==='12M'&&(source==='coinbase'||a.pairAddress))return [];
  try {
    if (a.pairAddress && a.chainId) {
      const chains: Record<string,string> = { ethereum: 'eth', bsc: 'bsc', solana: 'solana',
        base: 'base', polygon: 'polygon_pos', arbitrum: 'arbitrum', avalanche: 'avax',
        optimism: 'optimism', sui: 'sui-network', unichain: 'unichain' };
      const chain = chains[a.chainId.toLowerCase()] || a.chainId;
      const interval = ['1m','3m','5m','15m','30m','45m'].includes(timeframe) ? 'minute' :
        ['1D','1W','1M'].includes(timeframe) ? 'day' : 'hour';
      const aggregate = interval === 'minute' ? ({'1m':1,'3m':1,'5m':5,'15m':15,'30m':15,'45m':15} as Record<string,number>)[timeframe] :
        interval === 'day' ? 1 : ['4h'].includes(timeframe) ? 4 : 1;
      const sourcePeriod=interval==='minute'?aggregate*60:interval==='hour'?aggregate*3600:86400;
      const data = await api('https://api.geckoterminal.com/api/v2/networks/' +
        encodeURIComponent(chain) + '/pools/' + encodeURIComponent(a.pairAddress) +
        '/ohlcv/' + interval + '?aggregate=' + aggregate + '&limit=300&currency=usd');
      return finish((data.data?.attributes?.ohlcv_list || []).map((k: any) => ({
        time: Number(k[0]), open: Number(k[1]), high: Number(k[2]),
        low: Number(k[3]), close: Number(k[4]), volume: Number(k[5]) || 0 })),sourcePeriod);
    }
    if (source === 'hyperliquid (hyperliquid)' && a.feedSymbol) {
      const hyperliquidBars:Record<string,string>={
        '1m':'1m','3m':'3m','5m':'5m','15m':'15m','30m':'30m',
        '45m':'15m','1h':'1h','2h':'2h','3h':'1h','4h':'4h',
        '1D':'1d','1W':'1w','1M':'1M','3M':'1M','12M':'1M',
      };
      const interval=hyperliquidBars[timeframe];
      if(!interval)return [];
      const endTime = Date.now(), startTime = endTime - Math.min(5000,300) * (delaySeconds[timeframe] || 3600) * 1000;
      const res = await fetch('https://api.hyperliquid.xyz/info', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({type:'candleSnapshot', req: { coin: a.feedSymbol, interval, startTime, endTime }}),
        signal: AbortSignal.timeout(9000) });
      if (!res.ok) return [];
      const data = await res.json();
      return finish((Array.isArray(data) ? data : []).map((k:any) => ({
        time: Math.floor(Number(k.t)/1000), open: Number(k.o), high: Number(k.h),
        low: Number(k.l), close: Number(k.c), volume: Number(k.v) || 0 })),nativePeriod(interval));
    }
    if (source.startsWith('kraken')) {
      if (isKrakenDerivative(a)) {
        const resolution=krakenFuturesBar[timeframe];
        if(!resolution)return [];
        const data = await api('/api/kraken/futures-chart?symbol=' + encodeURIComponent(futureSymbol(s)) +
          '&resolution=' + resolution);
        return finish((data.candles || []).map((c: any) => ({
          time: Number(c.time), open: Number(c.open), high: Number(c.high),
          low: Number(c.low), close: Number(c.close), volume: Number(c.volume) || 0 })),nativePeriod(resolution));
      }
      const interval=krakenBar[timeframe];
      if(!interval)return [];
      const data = await api('/api/kraken/ohlc?pair=' + encodeURIComponent(s) + '&interval=' + interval);
      return finish(data.candles || [],interval*60);
    }
    if (source === 'coinbase') {
      const id = coinbaseSymbol(s); if (!id) return [];
      const granularity=coinbaseBar[timeframe];
      if(!granularity)return [];
      const raw = await api('https://api.exchange.coinbase.com/products/' + encodeURIComponent(id) +
        '/candles?granularity=' + granularity);
      return finish((Array.isArray(raw) ? raw : []).map((k: any) => ({
        time: Number(k[0]), open: Number(k[3]), high: Number(k[2]), low: Number(k[1]),
        close: Number(k[4]), volume: Number(k[5]) || 0 })),granularity);
    }
    if (source === 'binance' || source === 'binance.us') {
      const host = source === 'binance' ? 'https://data-api.binance.vision' : 'https://api.binance.us';
      const interval=binanceBar[timeframe];
      if(!interval)return [];
      const raw = await api(host + '/api/v3/klines?symbol=' + encodeURIComponent(s) +
        '&interval=' + interval + '&limit=1000');
      return finish((Array.isArray(raw) ? raw : []).map((k: any) => ({
        time: Math.floor(Number(k[0])/1000), open: Number(k[1]), high: Number(k[2]),
        low: Number(k[3]), close: Number(k[4]), volume: Number(k[5]) || 0 })),nativePeriod(interval));
    }
    if (source === 'okx') {
      const interval=okxBar[timeframe];
      if(!interval)return [];
      const data = await api('https://www.okx.com/api/v5/market/candles?instId=' +
        encodeURIComponent(s) + '&bar=' + interval + '&limit=300');
      return finish((data.data || []).map((k: any) => ({
        time: Math.floor(Number(k[0])/1000), open: Number(k[1]), high: Number(k[2]),
        low: Number(k[3]), close: Number(k[4]), volume: Number(k[5]) || 0 })),nativePeriod(interval));
    }
    if (source === 'bybit') {
      const category = a.marketType === 'spot' ? 'spot' : 'linear';
      const interval=bybitBar[timeframe];
      if(!interval)return [];
      const data = await api('https://api.bybit.com/v5/market/kline?category=' + category +
        '&symbol=' + encodeURIComponent(s) + '&interval=' + interval + '&limit=1000');
      return finish((data.result?.list || []).map((k: any) => ({
        time: Math.floor(Number(k[0])/1000), open: Number(k[1]), high: Number(k[2]),
        low: Number(k[3]), close: Number(k[4]), volume: Number(k[5]) || 0 })),nativePeriod(interval));
    }
  } catch (e) { console.debug('Unavailable public history', a.source, a.symbol, e); }
  return [];
}
/** Direct public WebSockets, backed by REST polling if browser/network blocks WS. */
export function subscribePublicFeed(a: Asset, timeframe: Timeframe, cb: PublicCallbacks): () => void {
  const source = sourceOf(a), symbol = marketOf(a);
  if (a.pairAddress && a.chainId) {
    let stopped = false;
    cb.onStatusChange({ connected: false, provider: 'DEX indexed snapshot · non-streaming', latencyMs: 0 });
    const refresh = async () => {
      const q = await fetchPublicQuote(a);
      if (stopped) return;
      if (q && typeof q.price === 'number') {
        cb.onPriceUpdate(q.price, q.change24h, q.changePercent24h,'snapshot');
        cb.onStatusChange({ connected: true, provider: 'DEX public snapshot · not tick data', latencyMs: 0 });
      } else cb.onStatusChange({ connected: false, provider: 'DEX snapshot unavailable', latencyMs: 0 });
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 30000);
    return () => { stopped = true; clearInterval(timer); };
  }
  if (!supported(a)) {
    cb.onStatusChange({ connected: false, provider: a.exchange + ': no verified free browser feed', latencyMs: 0 });
    return () => {};
  }
  let stopped = false, ws: WebSocket | null = null, reconnect: ReturnType<typeof setTimeout> | null = null;
  let lastTick = 0, lastBroadcast = 0, lastOpen = Date.now(), retry = 0;
  let candle: OHLCV | null = null;
  let pending: { price: number; size: number; side: 'buy'|'sell'; origin:'stream'|'snapshot' } | null = null;
  const tradeTape:TradeItem[]=[];
  let sequence=0;
  const acceptTradeId=createTradeReplayGuard();
  const coinbaseDepth=createCoinbaseDepthState();
  let bookDirty=false,lastBookBroadcast=0,bookAt=0;
  let bestBook:Asset['executionBook'];
  const status = (connected: boolean, via: string) => {
    if (stopped) return;
    cb.onStatusChange({ connected, provider: `${a.source || a.exchange} · ${via}`, latencyMs: 0 });
  };
  const tick = (price: number, size = 0, side: 'buy'|'sell' = 'buy', live = true,
    kind:'trade'|'ticker'='trade',metadata:MarketEventMetadata={}) => {
    if(stopped||!Number.isFinite(price)||price<=0)return;
    const event=marketEvent(a,live?kind:'snapshot',price,size,side,metadata);
    cb.onMarketEvent?.(event);
    if(live&&kind==='trade'&&!acceptTradeId(event.tradeId,event.sequence,event.sequenceScope))return;
    if(live)lastTick=Date.now();
    if(!live){pending={price,size:0,side,origin:'snapshot'};return;}
    if(kind==='ticker'){
      cb.onPriceUpdate(price,undefined,undefined,'ticker');
      if(Date.now()-lastBroadcast>5000){
        status(true,'ticker-only WebSocket · simulated fills disabled');
        lastBroadcast=Date.now();
      }
      return;
    }
    const bucket = candleBucketStart(lastTick/1000,timeframe);
    if (!candle || bucket > candle.time) {
      if (candle) cb.onCandleTick({ ...candle }, true);
      candle = { time: bucket, open: price, high: price, low: price, close: price, volume: Math.max(size,0) };
    } else {
      candle.high = Math.max(candle.high,price); candle.low = Math.min(candle.low,price);
      candle.close = price; candle.volume += Math.max(size,0);
    }
    // Every observed trade reaches risk evaluation synchronously. UI candles are batched.
    cb.onPriceUpdate(price,undefined,undefined,'stream',bestBook);
    pending = {price,size,side,origin:'stream'};
    if(size>0){
      tradeTape.push({id:String(lastTick)+'-'+(++sequence),price,size,side,time:lastTick});
      if(tradeTape.length>1000)tradeTape.splice(0,tradeTape.length-1000);
    }
    if (live && Date.now() - lastBroadcast > 5000) {
      status(true,'live WebSocket');
      lastBroadcast = Date.now();
    }
  };
  const flush = setInterval(() => {
    if (stopped) return;
    if (bookDirty && coinbaseDepth.ready && Date.now()-lastBookBroadcast>=250) {
      bookDirty=false;
      lastBookBroadcast=Date.now();
      const rows=coinbaseDepthRows(coinbaseDepth);
      const bid=rows.bids[0]?.price,ask=rows.asks[0]?.price;
      bestBook=bid>0&&ask>=bid?{bid,ask,at:bookAt}:undefined;
      cb.onOrderBook(rows);
    }
    if(tradeTape.length){
      for(const trade of tradeTape.splice(0))cb.onTrade(trade);
    }
    if(!pending)return;
    const t=pending;pending=null;
    if(t.origin==='snapshot')cb.onPriceUpdate(t.price,undefined,undefined,'snapshot');
    if(t.origin!=='stream'||!candle)return;
    cb.onCandleTick({ ...candle }, false);
    // Prints were delivered from the tape queue above.
  }, 100);
  const open = () => {
    if (stopped) return;
    lastOpen = Date.now();
    let url = '';
    if (source.startsWith('kraken') && isKrakenDerivative(a)) url = 'wss://futures.kraken.com/ws/v1';
    else if (source.startsWith('kraken')) url = 'wss://ws.kraken.com/v2';
    else if (source === 'coinbase') url = 'wss://ws-feed.exchange.coinbase.com';
    else if (source === 'binance') url = 'wss://data-stream.binance.vision/ws/' + symbol.toLowerCase() + '@trade';
    else if (source === 'binance.us') url = 'wss://stream.binance.us:9443/ws/' + symbol.toLowerCase() + '@trade';
    else if (source === 'okx') url = 'wss://ws.okx.com:8443/ws/v5/public';
    else if (source === 'bybit') url = 'wss://stream.bybit.com/v5/public/' + (a.marketType === 'spot' ? 'spot' : 'linear');
    else if (source === 'hyperliquid (hyperliquid)') url = 'wss://api.hyperliquid.xyz/ws';
    if (!url) return;
    try {
      ws = new WebSocket(url);
      ws.onopen = () => {
        if (stopped) return;
        retry = 0;
        if (source.startsWith('kraken') && isKrakenDerivative(a)) {
          for(const feed of ['ticker','trade'])ws?.send(JSON.stringify({event:'subscribe',feed,product_ids:[futureSymbol(symbol)]}));
        }
        else if (source.startsWith('kraken')) {
          // Kraken WS v2 uses canonical BASE/QUOTE names.
          const m = symbol.match(/^(.+?)(USDT|USD|EUR|BTC|ETH)$/);
          if (m) for(const channel of ['ticker','trade'])ws?.send(JSON.stringify({ method: 'subscribe', params: {
            channel, snapshot:channel==='ticker', symbol: [m[1].replace(/^XXBT$/, 'BTC').replace(/^XBT$/, 'BTC') + '/' + m[2]] }}));
        } else if (source === 'coinbase') ws?.send(JSON.stringify({
          type: 'subscribe', product_ids: [coinbaseSymbol(symbol)], channels: ['ticker','matches','level2'] }));
        else if (source === 'okx') ws?.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'tickers', instId: symbol }] }));
        else if (source === 'bybit') ws?.send(JSON.stringify({ op: 'subscribe', args: ['tickers.' + symbol] }));
        else if (source === 'hyperliquid (hyperliquid)' && a.feedSymbol)
          ws?.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin: a.feedSymbol } }));
      };
      ws.onmessage = e => {
        if (stopped) return;
        try {
          const raw = JSON.parse(e.data), d = raw.data;
          if (source.startsWith('kraken') && isKrakenDerivative(a)) {
            if (raw.feed === 'ticker' && raw.product_id === futureSymbol(symbol))
              tick(Number(raw.last),0,'buy',true,'ticker');
            if(raw.feed==='trade'&&raw.product_id===futureSymbol(symbol)&&raw.type==='fill'&&typeof raw.uid==='string'&&raw.uid&&['buy','sell'].includes(raw.side)&&Number(raw.qty)>0&&Number.isFinite(Number(raw.qty))&&Math.abs(Date.now()-Number(raw.time))<30000)
              tick(Number(raw.price),Number(raw.qty),raw.side,true,'trade',{tradeId:'kraken-futures:'+raw.uid,exchangeAt:Number(raw.time)});
          } else if (source.startsWith('kraken')) {
            if (raw.channel === 'ticker' && Array.isArray(d) && d[0]?.last)
              tick(Number(d[0].last),0,'buy',true,'ticker');
            const m=symbol.match(/^(.+?)(USDT|USD|EUR|BTC|ETH)$/);const pair=m?m[1].replace(/^XXBT$/, 'BTC').replace(/^XBT$/, 'BTC')+'/'+m[2]:'';
            if(raw.channel==='trade'&&raw.type==='update'&&Array.isArray(d))for(const t of d){const at=Date.parse(t.timestamp);if(t.symbol===pair&&Number.isSafeInteger(t.trade_id)&&t.trade_id>=0&&['buy','sell'].includes(t.side)&&Number(t.qty)>0&&Number.isFinite(Number(t.qty))&&Math.abs(Date.now()-at)<30000)tick(Number(t.price),Number(t.qty),t.side,true,'trade',{tradeId:'kraken-spot:'+t.trade_id,exchangeAt:at});}
          } else if (source === 'coinbase') {
            const product=coinbaseSymbol(symbol);
            if ((raw.type === 'snapshot' || raw.type === 'l2update') &&
                acceptCoinbaseLevel2(coinbaseDepth,raw,product)){
              bookDirty=true;bookAt=Date.now();
              // Don't allow an old top-of-book to price a trade following an unprocessed update.
              bestBook=undefined;
            }
            else if(raw.type === 'match' && raw.product_id === product) {
              const print=parseCoinbaseMatchEvent(raw,product);
              if(print)tick(print.price,print.size,print.side,true,'trade',print.metadata);
            } else if(raw.type === 'ticker' && raw.product_id === product) {
              // Tickers are useful quotes, but may aggregate several trades.
              // Never use ticker data as an execution-authorizing print.
              tick(Number(raw.price),0,'buy',true,'ticker');
            }
          } else if (source === 'binance' || source === 'binance.us') {
            if (raw.e === 'trade') {
              const size=Number(raw.q),nativeId=Number(raw.t),when=Number(raw.T);
              const isPrint=Number.isSafeInteger(nativeId)&&nativeId>=0&&
                Number.isFinite(size)&&size>0&&Number.isFinite(when)&&when>0;
              tick(Number(raw.p),isPrint?size:0,raw.m?'sell':'buy',true,
                isPrint?'trade':'ticker',
                isPrint?{tradeId:'binance:'+nativeId,sequence:nativeId,
                  sequenceScope:'binance/trade',sequenceMode:'monotonic',exchangeAt:when}:{});
            }
          } else if (source === 'okx') {
            if (raw.arg?.channel === 'tickers' && Array.isArray(d) && d[0]?.instId === symbol)
              tick(Number(d[0].last),0,'buy',true,'ticker');
          } else if (source === 'bybit') {
            if (raw.topic === 'tickers.'+symbol) tick(Number(d?.lastPrice),0,'buy',true,'ticker');
          } else if (source === 'hyperliquid (hyperliquid)' && raw.channel === 'trades') {
            for (const t of (Array.isArray(d) ? d : [])) {
              if (t.coin === a.feedSymbol) tick(Number(t.px), Number(t.sz)||0, t.side === 'A' ? 'sell' : 'buy');
            }
          }
        } catch { /* Ignore other channel messages. */ }
      };
      ws.onerror = () => { if (!stopped) status(false,'WebSocket unavailable · checking REST'); };
      ws.onclose = () => {
        if (stopped) return;
        if(source==='coinbase'){
          coinbaseDepth.ready=false;
          coinbaseDepth.bids.clear();coinbaseDepth.asks.clear();
          bookDirty=false;bestBook=undefined;bookAt=0;
          cb.onOrderBook({bids:[],asks:[]});
        }
        status(false,'WebSocket disconnected · REST fallback');
        reconnect = setTimeout(open, Math.min(30000,2000 * 2 ** Math.min(retry++,4)));
      };
    } catch { status(false,'WebSocket blocked · checking REST'); }
  };
  open();
  const poll = async () => {
    if (stopped || Date.now() - lastTick < 12000) return;
    const q = await fetchPublicQuote(a);
    if(stopped||Date.now()-lastTick<12000)return;
    if (!stopped && q && typeof q.price === 'number') {
      tick(q.price,0,'buy',false);
      status(true,'public REST polling (not streaming)');
    } else if (!stopped && Date.now() - lastTick >= 12000) {
      status(false,'quote unavailable');
    }
  };
  void poll();
  const pollTimer = setInterval(() => { void poll(); }, 10000);
  return () => {
    stopped = true;
    clearInterval(flush); clearInterval(pollTimer);
    if (reconnect) clearTimeout(reconnect);
    if (ws) { ws.onclose = null; ws.close(); }
  };
}
