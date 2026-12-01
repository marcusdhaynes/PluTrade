import type { Asset, PaperAccount, PaperPosition } from '../types';
import {matchesExactMarket,marketIdentity} from './marketIdentity';
import type { PaperEntryOrder,PaperOrderEvent } from './paperOrders';

export const PAPER_STARTING_BALANCE = 10000;
export type PaperCommission = { enabled:boolean; mode:'fixed'|'percent'; amount:number };
export interface PaperSettings {
  currency:string;
  startingBalance:number;
  marginControl:boolean;
  leverages:{stocks:number;futures:number;forex:number;crypto:number;others:number};
  commission:PaperCommission;
  futuresOptions:{enabled:boolean;perContract:number};
  execution:{spreadBps:number;slippageBps:number};
}
export const DEFAULT_PAPER_SETTINGS:PaperSettings = {
  currency:'USD',startingBalance:PAPER_STARTING_BALANCE,marginControl:false,
  leverages:{stocks:1,futures:20,forex:50,crypto:10,others:50},
  commission:{enabled:false,mode:'fixed',amount:0},
  futuresOptions:{enabled:false,perContract:0},
  execution:{spreadBps:0,slippageBps:0},
};
export function normalizePaperSettings(raw?:Partial<PaperSettings>):PaperSettings{
  return {...DEFAULT_PAPER_SETTINGS,...raw,
    leverages:{...DEFAULT_PAPER_SETTINGS.leverages,...raw?.leverages},
    commission:{...DEFAULT_PAPER_SETTINGS.commission,...raw?.commission},
    futuresOptions:{...DEFAULT_PAPER_SETTINGS.futuresOptions,...raw?.futuresOptions},
    execution:{...DEFAULT_PAPER_SETTINGS.execution,...raw?.execution}};
}
export function marketPaperCategory(asset:Asset):keyof PaperSettings['leverages']{
  if (asset.category==='stocks'||asset.category==='funds')return 'stocks';
  if (asset.category==='futures'||asset.category==='options'||
      asset.marketType==='futures'||asset.marketType==='swap')return 'futures';
  if (asset.category==='crypto')return 'crypto';
  if (asset.category==='forex')return 'forex';
  return 'others';
}
export function accountLeverage(settings:PaperSettings,asset:Asset):number{
  return settings.marginControl?settings.leverages[marketPaperCategory(asset)]:1;
}
export function paperCommission(settings:PaperSettings,asset:Pick<Asset,'category'|'marketType'>,quantity:number,price:number):number{
  if (asset.category==='futures'||asset.category==='options'||asset.marketType==='futures'||asset.marketType==='swap') {
    if(settings.futuresOptions.enabled)return settings.futuresOptions.perContract*quantity;
  }
  const c=settings.commission;
  return !c.enabled?0:c.mode==='fixed'?c.amount:quantity*price*c.amount/100;
}
export function validatePaperSettings(settings:PaperSettings){
  if(!settings.currency||!['USD','USDT','USDC','EUR','GBP','JPY','BTC'].includes(settings.currency))throw new Error('Choose a valid currency.');
  if(!Number.isFinite(settings.startingBalance)||settings.startingBalance<0)throw new Error('Balance must be zero or greater.');
  for(const n of Object.values(settings.leverages))if(!Number.isFinite(n)||n<1||n>1000)throw new Error('Leverage must be between 1× and 1000×.');
  if(!Number.isFinite(settings.commission.amount)||settings.commission.amount<0)throw new Error('Commission cannot be negative.');
  if(settings.commission.mode==='percent'&&settings.commission.amount>100)throw new Error('Commission percent cannot exceed 100.');
  if(!Number.isFinite(settings.futuresOptions.perContract)||settings.futuresOptions.perContract<0)throw new Error('Per-contract commission cannot be negative.');
  if(!settings.execution||!Number.isFinite(settings.execution.spreadBps)||!Number.isFinite(settings.execution.slippageBps)||settings.execution.spreadBps<0||settings.execution.slippageBps<0||settings.execution.spreadBps>1000||settings.execution.slippageBps>1000)throw new Error('Modeled spread/slippage must be between 0 and 1000 basis points.');
}
/** Opt-in modeled spread and slippage, not observed liquidity or market depth. */
export function paperExecutionPrice(settings:PaperSettings,rawPrice:number,side:'Long'|'Short',action:'entry'|'exit'):number{
  const halfSpread=(settings.execution?.spreadBps||0)/2;
  const slippage=settings.execution?.slippageBps||0;
  const sign=(side==='Long')===(action==='entry')?1:-1;
  return rawPrice*(1+sign*(halfSpread+slippage)/10000);
}
/** A book may only be used while both the trade and exact-market depth are fresh.
 * Without verified depth the existing explicitly modeled last-price fill applies. */
