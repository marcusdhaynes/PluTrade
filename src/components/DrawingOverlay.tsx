import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { IChartApi, ISeriesApi } from 'lightweight-charts';
import { Drawing, DrawingPoint, DrawingToolType, OHLCV, DependencyContext } from '../types';
import { Trash2, Check, Settings, Magnet, Zap } from 'lucide-react';
import {CompactSpectrumPicker} from './CompactSpectrumPicker';
import {rulerMetrics} from '../services/rulerMetrics';
import {snapDrawingAngle,interpolateDrawingTime} from '../services/drawingAngleSnap';
type DrawingPointer=Pick<React.PointerEvent,'clientX'|'clientY'|'pointerId'|'shiftKey'>;
import {drawingPriceAt,isDrawingExecutable} from '../services/drawingConditions';

interface DrawingOverlayProps {
  chart: IChartApi | null;
  series: ISeriesApi<any> | null;
  activeTool: DrawingToolType;
  setActiveTool: (tool: DrawingToolType) => void;
  drawings: Drawing[];
  setDrawings: React.Dispatch<React.SetStateAction<Drawing[]>>;
  isMagnetMode: boolean;
  areDrawingsLocked?:boolean;
  stayInDrawingMode?:boolean;
  areDrawingsHidden: boolean;
  currentColor: string;
  candles?: OHLCV[];
  priceDigits?:number;
  onOpenConditionalOrder?: (dep: DependencyContext) => void;
  onCreatePresetOrder?: (drawing: Drawing, action: 'enter_long' | 'enter_short') => void;
}

interface BendDragState {
  drawingId: string;
  type: 'bend' | 'p0' | 'p1';
  t: number; // parametric position along curve [0.1..0.9]
}

