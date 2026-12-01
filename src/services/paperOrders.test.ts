import assert from 'node:assert/strict';
import type {Asset} from '../types';
import {emptyPaperPortfolio} from './paperTrading';
import {
  submitPaperOrder,cancelPaperOrder,evaluatePaperOrders,expirePaperOrders,pendingFor,withOrderReservations,
  estimatePaperQty,paperRiskSizedQty,exitPriceFromValue,exitValueFromPrice,
} from './paperOrders';
const now=1_700_000_000_000;
const asset:Asset={symbol:'BTCUSD',name:'BTC / USD',exchange:'Kraken',source:'Kraken',
  category:'crypto',marketType:'spot',price:100,change24h:0,changePercent24h:0,high24h:100,
  low24h:100,volume24h:'',currency:'USD',digits:2,quoteStatus:'live',quoteUpdatedAt:now};
const fresh=(price:number,at:number):Asset=>({...asset,price,quoteUpdatedAt:at});
const approx=(v:number,x:number)=>assert.ok(Math.abs(v-x)<1e-7,`Expected ${v} to match ${x}`);
const empty=emptyPaperPortfolio();
const limit=submitPaperOrder(empty,asset,{side:'Long',kind:'limit',qty:2,price:95,tp:110,sl:90,timeInForce:'Week'},now);
assert.equal(limit.positions.length,0);assert.equal(pendingFor(limit).length,1);
approx(limit.account.ordersMargin,190);approx(limit.account.availableFunds,9810);
const untouched=evaluatePaperOrders(limit,fresh(98,now+1000),now+1000);
assert.equal(untouched.positions.length,0);
const mismatchedType={...asset,marketType:'swap' as const,price:90,quoteUpdatedAt:now+1100};
const crossType=evaluatePaperOrders(limit,mismatchedType,now+1100);
assert.equal(crossType.positions.length,0);
assert.equal(crossType.pendingOrders?.length,1);
const filled=evaluatePaperOrders(untouched,fresh(93,now+2000),now+2000);
assert.equal(pendingFor(filled).length,0);assert.equal(filled.positions.length,1);
approx(filled.positions[0].entryPrice,93);approx(filled.account.ordersMargin,0);
const trigger=submitPaperOrder(empty,asset,{side:'Long',kind:'stop',qty:1,price:105},now);
const stopFill=evaluatePaperOrders(trigger,fresh(107,now+2000),now+2000);
assert.equal(stopFill.positions.length,1);approx(stopFill.positions[0].entryPrice,107);
const short=submitPaperOrder(empty,asset,{side:'Short',kind:'limit',qty:1,price:110},now);
assert.equal(evaluatePaperOrders(short,fresh(111,now+1000),now+1000).positions[0].side,'Short');
const cancelled=cancelPaperOrder(limit,pendingFor(limit)[0].id);
assert.equal(pendingFor(cancelled).length,0);approx(cancelled.account.ordersMargin,0);
const day=submitPaperOrder(empty,asset,{side:'Long',kind:'limit',qty:1,price:95,timeInForce:'Day'},now);
assert.equal(evaluatePaperOrders(day,fresh(100,now+86400001),now+86400001).pendingOrders?.length,0);
const expiredOffline=expirePaperOrders(day,now+86400001);
assert.equal(expiredOffline.pendingOrders?.length,0);
assert.equal(expiredOffline.account.ordersMargin,0);
assert.equal(expiredOffline.orderEvents?.some(e=>e.action==='expired'),true);
const m=submitPaperOrder(empty,asset,{side:'Short',kind:'market',qty:1},now);
assert.equal(m.positions.length,1);assert.equal(m.positions[0].side,'Short');
const marketableBuy=submitPaperOrder(empty,asset,{side:'Long',kind:'limit',qty:1,price:101},now);
assert.equal(marketableBuy.positions.length,1);
approx(marketableBuy.positions[0].entryPrice,100);
const marketableSell=submitPaperOrder(empty,asset,{side:'Short',kind:'limit',qty:1,price:99},now);
assert.equal(marketableSell.positions.length,1);
approx(marketableSell.positions[0].entryPrice,100);
assert.throws(()=>submitPaperOrder(empty,asset,{side:'Short',kind:'stop',qty:1,price:101},now),/Stop entry/);
assert.throws(()=>submitPaperOrder(empty,asset,{side:'Long',kind:'market',qty:1000},now),/Insufficient/);
const holds=submitPaperOrder(empty,asset,{side:'Long',kind:'limit',qty:99,price:95},now);
assert.throws(()=>submitPaperOrder(holds,asset,{side:'Long',kind:'market',qty:10},now),/Insufficient/);
assert.equal(pendingFor(withOrderReservations(holds)).length,1);
assert.ok(estimatePaperQty(empty,asset,99,100)>98);
const take=exitPriceFromValue(100,10,'Long','tp','percent',2.1,0.01,10000);
const stop=exitPriceFromValue(100,10,'Long','sl','percent',0.13,0.01,10000);
approx(take!,102.1);approx(stop!,99.87);
approx(exitValueFromPrice(100,10,'Long','tp','money',105,0.01,10000),50);
approx(exitPriceFromValue(100,10,'Short','sl','money',12,0.01,10000)!,101.2);
approx(exitPriceFromValue(100,10,'Long','tp','ticks',25,0.01,10000)!,100.25);
approx(exitPriceFromValue(100,10,'Long','tp','balance',1,0.01,10000)!,110);
const layered=submitPaperOrder(empty,asset,{
  side:'Long',kind:'market',qty:10,tp:110,sl:90,
  takeProfitLevels:[{price:110,sharePercent:60},{price:120,sharePercent:40}],
},now);
assert.equal(layered.positions[0].tpLevels?.length,2);
const firstPartial=evaluatePaperOrders(layered,fresh(110,now+1000),now+1000);
assert.equal(firstPartial.positions.length,1);
approx(firstPartial.positions[0].qty,4);
assert.equal(firstPartial.positions[0].tpLevels?.length,1);
approx(firstPartial.account.realizedPnL,60);
const lastPartial=evaluatePaperOrders(firstPartial,fresh(120,now+2000),now+2000);
assert.equal(lastPartial.positions.length,0);
approx(lastPartial.account.realizedPnL,140);
const protectedMulti=submitPaperOrder(empty,asset,{
  side:'Long',kind:'market',qty:10,tp:110,sl:90,
  takeProfitLevels:[{price:110,sharePercent:60},{price:120,sharePercent:40}],
},now);
const stoppedMulti=evaluatePaperOrders(protectedMulti,fresh(89,now+1000),now+1000);
assert.equal(stoppedMulti.positions.length,0);
approx(stoppedMulti.account.realizedPnL,-110);
assert.throws(()=>submitPaperOrder(empty,asset,{
  side:'Long',kind:'market',qty:1,tp:110,takeProfitLevels:[{price:110,sharePercent:110}],
},now),/allocate exactly 100/);
assert.equal(exitPriceFromValue(100,0,'Long','tp','money',10,.01,10000),undefined);
// Trailing stops must attach to both immediate and pending paper executions.
const trailingOrder=submitPaperOrder(empty,asset,{
  side:'Long',kind:'market',qty:2,trailingStopPercent:5},now);
