import assert from 'node:assert/strict';
import type {Asset,Drawing} from '../types';
import {drawingPriceAt,drawingConditionMet,drawingLines,isDrawingExecutable} from './drawingConditions';
import {buildDrawingPresetOrder} from './drawingPreset';
import {ruleCanActivate} from './conditionalSafety';
import {ruleConditionsMet} from './conditionalEvaluation';
import {emptyPaperPortfolio} from './paperTrading';
const approx=(actual:number|undefined,expected:number)=>assert.ok(actual!==undefined&&Math.abs(actual-expected)<1e-9,`${actual} != ${expected}`);
const mk=(type:Drawing['type'],points:{time:number;price:number}[],extra:Partial<Drawing>={}):Drawing=>
  ({id:`d-${type}`,type,color:'#fff',lineWidth:1,points,...extra} as Drawing);
const line={id:'1',type:'trendline',color:'#fff',lineWidth:1,points:[{time:100,price:10},{time:200,price:20}]} as Drawing;
assert.equal(drawingPriceAt(line,150,'greater_than'),15);
assert.equal(drawingPriceAt(line,250,'greater_than'),undefined);
assert.equal(drawingConditionMet(line,'crosses_above',16,13,150,140),true);
assert.equal(drawingConditionMet(line,'crosses_above',16,15,150,140),false);
assert.equal(drawingConditionMet(line,'crosses_above',21,13,250,140),false);
const box={...line,type:'rectangle' as const};
assert.equal(drawingConditionMet(box,'touches',15,undefined,150,undefined),true);
assert.equal(drawingConditionMet(box,'touches',25,undefined,150,undefined),false);
// Fibonacci is now executable; its default line is fib_0.618: 10 + 10*0.618 = 16.18.
const fibOld=mk('fibonacci',[{time:100,price:10},{time:200,price:20}]);
approx(drawingPriceAt(fibOld,150,'crosses_above'),16.18);
assert.equal(drawingConditionMet(fibOld,'crosses_above',16,13,150,140),false);
assert.equal(drawingConditionMet(fibOld,'crosses_above',17,15,150,140),true);
// Non-executable types stay non-executable.
for(const t of ['bendline','text','vertical','measure','cursor','crosshair'] as const){
  const d=mk(t,[{time:100,price:10},{time:200,price:20}]);
  assert.equal(isDrawingExecutable(d),false,t);
  assert.equal(drawingPriceAt(d,150,'greater_than'),undefined,t);
  assert.equal(drawingConditionMet(d,'crosses_above',16,13,150,140),false,t);
  assert.deepEqual(drawingLines(d),[],t);
}

// trend_angle: infinite line through its 2 points, all times.
const angle=mk('trend_angle',[{time:100,price:10},{time:200,price:20}]);
assert.equal(isDrawingExecutable(angle),true);
approx(drawingPriceAt(angle,150,'greater_than'),15);
approx(drawingPriceAt(angle,300,'greater_than'),30);
approx(drawingPriceAt(angle,50,'greater_than'),5);

// parallel_channel: main p0-p1, parallel offset by 3rd point (100,14), median half offset.
const channel=mk('parallel_channel',[{time:100,price:10},{time:200,price:20},{time:100,price:14}]);
assert.deepEqual(drawingLines(channel).map(l=>l.id),['main','parallel','median']);
approx(drawingPriceAt(channel,150,'greater_than'),15); // default main
approx(drawingPriceAt(channel,150,'greater_than','main'),15);
approx(drawingPriceAt(channel,150,'greater_than','parallel'),19);
approx(drawingPriceAt(channel,150,'greater_than','median'),17);
assert.equal(drawingPriceAt(channel,150,'greater_than','bogus'),undefined);
// channelPoint (instead of a 3rd point) supplies the same offset.
const channelCp=mk('parallel_channel',[{time:100,price:10},{time:200,price:20}],{channelPoint:{time:100,price:14}});
approx(drawingPriceAt(channelCp,150,'greater_than','parallel'),19);
// Crosses on the median line: median is 16 @140, 17 @150.
assert.equal(drawingConditionMet(channel,'crosses_above',18,15,150,140,'median'),true);
assert.equal(drawingConditionMet(channel,'crosses_above',18,17,150,140,'median'),false);
assert.equal(drawingConditionMet(channel,'crosses_below',16,18,150,140,'median'),true);
assert.equal(drawingConditionMet(channel,'crosses_below',18,18,150,140,'median'),false);
assert.equal(drawingConditionMet(channel,'crosses_either',18,15,150,140,'median'),true);
assert.equal(drawingConditionMet(channel,'crosses_either',16,18,150,140,'median'),true);
assert.equal(drawingConditionMet(channel,'crosses_either',18,18,150,140,'median'),false);