export function freshExecutionBook(asset:Asset,at=Date.now()){
  const b=asset.executionBook;
  return isFreshPaperQuote(asset,at)&&b&&Number.isFinite(b.bid)&&Number.isFinite(b.ask)&&
    b.bid>0&&b.ask>=b.bid&&Number.isFinite(b.at)&&at>=b.at&&at-b.at<5000?b:undefined;
}
export function paperQuotePrice(settings:PaperSettings,asset:Asset,side:'Long'|'Short',action:'entry'|'exit',at=Date.now()){
  const book=freshExecutionBook(asset,at);
  if(!book)return paperExecutionPrice(settings,asset.price,side,action);
  // Real spread is already reflected in bid/ask; only optional slippage is added.
  const buy=(side==='Long')===(action==='entry');
  return (buy?book.ask:book.bid)*(1+(buy?1:-1)*(settings.execution?.slippageBps||0)/10000);
}
export function paperMarkPrice(asset:Asset,side:'Long'|'Short',at=Date.now()){
  const book=freshExecutionBook(asset,at);
  return book?(side==='Long'?book.bid:book.ask):asset.price;
}
export interface PaperFill {
  id: string; positionId: string; symbol: string; exchange: string;
  side: 'Buy' | 'Sell'; quantity: number; price: number;
  /** Optional for legacy fills; new fills retain their exact venue and market type. */
  marketKey?:string; fillKind?:'entry'|'exit';
  fee: number; realizedPnL: number; timestamp: number; note: string;
}
export interface PaperPortfolio {
  account: PaperAccount;
  settings: PaperSettings;
  positions: PaperPosition[];
  fills: PaperFill[];
  pendingOrders?: PaperEntryOrder[];
  orderEvents?:PaperOrderEvent[];
}
export function emptyPaperPortfolio(settings:PaperSettings=DEFAULT_PAPER_SETTINGS,name='Primary 001'): PaperPortfolio {
  const safe=normalizePaperSettings(settings);
  validatePaperSettings(safe);
  const account: PaperAccount = {
    name, balance: safe.startingBalance,
    equity: safe.startingBalance, realizedPnL: 0, unrealizedPnL: 0,
    accountMargin: 0, availableFunds: safe.startingBalance,
    ordersMargin: 0, marginBuffer: 100,
  };
  return { account, settings:safe, positions: [], fills: [], pendingOrders: [],orderEvents:[] };
}
export const positionPnL = (p: PaperPosition, marketPrice: number) =>
  (p.side === 'Long' ? 1 : -1) * (marketPrice - p.entryPrice) * p.qty;
export function recalculatePaperPortfolio(portfolio: PaperPortfolio): PaperPortfolio {
  const positions = portfolio.positions.map(p => {
    const currentPrice = Number.isFinite(p.currentPrice) && p.currentPrice > 0 ? p.currentPrice : p.entryPrice;
    const unrealizedPnL = positionPnL(p, currentPrice);
    const notional = p.qty * p.entryPrice;
    return {...p, currentPrice, unrealizedPnL,
      unrealizedPnLPct: notional > 0 ? unrealizedPnL / notional * 100 : 0 };
  });
  const unrealizedPnL = positions.reduce((n, p) => n + p.unrealizedPnL, 0);
  const accountMargin = positions.reduce((n, p) => n + p.qty * p.entryPrice / Math.max(1,p.leverage || 1), 0);
  const equity = portfolio.account.balance + unrealizedPnL;
  const availableFunds = Math.max(0, equity - accountMargin);
  return {...portfolio, positions, account: {...portfolio.account,
    unrealizedPnL, accountMargin, equity, availableFunds,
    marginBuffer: accountMargin > 0 ? (equity - accountMargin) / accountMargin * 100 : 100,
  }};
}
export const isFreshPaperQuote = (asset: Asset, now = Date.now()): boolean =>
  asset.quoteStatus === 'live' && asset.streamConnected!==false &&
  Number.isFinite(asset.price) && asset.price > 0 &&
  !!asset.quoteUpdatedAt && now >= asset.quoteUpdatedAt && now - asset.quoteUpdatedAt < 30_000;
