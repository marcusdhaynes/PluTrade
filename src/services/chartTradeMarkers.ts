import type {IChartApi,ISeriesApi,Time} from 'lightweight-charts';
import {tradeMarkerGeometry,type ChartFillMarker,type TradeMarkerSettings} from './tradeMarkers';
type Model={markers:readonly ChartFillMarker[];settings:TradeMarkerSettings};
type Primitive=Parameters<ISeriesApi<any>['attachPrimitive']>[0];

/** Native pane drawing follows the exact series coordinates, including y-axis
 * zoom, log scale, resize and high-DPI displays. No input layer, animation loop,
 * extra chart series, autoscale changes, or per-fill DOM nodes. */
export function attachTradeMarkers(chart:IChartApi,series:ISeriesApi<any>,initial:Model){
  let model=initial,requestUpdate:(()=>void)|undefined;
  const renderer={
    draw(target:any){
      const {markers,settings:s}=model;
      if(!s.enabled||!markers.length||(!s.entries&&!s.exits))return;
      target.useMediaCoordinateSpace(({context:ctx,mediaSize}:any)=>{
        const range=chart.timeScale().getVisibleRange();
        if(!range||typeof range.from!=='number'||typeof range.to!=='number')return;
        let lo=0,hi=markers.length;
        while(lo<hi){const mid=(lo+hi)>>>1;if(markers[mid].time<range.from)lo=mid+1;else hi=mid;}
        ctx.save();ctx.beginPath();ctx.rect(0,0,mediaSize.width,mediaSize.height);ctx.clip();
        ctx.globalAlpha=s.opacity;
        // Batch strokes by kind, avoiding separate draw calls for each fill.
        for(const kind of ['entry','exit'] as const){
          if(kind==='entry'?!s.entries:!s.exits)continue;
          const size=kind==='entry'?s.entrySize:s.exitSize;
          const {radius,outline}=tradeMarkerGeometry(size,s.stroke);
          ctx.lineWidth=outline;
          ctx.beginPath();ctx.strokeStyle=kind==='entry'?s.entryColor:s.exitColor;
          for(let i=lo;i<markers.length&&markers[i].time<=range.to;i++){
            const m=markers[i];if(m.kind!==kind)continue;
            const x=chart.timeScale().timeToCoordinate(m.time as Time),y=series.priceToCoordinate(m.price);
            if(x===null||y===null||!Number.isFinite(x)||!Number.isFinite(y)||
               x<-size||y<-size||x>mediaSize.width+size||y>mediaSize.height+size)continue;
            ctx.moveTo(x+radius,y);ctx.arc(x,y,radius,0,2*Math.PI);
          }
          ctx.stroke();
        }
        ctx.restore();
      });
    },
  };
  const primitive:Primitive={
    attached:({requestUpdate:update})=>{requestUpdate=update;},
    detached:()=>{requestUpdate=undefined;},
    paneViews:()=>[{zOrder:()=> 'top' as const,renderer:()=>renderer}],
  };
  series.attachPrimitive(primitive);
  return {update(next:Model){model=next;requestUpdate?.();},detach(){try{series.detachPrimitive(primitive);}catch{/* series was replaced */}}};
}
