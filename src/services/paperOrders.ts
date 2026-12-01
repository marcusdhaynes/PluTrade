import {attachDynamicTrailing,validDynamicTrail,type DynamicTrailingSettings} from './dynamicTrailing';
import type {Asset} from '../types';
import {matchesExactMarket} from './marketIdentity';
import {
  type PaperPortfolio,accountLeverage,isFreshPaperQuote,paperCommission,
  placePaperPosition,markPaperPositions,recalculatePaperPortfolio,enableTrailingPaperStop,paperExecutionPrice,paperQuotePrice,paperMarkPrice,
} from './paperTrading';

export type PaperOrderSide='Long'|'Short';
export type PaperOrderKind='market'|'limit'|'stop'|'stop-limit';
export type PaperTimeInForce='GTC'|'Day'|'Week';
export interface PaperEntryOrder {
  id:string;
  symbol:string;exchange:string;
  side:PaperOrderSide;kind:'limit'|'stop'|'stop-limit';
  qty:number;price:number;limitPrice?:number;currency:string;
  assetCategory:Asset['category'];marketType:Asset['marketType'];
  chainId?:string;pairAddress?:string;
  leverage:number;tp?:number;sl?:number;
  trailingStopPercent?:number;
  dynamicTrailing?:DynamicTrailingSettings;
  takeProfitLevels?:PaperPartialTarget[];
  createdAt:number;expiresAt?:number;
  status:'pending'|'triggered';
}
export interface PaperOrderEvent {
  id:string; orderId:string; symbol:string;exchange:string;
  side:PaperOrderSide;kind:PaperOrderKind;qty:number;price:number;
  at:number;action:'submitted'|'activated'|'filled'|'canceled'|'expired'|'amended';
}
export interface PaperPartialTarget {price:number;sharePercent:number}
export interface PaperOrderRequest {
  side:PaperOrderSide;kind:PaperOrderKind;qty:number;
  price?:number;limitPrice?:number;tp?:number;sl?:number;timeInForce?:PaperTimeInForce;
  trailingStopPercent?:number;
  dynamicTrailing?:DynamicTrailingSettings;
  takeProfitLevels?:PaperPartialTarget[];
}
const finitePositive=(n:number)=>Number.isFinite(n)&&n>0;
const recordEvent=(p:PaperPortfolio,order:Pick<PaperEntryOrder,'id'|'symbol'|'exchange'|'side'|'qty'|'price'> & {kind:PaperOrderKind},
  action:PaperOrderEvent['action'],at=Date.now(),price=order.price):PaperPortfolio=>({
    ...p,orderEvents:[{
      id:order.id+'-'+action+'-'+at,orderId:order.id,symbol:order.symbol,exchange:order.exchange,
      side:order.side,kind:order.kind,qty:order.qty,price,action,at,
    },...(p.orderEvents||[])].slice(0,2000),
  });