assert.equal(trailingOrder.positions[0].trailingPercent,5);
approx(trailingOrder.positions[0].sl!,95);
const movedUp=evaluatePaperOrders(trailingOrder,fresh(110,now+1000),now+1000);
approx(movedUp.positions[0].sl!,104.5);
const protectedLong=evaluatePaperOrders(movedUp,fresh(104,now+2000),now+2000);
assert.equal(protectedLong.positions.length,0);
const trailingShortOrder=submitPaperOrder(empty,asset,{
  side:'Short',kind:'market',qty:2,trailingStopPercent:5},now);
approx(trailingShortOrder.positions[0].sl!,105);
const movedDown=evaluatePaperOrders(trailingShortOrder,fresh(80,now+1000),now+1000);
approx(movedDown.positions[0].sl!,84);
const protectedShort=evaluatePaperOrders(movedDown,fresh(85,now+2000),now+2000);
assert.equal(protectedShort.positions.length,0);
const deferredTrailing=submitPaperOrder(empty,asset,{
  side:'Long',kind:'limit',qty:2,price:95,trailingStopPercent:2,timeInForce:'GTC'},now);
assert.equal(deferredTrailing.pendingOrders?.[0].trailingStopPercent,2);
const triggeredTrailing=evaluatePaperOrders(deferredTrailing,fresh(93,now+1000),now+1000);
assert.equal(triggeredTrailing.positions.length,1);
approx(triggeredTrailing.positions[0].sl!,93*(1-.02));
assert.equal(triggeredTrailing.positions[0].trailingAnchor,93);
const bracketAndTrail=submitPaperOrder(empty,asset,{
  side:'Long',kind:'market',qty:2,sl:98,trailingStopPercent:5},now);
approx(bracketAndTrail.positions[0].sl!,98); // fixed SL is tighter initially
const bracketNext=evaluatePaperOrders(bracketAndTrail,fresh(110,now+1000),now+1000);
approx(bracketNext.positions[0].sl!,104.5);
assert.throws(()=>submitPaperOrder(empty,asset,{
  side:'Long',kind:'market',qty:1,trailingStopPercent:0},now),/Trailing stop/);
assert.throws(()=>submitPaperOrder(empty,asset,{
  side:'Long',kind:'market',qty:1,trailingStopPercent:100},now),/Trailing stop/);
console.log('Paper order tests passed: market/limit/stop, margin reservations, fills, expiry, cancellation, both sides and exit conversions.');