export const DrawingOverlay: React.FC<DrawingOverlayProps> = ({
  chart,
  series,
  activeTool,
  setActiveTool,
  drawings,
  setDrawings,
  isMagnetMode,
  areDrawingsLocked=false,
  stayInDrawingMode=false,
  areDrawingsHidden,
  currentColor,
  candles = [],
  priceDigits=2,
  onOpenConditionalOrder,
  onCreatePresetOrder,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [inProgressPoints, setInProgressPoints] = useState<DrawingPoint[]>([]);
  const rulerDragRef=useRef<{id:number;x:number;y:number;start:DrawingPoint}|null>(null);
  const rulerEndpointDragRef=useRef<{drawingId:string;index:number;pointerId:number}|null>(null);
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [colorPickerOpen,setColorPickerOpen]=useState(false);
  const [drawingSettingsId,setDrawingSettingsId]=useState<string|null>(null);
  const placementClick=useRef(false);
  const lastPointer=useRef<DrawingPointer|null>(null);
  const [drawingContextMenu, setDrawingContextMenu] = useState<{
    x: number;
    y: number;
    drawing: Drawing;
  } | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [textInputVal, setTextInputVal] = useState('');
  const [, setRenderTrigger] = useState(0);

  // Active snap to a bendline
  const [activeSnap, setActiveSnap] = useState<{
    x: number;
    y: number;
    drawingId: string;
  } | null>(null);

  // Adobe Flash / Animate Bendline drag state
  const bendDragRef = useRef<BendDragState | null>(null);
  const dragRef = useRef<null | {
    drawingId: string; mode: 'body' | 'point' | 'control'; index?: number;
    pointerId: number; start: DrawingPoint; orig: Drawing; moved: boolean;
  }>(null);
  const longPressRef = useRef<null | {
    timer: ReturnType<typeof setTimeout>; drawing: Drawing;
    clientX: number; clientY: number; pointerId: number;
  }>(null);
  const cancelLongPress = useCallback(() => {
    if (longPressRef.current) { clearTimeout(longPressRef.current.timer); longPressRef.current = null; }
  }, []);
  const [isBending, setIsBending] = useState(false);
  const [hoveredBendInfo, setHoveredBendInfo] = useState<{
    drawingId: string;
    t: number;
    x: number;
    y: number;
  } | null>(null);

  useEffect(()=>{setInProgressPoints([]);setActiveSnap(null);setCursorPos(null);lastPointer.current=null;rulerDragRef.current=null;dragRef.current=null;bendDragRef.current=null;setIsBending(false);setHoveredBendInfo(null);cancelLongPress();},[activeTool,areDrawingsHidden,cancelLongPress]);
  // Cancel a pending long-press on any window-level move/up (e.g. chart pan
  // starting on a drawing), not just moves the overlay itself receives.
  useEffect(()=>{
    const mv=(e:PointerEvent)=>{const lp=longPressRef.current;
      if(lp&&Math.hypot(e.clientX-lp.clientX,e.clientY-lp.clientY)>6)cancelLongPress();};
    const up=()=>cancelLongPress();
    window.addEventListener('pointermove',mv);
    window.addEventListener('pointerup',up);
    window.addEventListener('pointercancel',up);
    return ()=>{window.removeEventListener('pointermove',mv);
      window.removeEventListener('pointerup',up);
      window.removeEventListener('pointercancel',up);};
  },[cancelLongPress]);
  useEffect(()=>{setColorPickerOpen(false);},[selectedDrawingId]);
  // Capture outside presses even when the canvas or another toolbar stops bubbling.
  useEffect(()=>{
    if(!selectedDrawingId&&!colorPickerOpen&&!drawingSettingsId&&!editingTextId&&!drawingContextMenu)return;
    const dismiss=(e:PointerEvent)=>{
      if(!(e.target instanceof Element))return;
      const target=e.target;
      if(target.closest('#drawing-selected-bar,#drawing-local-settings,#text-drawing-modal,#drawing-context-menu,#conditional-order-builder-modal'))return;
      setColorPickerOpen(false);setDrawingSettingsId(null);setEditingTextId(null);setDrawingContextMenu(null);
      // Leave anchor handles mounted until their pointer capture completes.
      if(containerRef.current?.contains(target)&&target.closest('[data-anchor]'))return;
      setSelectedDrawingId(null);
    };
    window.addEventListener('pointerdown',dismiss,true);
    return ()=>window.removeEventListener('pointerdown',dismiss,true);
  },[selectedDrawingId,colorPickerOpen,drawingSettingsId,editingTextId,drawingContextMenu]);
  useEffect(()=>{if(activeTool!=='cursor'&&activeTool!=='crosshair'){setSelectedDrawingId(null);setColorPickerOpen(false);setDrawingSettingsId(null);}},[activeTool]);
  useEffect(()=>{if(areDrawingsLocked){setDrawingSettingsId(null);setSelectedDrawingId(null);setDrawingContextMenu(null);setHoveredBendInfo(null);bendDragRef.current=null;setIsBending(false);}},[areDrawingsLocked]);

  // Close drawing context menu on global click
  useEffect(() => {
    const handleGlobalClick = () => {
      setDrawingContextMenu(null);
    };
    window.addEventListener('click', handleGlobalClick);
    return () => window.removeEventListener('click', handleGlobalClick);
  }, []);

  const handleDrawingClick = useCallback((e: React.MouseEvent, drawing: Drawing) => {
    e.stopPropagation();
    if(!areDrawingsLocked&&!placementClick.current&&(activeTool==='cursor'||activeTool==='crosshair'))setSelectedDrawingId(drawing.id);
  }, [areDrawingsLocked,activeTool]);

  const openDrawingSettings = useCallback((drawing:Drawing)=>{
    if(areDrawingsLocked)return;
    setSelectedDrawingId(drawing.id);setColorPickerOpen(false);setDrawingContextMenu(null);
    if(drawing.type==='text'){setEditingTextId(drawing.id);setTextInputVal(drawing.text||'');return;}
    if(!isDrawingExecutable(drawing)){setDrawingSettingsId(drawing.id);return;}
    onOpenConditionalOrder?.({
      type:'drawing',drawing,id:drawing.id,
      label:drawing.type.toUpperCase()+' ('+(drawing.label||'#'+drawing.id.slice(0,4))+')',
      price:drawing.points[0]?.price,
    });
  },[onOpenConditionalOrder,areDrawingsLocked]);
  const handleDrawingDoubleClick = useCallback((e:React.MouseEvent,drawing:Drawing)=>{
    e.stopPropagation();
    if(!placementClick.current&&(activeTool==='cursor'||activeTool==='crosshair'))openDrawingSettings(drawing);
  },[openDrawingSettings,activeTool]);

  const handleDrawingContextMenu = useCallback((e: React.MouseEvent, drawing: Drawing) => {
    e.preventDefault();
    e.stopPropagation();
    if(areDrawingsLocked)return;
    setSelectedDrawingId(drawing.id);
    setDrawingContextMenu({
      x: e.clientX,
      y: e.clientY,
      drawing,
    });
  }, [areDrawingsLocked]);

  // Subscribe to chart zoom / scroll to keep SVG overlay aligned
  useEffect(() => {
    if (!chart) return;
    const timeScale = chart.timeScale();
    const handleRangeChange = () => {
      setRenderTrigger((v) => v + 1);
    };

    timeScale.subscribeVisibleLogicalRangeChange(handleRangeChange);
    const onVerticalZoom=(event:Event)=>{
      if((event as CustomEvent).detail?.chart===chart)handleRangeChange();
    };
    window.addEventListener('plutrade-chart-price-zoom',onVerticalZoom);
    return () => {
      timeScale.unsubscribeVisibleLogicalRangeChange(handleRangeChange);
      window.removeEventListener('plutrade-chart-price-zoom',onVerticalZoom);
    };
  }, [chart]);

  // Extend the native time coordinate system beyond loaded candles without
  // inserting synthetic market data. Interpolate non-bar drawing timestamps.
  const timeToX=useCallback((time:number):number|null=>{
    if(!chart||!Number.isFinite(time))return null;
    const scale=chart.timeScale(),exact=scale.timeToCoordinate(time as any);
    if(exact!==null)return Number(exact);
    if(candles.length<2)return null;
    let lo=0,hi=candles.length-1;
    while(lo<hi){const mid=(lo+hi)>>1;if(candles[mid].time<time)lo=mid+1;else hi=mid;}
    const i=Math.max(0,Math.min(candles.length-2,lo-1));
    const a=candles[i].time,b=candles[i+1].time;
    const ax=scale.timeToCoordinate(a as any),bx=scale.timeToCoordinate(b as any);
    if(ax===null||bx===null||b<=a)return null;
    return Number(ax)+(time-a)/(b-a)*(Number(bx)-Number(ax));
  },[chart,candles]);
  const xToTime=useCallback((x:number):number|null=>{
    if(!chart||!Number.isFinite(x))return null;
    const scale=chart.timeScale(),exact=scale.coordinateToTime(x);
    if(typeof exact==='number'&&Number.isFinite(exact))return exact;
    if(candles.length<2)return null;
    const first=scale.timeToCoordinate(candles[0].time as any);
    if(first===null)return null;
    const i=x<Number(first)?0:candles.length-2;
    const a=candles[i].time,b=candles[i+1].time;
    const ax=scale.timeToCoordinate(a as any),bx=scale.timeToCoordinate(b as any);
    if(ax===null||bx===null||ax===bx||b<=a)return null;
    const time=a+Math.round((x-Number(ax))/(Number(bx)-Number(ax)))*(b-a);
    return Number.isFinite(time)&&time>0?time:null;
  },[chart,candles]);

  // Convert time & price to pixel X & Y
  const getCoordinates = useCallback(
    (point: DrawingPoint): { x: number; y: number } | null => {
      if (!chart || !series) return null;
      try {
        const x = timeToX(point.time);
        const y = series.priceToCoordinate(point.price);
        if (x === null || y === null) return null;
        return { x, y };
      } catch {
        return null;
      }
    },
    [chart, series, timeToX]
  );

  // Convert pixel coords (relX, relY) to time & price
  const getPointFromCoords = useCallback(
    (relX: number, relY: number,continuous=false): DrawingPoint | null => {
      if (!chart || !series) return null;
      try {
        const time = continuous?interpolateDrawingTime(relX,candles,t=>{const x=chart.timeScale().timeToCoordinate(t as any);return x===null?null:Number(x);}):xToTime(relX);
        const price = series.coordinateToPrice(relY);
        if (time === null || price === null || !Number.isFinite(time) || !Number.isFinite(price)) return null;
        return { time: Number(time), price: Number(price) };
      } catch {
        return null;
      }
    },
    [chart, series, xToTime,candles]
  );

  const getPointFromClientXY = useCallback(
    (clientX: number, clientY: number): DrawingPoint | null => {
      if (!containerRef.current) return null;
      const rect = containerRef.current.getBoundingClientRect();
      const relX = clientX - rect.left;
      const relY = clientY - rect.top;
      return getPointFromCoords(relX, relY);
    },
    [getPointFromCoords]
  );

  // OHLC magnet: snap a point's price to the nearest candle O/H/L/C within 18px.
  const snapToOHLC = useCallback((point: DrawingPoint): DrawingPoint => {
    if (!isMagnetMode || candles.length < 1 || !series) return point;
    let lo = 0, hi = candles.length - 1, best = candles[0];
    while (lo <= hi) { const mid = (lo + hi) >> 1;
      if (Math.abs(candles[mid].time - point.time) < Math.abs(best.time - point.time)) best = candles[mid];
      if (candles[mid].time < point.time) lo = mid + 1; else hi = mid - 1; }
    const interval = candles.length > 1 ? Math.abs(candles[1].time - candles[0].time) || 60 : 60;
    if (Math.abs(best.time - point.time) > interval * 1.5) return point;
    const y = series.priceToCoordinate(point.price); if (y === null) return point;
    let bestPrice = point.price, bestDist = 18;
    for (const px of [best.open, best.high, best.low, best.close]) {
      const cy = series.priceToCoordinate(px); if (cy === null) continue;
      const d = Math.abs(cy - y); if (d < bestDist) { bestDist = d; bestPrice = px; }
    }
    return bestPrice === point.price ? point : { ...point, price: bestPrice };
  }, [isMagnetMode, candles, series]);

  // Shift takes precedence over magnet snapping. Use the identical resolver
  // for the live preview, committed endpoint and later handle edits.
  const constrainedPoint=(x:number,y:number,anchor?:DrawingPoint,shift=false):DrawingPoint|null=>{
    if(shift&&anchor){
      const fixed=getCoordinates(anchor);
      if(fixed){
        const next=snapDrawingAngle(fixed,{x,y});
        const point=getPointFromCoords(next.x,next.y,true);
        if(point)return point;
        // A single available candle still supports exact vertical constraints.
        if(next.x===fixed.x&&series){
          const price=series.coordinateToPrice(next.y);
          if(price!==null&&Number.isFinite(price))return {time:anchor.time,price:Number(price)};
        }
        return null;
      }
    }
    const snap=isMagnetMode?findClosestPointOnBendlines(x,y,28):null;
    const raw=snap?getPointFromCoords(snap.x,snap.y):getPointFromCoords(x,y);
    return raw?(snap?raw:snapToOHLC(raw)):null;
  };
  const constrainedClientPoint=(e:DrawingPointer,anchor?:DrawingPoint):DrawingPoint|null=>{
    const rect=containerRef.current?.getBoundingClientRect();
    return rect?constrainedPoint(e.clientX-rect.left,e.clientY-rect.top,anchor,e.shiftKey):null;
  };
  const handleAnchor=(drawing:Drawing,index:number|undefined)=>{
    if(index===undefined||drawing.points.length<2)return undefined;
    // First endpoint pivots around the second; every subsequent point around
    // its preceding point, including the third channel/pitchfork handle.
    return drawing.points[index===0?1:index-1];
  };

  // Real linear regression of candle closes between two times (TradingView-style).
  const regressionFor = useCallback((t0: number, t1: number) => {
    const from = Math.min(t0, t1), to = Math.max(t0, t1);
    const slice = candles.filter(c => c.time >= from && c.time <= to);
    if (slice.length < 2) return undefined;
    const n = slice.length;
    const mt = slice.reduce((a, c) => a + c.time, 0) / n;
    const mp = slice.reduce((a, c) => a + c.close, 0) / n;
    let sxy = 0, sxx = 0;
    for (const c of slice) { sxy += (c.time - mt) * (c.close - mp); sxx += (c.time - mt) ** 2; }
    if (sxx === 0) return undefined;
    const slope = sxy / sxx, intercept = mp - slope * mt;
    let varSum = 0;
    for (const c of slice) varSum += (c.close - (intercept + slope * c.time)) ** 2;
    const sigma = Math.sqrt(varSum / n);
    return { priceAt: (t: number) => intercept + slope * t, sigma, count: n };
  }, [candles]);

  // Persist the regression 2-sigma offset so conditional orders can price upper/lower lines.
  const regressionWrittenRef = useRef<Record<string, number>>({});
  useEffect(() => {
    for (const d of drawings) {
      if (d.type !== 'regression_trend' || d.points.length < 2) continue;
      const reg = regressionFor(d.points[0].time, d.points[1].time);
      if (!reg) continue;
      const offset = 2 * reg.sigma;
      if (Math.abs((regressionWrittenRef.current[d.id] ?? NaN) - offset) < 1e-9) continue;
      if (Math.abs((d.channelOffset ?? NaN) - offset) < 1e-9) { regressionWrittenRef.current[d.id] = offset; continue; }
      regressionWrittenRef.current[d.id] = offset;
      setDrawings(prev => prev.map(x => x.id === d.id ? { ...x, channelOffset: offset } : x));
    }
  }, [drawings, regressionFor, setDrawings]);

  // --------------------------------------------------------------------------
  // BENDLINE SNAP ENGINE:
  // "the user can snap the edge of other lines to ANY point on a bendline if it is close enough"
  // --------------------------------------------------------------------------
  const findClosestPointOnBendlines = useCallback(
    (
      x: number,
      y: number,
      threshold: number = 16
    ): { x: number; y: number; drawingId: string; distance: number; t: number } | null => {
      let best: { x: number; y: number; drawingId: string; distance: number; t: number } | null = null;
      let minDistance = threshold;

      for (const drawing of drawings) {
        if (drawing.type !== 'bendline' || drawing.points.length < 2) continue;
        const p0 = getCoordinates(drawing.points[0]);
        const p1 = getCoordinates(drawing.points[1]);
        if (!p0 || !p1) continue;

        const pc = drawing.controlPoint
          ? getCoordinates(drawing.controlPoint)
          : { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
        if (!pc) continue;

        // Discretize quadratic Bézier curve into 64 sample segments
        const STEPS = 64;
        for (let i = 0; i <= STEPS; i++) {
          const t = i / STEPS;
          const u = 1 - t;
          const bx = u * u * p0.x + 2 * u * t * pc.x + t * t * p1.x;
          const by = u * u * p0.y + 2 * u * t * pc.y + t * t * p1.y;

          const dist = Math.hypot(x - bx, y - by);
          if (dist < minDistance) {
            minDistance = dist;
            best = {
              x: bx,
              y: by,
              drawingId: drawing.id,
              distance: dist,
              t,
            };
          }
        }
      }

      return best;
    },
    [drawings, getCoordinates]
  );

  // --------------------------------------------------------------------------
  // POINTER MOVE & SNAP DETECTION
  // --------------------------------------------------------------------------
  const startLongPress = (e: React.PointerEvent, drawing: Drawing) => {
    if (areDrawingsLocked || e.button!==0 || (activeTool!=='cursor'&&activeTool!=='crosshair')) return;
    cancelLongPress();
    const { clientX, clientY, pointerId } = e;
    const timer = setTimeout(() => {
      longPressRef.current = null;
      dragRef.current = null; // a held press opens the menu instead of dragging
      setSelectedDrawingId(drawing.id);
      setDrawingContextMenu({ x: clientX, y: clientY, drawing });
    }, 450);
    longPressRef.current = { timer, drawing, clientX, clientY, pointerId };
  };
  const noteLongPressMove = (e: DrawingPointer) => {
    const lp = longPressRef.current; if (!lp) return;
    if (Math.hypot(e.clientX - lp.clientX, e.clientY - lp.clientY) > 6) cancelLongPress();
  };
  const startBodyDrag = (e: React.PointerEvent, drawing: Drawing) => {
    if (e.button!==0 || areDrawingsLocked || activeTool !== 'cursor' && activeTool !== 'crosshair') return;
    if ((e.target as Element).closest?.('[data-anchor]')) return;
    const start = getPointFromClientXY(e.clientX, e.clientY); if (!start) return;
    dragRef.current = { drawingId: drawing.id, mode: 'body', pointerId: e.pointerId,
      start, orig: drawing, moved: false };
    try{e.currentTarget.setPointerCapture(e.pointerId);}catch{}
  };
  const applyDrag = (e: DrawingPointer): boolean => {
    const drag = dragRef.current; if (!drag || drag.pointerId !== e.pointerId) return false;
    const point = getPointFromClientXY(e.clientX, e.clientY); if (!point) return true;
    const orig = drag.orig;
    if (drag.mode === 'body') {
      const dt = point.time - drag.start.time, dp = point.price - drag.start.price;
      if (!drag.moved && Math.abs(dt) === 0 && Math.abs(dp) === 0) return true;
      drag.moved = true;
      const shift = (p: DrawingPoint): DrawingPoint => ({ time: p.time + dt, price: p.price + dp });
      setDrawings(prev => prev.map(d => d.id !== drag.drawingId ? d : {
        ...d, points: orig.points.map(shift),
        controlPoint: orig.controlPoint ? shift(orig.controlPoint) : undefined,
        channelPoint: orig.channelPoint ? shift(orig.channelPoint) : undefined,
      }));
      return true;
    }
    const anchor=drag.mode==='control'?orig.points[0]:handleAnchor(orig,drag.index);
    const snapped=e.shiftKey&&anchor?constrainedClientPoint(e,anchor):drag.mode==='point'?snapToOHLC(point):point;
    if(!snapped)return true;
    setDrawings(prev => prev.map(d => {
      if (d.id !== drag.drawingId) return d;
      if (drag.mode === 'control') return { ...d, controlPoint: snapped };
      const points = orig.points.map((p, i) => i === drag.index ? snapped : p);
      const patch: Partial<Drawing> = { points };
      if (drag.index === 2) { patch.channelPoint = snapped;
        if (points[1]) patch.channelOffset = snapped.price - points[1].price; }
      if (drag.index !== undefined && orig.channelPoint && drag.index < 2) {
        // keep stored channelPoint in sync when it mirrors points[2]
        if (orig.points[2] && orig.channelPoint.time === orig.points[2].time &&
            orig.channelPoint.price === orig.points[2].price) { /* points[2] unchanged */ }
      }
      return { ...d, ...patch };
    }));
    return true;
  };

  const handlePointerMove = (e: DrawingPointer) => {
    lastPointer.current={clientX:e.clientX,clientY:e.clientY,pointerId:e.pointerId,shiftKey:e.shiftKey};
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const rawX = e.clientX - rect.left;
    const rawY = e.clientY - rect.top;
    noteLongPressMove(e);
    if (applyDrag(e)) { setCursorPos({ x: rawX, y: rawY }); return; }
    const endpoint=rulerEndpointDragRef.current;
    if(endpoint&&endpoint.pointerId===e.pointerId){
      const drawing=drawings.find(d=>d.id===endpoint.drawingId);
      const point=e.shiftKey&&drawing?constrainedClientPoint(e,handleAnchor(drawing,endpoint.index)):getPointFromClientXY(e.clientX,e.clientY);
      if(point&&!areDrawingsLocked){
        setDrawings(prev=>prev.map(d=>d.id===endpoint.drawingId?
          {...d,points:d.points.map((p,i)=>i===endpoint.index?point:p)}:d));
      }
      return;
    }

    // Handle Adobe Flash/Animate Bend Dragging
    if (bendDragRef.current && bendDragRef.current.type === 'bend') {
      const { drawingId, t } = bendDragRef.current;
      const bendline = drawings.find((d) => d.id === drawingId);
      if (bendline && bendline.points.length >= 2) {
        const p0 = getCoordinates(bendline.points[0]);
        const p1 = getCoordinates(bendline.points[1]);
        if (p0 && p1) {
          // Adobe Flash/Animate Bézier inversion formula:
          // B(t) = (1-t)^2 P0 + 2(1-t)t Pc + t^2 P1 => Pc = (B(t) - (1-t)^2 P0 - t^2 P1) / (2(1-t)t)
          const clampedT = Math.max(0.12, Math.min(0.88, t));
          const u = 1 - clampedT;
          const denom = 2 * u * clampedT;

          const pcX = (rawX - u * u * p0.x - clampedT * clampedT * p1.x) / denom;
          const pcY = (rawY - u * u * p0.y - clampedT * clampedT * p1.y) / denom;

          const pcPoint = e.shiftKey?constrainedPoint(pcX,pcY,bendline.points[0],true):getPointFromCoords(pcX, pcY);
          if (pcPoint) {
            setDrawings((prev) =>
              prev.map((d) => (d.id === drawingId ? { ...d, controlPoint: pcPoint } : d))
            );
          }
        }
      }
      setCursorPos({ x: rawX, y: rawY });
      return;
    }

    // Check if cursor is close enough to any bendline for snapping
    const snapDistance = isMagnetMode ? 28 : 16;
    const angleAnchor=inProgressPoints.at(-1);
    const angleLocked=!!angleAnchor&&e.shiftKey;
    const snap = !angleLocked&&isMagnetMode ? findClosestPointOnBendlines(rawX, rawY, snapDistance) : null;

    if (snap) {
      setActiveSnap({ x: snap.x, y: snap.y, drawingId: snap.drawingId });
      setCursorPos({ x: snap.x, y: snap.y });
    } else {
      setActiveSnap(null);
      const point=angleLocked?constrainedPoint(rawX,rawY,angleAnchor,true):getPointFromCoords(rawX,rawY);
      const snapped=point&&(angleLocked||isMagnetMode)?getCoordinates(angleLocked?point:snapToOHLC(point)):null;
      setCursorPos(snapped||(angleLocked?null:{x:rawX,y:rawY}));
    }

    // Check hover along bendlines for Flash bend cursor indicator
    if (activeTool === 'cursor' || activeTool === 'crosshair' || activeTool === 'bendline') {
      const hoverInfo = findClosestPointOnBendlines(rawX, rawY, 12);
      if (hoverInfo && hoverInfo.t >= 0.08 && hoverInfo.t <= 0.92) {
        setHoveredBendInfo({
          drawingId: hoverInfo.drawingId,
          t: hoverInfo.t,
          x: hoverInfo.x,
          y: hoverInfo.y,
        });
      } else {
        setHoveredBendInfo(null);
      }
    } else {
      setHoveredBendInfo(null);
    }
  };

  // Re-evaluate immediately on pressing OR releasing Shift, even with a
  // stationary mouse. Never latch the constraint after the key is released.
  const modifierRefresh=useRef(handlePointerMove);
  modifierRefresh.current=handlePointerMove;
  useEffect(()=>{
    const change=(event:KeyboardEvent)=>{
      if(event.key!=='Shift'||event.repeat)return;
      const target=event.target;
      if(target instanceof Element&&target.closest('input,textarea,select,[contenteditable=true],[role=dialog]'))return;
      const last=lastPointer.current;
      if(last&&(inProgressPoints.length||dragRef.current||rulerEndpointDragRef.current||bendDragRef.current))
        modifierRefresh.current({...last,shiftKey:event.type==='keydown'});
    };
    const blur=()=>{const last=lastPointer.current;if(last&&last.shiftKey&&(inProgressPoints.length||dragRef.current||rulerEndpointDragRef.current||bendDragRef.current))modifierRefresh.current({...last,shiftKey:false});};
    window.addEventListener('keydown',change);window.addEventListener('keyup',change);window.addEventListener('blur',blur);
    return ()=>{window.removeEventListener('keydown',change);window.removeEventListener('keyup',change);window.removeEventListener('blur',blur);};
  },[inProgressPoints.length]);

  const handlePointerUp = (e?:React.PointerEvent) => {
    cancelLongPress();
    if (e && dragRef.current && dragRef.current.pointerId === e.pointerId) dragRef.current = null;
    if(rulerEndpointDragRef.current&&(!e||e.pointerId===rulerEndpointDragRef.current.pointerId)){
      rulerEndpointDragRef.current=null;
      return;
    }
    const ruler=rulerDragRef.current;
    if(ruler&&(!e||e.pointerId===ruler.id)){
      rulerDragRef.current=null;
      if(e&&e.pointerId===ruler.id){
        const end=constrainedClientPoint(e,ruler.start);
        const travel=Math.hypot(e.clientX-ruler.x,e.clientY-ruler.y);
        if(end&&travel>=6){
          const newDrawing:Drawing={
            id:'measure-'+crypto.randomUUID(),type:'measure',points:[ruler.start,end],
            color:currentColor,lineWidth:1.5,
          };
          setDrawings(prev=>[...prev,newDrawing]);
          setInProgressPoints([]);
          setSelectedDrawingId(null);
          if(!stayInDrawingMode)setActiveTool('cursor');
        }
      }
    }
    if (bendDragRef.current) {
      bendDragRef.current = null;
      setIsBending(false);
    }
  };

  // --------------------------------------------------------------------------
  // POINTER DOWN (Drawing Placement & Bendline Interaction)
  // --------------------------------------------------------------------------
  const handlePointerDown = (e: React.PointerEvent) => {
    if(e.button!==0||e.isPrimary===false)return;
    lastPointer.current={clientX:e.clientX,clientY:e.clientY,pointerId:e.pointerId,shiftKey:e.shiftKey};
    // Prevent default chart pan when in drawing mode or bending
    if (activeTool === 'cursor' || activeTool === 'crosshair') {
      if(areDrawingsLocked)return;
      // Check if clicked directly on a bendline to bend it (Adobe Flash/Animate style)
      if (hoveredBendInfo) {
        e.stopPropagation();
        bendDragRef.current = {
          drawingId: hoveredBendInfo.drawingId,
          type: 'bend',
          t: hoveredBendInfo.t,
        };
        setIsBending(true);
        setSelectedDrawingId(hoveredBendInfo.drawingId);
        return;
      }
      return;
    }

    placementClick.current=true;
    if(inProgressPoints.length===0){setSelectedDrawingId(null);setColorPickerOpen(false);setDrawingContextMenu(null);}
    const bounds=containerRef.current?.getBoundingClientRect();
    if(!bounds||!chart||e.clientX-bounds.left<0||e.clientX-bounds.left>=chart.timeScale().width())return;
    if(activeTool==='measure'){
      // Drag to measure immediately, or tap once then tap again to complete.
      // Keep both modes functional on touchscreens and with a mouse.
      e.stopPropagation();
      const point=constrainedClientPoint(e,inProgressPoints.at(-1));
      if(!point)return;
      setCursorPos(getCoordinates(point));
      if(inProgressPoints.length){
        const drawing:Drawing={id:'measure-'+crypto.randomUUID(),type:'measure',
          points:[inProgressPoints[0],point],color:currentColor,lineWidth:1.5};
        setDrawings(prev=>[...prev,drawing]);
        setInProgressPoints([]);
        setSelectedDrawingId(null);
        rulerDragRef.current=null;
        if(!stayInDrawingMode)setActiveTool('cursor');
      }else{
        setInProgressPoints([point]);
        rulerDragRef.current={id:e.pointerId,x:e.clientX,y:e.clientY,start:point};
        try{e.currentTarget.setPointerCapture(e.pointerId);}catch{}
      }
      return;
    }
    e.stopPropagation();

    // Resolve the actual click rather than reusing a stale hover snap.
    const x=e.clientX-bounds.left,y=e.clientY-bounds.top;
    const effectivePoint=constrainedPoint(x,y,inProgressPoints.at(-1),e.shiftKey);
    if(!effectivePoint)return;
    setCursorPos(getCoordinates(effectivePoint)||{x,y});

    // 1. ONE-POINT TOOLS: horizontal, horizontal_ray, vertical, crossline, text
    if (activeTool === 'horizontal') {
      const newDrawing: Drawing = {
        id: 'draw-' + crypto.randomUUID(),
        type: 'horizontal',
        points: [effectivePoint],
        color: currentColor,
        lineWidth: 2,
      };
      setDrawings((prev) => [...prev, newDrawing]);
      setSelectedDrawingId(null);
      if(!stayInDrawingMode)setActiveTool('cursor');
      return;
    }

    if (activeTool === 'horizontal_ray') {
      const newDrawing: Drawing = {
        id: 'draw-' + crypto.randomUUID(),
        type: 'horizontal_ray',
        points: [effectivePoint],
        color: currentColor,
        lineWidth: 2,
      };
      setDrawings((prev) => [...prev, newDrawing]);
      setSelectedDrawingId(null);
      if(!stayInDrawingMode)setActiveTool('cursor');
      return;
    }

    if (activeTool === 'vertical') {
      const newDrawing: Drawing = {
        id: 'draw-' + crypto.randomUUID(),
        type: 'vertical',
        points: [effectivePoint],
        color: currentColor,
        lineWidth: 2,
      };
      setDrawings((prev) => [...prev, newDrawing]);
      setSelectedDrawingId(null);
      if(!stayInDrawingMode)setActiveTool('cursor');
      return;
    }

    if (activeTool === 'crossline') {
      const newDrawing: Drawing = {
        id: 'draw-' + crypto.randomUUID(),
        type: 'crossline',
        points: [effectivePoint],
        color: currentColor,
        lineWidth: 1.5,
      };
      setDrawings((prev) => [...prev, newDrawing]);
      setSelectedDrawingId(null);
      if(!stayInDrawingMode)setActiveTool('cursor');
      return;
    }

    if (activeTool === 'text') {
      const newId = 'draw-' + crypto.randomUUID();
      const newDrawing: Drawing = {
        id: newId,
        type: 'text',
        points: [effectivePoint],
        color: currentColor,
        lineWidth: 1,
        text: 'Note',
      };
      setDrawings((prev) => [...prev, newDrawing]);
      setSelectedDrawingId(null);
      setEditingTextId(newId);
      setTextInputVal('Note');
      if(!stayInDrawingMode)setActiveTool('cursor');
      return;
    }

    // 2. THREE-POINT TOOLS: parallel_channel, flat_top_bottom, disjoint_channel, pitchfork, schiff_pitchfork, modified_schiff_pitchfork, inside_pitchfork
    const is3PointTool = [
      'parallel_channel',
      'flat_top_bottom',
      'disjoint_channel',
      'pitchfork',
      'schiff_pitchfork',
      'modified_schiff_pitchfork',
      'inside_pitchfork',
    ].includes(activeTool);

    if (is3PointTool) {
      if (inProgressPoints.length === 0) {
        setInProgressPoints([effectivePoint]);
        return;
      } else if (inProgressPoints.length === 1) {
        setInProgressPoints([inProgressPoints[0], effectivePoint]);
        return;
      } else {
        // Point 3 completes the tool!
        const p1 = inProgressPoints[0];
        const p2 = inProgressPoints[1];
        const p3 = effectivePoint;

        const newDrawing: Drawing = {
          id: 'draw-' + crypto.randomUUID(),
          type: activeTool,
          points: [p1, p2, p3],
          channelPoint: p3,
          channelOffset: p3.price - p2.price,
          color: currentColor,
          lineWidth: 2,
        };
        setDrawings((prev) => [...prev, newDrawing]);
        setInProgressPoints([]);
        setSelectedDrawingId(null);
        if(!stayInDrawingMode)setActiveTool('cursor');
        return;
      }
    }

    // 3. TWO-POINT TOOLS: trendline, ray, info_line, extended_line, trend_angle, regression_trend, bendline, rectangle, measure, fibonacci
    if (inProgressPoints.length === 0) {
      setInProgressPoints([effectivePoint]);
    } else {
      const p1 = inProgressPoints[0];
      const p2 = effectivePoint;

      // For Bendline: initial control point is the exact midpoint (straight line)
      const c1=getCoordinates(p1),c2=getCoordinates(p2);
      const controlPoint: DrawingPoint = (c1&&c2?getPointFromCoords((c1.x+c2.x)/2,(c1.y+c2.y)/2,true):null)??{
        time:(p1.time+p2.time)/2,price:(p1.price+p2.price)/2,
      };

      const newDrawing: Drawing = {
        id: 'draw-' + crypto.randomUUID(),
        type: activeTool,
        points: [p1, p2],
        controlPoint: activeTool === 'bendline' ? controlPoint : undefined,
        color: currentColor,
        lineWidth: 2,
      };

      setDrawings((prev) => [...prev, newDrawing]);
      setInProgressPoints([]);
      setSelectedDrawingId(null);
      if(!stayInDrawingMode)setActiveTool('cursor');
    }
  };

  // --------------------------------------------------------------------------
  // KEYBOARD SHORTCUTS (Alt+T, Alt+H, Alt+J, Alt+V, Alt+C, Escape, Delete)
  // --------------------------------------------------------------------------
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Never hijack navigation, deletion or browser keys from a text field,
      // editor, modal, or a keyboard event another handler has consumed.
      const target=e.target instanceof Element?e.target:document.activeElement;
      const editing=target instanceof Element&&Boolean(target.closest(
        'input, textarea, select, [contenteditable="true"], [role="textbox"], [role="combobox"], [role="dialog"]'
      ));
      if(editingTextId||editing||e.defaultPrevented||e.isComposing||e.repeat||e.ctrlKey||e.metaKey)return;

      if (e.altKey) {
        if (e.key === 't' || e.key === 'T') {
          e.preventDefault();
          setActiveTool('trendline');
        } else if (e.key === 'h' || e.key === 'H') {
          e.preventDefault();
          setActiveTool('horizontal');
        } else if (e.key === 'j' || e.key === 'J') {
          e.preventDefault();
          setActiveTool('horizontal_ray');
        } else if (e.key === 'v' || e.key === 'V') {
          e.preventDefault();
          setActiveTool('vertical');
        } else if (e.key === 'c' || e.key === 'C') {
          e.preventDefault();
          setActiveTool('crossline');
        }
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && !e.altKey) {
        if (selectedDrawingId && !areDrawingsLocked) {
          e.preventDefault();
          setDrawings((prev) => prev.filter((d) => d.id !== selectedDrawingId));
          setSelectedDrawingId(null);
        }
      }

      if (e.key === 'Escape') {
        setDrawingContextMenu(null);
        setDrawingSettingsId(null);setColorPickerOpen(false);
        setInProgressPoints([]);
        rulerDragRef.current=null;dragRef.current=null;
        setActiveTool('cursor');
        setSelectedDrawingId(null);
        bendDragRef.current = null;
        setIsBending(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedDrawingId, editingTextId, areDrawingsLocked, setActiveTool, setDrawings]);

  if (areDrawingsHidden) return null;

  const isInteractiveDrawing = activeTool !== 'cursor' && activeTool !== 'crosshair';

  return (
    <div
      ref={containerRef}
      id="tradingview-drawing-overlay"
      className={`absolute inset-0 z-[45] select-none overflow-clip ${
        isBending
          ? 'cursor-grabbing pointer-events-auto'
          : hoveredBendInfo
          ? 'cursor-pointer pointer-events-auto'
          : isInteractiveDrawing
          ? 'cursor-crosshair pointer-events-auto'
          : 'pointer-events-none'
      }`}
      data-active-tool={activeTool}
      data-draft-points={inProgressPoints.length}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={e=>{if(rulerDragRef.current?.id===e.pointerId){rulerDragRef.current=null;setInProgressPoints([]);}handlePointerUp(e);}}
      onLostPointerCapture={e=>{if(rulerDragRef.current?.id===e.pointerId){rulerDragRef.current=null;setInProgressPoints([]);}handlePointerUp(e);}}
      onPointerLeave={e=>{if(rulerDragRef.current||dragRef.current)return;lastPointer.current=null;handlePointerUp(e);}}
      onContextMenu={e=>{if(isInteractiveDrawing){e.preventDefault();e.stopPropagation();rulerDragRef.current=null;setInProgressPoints([]);setActiveTool('cursor');}}}
    >
      <svg className={`w-full h-full pointer-events-none overflow-hidden ${areDrawingsLocked||isInteractiveDrawing?"[&_*]:!pointer-events-none":""}`}>
        {/* SVG Defs for markers & gradients */}
        <defs>
          <filter id="snap-glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* ---------------------------------------------------------------- */}
        {/* RENDER SAVED DRAWINGS                                            */}
        {/* ---------------------------------------------------------------- */}
        {drawings.map((drawing) => {
          const isSelected = selectedDrawingId === drawing.id;
          const stroke = drawing.color || '#2962ff';
          const width=Math.max(.5,Math.min(6,drawing.lineWidth||1));
          const dash=drawing.lineStyle==='dashed'?'5 4':drawing.lineStyle==='dotted'?`${width} ${Math.max(2,width*2)}`:drawing.lineStyle==='solid'?'none':undefined;
          const cap=drawing.lineStyle==='dotted'?'butt':undefined;

          const renderDrawingContent = () => {
          // 1. HORIZONTAL LINE (Alt + H)
          if (drawing.type === 'horizontal') {
            const p = getCoordinates(drawing.points[0]);
            if (!p) return null;
            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer"
                onClick={e=>handleDrawingClick(e,drawing)}
              >
                <line
                  x1={0}
                  y1={p.y}
                  x2="100%"
                  y2={p.y}
                  stroke={stroke}
                  strokeWidth={width}
                  strokeDasharray={dash??'4 3'} strokeLinecap={cap}
                />
                <circle cx={p.x} cy={p.y} r={isSelected ? 5 : 3.5} fill={stroke} />
                {isSelected && (
                  <circle cx={p.x} cy={p.y} r={8} fill="none" stroke={stroke} strokeWidth={1.5} />
                )}
                <rect x="94%" y={p.y - 9} width="55" height="18" rx="3" fill="#1e222d" stroke={stroke} strokeDasharray={dash} strokeWidth="1" />
                <text x="94.5%" y={p.y + 3.5} fill="#d1d4dc" fontSize="10" fontFamily="monospace" fontWeight="bold">
                  {drawing.points[0].price.toFixed(2)}
                </text>
              </g>
            );
          }

          // 2. HORIZONTAL RAY (Alt + J)
          if (drawing.type === 'horizontal_ray') {
            const p = getCoordinates(drawing.points[0]);
            if (!p) return null;
            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer"
                onClick={e=>handleDrawingClick(e,drawing)}
              >
                <line
                  x1={p.x}
                  y1={p.y}
                  x2="100%"
                  y2={p.y}
                  stroke={stroke} strokeDasharray={dash} strokeLinecap={cap}
                  strokeWidth={width}
                />
                <circle cx={p.x} cy={p.y} r={isSelected ? 5 : 3.5} fill={stroke} />
                {isSelected && (
                  <circle cx={p.x} cy={p.y} r={8} fill="none" stroke={stroke} strokeWidth={1.5} />
                )}
              </g>
            );
          }

          // 3. VERTICAL LINE (Alt + V)
          if (drawing.type === 'vertical') {
            const p = getCoordinates(drawing.points[0]);
            if (!p) return null;
            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer"
                onClick={e=>handleDrawingClick(e,drawing)}
              >
                <line
                  x1={p.x}
                  y1={0}
                  x2={p.x}
                  y2="100%"
                  stroke={stroke}
                  strokeWidth={width}
                  strokeDasharray={dash??'4 3'} strokeLinecap={cap}
                />
                <circle cx={p.x} cy={p.y} r={isSelected ? 5 : 3.5} fill={stroke} />
                {isSelected && (
                  <circle cx={p.x} cy={p.y} r={8} fill="none" stroke={stroke} strokeWidth={1.5} />
                )}
              </g>
            );
          }

          // 4. CROSSLINE (Alt + C)
          if (drawing.type === 'crossline') {
            const p = getCoordinates(drawing.points[0]);
            if (!p) return null;
            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer"
                onClick={e=>handleDrawingClick(e,drawing)}
              >
                <line x1={0} y1={p.y} x2="100%" y2={p.y} stroke={stroke} strokeWidth={width} strokeDasharray={dash??'3 3'} strokeLinecap={cap} />
                <line x1={p.x} y1={0} x2={p.x} y2="100%" stroke={stroke} strokeWidth={width} strokeDasharray={dash??'3 3'} strokeLinecap={cap} />
                <circle cx={p.x} cy={p.y} r={4} fill={stroke} />
                {isSelected && <circle cx={p.x} cy={p.y} r={8} fill="none" stroke={stroke} strokeWidth={1.5} />}
              </g>
            );
          }

          // 5. TRENDLINE (Alt + T)
          if (drawing.type === 'trendline' && drawing.points.length >= 2) {
            const p1 = getCoordinates(drawing.points[0]);
            const p2 = getCoordinates(drawing.points[1]);
            if (!p1 || !p2) return null;

            const deltaPrice = drawing.points[1].price - drawing.points[0].price;
            const pctChange = ((deltaPrice / drawing.points[0].price) * 100).toFixed(2);

            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer"
                onClick={e=>handleDrawingClick(e,drawing)}
              >
                <line
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke={stroke} strokeDasharray={dash} strokeLinecap={cap}
                  strokeWidth={width}
                />
                <circle cx={p1.x} cy={p1.y} r={isSelected ? 5 : 3.5} fill={stroke} />
                <circle cx={p2.x} cy={p2.y} r={isSelected ? 5 : 3.5} fill={stroke} />

                {isSelected && (
                  <g transform={`translate(${(p1.x + p2.x) / 2}, ${(p1.y + p2.y) / 2 - 12})`}>
                    <rect x="-35" y="-12" width="70" height="18" rx="4" fill="#131722" stroke={stroke} strokeDasharray={dash} strokeWidth="1" />
                    <text x="0" y="0" fill="#d1d4dc" fontSize="10" fontFamily="monospace" fontWeight="bold" textAnchor="middle">
                      {deltaPrice > 0 ? '+' : ''}
                      {deltaPrice.toFixed(2)} ({pctChange}%)
                    </text>
                  </g>
                )}
              </g>
            );
          }

          // 6. RAY
          if (drawing.type === 'ray' && drawing.points.length >= 2) {
            const p1 = getCoordinates(drawing.points[0]);
            const p2 = getCoordinates(drawing.points[1]);
            if (!p1 || !p2) return null;

            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const len = Math.hypot(dx, dy) || 1;
            const targetX = p1.x + (dx / len) * 4000;
            const targetY = p1.y + (dy / len) * 4000;

            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer"
                onClick={e=>handleDrawingClick(e,drawing)}
              >
                <line
                  x1={p1.x}
                  y1={p1.y}
                  x2={targetX}
                  y2={targetY}
                  stroke={stroke} strokeDasharray={dash} strokeLinecap={cap}
                  strokeWidth={width}
                />
                <circle cx={p1.x} cy={p1.y} r={4} fill={stroke} />
                <circle cx={p2.x} cy={p2.y} r={4} fill={stroke} />
              </g>
            );
          }

          // 7. INFO LINE (Comprehensive TradingView Info Badge)
          if (drawing.type === 'info_line' && drawing.points.length >= 2) {
            const p1 = getCoordinates(drawing.points[0]);
            const p2 = getCoordinates(drawing.points[1]);
            if (!p1 || !p2) return null;

            const deltaPrice = drawing.points[1].price - drawing.points[0].price;
            const pctChange = ((deltaPrice / drawing.points[0].price) * 100).toFixed(2);
            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const pixelDist = Math.round(Math.hypot(dx, dy));
            const angleRad = Math.atan2(-dy, dx);
            const angleDeg = (angleRad * (180 / Math.PI)).toFixed(1);
            const midX = (p1.x + p2.x) / 2;
            const midY = (p1.y + p2.y) / 2;

            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer"
                onClick={e=>handleDrawingClick(e,drawing)}
              >
                <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke={stroke} strokeDasharray={dash} strokeLinecap={cap} strokeWidth={width} />
                <circle cx={p1.x} cy={p1.y} r={4} fill={stroke} />
                <circle cx={p2.x} cy={p2.y} r={4} fill={stroke} />

                {/* Info Card attached at midpoint */}
                <g transform={`translate(${midX}, ${midY - 28})`}>
                  <rect x="-65" y="-16" width="130" height="34" rx="5" fill="#171b26" stroke={stroke} strokeDasharray={dash} strokeWidth="1.2" filter="drop-shadow(0 2px 6px rgba(0,0,0,0.5))" />
                  <text x="0" y="-3" fill="#ffffff" fontSize="10" fontFamily="monospace" fontWeight="bold" textAnchor="middle">
                    {deltaPrice >= 0 ? '+' : ''}{deltaPrice.toFixed(2)} ({pctChange}%)
                  </text>
                  <text x="0" y="10" fill="#787b86" fontSize="9" fontFamily="monospace" textAnchor="middle">
                    {pixelDist}px • {angleDeg}°
                  </text>
                </g>
              </g>
            );
          }

          // 8. EXTENDED LINE (Extends infinitely in both directions)
          if (drawing.type === 'extended_line' && drawing.points.length >= 2) {
            const p1 = getCoordinates(drawing.points[0]);
            const p2 = getCoordinates(drawing.points[1]);
            if (!p1 || !p2) return null;

            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const len = Math.hypot(dx, dy) || 1;
            const x1 = p1.x - (dx / len) * 4000;
            const y1 = p1.y - (dy / len) * 4000;
            const x2 = p2.x + (dx / len) * 4000;
            const y2 = p2.y + (dy / len) * 4000;

            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer"
                onClick={e=>handleDrawingClick(e,drawing)}
              >
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={stroke} strokeDasharray={dash} strokeLinecap={cap} strokeWidth={width} />
                <circle cx={p1.x} cy={p1.y} r={4} fill={stroke} />
                <circle cx={p2.x} cy={p2.y} r={4} fill={stroke} />
              </g>
            );
          }

          // 9. TREND ANGLE (Displays angle arc & degrees)
          if (drawing.type === 'trend_angle' && drawing.points.length >= 2) {
            const p1 = getCoordinates(drawing.points[0]);
            const p2 = getCoordinates(drawing.points[1]);
            if (!p1 || !p2) return null;

            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const angleDeg = (-Math.atan2(dy, dx) * (180 / Math.PI)).toFixed(1);
            const arcRadius = 32;

            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer"
                onClick={e=>handleDrawingClick(e,drawing)}
              >
                <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke={stroke} strokeDasharray={dash} strokeLinecap={cap} strokeWidth={width} />
                {/* Horizontal reference baseline */}
                <line x1={p1.x} y1={p1.y} x2={p1.x + 60} y2={p1.y} stroke="#787b86" strokeWidth={1} strokeDasharray="3 3" />
                <circle cx={p1.x} cy={p1.y} r={4} fill={stroke} />
                <circle cx={p2.x} cy={p2.y} r={4} fill={stroke} />

                {/* Angle Arc */}
                <path
                  d={`M ${p1.x + arcRadius} ${p1.y} A ${arcRadius} ${arcRadius} 0 0 ${dy < 0 ? 0 : 1} ${
                    p1.x + Math.cos(-Number(angleDeg) * (Math.PI / 180)) * arcRadius
                  } ${p1.y + Math.sin(-Number(angleDeg) * (Math.PI / 180)) * arcRadius}`}
                  fill="none"
                  stroke={stroke} strokeDasharray={dash}
                  strokeWidth="1.5"
                />

                <rect x={p1.x + 40} y={p1.y - 18} width="48" height="18" rx="3" fill="#131722" stroke={stroke} strokeDasharray={dash} strokeWidth="1" />
                <text x={p1.x + 64} y={p1.y - 6} fill="#ffffff" fontSize="10" fontFamily="monospace" fontWeight="bold" textAnchor="middle">
                  {angleDeg}°
                </text>
              </g>
            );
          }

          // 10. BENDLINE (Adobe Flash / Animate style bendable Bézier line with Snap target!)
          if (drawing.type === 'bendline' && drawing.points.length >= 2) {
            const p0 = getCoordinates(drawing.points[0]);
            const p1 = getCoordinates(drawing.points[1]);
            if (!p0 || !p1) return null;

            const pc = drawing.controlPoint
              ? getCoordinates(drawing.controlPoint)
              : { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
            if (!pc) return null;

            const pathD = `M ${p0.x} ${p0.y} Q ${pc.x} ${pc.y} ${p1.x} ${p1.y}`;
            const isHovered = hoveredBendInfo?.drawingId === drawing.id;

            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer group"
                onClick={e=>handleDrawingClick(e,drawing)}
              >
                {/* Thick transparent hit-box path for effortless Adobe Flash/Animate hovering & dragging */}
                <path
                  d={pathD}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={20}
                  className="cursor-pointer"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    const rect = containerRef.current?.getBoundingClientRect();
                    if (!rect) return;
                    const clickX = e.clientX - rect.left;
                    const clickY = e.clientY - rect.top;
                    const closest = findClosestPointOnBendlines(clickX, clickY, 20);
                    bendDragRef.current = {
                      drawingId: drawing.id,
                      type: 'bend',
                      t: closest ? closest.t : 0.5,
                    };
                    setIsBending(true);
                    setSelectedDrawingId(drawing.id);
                  }}
                />

                {/* Primary visible Bézier curve */}
                <path
                  d={pathD}
                  fill="none"
                  stroke={stroke} strokeDasharray={dash}
                  strokeWidth={width}
                  strokeLinecap={cap??"round"}
                />

                {/* Endpoints */}
                <circle cx={p0.x} cy={p0.y} r={isSelected ? 5.5 : 4} fill={stroke} stroke="#ffffff" strokeWidth={1} />
                <circle cx={p1.x} cy={p1.y} r={isSelected ? 5.5 : 4} fill={stroke} stroke="#ffffff" strokeWidth={1} />

                {/* Interactive Apex Bend Handle (like Flash / Animate control handle) */}
                {(isSelected || isHovered) && (
                  <g>
                    {/* Dashed control guide when selected */}
                    <line x1={(p0.x + p1.x) / 2} y1={(p0.y + p1.y) / 2} x2={pc.x} y2={pc.y} stroke={stroke} strokeWidth={width} strokeDasharray={dash??'3 3'} strokeLinecap={cap} opacity={0.6} />
                    <circle
                      cx={pc.x}
                      cy={pc.y}
                      r={isSelected ? 5.5 : 4.5}
                      fill="#089981"
                      stroke="#ffffff"
                      strokeWidth={1.5}
                      className="cursor-pointer"
                      title="Drag to bend"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        bendDragRef.current = {
                          drawingId: drawing.id,
                          type: 'bend',
                          t: 0.5,
                        };
                        setIsBending(true);
                        setSelectedDrawingId(drawing.id);
                      }}
                    />
                  </g>
                )}
              </g>
            );
          }

          // 11. PARALLEL CHANNEL
          if (drawing.type === 'parallel_channel' && drawing.points.length >= 2) {
            const p0 = getCoordinates(drawing.points[0]);
            const p1 = getCoordinates(drawing.points[1]);
            if (!p0 || !p1) return null;

            const p2 = drawing.points[2] ? getCoordinates(drawing.points[2]) : null;
            // Default offset perpendicular
            const defaultOffY = 40;
            const offX = p2 ? p2.x - p0.x : 0;
            const offY = p2 ? p2.y - p0.y : defaultOffY;

            const p0_2 = { x: p0.x + offX, y: p0.y + offY };
            const p1_2 = { x: p1.x + offX, y: p1.y + offY };
            const mid0 = { x: (p0.x + p0_2.x) / 2, y: (p0.y + p0_2.y) / 2 };
            const mid1 = { x: (p1.x + p1_2.x) / 2, y: (p1.y + p1_2.y) / 2 };

            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer"
                onClick={e=>handleDrawingClick(e,drawing)}
              >
                {/* Shaded polygon */}
                <polygon
                  points={`${p0.x},${p0.y} ${p1.x},${p1.y} ${p1_2.x},${p1_2.y} ${p0_2.x},${p0_2.y}`}
                  fill={stroke}
                  fillOpacity={0.15}
                />
                {/* Baseline */}
                <line x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} stroke={stroke} strokeDasharray={dash} strokeLinecap={cap} strokeWidth={width} />
                {/* Parallel line */}
                <line x1={p0_2.x} y1={p0_2.y} x2={p1_2.x} y2={p1_2.y} stroke={stroke} strokeDasharray={dash} strokeLinecap={cap} strokeWidth={width} />
                {/* 50% Midline */}
                <line x1={mid0.x} y1={mid0.y} x2={mid1.x} y2={mid1.y} stroke={stroke} strokeWidth={width} strokeDasharray={dash??'4 3'} strokeLinecap={cap} />

                <circle cx={p0.x} cy={p0.y} r={4} fill={stroke} />
                <circle cx={p1.x} cy={p1.y} r={4} fill={stroke} />
                {p2 && <circle cx={p2.x} cy={p2.y} r={4} fill={stroke} />}
              </g>
            );
          }

          // 12. REGRESSION TREND (real linear regression over candles in range)
          if (drawing.type === 'regression_trend' && drawing.points.length >= 2) {
            const reg = regressionFor(drawing.points[0].time, drawing.points[1].time);
            const rp0 = reg ? { time: drawing.points[0].time, price: reg.priceAt(drawing.points[0].time) } : drawing.points[0];
            const rp1 = reg ? { time: drawing.points[1].time, price: reg.priceAt(drawing.points[1].time) } : drawing.points[1];
            const p0 = getCoordinates(rp0);
            const p1 = getCoordinates(rp1);
            if (!p0 || !p1) return null;

            const channelHeight = reg && series
              ? Math.abs((series.priceToCoordinate(rp0.price + 2 * reg.sigma) ?? p0.y) - p0.y)
              : 36;

            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer"
                onClick={e=>handleDrawingClick(e,drawing)}
              >
                {/* Shaded band */}
                <polygon
                  points={`${p0.x},${p0.y - channelHeight} ${p1.x},${p1.y - channelHeight} ${p1.x},${p1.y + channelHeight} ${p0.x},${p0.y + channelHeight}`}
                  fill={stroke}
                  fillOpacity={0.14}
                />
                {/* Central regression line */}
                <line x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} stroke={stroke} strokeDasharray={dash} strokeLinecap={cap} strokeWidth={width} />
                {/* Upper band (+2 sigma) */}
                <line x1={p0.x} y1={p0.y - channelHeight} x2={p1.x} y2={p1.y - channelHeight} stroke={stroke} strokeWidth={width} strokeDasharray={dash??'3 3'} strokeLinecap={cap} />
                {/* Lower band (-2 sigma) */}
                <line x1={p0.x} y1={p0.y + channelHeight} x2={p1.x} y2={p1.y + channelHeight} stroke={stroke} strokeWidth={width} strokeDasharray={dash??'3 3'} strokeLinecap={cap} />
                <circle cx={p0.x} cy={p0.y} r={4} fill={stroke} />
                <circle cx={p1.x} cy={p1.y} r={4} fill={stroke} />
              </g>
            );
          }

          // 13. FLAT TOP / BOTTOM
          if (drawing.type === 'flat_top_bottom' && drawing.points.length >= 2) {
            const p0 = getCoordinates(drawing.points[0]);
            const p1 = getCoordinates(drawing.points[1]);
            if (!p0 || !p1) return null;

            const p2 = drawing.points[2] ? getCoordinates(drawing.points[2]) : { x: p1.x, y: p0.y - 40 };
            if (!p2) return null;

            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer"
                onClick={e=>handleDrawingClick(e,drawing)}
              >
                <polygon points={`${p0.x},${p0.y} ${p1.x},${p1.y} ${p1.x},${p2.y} ${p0.x},${p2.y}`} fill={stroke} fillOpacity={0.15} />
                {/* Sloped baseline */}
                <line x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} stroke={stroke} strokeDasharray={dash} strokeLinecap={cap} strokeWidth={width} />
                {/* Flat horizontal line */}
                <line x1={p0.x} y1={p2.y} x2={p1.x} y2={p2.y} stroke={stroke} strokeDasharray={dash} strokeLinecap={cap} strokeWidth={width} />
                <circle cx={p0.x} cy={p0.y} r={4} fill={stroke} />
                <circle cx={p1.x} cy={p1.y} r={4} fill={stroke} />
                <circle cx={p2.x} cy={p2.y} r={4} fill={stroke} />
              </g>
            );
          }

          // 14. DISJOINT CHANNEL
          if (drawing.type === 'disjoint_channel' && drawing.points.length >= 2) {
            const p0 = getCoordinates(drawing.points[0]);
            const p1 = getCoordinates(drawing.points[1]);
            if (!p0 || !p1) return null;

            const p2 = drawing.points[2] ? getCoordinates(drawing.points[2]) : { x: p1.x, y: p1.y + 60 };
            if (!p2) return null;

            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer"
                onClick={e=>handleDrawingClick(e,drawing)}
              >
                <polygon points={`${p0.x},${p0.y} ${p1.x},${p1.y} ${p2.x},${p2.y}`} fill={stroke} fillOpacity={0.15} />
                <line x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} stroke={stroke} strokeDasharray={dash} strokeLinecap={cap} strokeWidth={width} />
                <line x1={p0.x} y1={p0.y} x2={p2.x} y2={p2.y} stroke={stroke} strokeDasharray={dash} strokeLinecap={cap} strokeWidth={width} />
                <circle cx={p0.x} cy={p0.y} r={4} fill={stroke} />
                <circle cx={p1.x} cy={p1.y} r={4} fill={stroke} />
                <circle cx={p2.x} cy={p2.y} r={4} fill={stroke} />
              </g>
            );
          }

          // 15-18. PITCHFORKS (Pitchfork, Schiff, Modified Schiff, Inside)
          if (
            ['pitchfork', 'schiff_pitchfork', 'modified_schiff_pitchfork', 'inside_pitchfork'].includes(
              drawing.type
            ) &&
            drawing.points.length >= 2
          ) {
            const p0 = getCoordinates(drawing.points[0]);
            const p1 = getCoordinates(drawing.points[1]);
            if (!p0 || !p1) return null;

            const p2 = drawing.points[2] ? getCoordinates(drawing.points[2]) : { x: p1.x, y: p1.y + 70 };
            if (!p2) return null;

            const midSwing = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
            let origin = p0;

            if (drawing.type === 'schiff_pitchfork') {
              origin = { x: p0.x, y: (p0.y + midSwing.y) / 2 };
            } else if (drawing.type === 'modified_schiff_pitchfork') {
              origin = { x: (p0.x + midSwing.x) / 2, y: (p0.y + midSwing.y) / 2 };
            } else if (drawing.type === 'inside_pitchfork') {
              origin = midSwing;
            }

            const dx = midSwing.x - origin.x;
            const dy = midSwing.y - origin.y;
            const len = Math.hypot(dx, dy) || 1;
            const extLen = 2000;
            const medianEnd = { x: origin.x + (dx / len) * extLen, y: origin.y + (dy / len) * extLen };
            const prong1End = { x: p1.x + (dx / len) * extLen, y: p1.y + (dy / len) * extLen };
            const prong2End = { x: p2.x + (dx / len) * extLen, y: p2.y + (dy / len) * extLen };

            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer"
                onClick={e=>handleDrawingClick(e,drawing)}
              >
                {/* Prongs & Median */}
                <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke={stroke} strokeWidth={width} strokeDasharray={dash??'3 3'} strokeLinecap={cap} />
                <line x1={origin.x} y1={origin.y} x2={medianEnd.x} y2={medianEnd.y} stroke={stroke} strokeDasharray={dash} strokeLinecap={cap} strokeWidth={width} />
                <line x1={p1.x} y1={p1.y} x2={prong1End.x} y2={prong1End.y} stroke={stroke} strokeDasharray={dash} strokeLinecap={cap} strokeWidth={width} />
                <line x1={p2.x} y1={p2.y} x2={prong2End.x} y2={prong2End.y} stroke={stroke} strokeDasharray={dash} strokeLinecap={cap} strokeWidth={width} />

                <circle cx={origin.x} cy={origin.y} r={4} fill={stroke} />
                <circle cx={p1.x} cy={p1.y} r={4} fill={stroke} />
                <circle cx={p2.x} cy={p2.y} r={4} fill={stroke} />
              </g>
            );
          }

          // 19. RECTANGLE
          if (drawing.type === 'rectangle' && drawing.points.length >= 2) {
            const p1 = getCoordinates(drawing.points[0]);
            const p2 = getCoordinates(drawing.points[1]);
            if (!p1 || !p2) return null;

            const x = Math.min(p1.x, p2.x);
            const y = Math.min(p1.y, p2.y);
            const rectWidth = Math.abs(p2.x - p1.x);
            const height = Math.abs(p2.y - p1.y);

            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer"
                onClick={e=>handleDrawingClick(e,drawing)}
              >
                <rect
                  x={x}
                  y={y}
                  width={rectWidth}
                  height={height}
                  fill={stroke}
                  fillOpacity={0.15}
                  stroke={stroke} strokeDasharray={dash}
                  strokeWidth={width}
                />
              </g>
            );
          }

          // 20. FIBONACCI RETRACEMENT
          if (drawing.type === 'fibonacci' && drawing.points.length >= 2) {
            const p1 = getCoordinates(drawing.points[0]);
            const p2 = getCoordinates(drawing.points[1]);
            if (!p1 || !p2) return null;

            const levels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1.0];
            const colors = ['#787b86', '#f23645', '#ff9800', '#089981', '#2962ff', '#9c27b0', '#787b86'];
            const startY = p1.y;
            const endY = p2.y;
            const diffY = endY - startY;

            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer"
                onClick={e=>handleDrawingClick(e,drawing)}
              >
                {levels.map((lvl, idx) => {
                  const y = startY + diffY * lvl;
                  const price = drawing.points[0].price + (drawing.points[1].price - drawing.points[0].price) * lvl;
                  return (
                    <g key={lvl}>
                      <line
                        x1={Math.min(p1.x, p2.x)}
                        y1={y}
                        x2="100%"
                        y2={y}
                        stroke={drawing.color||colors[idx]||stroke}
                        strokeWidth={width}
                        strokeDasharray={dash??(lvl === 0.5 ? 'none' : '3 2')} strokeLinecap={cap}
                      />
                      <text
                        x={Math.min(p1.x, p2.x) + 4}
                        y={y - 3}
                        fill={drawing.color||colors[idx]||stroke}
                        fontSize="10"
                        fontFamily="monospace"
                      >
                        {lvl} ({price.toFixed(2)})
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          }

          // 21. MEASURE
          if (drawing.type === 'measure' && drawing.points.length >= 2) {
            const p1 = getCoordinates(drawing.points[0]);
            const p2 = getCoordinates(drawing.points[1]);
            if (!p1 || !p2) return null;

            const x = Math.min(p1.x, p2.x);
            const y = Math.min(p1.y, p2.y);
            const w = Math.abs(p2.x-p1.x);
            const h = Math.abs(p2.y-p1.y);
            const color=drawing.points[1].price>=drawing.points[0].price?'#21be91':'#e86b7c';
            return (
              <g key={drawing.id} className="pointer-events-auto cursor-pointer"
                onClick={e=>{e.stopPropagation();handleDrawingClick(e,drawing);}}
                onDoubleClick={e=>handleDrawingDoubleClick(e,drawing)}
                onContextMenu={e=>handleDrawingContextMenu(e,drawing)}>
                <rect x={x} y={y} width={Math.max(1,w)} height={Math.max(1,h)}
                  fill={color} fillOpacity={0.14} stroke={stroke}
                  strokeWidth={width} strokeDasharray={dash??'4 3'} strokeLinecap={cap}/>
                <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y}
                  stroke={stroke} strokeWidth={width} strokeDasharray={dash} strokeLinecap={cap}/>
                <circle cx={p1.x} cy={p1.y} r={isSelected?6:4} fill={color} stroke="#e4edfc" strokeWidth={1}/>
                <circle cx={p2.x} cy={p2.y} r={isSelected?6:4} fill={color} stroke="#e4edfc" strokeWidth={1}/>
                {!areDrawingsLocked&&[p1,p2].map((point,index)=>
                  <circle key={index} cx={point.x} cy={point.y} r={13}
                    fill="transparent" className="pointer-events-auto cursor-grab touch-none"
                    aria-label={'Drag ruler endpoint '+(index+1)}
                    onPointerDown={e=>{
                      e.stopPropagation();e.preventDefault();
                      rulerEndpointDragRef.current={drawingId:drawing.id,index,pointerId:e.pointerId};
                      setSelectedDrawingId(drawing.id);
                      try{e.currentTarget.setPointerCapture(e.pointerId);}catch{}
                    }}/>
                )}
              </g>
            );
          }

          // 22. TEXT
          if (drawing.type === 'text') {
            const p = getCoordinates(drawing.points[0]);
            if (!p) return null;
            return (
              <g
                key={drawing.id}
                className="pointer-events-auto cursor-pointer"
                onClick={e=>handleDrawingClick(e,drawing)}
                onDoubleClick={e=>handleDrawingDoubleClick(e,drawing)}
              >
                <rect
                  x={p.x - 4}
                  y={p.y - 18}
                  width={(drawing.text?.length || 4) * 8 + 16}
                  height={24}
                  fill="#1e222d"
                  stroke={stroke}
                  strokeWidth={width} strokeDasharray={dash} strokeLinecap={cap}
                  rx={4}
                />
                <text x={p.x + 4} y={p.y - 2} fill={stroke} fontSize="12" fontWeight="500">
                  {drawing.text || 'Text'}
                </text>
              </g>
            );
          }

            return null;
          };

          const withLineHitAreas=(node:React.ReactNode):React.ReactNode=>{
            if(!React.isValidElement(node))return node;
            const el=node as React.ReactElement<any>,props=el.props;
            if((el.type==='line'||el.type==='path')&&props.stroke===stroke){
              return <React.Fragment key={el.key??undefined}>{el}
                {React.cloneElement(el,{stroke:'transparent',strokeDasharray:'none',strokeWidth:Math.max(10,width),fill:'none',
                  pointerEvents:'stroke',className:'pointer-events-auto', 'aria-hidden':true,'data-drawing-hit-area':'true'})}
              </React.Fragment>;
            }
            return props.children?React.cloneElement(el,{},React.Children.map(props.children,withLineHitAreas)):el;
          };
          const content = renderDrawingContent();
          if (!content) return null;

          return (
            <g
              key={drawing.id}
              data-drawing-id={drawing.id} data-drawing-type={drawing.type}
              className="pointer-events-auto cursor-pointer"
              onClick={(e) => handleDrawingClick(e, drawing)}
              onDoubleClick={(e) => handleDrawingDoubleClick(e, drawing)}
              onContextMenu={(e) => handleDrawingContextMenu(e, drawing)}
              onPointerDown={(e) => { placementClick.current=false; startLongPress(e, drawing); startBodyDrag(e, drawing); }}
              onPointerUp={() => cancelLongPress()}
              onPointerLeave={() => cancelLongPress()}
            >
              {withLineHitAreas(content)}
            </g>
          );
        })}

        {/* Anchor handles for the selected drawing: drag to reshape */}
        {selectedDrawingId && !areDrawingsLocked && !isInteractiveDrawing && (() => {
          const sel = drawings.find(d => d.id === selectedDrawingId);
          if (!sel) return null;
          const handles: React.ReactNode[] = [];
          sel.points.forEach((pt, i) => {
            const c = getCoordinates(pt); if (!c) return;
            handles.push(
              <g key={'pt' + i} data-anchor="point" className="pointer-events-auto cursor-grab touch-none"
                onPointerDown={e => { e.stopPropagation(); e.preventDefault(); cancelLongPress();
                  const start = getPointFromClientXY(e.clientX, e.clientY); if (!start) return;
                  dragRef.current = { drawingId: sel.id, mode: 'point', index: i,
                    pointerId: e.pointerId, start, orig: sel, moved: true };
                  try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch {} }}>
                <circle cx={c.x} cy={c.y} r={11} fill="transparent" />
                <circle cx={c.x} cy={c.y} r={5} fill="#fff" stroke={sel.color || '#2962ff'} strokeWidth={2} />
              </g>);
          });
          if (sel.type === 'bendline' && sel.controlPoint) {
            const c = getCoordinates(sel.controlPoint);
            if (c) handles.push(
              <g key="ctrl" data-anchor="control" className="pointer-events-auto cursor-grab touch-none"
                onPointerDown={e => { e.stopPropagation(); e.preventDefault(); cancelLongPress();
                  const start = getPointFromClientXY(e.clientX, e.clientY); if (!start) return;
                  dragRef.current = { drawingId: sel.id, mode: 'control',
                    pointerId: e.pointerId, start, orig: sel, moved: true };
                  try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch {} }}>
                <circle cx={c.x} cy={c.y} r={11} fill="transparent" />
                <circle cx={c.x} cy={c.y} r={5} fill="#089981" stroke="#fff" strokeWidth={2} />
              </g>);
          }
          return <g>{handles}</g>;
        })()}

        {/* ---------------------------------------------------------------- */}
        {/* LIVE PREVIEW WHILE DRAWING IN PROGRESS                           */}
        {/* ---------------------------------------------------------------- */}
        {inProgressPoints.length > 0 && cursorPos && (
          <g data-testid="drawing-draft-preview" pointerEvents="none">
            {(() => {
              const p0 = getCoordinates(inProgressPoints[0]);
              if (!p0) return null;

              // Line tools: trendline, ray, info_line, extended_line, trend_angle, bendline
              if (
                [
                  'trendline',
                  'ray',
                  'info_line',
                  'extended_line',
                  'trend_angle',
                  'bendline',
                  'regression_trend',
                ].includes(activeTool)
              ) {
                const curPt = getPointFromCoords(cursorPos.x,cursorPos.y,lastPointer.current?.shiftKey);
                const dPrice = curPt ? curPt.price - inProgressPoints[0].price : 0;
                const pct = curPt && inProgressPoints[0].price !== 0
                  ? (dPrice / inProgressPoints[0].price * 100).toFixed(2) : '0.00';
                const ang = (-Math.atan2(cursorPos.y - p0.y, cursorPos.x - p0.x) * 180 / Math.PI).toFixed(1);
                return (
                  <g data-drawing-preview="true">
                    <line
                      x1={p0.x}
                      y1={p0.y}
                      x2={cursorPos.x}
                      y2={cursorPos.y}
                      stroke={currentColor}
                      strokeWidth={2}
                      strokeDasharray="4 2"
                    />
                    <circle cx={p0.x} cy={p0.y} r={4} fill={currentColor} />
                    <circle cx={cursorPos.x} cy={cursorPos.y} r={4} fill={currentColor} />
                    {activeTool === 'info_line' && curPt && (
                      <text x={(p0.x + cursorPos.x) / 2} y={(p0.y + cursorPos.y) / 2 - 10}
                        fill="#d1d4dc" fontSize="10" fontFamily="monospace" textAnchor="middle">
                        {dPrice >= 0 ? '+' : ''}{dPrice.toFixed(priceDigits)} ({pct}%)
                      </text>
                    )}
                    {activeTool === 'trend_angle' && (
                      <text x={p0.x + 44} y={p0.y - 8} fill="#d1d4dc" fontSize="10"
                        fontFamily="monospace" textAnchor="middle">{ang}°</text>
                    )}
                  </g>
                );
              }

              // 3-point tools in progress
              if (inProgressPoints.length === 1 && !['rectangle','measure','fibonacci'].includes(activeTool)) {
                return (
                  <line
                    x1={p0.x}
                    y1={p0.y}
                    x2={cursorPos.x}
                    y2={cursorPos.y}
                    stroke={currentColor}
                    strokeWidth={2}
                    strokeDasharray="4 2"
                  />
                );
              }

              if (inProgressPoints.length === 2) {
                const p1 = getCoordinates(inProgressPoints[1]);
                if (!p1) return null;
                const isChannelTool = ['parallel_channel', 'flat_top_bottom', 'disjoint_channel'].includes(activeTool);
                const isForkTool = ['pitchfork', 'schiff_pitchfork', 'modified_schiff_pitchfork', 'inside_pitchfork'].includes(activeTool);
                return (
                  <g>
                    <line x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} stroke={currentColor} strokeWidth={2} />
                    <line x1={p1.x} y1={p1.y} x2={cursorPos.x} y2={cursorPos.y} stroke={currentColor} strokeWidth={1.5} strokeDasharray="3 3" />
                    {isChannelTool && (
                      <line x1={p0.x + (cursorPos.x - p1.x)} y1={p0.y + (cursorPos.y - p1.y)}
                        x2={cursorPos.x} y2={cursorPos.y} stroke={currentColor} strokeWidth={1.5} strokeDasharray="3 3" />
                    )}
                    {isForkTool && (
                      <line x1={p0.x} y1={p0.y} x2={(p1.x + cursorPos.x) / 2} y2={(p1.y + cursorPos.y) / 2}
                        stroke={currentColor} strokeWidth={1.5} strokeDasharray="3 3" />
                    )}
                    <circle cx={p0.x} cy={p0.y} r={4} fill={currentColor} />
                    <circle cx={p1.x} cy={p1.y} r={4} fill={currentColor} />
                  </g>
                );
              }

              // Rectangles / Measure
              if (activeTool === 'rectangle' || activeTool === 'measure') {
                const x = Math.min(p0.x, cursorPos.x);
                const y = Math.min(p0.y, cursorPos.y);
                const w = Math.abs(cursorPos.x - p0.x);
                const h = Math.abs(cursorPos.y - p0.y);
                return (
                  <g>
                    <rect x={x} y={y} width={Math.max(1,w)} height={Math.max(1,h)}
                      fill={currentColor} fillOpacity={0.15} stroke={currentColor}
                      strokeWidth={1.5} strokeDasharray="4 2"/>
                    {activeTool==='measure'&&(()=>{
                      const current=getPointFromCoords(cursorPos.x,cursorPos.y,lastPointer.current?.shiftKey);
                      if(!current)return null;
                      const metrics=rulerMetrics(inProgressPoints[0],current,candles,priceDigits);
                      return <g>
                        <circle cx={p0.x} cy={p0.y} r={3} fill={currentColor}/>
                        <circle cx={cursorPos.x} cy={cursorPos.y} r={3} fill={currentColor}/>
                        <text x={Math.max(4,Math.min((containerRef.current?.clientWidth||320)-168,x))}
                          y={Math.max(14,y-7)} fontSize="10" fill="#edf3fe" fontFamily="monospace">
                          {metrics.priceLabel} · {metrics.percentLabel} · {metrics.timeLabel}
                        </text>
                      </g>;
                    })()}
                  </g>
                );
              }

              // Fibonacci: live level preview
              if (activeTool === 'fibonacci') {
                const cur = getPointFromCoords(cursorPos.x,cursorPos.y,lastPointer.current?.shiftKey);
                const levels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
                return (
                  <g>
                    <line x1={p0.x} y1={p0.y} x2={cursorPos.x} y2={cursorPos.y}
                      stroke={currentColor} strokeWidth={1.5} strokeDasharray="2 2" />
                    {cur && levels.map(lvl => {
                      const price = inProgressPoints[0].price + (cur.price - inProgressPoints[0].price) * lvl;
                      const y = p0.y + (cursorPos.y - p0.y) * lvl;
                      return <g key={lvl}>
                        <line x1={Math.min(p0.x, cursorPos.x)} y1={y} x2={Math.max(p0.x, cursorPos.x)} y2={y}
                          stroke={currentColor} strokeWidth={1} strokeDasharray="3 2" opacity={0.8} />
                        <text x={Math.min(p0.x, cursorPos.x) + 4} y={y - 3} fill={currentColor}
                          fontSize="10" fontFamily="monospace">{lvl} ({price.toFixed(priceDigits)})</text>
                      </g>;
                    })}
                  </g>
                );
              }

              return null;
            })()}
          </g>
        )}

        {/* ---------------------------------------------------------------- */}
        {/* MAGNETIC SNAP INDICATOR FOR BENDLINE                             */}
        {/* "Additionally, the user can snap the edge of other lines to ANY point on a bendline if it is close enough" */}
        {/* ---------------------------------------------------------------- */}
        {activeSnap && (
          <g transform={`translate(${activeSnap.x}, ${activeSnap.y})`} className="pointer-events-none">
            {/* Clean snapping indicator without text box */}
            <circle cx="0" cy="0" r="10" fill="none" stroke="#2962ff" strokeWidth="1.5" strokeDasharray="3 2" opacity="0.9" />
            <circle cx="0" cy="0" r="4" fill="#2962ff" fillOpacity="0.4" stroke="#ffffff" strokeWidth="1.5" />
            <circle cx="0" cy="0" r="1.5" fill="#ffffff" />
          </g>
        )}
      </svg>

      {/* A click on an existing drawing opens one compact styling strip. */}
      {selectedDrawingId && !areDrawingsLocked && !isInteractiveDrawing && !editingTextId && inProgressPoints.length===0 && (() => {
        const selected=drawings.find(d=>d.id===selectedDrawingId);
        if(!selected)return null;
        const points=selected.points.map(getCoordinates).filter((p):p is {x:number;y:number}=>p!==null);
        if(!points.length)return null;
        const canvasW=chart?.timeScale().width()||containerRef.current?.clientWidth||320;
        const canvasH=chart?.panes()[0]?.getHeight()||containerRef.current?.clientHeight||240;
        const barWidth=162;
        const left=Math.max(2,Math.min(canvasW-barWidth-2,Math.max(...points.map(p=>p.x))+5));
        const y=Math.min(...points.map(p=>p.y));
        const top=Math.max(2,Math.min(canvasH-26,y>=30?y-28:y+9));
        const applyStyle=(patch:Partial<Drawing>)=>setDrawings(prev=>prev.map(d=>d.id===selected.id?{...d,...patch}:d));
        const style=selected.lineStyle??(['horizontal','vertical','crossline'].includes(selected.type)?'dashed':'solid');
        const control='flex h-[20px] shrink-0 items-center justify-center rounded-[3px] text-[#b5c7df] hover:bg-[#30415b] hover:text-white';
        return <div id="drawing-selected-bar" role="toolbar" aria-label="Selected drawing actions"
          onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}
          style={{left,top,width:barWidth}}
          className="absolute z-[80] flex items-center gap-[2px] rounded-[5px] border border-[#445267]/80 bg-[#192231]/95 p-[2px] shadow-lg text-[#d1d4dc] pointer-events-auto">
          <button type="button" id="drawing-selected-color" aria-label="Drawing color" title="Drawing color"
            aria-expanded={colorPickerOpen} onClick={()=>setColorPickerOpen(v=>!v)} className={control+' w-[20px]'}>
            <span className="h-[13px] w-[13px] rounded-[3px] border border-[#8391a7]" style={{background:selected.color||'#2962ff'}}/>
          </button>
          <select aria-label="Drawing line width" title="Line width" value={selected.lineWidth||1}
            onChange={e=>applyStyle({lineWidth:Number(e.target.value)})} className="h-[20px] w-[35px] rounded-[3px] border border-[#445267] bg-[#111a27] px-[1px] text-[10px] outline-none">
            {Array.from(new Set([.5,1,1.5,2,2.5,3,4,5,6,selected.lineWidth||1])).sort((a,b)=>a-b).map(w=><option key={w} value={w}>{w}px</option>)}
          </select>
          <div role="group" aria-label="Drawing line style" className="flex shrink-0 items-center gap-px">
            {(['solid','dashed','dotted'] as const).map(kind=><button key={kind} type="button"
              aria-label={kind==='dotted'?'Square dotted drawing line':kind==='dashed'?'Dashed drawing line':'Solid drawing line'}
              aria-pressed={style===kind} title={kind==='dotted'?'Square dots':kind}
              className={control+' w-[17px] '+(style===kind?'bg-[#304766] text-[#e2edff]':'')}
              onClick={()=>applyStyle({lineStyle:kind})}>
              <svg width="13" height="10" viewBox="0 0 13 10" aria-hidden="true">
                {kind==='dotted'?[1,5,9].map(x=><rect key={x} x={x} y="4" width="2" height="2" fill="currentColor"/>):
                  <path d="M1 5H12" stroke="currentColor" strokeWidth="1.5" strokeDasharray={kind==='dashed'?'4 2':undefined}/>}
              </svg>
            </button>)}
          </div>
          <button id="edit-selected-drawing-btn" type="button" aria-label="Drawing settings" title="Drawing settings"
            onClick={()=>openDrawingSettings(selected)} className={control+' w-[19px]'}><Settings size={13}/></button>
          <button id="delete-selected-drawing-btn" type="button" aria-label="Delete selected drawing" title="Delete drawing"
            onClick={()=>{setDrawings(prev=>prev.filter(d=>d.id!==selected.id));setSelectedDrawingId(null);setColorPickerOpen(false);}}
            className={control+' w-[19px] text-[#ef7787] hover:bg-[#51303b]'}><Trash2 size={13}/></button>
          {colorPickerOpen&&<div role="dialog" aria-label="Drawing color spectrum"
            style={{left:0,...(top>canvasH-122?{bottom:'calc(100% + 3px)'}:{top:'calc(100% + 3px)'})}}
            className="absolute z-[90] w-[126px] rounded-[5px] border border-[#445267] bg-[#192231] p-1 shadow-xl">
            <CompactSpectrumPicker value={selected.color||'#2962ff'} onChange={color=>applyStyle({color})}/>
          </div>}
        </div>;
      })()}
      {drawingSettingsId&&!areDrawingsLocked&&(()=>{
        const drawing=drawings.find(d=>d.id===drawingSettingsId);if(!drawing)return null;
        return <div id="drawing-local-settings" role="dialog" aria-label="Drawing settings" onPointerDown={e=>e.stopPropagation()}
          className="absolute left-1/2 top-1/3 z-[90] w-[170px] -translate-x-1/2 rounded-md border border-[#445267] bg-[#192231] p-2 text-[11px] shadow-xl pointer-events-auto">
          <div className="flex items-center justify-between"><strong>Drawing settings</strong><button type="button" aria-label="Close drawing settings" onClick={()=>setDrawingSettingsId(null)}>×</button></div>
          <label className="mt-1 block">Label<input value={drawing.label||''} onChange={e=>setDrawings(prev=>prev.map(d=>d.id===drawing.id?{...d,label:e.target.value}:d))}
            className="mt-1 h-5 w-full rounded border border-[#445267] bg-[#111a27] px-1" /></label>
        </div>;
      })()}

      {/* Text Note Edit Modal Input */}
      {editingTextId && (
        <div
          id="text-drawing-modal"
          className="absolute top-1/3 left-1/2 -translate-x-1/2 bg-[#1e222d] border border-[#363c4e] p-3 rounded-lg shadow-2xl z-40 pointer-events-auto flex flex-col gap-2 min-w-[240px]"
        >
          <div className="flex items-center justify-between text-xs text-[#787b86]">
            <span>Edit Note</span>
          </div>
          <input
            id="text-drawing-input"
            type="text"
            value={textInputVal}
            onChange={(e) => setTextInputVal(e.target.value)}
            autoFocus
            className="bg-[#131722] border border-[#2a2e39] px-2 py-1.5 rounded text-sm text-[#d1d4dc] focus:outline-none focus:border-[#2962ff]"
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                setDrawings((prev) =>
                  prev.map((d) => (d.id === editingTextId ? { ...d, text: textInputVal } : d))
                );
                setEditingTextId(null);
              }
            }}
          />
          <div className="flex justify-end gap-2 mt-1">
            <button
              onClick={() => setEditingTextId(null)}
              className="px-2 py-1 text-xs text-[#787b86] hover:text-[#d1d4dc] cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={() => {
                setDrawings((prev) =>
                  prev.map((d) => (d.id === editingTextId ? { ...d, text: textInputVal } : d))
                );
                setEditingTextId(null);
              }}
              className="px-3 py-1 bg-[#2962ff] text-white text-xs rounded hover:bg-[#2962ff]/90 cursor-pointer"
            >
              Save
            </button>
          </div>
        </div>
      )}

      {/* Drawing Context Menu (Right Click on Dependency) */}
      {drawingContextMenu && !areDrawingsLocked && (
        <div id="drawing-context-menu"
          style={{
            left: `${Math.max(4, Math.min(drawingContextMenu.x, (typeof window !== 'undefined' ? window.innerWidth : 1024) - 268))}px`,
            top: `${Math.max(4, Math.min(drawingContextMenu.y, (typeof window !== 'undefined' ? window.innerHeight : 768) - 316))}px`,
          }}
          className="fixed z-50 bg-[#1e222d] border border-[#2a2e39] rounded-xl shadow-2xl py-1 text-xs text-[#d1d4dc] min-w-[240px] select-none animate-in fade-in zoom-in-95 duration-100"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-3 py-1.5 border-b border-[#2a2e39] font-bold text-[10px] text-[#787b86] uppercase tracking-wider flex items-center justify-between">
            <span>
              {drawingContextMenu.drawing.type.toUpperCase()}{' '}
              {drawingContextMenu.drawing.label ? `(${drawingContextMenu.drawing.label})` : ''}
            </span>
            <span className="text-[9px] text-[#2962ff] font-mono">
              ${((() => { const live = drawingPriceAt(drawingContextMenu.drawing, Date.now() / 1000, 'crosses_either');
                return live ?? drawingContextMenu.drawing.points[0]?.price ?? 0; })()).toFixed(2)}
            </span>
          </div>

          {isDrawingExecutable(drawingContextMenu.drawing) ? (<>
          <button
            id="drawing-menu-create-conditional"
            onClick={() => {
              const d = drawingContextMenu.drawing;
              setDrawingContextMenu(null);
              onOpenConditionalOrder?.({
                type: 'drawing',
                drawing: d,
                id: d.id,
                label: `${d.type.toUpperCase()} (${d.label || `#${d.id.slice(0, 4)}`})`,
                price: d.points[0]?.price,
              });
            }}
            className="w-full px-3 py-2 text-left hover:bg-[#2962ff] hover:text-white transition flex items-center gap-2 font-semibold"
          >
            <Zap className="w-3.5 h-3.5 text-[#00ffa3]" />
            <span>Create Conditional Order…</span>
          </button>

          <button
            id="drawing-menu-preset-long"
            onClick={() => { const d = drawingContextMenu.drawing; setDrawingContextMenu(null); onCreatePresetOrder?.(d, 'enter_long'); }}
            className="w-full px-3 py-2 text-left hover:bg-[#089981] hover:text-white transition flex items-center gap-2 font-semibold text-[#089981]"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>⚡ If crossed → Enter Long 99% equity · SL 2% · TP 3%</span>
          </button>
          <button
            id="drawing-menu-preset-short"
            onClick={() => { const d = drawingContextMenu.drawing; setDrawingContextMenu(null); onCreatePresetOrder?.(d, 'enter_short'); }}
            className="w-full px-3 py-2 text-left hover:bg-[#f23645] hover:text-white transition flex items-center gap-2 font-semibold text-[#f23645]"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>⚡ If crossed → Enter Short 99% equity · SL 2% · TP 3%</span>
          </button>
          </>) : (
            <div className="px-3 py-2 text-[11px] text-[#787b86]">
              Conditional orders aren’t supported for {drawingContextMenu.drawing.type.replace(/_/g, ' ')} — it has no executable price line.
            </div>
          )}

          <button
            id="drawing-menu-edit-style"
            onClick={() => { openDrawingSettings(drawingContextMenu.drawing); }}
            className="w-full px-3 py-2 text-left hover:bg-[#2a2e39] transition flex items-center gap-2"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Drawing settings</span>
          </button>
          <button
            id="drawing-menu-duplicate"
            onClick={() => {
              const d = drawingContextMenu.drawing;
              const copy: Drawing = { ...d, id: 'draw-' + crypto.randomUUID(),
                points: d.points.map(pt => ({ ...pt })),
                controlPoint: d.controlPoint ? { ...d.controlPoint } : undefined,
                channelPoint: d.channelPoint ? { ...d.channelPoint } : undefined,
                label: d.label ? d.label + ' copy' : undefined };
              setDrawings(prev => [...prev, copy]);
              setSelectedDrawingId(copy.id);
              setDrawingContextMenu(null);
            }}
            className="w-full px-3 py-2 text-left hover:bg-[#2a2e39] transition flex items-center gap-2"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Duplicate drawing</span>
          </button>
          <button
            onClick={() => {
              setDrawings((prev) => prev.filter((d) => d.id !== drawingContextMenu.drawing.id));
              setDrawingContextMenu(null);
            }}
            className="w-full px-3 py-2 text-left hover:bg-[#f23645] hover:text-white transition flex items-center gap-2 text-[#f23645]"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete Drawing</span>
          </button>
        </div>
      )}
    </div>
  );
};