// disjoint_channel: main p0-p1, second p0-points[2]; needs 3 points.
const disjoint=mk('disjoint_channel',[{time:100,price:10},{time:200,price:20},{time:300,price:40}]);
assert.deepEqual(drawingLines(disjoint).map(l=>l.id),['main','second']);
approx(drawingPriceAt(disjoint,200,'greater_than'),20);
approx(drawingPriceAt(disjoint,200,'greater_than','second'),25);
assert.equal(isDrawingExecutable(mk('disjoint_channel',[{time:100,price:10},{time:200,price:20}])),false);

// flat_top_bottom: flat at points[2].price (default), slope p0-p1.
const flatTop=mk('flat_top_bottom',[{time:100,price:10},{time:200,price:20},{time:150,price:25}]);
assert.deepEqual(drawingLines(flatTop).map(l=>l.id),['flat','slope']);
approx(drawingPriceAt(flatTop,150,'greater_than'),25);
approx(drawingPriceAt(flatTop,999,'greater_than','flat'),25);
approx(drawingPriceAt(flatTop,150,'greater_than','slope'),15);
// Fallback flat with only 2 points = max(p0,p1 price).
approx(drawingPriceAt(mk('flat_top_bottom',[{time:100,price:10},{time:200,price:20}]),150,'greater_than','flat'),20);

// Pitchforks: A(100,10) B(200,30) C(300,10); mid(B,C)=(250,20).
const forkPts=[{time:100,price:10},{time:200,price:30},{time:300,price:10}];
const fork=mk('pitchfork',forkPts);
assert.deepEqual(drawingLines(fork).map(l=>l.id),['median','parallel_b','parallel_c']);
approx(drawingPriceAt(fork,250,'greater_than'),20); // default median passes through mid
approx(drawingPriceAt(fork,400,'greater_than','median'),30);
approx(drawingPriceAt(fork,350,'greater_than','parallel_b'),40);
approx(drawingPriceAt(fork,350,'greater_than','parallel_c'),10+50*(10/150));
// Schiff origin (100,15) flattens the median: differs from the standard fork.
const schiff=mk('schiff_pitchfork',forkPts);
approx(drawingPriceAt(schiff,400,'greater_than','median'),25);
assert.notEqual(drawingPriceAt(schiff,400,'greater_than','median'),drawingPriceAt(fork,400,'greater_than','median'));
// Modified Schiff origin is the A-mid midpoint, which is collinear: same infinite median line.
const modSchiff=mk('modified_schiff_pitchfork',forkPts);
approx(drawingPriceAt(modSchiff,400,'greater_than','median'),30);
approx(drawingPriceAt(modSchiff,100,'greater_than','median'),10);
// Inside pitchfork: origin is mid; the infinite median line is the A-mid line.
const inside=mk('inside_pitchfork',forkPts);
approx(drawingPriceAt(inside,400,'greater_than','median'),30);
approx(drawingPriceAt(inside,250,'greater_than','parallel_b'),30+(250-200)*(10/150));
assert.equal(isDrawingExecutable(mk('pitchfork',forkPts.slice(0,2))),false);
// Crosses on the pitchfork median: median is ~12.667 @140, ~13.333 @150.
assert.equal(drawingConditionMet(fork,'crosses_above',14,12,150,140,'median'),true);
assert.equal(drawingConditionMet(fork,'crosses_above',14,13,150,140,'median'),false);
assert.equal(drawingConditionMet(fork,'crosses_below',13,14,150,140,'median'),true);
assert.equal(drawingConditionMet(fork,'crosses_either',14,12,150,140),true); // default median
assert.equal(drawingConditionMet(fork,'crosses_either',13,14,150,140),true);

// Fibonacci: levels from p0 to p1, valid from min(p0,p1 time).
const fib=mk('fibonacci',[{time:100,price:10},{time:200,price:30}]);
assert.deepEqual(drawingLines(fib).map(l=>l.id),
  ['fib_0','fib_0.236','fib_0.382','fib_0.5','fib_0.618','fib_0.786','fib_1']);
