import assert from 'node:assert/strict';
import {attachTradeMarkers} from './chartTradeMarkers';
import {DEFAULT_TRADE_MARKERS} from './tradeMarkers';
let primitive:any,updates=0,detached=false;
const chart:any={timeScale:()=>({getVisibleRange:()=>({from:100,to:120}),timeToCoordinate:(t:number)=>t-90})};
const series:any={priceToCoordinate:(p:number)=>200-p,attachPrimitive:(p:any)=>{primitive=p;p.attached({requestUpdate:()=>updates++});},
  detachPrimitive:(p:any)=>{assert.equal(p,primitive);p.detached();detached=true;}};
const arcs:Array<{x:number;y:number;radius:number;color:string;width:number;alpha:number}>=[];
const ctx:any={save(){},restore(){},beginPath(){},rect(){},clip(){},moveTo(){},stroke(){},
  fill(){throw Error('Trade markers must always be hollow');},
  arc(x:number,y:number,radius:number){arcs.push({x,y,radius,color:this.strokeStyle,width:this.lineWidth,alpha:this.globalAlpha});}};
const target={useMediaCoordinateSpace:(draw:any)=>draw({context:ctx,mediaSize:{width:200,height:200}})};
const markers=[{id:'past',kind:'entry' as const,time:90,price:100,timestamp:90000},
 {id:'buy',kind:'entry' as const,time:100,price:100,timestamp:100000},
 {id:'sell',kind:'exit' as const,time:110,price:105,timestamp:110000},
 {id:'future',kind:'exit' as const,time:130,price:100,timestamp:130000}];
const binding=attachTradeMarkers(chart,series,{markers,settings:DEFAULT_TRADE_MARKERS});
const draw=()=>primitive.paneViews()[0].renderer().draw(target);
draw();
assert.deepEqual(arcs,[{x:10,y:100,radius:1.5,color:'#00c853',width:1,alpha:1},{x:20,y:95,radius:1.5,color:'#ff4050',width:1,alpha:1}]);
arcs.length=0;
binding.update({markers,settings:{...DEFAULT_TRADE_MARKERS,entries:false,exitColor:'#aabbcc',exitSize:6,opacity:.5}});
assert.equal(updates,1);draw();
assert.deepEqual(arcs,[{x:20,y:95,radius:2.5,color:'#aabbcc',width:1,alpha:.5}]);
arcs.length=0;
binding.update({markers,settings:{...DEFAULT_TRADE_MARKERS,entrySize:2,exitSize:8,stroke:2}});
draw();
assert.deepEqual(arcs,[{x:10,y:100,radius:.5,color:'#00c853',width:1,alpha:1},{x:20,y:95,radius:3,color:'#ff4050',width:2,alpha:1}]);
arcs.length=0;binding.update({markers,settings:{...DEFAULT_TRADE_MARKERS,enabled:false}});draw();assert.equal(arcs.length,0);
binding.detach();assert.equal(detached,true);
console.log('Native marker renderer: hollow geometry, precise price/time, visibility, colors, updates and detach passed.');
