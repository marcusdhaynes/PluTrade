import type {Asset,Drawing} from '../types';
import type {ConditionalOrder} from '../types/conditionalOrders';
import {defaultDrawingLine,isDrawingExecutable} from './drawingConditions';

export interface DrawingPresetMarket {
  symbol:string;
  exchange?:string;
  marketType?:Asset['marketType'];
  chainId?:string;
  pairAddress?:string;
}

/**
 * One-tap preset order for a drawing: enter on any cross of the drawing's
 * default line, 99% of equity, SL 2% / TP 3%.
 * Returns null for drawings that cannot drive a conditional order
 * (see isDrawingExecutable) instead of throwing, so callers can simply
 * hide/disable the preset action for those drawings.
 */
export function buildDrawingPresetOrder(drawing:Drawing,action:'enter_long'|'enter_short',
  market:DrawingPresetMarket,accountId?:string):ConditionalOrder|null{
  if(!isDrawingExecutable(drawing))return null;
  const now=Date.now();
  const unique=globalThis.crypto?.randomUUID?.()??`${now}-${Math.random().toString(36).slice(2)}`;
  return {
    id:`drawing-preset-${unique}`,
    symbol:market.symbol,
    exchange:market.exchange,
    marketType:market.marketType,
    chainId:market.chainId,
    pairAddress:market.pairAddress,
    title:`⚡ ${drawing.type} cross → ${action==='enter_long'?'Enter Long':'Enter Short'} 99% · SL 2% · TP 3%`,
    conditionLogic:'IF',
    conditions:[{
      id:`drawing-cond-${unique}`,
      dependencyType:'drawing',
      dependencyId:drawing.id,
      dependencyLabel:`${drawing.type.toUpperCase()} preset`,
      operator:'crosses_either',
      drawingLine:defaultDrawingLine(drawing),
    }],
    action,
    execution:{orderType:'market',size:99,sizeUnit:'equity_percent',tpPercent:3,slPercent:2},
    status:'active',
    triggerCount:0,
    maxTriggers:1,
    createdAt:now,
    accountId,
    accountScope:accountId?'single':undefined,
  };
}
