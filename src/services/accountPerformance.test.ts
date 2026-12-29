import assert from 'node:assert/strict';
import {accountPerformance,formatAccountMoney} from './accountPerformance';
import {emptyPaperPortfolio, normalizePaperSettings, placePaperPosition, closePaperPosition, markPaperPositions} from './paperTrading';
import type {Asset} from '../types';

const now=1700000000000;
const settings=normalizePaperSettings({startingBalance:1000, commission:{enabled:true,mode:'fixed',amount:5}});
const asset:Asset={symbol:'FIXTUREUSD',name:'Fixture only',exchange:'Fixture',source:'Fixture',category:'crypto',
  marketType:'spot',price:100,change24h:0,changePercent24h:0,high24h:100,low24h:100,
  volume24h:'0',digits:2,currency:'USD',quoteStatus:'live',quoteUpdatedAt:now};
const initial=emptyPaperPortfolio(settings);
assert.deepEqual(accountPerformance(initial),{currency:'USD',balance:1000,pnl:0,pnlPercent:0,fees:0,feesPercent:0});
const opened=placePaperPosition(initial,asset,'Long',2,1,undefined,undefined,now);
assert.deepEqual(accountPerformance(opened),{currency:'USD',balance:995,pnl:-5,pnlPercent:-.5,fees:5,feesPercent:.5});
const marked=markPaperPositions(opened,{...asset,price:120,quoteUpdatedAt:now+1000},now+1000);
assert.deepEqual(accountPerformance(marked),{currency:'USD',balance:995,pnl:35,pnlPercent:3.5000000000000004,fees:5,feesPercent:.5});
const closed=closePaperPosition(marked,marked.positions[0].id,120,undefined,now+1000);
assert.deepEqual(accountPerformance(closed),{currency:'USD',balance:1030,pnl:30,pnlPercent:3,fees:10,feesPercent:1});
const zero=accountPerformance(emptyPaperPortfolio(normalizePaperSettings({currency:'USDT',startingBalance:0})));
assert.deepEqual(zero,{currency:'USDT',balance:0,pnl:0,pnlPercent:null,fees:0,feesPercent:null});
assert.equal(accountPerformance({...closed,settings:{...settings,startingBalance:NaN}}).pnlPercent,null);
assert.equal(accountPerformance({...closed,fills:[{...closed.fills[0],fee:NaN}]}).feesPercent,null);
assert.equal(accountPerformance({...closed,account:{...closed.account,balance:Infinity,unrealizedPnL:NaN}}).pnl,null);
assert.equal(initial.account.balance,1000);
assert.equal(formatAccountMoney(475,'USDT'),'475.00 USDT');
assert.equal(formatAccountMoney(-10,'USDC'),'-10.00 USDC');
assert.equal(formatAccountMoney(.12345678,'BTC'),'0.12345678 BTC');
assert.equal(formatAccountMoney(-35,'USD',true),'-$35.00');
console.log('Account performance balances, net P/L and fees percentages verified.');