assert.equal(drawingLines(fib)[4].label,'Fib 0.618');
approx(drawingPriceAt(fib,150,'greater_than'),22.36); // default fib_0.618
approx(drawingPriceAt(fib,150,'greater_than','fib_0.5'),20);
approx(drawingPriceAt(fib,150,'greater_than','fib_0'),10);
approx(drawingPriceAt(fib,150,'greater_than','fib_1'),30);
assert.equal(drawingPriceAt(fib,50,'greater_than'),undefined);
assert.equal(drawingConditionMet(fib,'crosses_above',23,20,150,140),true);
assert.equal(drawingConditionMet(fib,'crosses_above',23,23,150,140),false);
assert.equal(drawingConditionMet(fib,'crosses_below',22,25,150,140),true);
assert.equal(drawingConditionMet(fib,'crosses_either',21,19,150,140,'fib_0.5'),true);
assert.equal(drawingConditionMet(fib,'crosses_either',19,19,150,140,'fib_0.5'),false);

// regression_trend: anchors are the regression endpoints; upper/lower = median +/- channelOffset.
const reg=mk('regression_trend',[{time:100,price:10},{time:200,price:20}],{channelOffset:3});
assert.deepEqual(drawingLines(reg).map(l=>l.id),['median','upper','lower']);
approx(drawingPriceAt(reg,150,'greater_than'),15);
approx(drawingPriceAt(reg,150,'greater_than','upper'),18);
approx(drawingPriceAt(reg,150,'greater_than','lower'),12);
approx(drawingPriceAt(reg,300,'greater_than','median'),30);
const regNoOffset=mk('regression_trend',[{time:100,price:10},{time:200,price:20}]);
assert.deepEqual(drawingLines(regNoOffset).map(l=>l.id),['median']);
assert.equal(drawingPriceAt(regNoOffset,150,'greater_than','upper'),undefined);
assert.equal(drawingConditionMet(reg,'crosses_above',19,16,150,140,'upper'),true);
assert.equal(drawingConditionMet(reg,'crosses_below',11,13,150,140,'lower'),true);

// buildDrawingPresetOrder
const now=1_700_000_000_000;
const presetDrawing=mk('trendline',[{time:1_699_999_900,price:10},{time:1_700_000_100,price:20}]);
const preset=buildDrawingPresetOrder(presetDrawing,'enter_long',
  {symbol:'BTCUSD',exchange:'Kraken',marketType:'spot'},'acct-1');
assert.ok(preset);
assert.equal(ruleCanActivate(preset),true);
assert.equal(preset.action,'enter_long');
assert.equal(preset.accountId,'acct-1');
assert.equal(preset.accountScope,'single');
assert.equal(preset.conditions[0].drawingLine,'main');
assert.equal(preset.conditions[0].operator,'crosses_either');
assert.deepEqual(preset.execution,{orderType:'market',size:99,sizeUnit:'equity_percent',tpPercent:3,slPercent:2});
assert.ok(preset.title.includes('Enter Long 99% · SL 2% · TP 3%'));
assert.equal(buildDrawingPresetOrder(mk('fibonacci',[{time:100,price:10},{time:200,price:30}]),'enter_short',
  {symbol:'BTCUSD',exchange:'Kraken',marketType:'spot'})?.conditions[0].drawingLine,'fib_0.618');
assert.equal(buildDrawingPresetOrder(mk('text',[{time:100,price:10}]),'enter_long',
  {symbol:'BTCUSD',exchange:'Kraken',marketType:'spot'}),null);
// The preset fires through conditionalEvaluation on a cross of its line (target 15 @now, 14.5 @now-10s).
const asset={symbol:'BTCUSD',source:'Kraken',exchange:'Kraken',marketType:'spot',
  category:'crypto',currency:'USD',price:16,quoteStatus:'live',quoteUpdatedAt:now} as Asset;
const portfolio=emptyPaperPortfolio();
assert.equal(ruleConditionsMet(preset,asset,14,portfolio,new Set(),[presetDrawing],now-10000),true);
assert.equal(ruleConditionsMet(preset,asset,16,portfolio,new Set(),[presetDrawing],now-10000),false);
// crosses_below scenario on the same preset shape.
const belowPreset={...preset,conditions:[{...preset.conditions[0],operator:'crosses_below' as const}]};
assert.equal(ruleConditionsMet(belowPreset,{...asset,price:14},16,portfolio,new Set(),[presetDrawing],now-10000),true);
assert.equal(ruleConditionsMet(belowPreset,{...asset,price:14},14,portfolio,new Set(),[presetDrawing],now-10000),false);
console.log('Geometry-aware drawing threshold, extended drawing lines, and drawing preset tests passed.');