export const pendingFor=(p:PaperPortfolio):PaperEntryOrder[]=>p.pendingOrders||[];
export function pendingReserve(p:PaperPortfolio,order:PaperEntryOrder):number{
  const pseudo:Asset={symbol:order.symbol,name:order.symbol,exchange:order.exchange,
    category:order.assetCategory,marketType:order.marketType,
    price:order.kind==='stop-limit'?(order.limitPrice||order.price):order.price,change24h:0,changePercent24h:0,high24h:0,low24h:0,
    volume24h:'',digits:6,currency:order.currency};
  const executionPrice=order.kind==='stop-limit'?(order.limitPrice||order.price):order.price;
  return order.qty*executionPrice/order.leverage+paperCommission(p.settings,pseudo,order.qty,executionPrice);
}
export function withOrderReservations(p:PaperPortfolio):PaperPortfolio{
  const base=recalculatePaperPortfolio(p);
  const reserve=pendingFor(base).reduce((sum,order)=>sum+pendingReserve(base,order),0);
  return {...base,account:{...base.account,ordersMargin:reserve,
    availableFunds:Math.max(0,base.account.availableFunds-reserve)}};
}
export function withOrderValidation(p:PaperPortfolio,a:Asset,request:PaperOrderRequest,now=Date.now()){
  if(!isFreshPaperQuote(a,now))throw new Error('Waiting for a verified live price for this exact exchange.');
  if(a.currency!==p.settings.currency)throw new Error('Paper account currency must match the market quote currency. Conversion is not estimated.');
  if(!finitePositive(request.qty))throw new Error('Order size must be greater than zero.');
  const leverage=accountLeverage(p.settings,a);
  if(request.kind!=='market'&&!finitePositive(request.price??NaN))throw new Error('Enter a valid limit/stop trigger price.');
  const price=request.kind==='market'?paperQuotePrice(p.settings,a,request.side,'entry',now):request.price!;
  if((request.kind==='stop'||request.kind==='stop-limit') &&
     (request.side==='Long'?price<=paperMarkPrice(a,'Short',now):price>=paperMarkPrice(a,'Long',now)))
    throw new Error('Stop entry must be above current price to buy or below to sell.');
  if(request.kind==='stop-limit'&&!finitePositive(request.limitPrice??NaN))
    throw new Error('Enter a positive stop-limit execution price.');
  const entryPrice=request.kind==='stop-limit'?request.limitPrice!:price;
  if(request.tp!==undefined&&(!finitePositive(request.tp)||(request.side==='Long'?request.tp<=entryPrice:request.tp>=entryPrice)))
    throw new Error('Take-profit price must be on the profitable side of entry.');
  if(request.sl!==undefined&&(!finitePositive(request.sl)||(request.side==='Long'?request.sl>=entryPrice:request.sl<=entryPrice)))
    throw new Error('Stop-loss price must be on the protective side of entry.');
  if(request.dynamicTrailing!==undefined && !validDynamicTrail(request.dynamicTrailing))
    throw new Error('Invalid dynamic ATR trail settings.');
  if(request.dynamicTrailing!==undefined&&request.trailingStopPercent!==undefined)
    throw new Error('Choose one trailing method: ATR or fixed percent.');
  if(request.trailingStopPercent!==undefined &&
    (!Number.isFinite(request.trailingStopPercent) ||
     request.trailingStopPercent<=0 || request.trailingStopPercent>=100))
    throw new Error('Trailing stop must be greater than 0% and less than 100%.');
  if(request.takeProfitLevels?.length){
    const sum=request.takeProfitLevels.reduce((n,v)=>n+v.sharePercent,0);
    if(Math.abs(sum-100)>0.001)throw new Error('Take-profit levels must allocate exactly 100% of the position.');
    for(const target of request.takeProfitLevels){
      if(!finitePositive(target.sharePercent)||!finitePositive(target.price)||
        (request.side==='Long'?target.price<=entryPrice:target.price>=entryPrice))
        throw new Error('Every take-profit level needs a positive size and profitable target price.');
    }
  }
  const cash=withOrderReservations(p).account.availableFunds;
  const required=request.qty*entryPrice/leverage+paperCommission(p.settings,a,request.qty,entryPrice);
  if(required>cash+1e-8)throw new Error('Insufficient free margin after accounting for pending orders and commissions.');
  return {leverage,price};
}
function applyDynamicTrail(p:PaperPortfolio,settings:DynamicTrailingSettings|undefined):PaperPortfolio{
  if(settings===undefined||!p.positions.length)return p;
  return attachDynamicTrailing(p,p.positions[0].id,settings);
}
function applyTrailingStop(p:PaperPortfolio,percent:number|undefined):PaperPortfolio {
  if(percent===undefined || !p.positions.length) return p;
  return enableTrailingPaperStop(p,p.positions[0].id,percent);
}
function applyPartialTargets(p:PaperPortfolio,levels:PaperPartialTarget[]|undefined):PaperPortfolio{
  if(!levels?.length||!p.positions.length)return p;
  const newest=p.positions[0];
  return {...p,positions:p.positions.map(pos=>pos.id===newest.id?
    {...pos,tp:undefined,tpLevels:levels.map((level,i)=>({
      id:newest.id+'-tp-'+i,price:level.price,quantity:newest.qty*level.sharePercent/100,
    }))}:pos)};
}
export function submitPaperOrder(p:PaperPortfolio,a:Asset,request:PaperOrderRequest,now=Date.now()):PaperPortfolio{
  const {leverage,price}=withOrderValidation(p,a,request,now);
  const modeled=paperQuotePrice(p.settings,a,request.side,'entry',now);
  const marketableLimit=request.kind==='limit' &&
    (request.side==='Long'?price>=modeled:price<=modeled);
  if(request.kind==='market'||marketableLimit){
    // A marketable limit fills immediately at the observed quote, never at a
    // worse price than the limit. All fills remain explicitly simulated.
    const filled=placePaperPosition(p,a,request.side,request.qty,leverage,request.tp,request.sl,now,request.kind);
    const final=withOrderReservations(applyDynamicTrail(applyTrailingStop(
      applyPartialTargets(filled,request.takeProfitLevels),request.trailingStopPercent),request.dynamicTrailing));
    return recordEvent(final,{id:filled.positions[0].id,symbol:a.symbol,exchange:a.source||a.exchange,
      side:request.side,kind:request.kind,qty:request.qty,price:filled.positions[0].entryPrice},
      'filled',now,filled.positions[0].entryPrice);
  }
  const ttl=request.timeInForce==='Day'?86400000:request.timeInForce==='Week'?604800000:undefined;
  const order:PaperEntryOrder={
    id:'pending-'+now+'-'+Math.random().toString(36).slice(2,9),
    symbol:a.symbol,exchange:a.source||a.exchange,side:request.side,kind:request.kind as PaperEntryOrder['kind'],
    qty:request.qty,price,limitPrice:request.limitPrice,currency:a.currency,assetCategory:a.category,marketType:a.marketType,
    chainId:a.chainId,pairAddress:a.pairAddress,
    leverage,tp:request.tp,sl:request.sl,
    trailingStopPercent:request.trailingStopPercent,
    dynamicTrailing:request.dynamicTrailing,
    takeProfitLevels:request.takeProfitLevels,createdAt:now,
    expiresAt:ttl?now+ttl:undefined,status:'pending',
  };
  return recordEvent(withOrderReservations({...p,pendingOrders:[...pendingFor(p),order]}),order,'submitted',now);
}
export interface PaperAmendRequest{qty:number;price:number;limitPrice?:number}
/** Amend a resting simulated entry without changing its original venue identity
 * or silently submitting a marketable order. The account's other reservations
 * remain intact and are checked again against the new instruction. */