export function placePaperPosition(
  input: PaperPortfolio, asset: Asset, side: 'Long' | 'Short',
  quantity: number, leverage = 1, tp?: number, sl?: number, at = Date.now(), executionKind='market'
): PaperPortfolio {
  if (!isFreshPaperQuote(asset, at)) throw new Error('A verified, recent live quote is required to open a position.');
  if (asset.currency !== input.settings.currency)
    throw new Error('This '+input.settings.currency+' account requires a '+input.settings.currency+'-quoted market. No unverified FX conversions.');
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Quantity must be a positive number.');
  const permitted=accountLeverage(input.settings,asset);
  // Leverage is defined by the account, not by the individual order ticket.
  if (leverage!==permitted)throw new Error('Leverage must match this paper account’s '+permitted+'× '+marketPaperCategory(asset)+' setting.');
  const fillPrice=paperQuotePrice(input.settings,asset,side,'entry',at);
  if (tp !== undefined && (!Number.isFinite(tp) || tp <= 0 || (side==='Long' ? tp <= fillPrice : tp >= fillPrice)))
    throw new Error('Take profit must be above entry for a long or below entry for a short.');
  if (sl !== undefined && (!Number.isFinite(sl) || sl <= 0 || (side==='Long' ? sl >= fillPrice : sl <= fillPrice)))
    throw new Error('Stop loss must be below entry for a long or above entry for a short.');
  const portfolio = recalculatePaperPortfolio(input);
  const notional = quantity * fillPrice, margin = notional / leverage, entryFee = paperCommission(portfolio.settings,asset,quantity,fillPrice);
  // Equity must cover both initial margin and opening fees; ignore untrusted cached prices.
  if (margin + entryFee > portfolio.account.availableFunds + 1e-8)
    throw new Error('Insufficient available funds for margin and opening fee.');
  const id = 'paper-'+at+'-'+Math.random().toString(36).slice(2,8);
  const position: PaperPosition = {
    id, symbol: asset.symbol, exchange: asset.source || asset.exchange,
    side, qty: quantity, leverage, category:asset.category, marketType:asset.marketType,
    chainId:asset.chainId,pairAddress:asset.pairAddress,entryPrice: fillPrice, currentPrice: paperMarkPrice(asset,side,at),
    unrealizedPnL: 0, unrealizedPnLPct: 0, tp, sl, openedAt: at, lastMarkedAt: at,
  };
  return recalculatePaperPortfolio({...portfolio,
    account: {...portfolio.account,
      balance: portfolio.account.balance - entryFee,
      realizedPnL: portfolio.account.realizedPnL - entryFee },
    positions: [position,...portfolio.positions],
    fills: [{id:id+'-open',positionId:id, symbol:position.symbol,exchange:position.exchange,marketKey:marketIdentity(asset),fillKind:'entry',
      side: side === 'Long' ? 'Buy' : 'Sell',quantity,price:fillPrice,fee:entryFee,
      realizedPnL:-entryFee,timestamp:at,note:`Open (simulated ${executionKind} fill)`},
      ...portfolio.fills],
  });
}
export function closePaperPosition(
  input: PaperPortfolio,id: string,marketPrice?: number,quantity?: number,at=Date.now(),quote?:Asset
): PaperPortfolio {
  const p = input.positions.find(x=>x.id===id);
  if (!p) return input;
  const observedPrice=marketPrice??p.currentPrice;
  const price=quote&&matchesExactMarket(p,quote)&&isFreshPaperQuote(quote,at)?paperQuotePrice(input.settings,quote,p.side,'exit',at):paperExecutionPrice(input.settings,observedPrice,p.side,'exit');
  if (!Number.isFinite(price) || price <= 0) throw new Error('A valid market price is required to close.');
  const qty = quantity === undefined ? p.qty : quantity;
  if (!Number.isFinite(qty) || qty <= 0 || qty > p.qty) throw new Error('Invalid closing quantity.');
  const realized = (p.side === 'Long' ? 1 : -1) * (price-p.entryPrice)*qty;
  const fee = paperCommission(input.settings,{category:p.category || 'crypto',marketType:p.marketType || 'spot'},qty,price);
  const remaining = p.qty - qty;
  return recalculatePaperPortfolio({...input,
    account: {...input.account, balance:input.account.balance+realized-fee,
      realizedPnL:input.account.realizedPnL+realized-fee },
    positions: remaining < 1e-10 ? input.positions.filter(x=>x.id!==id) :
      input.positions.map(x=>x.id===id?{...x,qty:remaining,currentPrice:quote?paperMarkPrice(quote,p.side,at):observedPrice}:x),
    fills:[{id:'close-'+at+'-'+Math.random().toString(36).slice(2,8),
      positionId:id,symbol:p.symbol,exchange:p.exchange,marketKey:marketIdentity(p),fillKind:'exit',
      side:p.side==='Long'?'Sell':'Buy',quantity:qty,price,fee,realizedPnL:realized-fee,
      timestamp:at,note:remaining>1e-10?'Partial close':'Close'},...input.fills],
  });
}
export function updatePaperStops(input: PaperPortfolio,id:string,tp?:number,sl?:number): PaperPortfolio {
  const p=input.positions.find(x=>x.id===id);
  if(!p) return input;
  if(tp!==undefined && (!Number.isFinite(tp)||tp<=0)) throw new Error('Invalid take-profit price.');
  if(sl!==undefined && (!Number.isFinite(sl)||sl<=0)) throw new Error('Invalid stop-loss price.');
  return {...input,positions:input.positions.map(x=>{
    if(x.id!==id)return x;
    // Editing a fixed stop must never loosen an already ratcheted trailing
    // stop. Disabling trailing keeps the last achieved stop as a fixed floor.
    const safeStop=(x.trailingPercent||x.dynamicTrailing) && x.sl!==undefined
      ? sl===undefined?x.sl:x.side==='Long'?Math.max(x.sl,sl):Math.min(x.sl,sl)
      :sl;
    return {...x,tp,sl:safeStop};
  })};
}
/** Reallocate remaining open quantity across explicit simulated TP targets.
 * Existing fills are immutable; targets are validated rather than silently
 * discarded when someone changes a multi-target configuration on mobile. */
