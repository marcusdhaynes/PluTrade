import type {Page} from '@playwright/test';
/** Local browser-only paper ledgers; no account, venue, or live order access. */
export async function seedPerformanceAccounts(page:Page){
  // These are fully local synthetic ledgers; no live venue, OAuth or font fetch is needed.
  await page.route('https://**/*',route=>route.abort('blockedbyclient'));
  await page.routeWebSocket('wss://**/*',ws=>ws.close());
  await page.addInitScript(()=>{
    const now=Date.now()-60000;
    const portfolio=(name:string,currency:string,start:number,realized:number,fee:number,openPnl:number)=>{
      const quantity=1, entryPrice=100;
      const positions=openPnl===0?[]:[{id:name+'-pos',symbol:'FIXTUREUSD',exchange:'Fixture',
        marketType:'spot',category:'crypto',side:'Long',qty:quantity,entryPrice,currentPrice:entryPrice+openPnl,
        leverage:1,unrealizedPnL:openPnl,unrealizedPnLPct:openPnl,openedAt:now,lastMarkedAt:now}];
      const balance=start+realized;
      const account={name,balance,equity:balance+openPnl,realizedPnL:realized,unrealizedPnL:openPnl,
        accountMargin:positions.length?100:0,availableFunds:Math.max(0,balance+openPnl-(positions.length?100:0)),ordersMargin:0,marginBuffer:100};
      const fills=fee>0?[{id:name+'-fill',positionId:name+'-pos',symbol:'FIXTUREUSD',exchange:'Fixture',
        side:'Buy',quantity,price:entryPrice,fee,realizedPnL:realized,timestamp:now,note:'Open (simulated market fill)'}]:[];
      return {account,settings:{currency,startingBalance:start,marginControl:false,
        leverages:{stocks:1,futures:20,forex:50,crypto:10,others:50},commission:{enabled:false,mode:'fixed',amount:0},
        futuresOptions:{enabled:false,perContract:0},execution:{spreadBps:0,slippageBps:0}},
        positions,fills,pendingOrders:[],orderEvents:[]};
    };
    localStorage.setItem('plutrade_paper_accounts_v3',JSON.stringify({activeId:'growth',accounts:[
      {id:'growth',portfolio:portfolio('Growth QA','USD',1000,30,10,20),orders:[]},
      {id:'loss',portfolio:portfolio('Loss QA','USDT',500,-25,5,-10),orders:[]},
      {id:'zero',portfolio:portfolio('Zero QA','EUR',0,0,0,0),orders:[]},
    ]}));
  });
}