export function amendPendingPaperOrder(
  input:PaperPortfolio,asset:Asset,id:string,change:PaperAmendRequest,at=Date.now()
):PaperPortfolio{
  const existing=pendingFor(input).find(o=>o.id===id);
  if(!existing)throw new Error('Pending order unavailable.');
  if(existing.expiresAt!==undefined&&existing.expiresAt<=at)
    throw new Error('Order has expired and cannot be amended.');
  if(existing.status!=='pending')
    throw new Error('Triggered stop-limit orders must be canceled and replaced after review.');
  if(!matchesExactMarket(existing,asset))
    throw new Error('Select the original exchange and market to edit this order.');
  const replacement:PaperOrderRequest={
    side:existing.side,kind:existing.kind,qty:change.qty,price:change.price,
    limitPrice:existing.kind==='stop-limit'?change.limitPrice:undefined,
    tp:existing.tp,sl:existing.sl,timeInForce:'GTC',
    trailingStopPercent:existing.trailingStopPercent,
    takeProfitLevels:existing.takeProfitLevels,
    dynamicTrailing:existing.dynamicTrailing,
  };
  // Reject implicit immediately-executable limit replacements. A new marketable
  // entry must use the reviewed order ticket, not a side-effect of the edit form.
  if(existing.kind==='limit'){
    const executable=paperQuotePrice(input.settings,asset,existing.side,'entry',now);
    if(existing.side==='Long'?change.price>=executable:change.price<=executable)
      throw new Error('Marketable replacement: cancel and submit through the reviewed order ticket.');
  }
  const freed=withOrderReservations({...input,pendingOrders:pendingFor(input).filter(o=>o.id!==id)});
  withOrderValidation(freed,asset,replacement,at);
  const amended:PaperEntryOrder={...existing,qty:change.qty,price:change.price,
    limitPrice:existing.kind==='stop-limit'?change.limitPrice:undefined};
  const next=withOrderReservations({...input,pendingOrders:pendingFor(input).map(o=>o.id===id?amended:o)});
  return recordEvent(next,amended,'amended',at,amended.price);
}

