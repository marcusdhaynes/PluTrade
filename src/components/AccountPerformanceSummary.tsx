import React from 'react';
import {formatAccountMoney as money,type AccountPerformance} from '../services/accountPerformance';

const percent=(n:number|null,signed=false)=>n===null?'N/A':(signed&&n>0?'+':'')+n.toFixed(2)+'%';

/** Read-only; the active portfolio is provided by the owner of account state. */
export const AccountPerformanceSummary:React.FC<{
  metrics:AccountPerformance|null;
  currency:string;

}> = ({metrics,currency})=>{
  const tone=metrics?.pnl==null||metrics.pnl===0?'text-[#d1d4dc]':metrics.pnl>0?'text-[#64e6b9]':'text-[#ff95a4]';
  const items=[
    {id:'balance',label:'Balance',value:money(metrics?.balance??null,currency),title:'Settled account balance, excluding open-position P/L',tone:'text-[#e3ecfc]'},
    {id:'pnl',label:currency==='USD'?'P/L$':'P/L '+currency,value:money(metrics?.pnl??null,currency,true),title:'Net realized plus marked unrealized profit/loss; paid fees already included',tone},
    {id:'pnl-percent',label:'P/L%',value:percent(metrics?.pnlPercent??null,true),title:'Net total profit/loss as a percentage of the starting balance',tone},
    {id:'fees-percent',label:'Fees%',value:percent(metrics?.feesPercent??null),title:'Cumulative settled fees as a percentage of the starting balance'+(metrics?.fees!=null?' ('+money(metrics.fees,currency)+')':''),tone:'text-[#e0bd87]'},
  ];
  return <div data-account-performance aria-label="Active account performance"
    className="grid grid-cols-2 gap-1.5 my-2">
    {items.map(item=><div key={item.id} title={item.title}
      className="min-w-0 rounded border border-[#394c65] bg-[#1d2d43] px-2 py-1.5">
      <span className="block text-[10px] text-[#a9bbd2]">{item.label}</span>
      <b data-account-metric={item.id} className={'block break-words text-[12px] tabular-nums '+item.tone}>{item.value}</b>
    </div>)}
    <p className="col-span-2 text-[9px] text-[#a9bbd2]">Net P/L includes open positions and paid fees. Percentages are relative to starting balance.</p>
  </div>;
};