const stopLimit=submitPaperOrder(empty,asset,{
  side:'Long',kind:'stop-limit',qty:2,price:105,limitPrice:104,timeInForce:'GTC'
},now);
approx(stopLimit.account.ordersMargin,208);
const untriggered=evaluatePaperOrders(stopLimit,fresh(103,now+1000),now+1000);
assert.equal(untriggered.pendingOrders?.[0].status,'pending');
const activated=evaluatePaperOrders(untriggered,fresh(108,now+2000),now+2000);
assert.equal(activated.positions.length,0);
assert.equal(activated.pendingOrders?.[0].status,'triggered');
const activatedStillWaiting=evaluatePaperOrders(activated,fresh(106,now+3000),now+3000);
assert.equal(activatedStillWaiting.positions.length,0);
const stopLimitFilled=evaluatePaperOrders(activatedStillWaiting,fresh(103,now+4000),now+4000);
assert.equal(stopLimitFilled.positions.length,1);
approx(stopLimitFilled.positions[0].entryPrice,103);
assert.equal(stopLimitFilled.pendingOrders?.length,0);
assert.throws(()=>submitPaperOrder(empty,asset,{
  side:'Long',kind:'stop-limit',qty:2,price:105,limitPrice:0
},now),/stop-limit execution price/);
assert.throws(()=>submitPaperOrder(empty,asset,{
  side:'Long',kind:'stop-limit',qty:2,price:99,limitPrice:98
},now),/Stop entry/);
approx(paperRiskSizedQty(100,95,250),50);
approx(paperRiskSizedQty(100,105,250),50);
assert.equal(paperRiskSizedQty(100,100,250),0);
assert.equal(paperRiskSizedQty(100,95,-10),0);
console.log('TradingView-style stop-limit trigger/resting execution and cash-risk sizing passed.');

const auditPending=submitPaperOrder(empty,asset,{side:'Long',kind:'limit',qty:1,price:95},now);
assert.equal(auditPending.orderEvents?.[0].action,'submitted');
const auditCanceled=cancelPaperOrder(auditPending,auditPending.pendingOrders![0].id);
assert.equal(auditCanceled.orderEvents?.[0].action,'canceled');
assert.equal(auditCanceled.pendingOrders?.length,0);
const auditFilled=evaluatePaperOrders(auditPending,fresh(94,now+1000),now+1000);
assert.equal(auditFilled.orderEvents?.[0].action,'filled');
assert.equal(auditFilled.orderEvents?.some(e=>e.action==='canceled'),false);
const auditExpired=evaluatePaperOrders(
  submitPaperOrder(empty,asset,{side:'Short',kind:'limit',qty:1,price:110,timeInForce:'Day'},now),
  fresh(100,now+86_400_001),now+86_400_001);
assert.equal(auditExpired.orderEvents?.[0].action,'expired');
assert.equal(auditExpired.pendingOrders?.length,0);
assert.equal(activated.orderEvents?.[0].action,'activated');
console.log('Order lifecycle audit passed: submit, stop activation, fills, cancellation and expiry.');

/** Bid/ask fills and marks, independent of the last trade; stale depth must not authorize a fill. */
const bookQuote:Asset={...asset,executionBook:{bid:99,ask:101,at:now}};
const bookLong=submitPaperOrder(empty,bookQuote,{side:'Long',kind:'market',qty:2},now);
approx(bookLong.positions[0].entryPrice,101);
approx(bookLong.positions[0].currentPrice,99);
approx(bookLong.account.unrealizedPnL,-4);
const bookShort=submitPaperOrder(empty,bookQuote,{side:'Short',kind:'market',qty:2},now);
approx(bookShort.positions[0].entryPrice,99);
approx(bookShort.account.unrealizedPnL,-4);
const bookPending=submitPaperOrder(empty,bookQuote,{side:'Long',kind:'limit',qty:1,price:100},now);
assert.equal(bookPending.positions.length,0);
const freshWide={...fresh(99,now+1000),executionBook:{bid:98,ask:102,at:now+1000}};
assert.equal(evaluatePaperOrders(bookPending,freshWide,now+1000).positions.length,0);
const freshNarrow={...fresh(100,now+2000),executionBook:{bid:99,ask:100,at:now+2000}};
approx(evaluatePaperOrders(bookPending,freshNarrow,now+2000).positions[0].entryPrice,100);
const staleBook={...fresh(100,now+6000),executionBook:bookQuote.executionBook};
approx(submitPaperOrder(empty,staleBook,{side:'Long',kind:'market',qty:1},now+6000).positions[0].entryPrice,100);
const bracket=submitPaperOrder(empty,bookQuote,{side:'Long',kind:'market',qty:1,tp:105,sl:95},now);
const hit={...fresh(100,now+1000),executionBook:{bid:94,ask:101,at:now+1000}};
const stopped=evaluatePaperOrders(bracket,hit,now+1000);
assert.equal(stopped.positions.length,0);approx(stopped.fills[0].price,94);
console.log('Observed bid/ask execution, side-specific marks, limit protection, stale depth fallback and protective stops passed.');
