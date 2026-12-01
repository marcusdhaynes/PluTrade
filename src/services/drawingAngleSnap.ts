export type ScreenPoint={x:number;y:number};
/** Project the moving endpoint onto the closest of eight directed rays.
 * Use exact unit vectors rather than sin/cos rounding for horizontal/vertical
 * and diagonal equality. This is a visual constraint, not a price/time ratio. */
export function snapDrawingAngle(anchor:ScreenPoint,target:ScreenPoint):ScreenPoint{
  const dx=target.x-anchor.x,dy=target.y-anchor.y;
  if(!Number.isFinite(dx)||!Number.isFinite(dy)||(!dx&&!dy))return target;
  const octant=(Math.round(Math.atan2(dy,dx)/(Math.PI/4))+8)%8;
  const [x,y]=[[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]][octant];
  const distance=Math.max(0,(dx*x+dy*y)/(x*x+y*y));
  return {x:anchor.x+x*distance,y:anchor.y+y*distance};
}
/** Inverse of the chart's drawing-time interpolation. Preserve sub-bar time
 * instead of rounding to a candle, which would break the exact 45° geometry.
 * Search the actual native bar coordinates to handle gaps and future space. */
export function interpolateDrawingTime(x:number,times:readonly {time:number}[],coordinate:(time:number)=>number|null):number|null{
  if(!Number.isFinite(x)||times.length<2)return null;
  let lo=0,hi=times.length-1;
  while(hi-lo>1){
    const mid=(lo+hi)>>1,c=coordinate(times[mid].time);
    if(c===null||!Number.isFinite(c))return null;
    if(x<c)hi=mid;else lo=mid;
  }
  const a=times[lo].time,b=times[hi].time,ax=coordinate(a),bx=coordinate(b);
  if(ax===null||bx===null||!Number.isFinite(ax)||!Number.isFinite(bx)||bx===ax||b<=a)return null;
  const time=a+(x-ax)/(bx-ax)*(b-a);
  return Number.isFinite(time)&&time>0?time:null;
}