export function updatePaperTargetLevels(
  input:PaperPortfolio,id:string,targets:Array<{price:number;sharePercent:number}>,at=Date.now()
):PaperPortfolio{
  const position=input.positions.find(p=>p.id===id);
  if(!position)throw new Error('Position unavailable.');
  if(targets.length<1||targets.length>6)throw new Error('Specify between one and six take-profit levels.');
  const sum=targets.reduce((total,target)=>total+target.sharePercent,0);
  if(!Number.isFinite(sum)||Math.abs(sum-100)>0.001)
    throw new Error('Take-profit levels must allocate exactly 100% of remaining quantity.');
  for(const target of targets){
    if(!Number.isFinite(target.price)||target.price<=0||
      !Number.isFinite(target.sharePercent)||target.sharePercent<=0||
      (position.side==='Long'?
        target.price<=Math.max(position.entryPrice,position.currentPrice):
        target.price>=Math.min(position.entryPrice,position.currentPrice)))
      throw new Error('Every take-profit target needs positive allocation and a price beyond entry and current observed price.');
  }
  return {...input,positions:input.positions.map(p=>p.id!==id?p:{
    ...p,tp:undefined,tpLevels:targets.map((target,index)=>({
      id:p.id+'-tp-revision-'+at+'-'+index,
      price:target.price,quantity:p.qty*target.sharePercent/100,
    })),
  })};
}

