import type {PaperPortfolio} from './paperTrading';

export type AccountPerformance = {
  currency:string;
  balance:number|null;
  pnl:number|null;
  pnlPercent:number|null;
  fees:number|null;
  feesPercent:number|null;
};

const finite=(n:number):number|null=>Number.isFinite(n)?n:null;

/** Booked cash balance, marked net account P/L and cumulative settled fees.
 * Realized P/L already includes commissions: do not subtract fees again.
 * Percentages use the account's original capital, not a changing balance. */
export function accountPerformance(portfolio:PaperPortfolio):AccountPerformance {
  const {account,settings,fills}=portfolio;
  const starting=settings.startingBalance;
  const ratio=(n:number|null)=>n===null||!Number.isFinite(starting)||starting<=0
    ?null:finite(n/starting*100);
  const pnl=finite(account.realizedPnL+account.unrealizedPnL);
  const fees=fills.every(f=>Number.isFinite(f.fee)&&f.fee>=0)?finite(fills.reduce((sum,f)=>sum+f.fee,0)):null;
  return {currency:settings.currency,balance:finite(account.balance),pnl,pnlPercent:ratio(pnl),fees,feesPercent:ratio(fees)};
}
/** Account currencies include non-ISO stablecoins such as USDT / USDC.
 * Intl's currency option rejects those codes, so render the code explicitly. */
export function formatAccountMoney(n:number|null,currency:string,signed=false){
  if(n===null||!Number.isFinite(n))return 'N/A';
  const sign=n<0?'-':signed&&n>0?'+':'';
  const value=Math.abs(n).toLocaleString('en-US',{minimumFractionDigits:currency==='BTC'?8:2,maximumFractionDigits:currency==='BTC'?8:2});
  return currency==='USD'?sign+'$'+value:sign+value+' '+currency;
}