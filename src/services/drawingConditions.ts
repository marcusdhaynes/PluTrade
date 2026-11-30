import type {Drawing,DrawingPoint} from '../types';

/** Price on the infinite line through two points; undefined when times are equal/invalid. */
function lineThrough(a:DrawingPoint,b:DrawingPoint,time:number):number|undefined{
  if(![a.time,a.price,b.time,b.price,time].every(Number.isFinite)||a.time===b.time)return;
  return a.price+(time-a.time)*(b.price-a.price)/(b.time-a.time);
}
function finitePoint(p:DrawingPoint|undefined):p is DrawingPoint{
  return !!p&&Number.isFinite(p.time)&&Number.isFinite(p.price);
}
/** Third anchor: an explicit third point wins over the stored channelPoint. */
function thirdPoint(d:Drawing):DrawingPoint|undefined{
  return d.points[2]??d.channelPoint;
}
const FIB_LEVELS=[0,0.236,0.382,0.5,0.618,0.786,1] as const;
const PITCHFORKS=['pitchfork','schiff_pitchfork','modified_schiff_pitchfork','inside_pitchfork'];
const NON_EXECUTABLE=['vertical','text','measure','bendline','cursor','crosshair'];

/** The line a conditional order uses when no explicit lineId is selected. */
export function defaultDrawingLine(d:Drawing):string{
  if(d.type==='flat_top_bottom')return 'flat';
  if(PITCHFORKS.includes(d.type))return 'median';
  if(d.type==='fibonacci')return 'fib_0.618';
  if(d.type==='regression_trend')return 'median';
  return 'main';
}

/** Selectable lines for a drawing; an empty list means it cannot drive a conditional order. */
export function drawingLines(d:Drawing):{id:string;label:string}[]{
  const points=d.points;
  if(NON_EXECUTABLE.includes(d.type))return [];
  if(['horizontal','horizontal_ray','crossline'].includes(d.type))
    return points.length&&Number.isFinite(points[0].price)?[{id:'main',label:'Line'}]:[];
  if(d.type==='rectangle')
    return points.length>=2&&points.slice(0,2).every(finitePoint)?[{id:'main',label:'Rectangle'}]:[];
  if(['trendline','ray','extended_line','info_line','trend_angle'].includes(d.type))
    return points.length>=2&&points.slice(0,2).every(finitePoint)&&points[0].time!==points[1].time?
      [{id:'main',label:'Main line'}]:[];
  if(d.type==='parallel_channel')
    return points.length>=2&&points.slice(0,2).every(finitePoint)&&points[0].time!==points[1].time?
      [{id:'main',label:'Main line'},{id:'parallel',label:'Parallel line'},{id:'median',label:'Median line'}]:[];
  if(d.type==='disjoint_channel'){
    const third=thirdPoint(d);
    return points.length>=2&&points.slice(0,2).every(finitePoint)&&finitePoint(third)&&
      points[0].time!==points[1].time&&points[0].time!==third.time?
      [{id:'main',label:'Main line'},{id:'second',label:'Second line'}]:[];
  }
  if(d.type==='flat_top_bottom')
    return points.length>=2&&points.slice(0,2).every(finitePoint)&&points[0].time!==points[1].time?
      [{id:'flat',label:'Flat line'},{id:'slope',label:'Slope line'}]:[];
  if(PITCHFORKS.includes(d.type)){
    const third=thirdPoint(d);
    return points.length>=2&&points.slice(0,2).every(finitePoint)&&finitePoint(third)?
      [{id:'median',label:'Median line'},{id:'parallel_b',label:'Parallel (B)'},{id:'parallel_c',label:'Parallel (C)'}]:[];
  }
  if(d.type==='fibonacci')
    return points.length>=2&&points.slice(0,2).every(finitePoint)?
      FIB_LEVELS.map(lvl=>({id:`fib_${lvl}`,label:`Fib ${lvl}`})):[];
  if(d.type==='regression_trend'){
    if(!(points.length>=2&&points.slice(0,2).every(finitePoint)&&points[0].time!==points[1].time))return [];
    const lines=[{id:'median',label:'Median line'}];
    if(d.channelOffset!==undefined&&Number.isFinite(d.channelOffset)&&d.channelOffset>0)
      lines.push({id:'upper',label:'Upper line'},{id:'lower',label:'Lower line'});
    return lines;
  }
  return [];
}
export function isDrawingExecutable(d:Drawing):boolean{
  return drawingLines(d).length>0;
}