export function markPaperPositions(input:PaperPortfolio,asset:Asset,at=Date.now()):PaperPortfolio{
  if(!isFreshPaperQuote(asset,at))return input;
  const venue=asset.source||asset.exchange;
  if(!input.positions.some(p=>matchesExactMarket(p,asset)))return input;
  let next:PaperPortfolio={...input,positions:input.positions.map(p=>{
    if(!matchesExactMarket(p,asset))return p;
    const mark=paperMarkPrice(asset,p.side,at);
    if(p.dynamicTrailing?.intrabar){
      const atr=p.dynamicTrailing.atr;
      const distance=atr&&Number.isFinite(atr)&&atr>0?atr*p.dynamicTrailing.multiplier:mark*0.01;
      const proposed=p.side==='Long'?mark-distance:mark+distance;
      const sl=Number.isFinite(proposed)&&proposed>0?(p.sl===undefined?proposed:
        p.side==='Long'?Math.max(p.sl,proposed):Math.min(p.sl,proposed)):p.sl;
      return {...p,currentPrice:mark,lastMarkedAt:at,sl};
    }
    if(!p.trailingPercent)return {...p,currentPrice:mark,lastMarkedAt:at};
    const anchor=p.side==='Long'?
      Math.max(p.trailingAnchor||p.currentPrice,mark):
      Math.min(p.trailingAnchor||p.currentPrice,mark);
    const proposed=p.side==='Long'?anchor*(1-p.trailingPercent/100):
      anchor*(1+p.trailingPercent/100);
    const sl=p.sl===undefined?proposed:
      p.side==='Long'?Math.max(p.sl,proposed):Math.min(p.sl,proposed);
    return {...p,currentPrice:mark,lastMarkedAt:at,trailingAnchor:anchor,sl};
  })};
  next=recalculatePaperPortfolio(next);
  // Execute TP/SL on the real observed tick (not an optimistic assumed fill).
  for(const p of [...next.positions]){
    if(!matchesExactMarket(p,asset))continue;
    const mark=paperMarkPrice(asset,p.side,at);
    const hitSL=p.sl!==undefined&&(p.side==='Long'?mark<=p.sl:mark>=p.sl);
    if(hitSL){next=closePaperPosition(next,p.id,asset.price,undefined,at,asset);continue;}
    if(p.tpLevels?.length){
      for(const level of p.tpLevels){
        const hit=p.side==='Long'?mark>=level.price:mark<=level.price;
        const current=next.positions.find(x=>x.id===p.id);
        if(!hit||!current)continue;
        const quantity=Math.min(current.qty,level.quantity);
        if(quantity<=0)continue;
        next=closePaperPosition(next,p.id,asset.price,quantity,at,asset);
        next={...next,positions:next.positions.map(q=>q.id===p.id?
          {...q,tpLevels:q.tpLevels?.filter(x=>x.id!==level.id)}:q)};
      }
    }else{
      const hitTP=p.tp!==undefined&&(p.side==='Long'?mark>=p.tp:mark<=p.tp);
      if(hitTP)next=closePaperPosition(next,p.id,asset.price,undefined,at,asset);
    }
  }
  return next;
}

/** Account edits can change future fees and leverage, but cannot rewrite already settled fills. */
export function configurePaperPortfolio(input:PaperPortfolio,raw:PaperSettings,name:string):PaperPortfolio{
  const settings=normalizePaperSettings(raw);
  validatePaperSettings(settings);
  if(!name.trim())throw new Error('Account name is required.');
  if(input.positions.length||input.fills.length||(input.pendingOrders?.length||0)>0){
    if(settings.currency!==input.settings.currency)throw new Error('Currency cannot change after trading has begun.');
    if(settings.startingBalance!==input.settings.startingBalance)throw new Error('Starting balance cannot change after trading has begun; reset the account instead.');
  }
  const result={...input,settings,account:{...input.account,name:name.trim(),
    balance:input.fills.length||input.positions.length?input.account.balance:settings.startingBalance}};
  return recalculatePaperPortfolio(result);
}

export function enableTrailingPaperStop(input:PaperPortfolio,id:string,percent:number):PaperPortfolio{
  if(!Number.isFinite(percent)||percent<=0||percent>=100)throw new Error('Trailing stop must be between 0 and 100 percent.');
  const p=input.positions.find(x=>x.id===id);
  if(!p)throw new Error('Position unavailable.');
  const anchor=p.currentPrice;
  const sl=p.side==='Long'?anchor*(1-percent/100):anchor*(1+percent/100);
  return {...input,positions:input.positions.map(x=>x.id===id?
    {...x,dynamicTrailing:undefined,trailingPercent:percent,trailingAnchor:anchor,sl:x.sl===undefined?sl:
      x.side==='Long'?Math.max(x.sl,sl):Math.min(x.sl,sl)}:x)};
}

/** Stop tracking but keep the last ratcheted SL as a protective fixed stop. */
export function disableTrailingPaperStop(input:PaperPortfolio,id:string):PaperPortfolio{
  if(!input.positions.some(p=>p.id===id))throw new Error('Position unavailable.');
  return {...input,positions:input.positions.map(p=>p.id===id?
    {...p,trailingPercent:undefined,trailingAnchor:undefined}:p)};
}