export function cancelPaperOrder(p:PaperPortfolio,id:string):PaperPortfolio{
  const order=pendingFor(p).find(o=>o.id===id);
  if(!order)return p;
  return recordEvent(withOrderReservations({...p,pendingOrders:pendingFor(p).filter(o=>o.id!==id)}),order,'canceled');
}
/** Expire orders and release margin even when no new market quote arrives. */
export function expirePaperOrders(p:PaperPortfolio,at=Date.now()):PaperPortfolio {
  const old=pendingFor(p);
  const expired=old.filter(o=>o.expiresAt!==undefined&&o.expiresAt<=at);
  if(!expired.length)return p;
  let next=withOrderReservations({...p,pendingOrders:old.filter(o=>!expired.includes(o))});
  for(const order of expired)next=recordEvent(next,order,'expired',at);
  return next;
}
export function evaluatePaperOrders(p:PaperPortfolio,a:Asset,at=Date.now()):PaperPortfolio{
  let next=expirePaperOrders(p,at);
  const notExpired=pendingFor(next);
  if(!isFreshPaperQuote(a,at))return next;
  if(!notExpired.length)return markPaperPositions(next,a,at);
  const venue=a.source||a.exchange;
  for(const order of [...notExpired]){
    if(!matchesExactMarket(order,a))continue;
    const triggerReference=paperMarkPrice(a,order.side==='Long'?'Short':'Long',at);
    const triggerReached=order.side==='Long'?triggerReference>=order.price:triggerReference<=order.price;
    const triggered=order.kind==='stop-limit' && (order.status==='triggered'||triggerReached);
    if(order.kind==='stop-limit' && triggered && order.status!=='triggered'){
      // Once activated, a stop-limit becomes a resting limit order. It must
      // NEVER fill merely because the stop traded through the trigger.
      next=recordEvent({...next,pendingOrders:pendingFor(next).map(o=>o.id===order.id?{...o,status:'triggered'}:o)},order,'activated',at);
    }
    const limit=order.kind==='stop-limit'?order.limitPrice!:order.price;
    const executionCandidate=paperQuotePrice(next.settings,a,order.side,'entry',at);
    const limitReached=order.side==='Long'?executionCandidate<=limit:executionCandidate>=limit;
    const hit=order.kind==='limit'?limitReached:
      order.kind==='stop'?triggerReached:(triggered&&limitReached);
    if(!hit)continue;
    // Limits may fill at the observed price or better; stops fill at the
    // observed trigger tick (slippage is possible, never promise the stop).
    const fillPrice=a.price; // Observed reference; placePaperPosition applies the cost model.
    // A successful execution is a fill, not a cancellation.
    const without=withOrderReservations({...next,pendingOrders:pendingFor(next).filter(o=>o.id!==order.id)});
    try{
      const synthetic={...a,price:fillPrice,quoteUpdatedAt:at,quoteStatus:'live' as const};
      // Attached exits must be valid against the actual executable fill.
      next=withOrderReservations(applyDynamicTrail(applyTrailingStop(
        applyPartialTargets(placePaperPosition(without,synthetic,order.side,
          order.qty,order.leverage,order.tp,order.sl,at,order.kind),order.takeProfitLevels),
        order.trailingStopPercent),order.dynamicTrailing));
      next=recordEvent(next,order,'filled',at,next.positions[0].entryPrice);
    }catch{
      // Keep the pending instruction intact if the wallet cannot support
      // execution at the observed price or the bracket becomes invalid.
      next=next;
    }
  }
  return withOrderReservations(markPaperPositions(next,a,at));
}
export function estimatePaperQty(p:PaperPortfolio,a:Asset,percent:number,price:number,basis:'available'|'balance'='available'):number{
  if(!finitePositive(price))return 0;
  const state=withOrderReservations(p);
  const free=basis==='balance'?state.account.balance:state.account.availableFunds;
  const fraction=Math.max(0,Math.min(100,percent))/100;
  const leverage=accountLeverage(p.settings,a);
  let qty=free*fraction*leverage/price;
  // Reduce size to account for any fixed/percent per-fill commission.
  for(let i=0;i<5;i++){
    const fee=paperCommission(p.settings,a,qty,price);
    qty=Math.max(0,(free*fraction-fee)*leverage/price);
  }
  return Number(qty.toPrecision(11));
}
/** Dollar-risk sizing uses the protective stop distance, independent of leverage.
 * Leverage changes required margin, not the dollar P&L per unit. */
export function paperRiskSizedQty(entry:number,stop:number,riskCurrency:number):number{
  const distance=Math.abs(entry-stop);
  if(!finitePositive(entry)||!finitePositive(stop)||!finitePositive(riskCurrency)||
     !Number.isFinite(distance)||distance<1e-12)return 0;
  return Number((riskCurrency/distance).toPrecision(11));
}
export type PaperExitMode='price'|'ticks'|'percent'|'money'|'balance';
export function exitPriceFromValue(entry:number,qty:number,side:PaperOrderSide,
  exit:'tp'|'sl',mode:PaperExitMode,value:number,tick:number,balance:number):number|undefined{
  if(!finitePositive(entry)||!finitePositive(value))return;
  if(mode==='price')return value;
  const delta=mode==='ticks'?tick*value:
    mode==='percent'?entry*value/100:
    mode==='money'?value/qty:
    balance*value/100/qty;
  if(!Number.isFinite(delta)||delta<=0)return;
  const direction=(side==='Long'?1:-1)*(exit==='tp'?1:-1);
  const price=entry+direction*delta;
  return price>0&&Number.isFinite(price)?price:undefined;
}
export function exitValueFromPrice(entry:number,qty:number,side:PaperOrderSide,
  exit:'tp'|'sl',mode:PaperExitMode,target:number,tick:number,balance:number):number{
  if(mode==='price')return target;
  const delta=Math.abs(target-entry);
  return mode==='ticks'?delta/tick:
    mode==='percent'?delta/entry*100:
    mode==='money'?delta*qty:
    balance?delta*qty/balance*100:0;
}