function pitchforkOrigin(d:Drawing,a:DrawingPoint,mid:DrawingPoint):DrawingPoint{
  if(d.type==='schiff_pitchfork')return {time:a.time,price:(a.price+mid.price)/2};
  if(d.type==='modified_schiff_pitchfork')return {time:(a.time+mid.time)/2,price:(a.price+mid.price)/2};
  if(d.type==='inside_pitchfork')return mid;
  return a; // pitchfork
}

/** Unrecognized drawings or times are non-executable, not approximated. */
export function drawingPriceAt(d:Drawing,time:number,operator:string,lineId?:string):number|undefined{
  const points=d.points;
  if(!points.length||!Number.isFinite(time))return;
  const line=lineId??defaultDrawingLine(d);
  // Single-line / legacy types accept only the default selector.
  if(['horizontal','horizontal_ray','crossline','trendline','ray','extended_line','info_line','trend_angle','rectangle'].includes(d.type)&&
    lineId!==undefined&&line!=='main')return;
  if(['horizontal','horizontal_ray','crossline'].includes(d.type)){
    if(d.type==='horizontal_ray'&&time<points[0].time)return;
    return Number.isFinite(points[0].price)?points[0].price:undefined;
  }
  if(d.type==='rectangle'){
    if(points.length<2)return;
    const [a,b]=points;
    if(time<Math.min(a.time,b.time)||time>Math.max(a.time,b.time))return;
    return operator==='crosses_below'||operator==='less_than'?
      Math.min(a.price,b.price):Math.max(a.price,b.price);
  }
  if(['trendline','ray','extended_line','info_line'].includes(d.type)||d.type==='trend_angle'){
    if(points.length<2)return;
    const [start,end]=points;
    if(![start.time,start.price,end.time,end.price].every(Number.isFinite)||start.time===end.time)return;
    const low=Math.min(start.time,end.time),high=Math.max(start.time,end.time);
    if(d.type==='trendline'&&(time<low||time>high))return;
    if(d.type==='ray'&&time<low)return;
    return start.price+(time-start.time)*(end.price-start.price)/(end.time-start.time);
  }
  if(NON_EXECUTABLE.includes(d.type))return;
  if(points.length<2)return;
  const [p0,p1]=points;
  if(!finitePoint(p0)||!finitePoint(p1))return;
  if(d.type==='parallel_channel'){
    if(!['main','parallel','median'].includes(line))return;
    if(line==='main')return lineThrough(p0,p1,time);
    const third=thirdPoint(d);
    if(finitePoint(third)){
      const offTime=third.time-p0.time,offPrice=third.price-p0.price;
      const shifted=(p:DrawingPoint,frac:number):DrawingPoint=>
        ({time:p.time+offTime*frac,price:p.price+offPrice*frac});
      const base=line==='parallel'?1:0.5;
      return lineThrough(shifted(p0,base),shifted(p1,base),time);
    }
    const off=d.channelOffset!==undefined&&Number.isFinite(d.channelOffset)?d.channelOffset:(p1.price-p0.price)*0.05;
    const main=lineThrough(p0,p1,time);
    if(main===undefined)return;
    return line==='parallel'?main+off:main+off/2;
  }
  if(d.type==='disjoint_channel'){
    const third=thirdPoint(d);
    if(!finitePoint(third))return;
    if(line==='main')return lineThrough(p0,p1,time);
    if(line==='second')return lineThrough(p0,third,time);
    return;
  }
  if(d.type==='flat_top_bottom'){
    if(line==='flat'){
      const third=thirdPoint(d);
      return finitePoint(third)?third.price:Math.max(p0.price,p1.price);
    }
    if(line==='slope')return lineThrough(p0,p1,time);
    return;
  }
  if(PITCHFORKS.includes(d.type)){
    const third=thirdPoint(d);
    if(!finitePoint(third))return;
    const b=p1,c=third;
    const mid:DrawingPoint={time:(b.time+c.time)/2,price:(b.price+c.price)/2};
    const origin=pitchforkOrigin(d,p0,mid);
    // Inside pitchfork: the origin IS mid, so the median's direction is the
    // A->mid line (the infinite median line is the same, starting at mid).
    const dirA=origin.time===mid.time&&origin.price===mid.price?p0:origin;
    if(line==='median')return lineThrough(dirA,mid,time);
    if(line==='parallel_b'||line==='parallel_c'){
      const anchor=line==='parallel_b'?b:c;
      // Line through the anchor parallel to the median (same price/time slope).
      if(dirA.time===mid.time)return;
      const slope=(mid.price-dirA.price)/(mid.time-dirA.time);
      if(!Number.isFinite(slope))return;
      return anchor.price+(time-anchor.time)*slope;
    }
    return;
  }
  if(d.type==='fibonacci'){
    if(!FIB_LEVELS.some(lvl=>`fib_${lvl}`===line))return;
    if(time<Math.min(p0.time,p1.time))return;
    const lvl=Number(line.slice('fib_'.length));
    return p0.price+(p1.price-p0.price)*lvl;
  }
  if(d.type==='regression_trend'){
    const middle=lineThrough(p0,p1,time);
    if(middle===undefined)return;
    if(line==='median')return middle;
    if((line==='upper'||line==='lower')&&d.channelOffset!==undefined&&
      Number.isFinite(d.channelOffset)&&d.channelOffset>0)
      return line==='upper'?middle+d.channelOffset:middle-d.channelOffset;
    return;
  }
  return;
}
export function drawingConditionMet(d:Drawing,operator:string,price:number,
  previous:number|undefined,time:number,previousTime:number|undefined,lineId?:string):boolean{
  if(!Number.isFinite(price)||price<=0)return false;
  if(d.type==='rectangle'&&d.points.length>=2&&
    ['enters_zone','exits_zone','inside_zone','outside_zone','touches'].includes(operator)){
    const [a,b]=d.points;
    const from=Math.min(a.time,b.time),to=Math.max(a.time,b.time);
    if(time<from||time>to)return false;
    const lower=Math.min(a.price,b.price),upper=Math.max(a.price,b.price);
    const inside=price>=lower&&price<=upper;
    if(operator==='touches'||operator==='inside_zone')return inside;
    if(operator==='outside_zone')return !inside;
    if(previous===undefined||previousTime===undefined||
      previousTime<from||previousTime>to)return false;
    const wasInside=previous>=lower&&previous<=upper;
    if(operator==='enters_zone')return !wasInside&&inside;
    if(operator==='exits_zone')return wasInside&&!inside;
  }
  if(d.type==='rectangle'&&d.points.length>=2&&operator==='touches'){
    const [a,b]=d.points;
    return time>=Math.min(a.time,b.time)&&time<=Math.max(a.time,b.time)&&
      price>=Math.min(a.price,b.price)&&price<=Math.max(a.price,b.price);
  }
  const target=drawingPriceAt(d,time,operator,lineId);
  if(target===undefined||!Number.isFinite(target)||target<=0)return false;
  const priorTarget=previousTime===undefined?undefined:drawingPriceAt(d,previousTime,operator,lineId);
  if(operator==='crosses_above')return previous!==undefined&&priorTarget!==undefined&&previous<priorTarget&&price>=target;
  if(operator==='crosses_below')return previous!==undefined&&priorTarget!==undefined&&previous>priorTarget&&price<=target;
  if(operator==='crosses_either')return previous!==undefined&&priorTarget!==undefined&&
    ((previous<priorTarget&&price>=target)||(previous>priorTarget&&price<=target));
  if(operator==='greater_than')return price>target;
  if(operator==='less_than')return price<target;
  if(operator==='touches')return Math.abs(price-target)/target<=0.003;
  return false;
}
