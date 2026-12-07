import {test,expect,type Page,type Locator} from '@playwright/test';
import {isolateExternalFeeds} from './market-fixtures';

async function selectDrawingLine(page:Page,line:Locator,count=1){
  const pt=await line.evaluate(el=>{
    const l=el as SVGLineElement,m=l.getScreenCTM()!;
    const x=(l.x1.baseVal.value+l.x2.baseVal.value)/2,y=(l.y1.baseVal.value+l.y2.baseVal.value)/2;
    return {x:m.a*x+m.c*y+m.e,y:m.b*x+m.d*y+m.f};
  });
  await page.mouse.click(pt.x,pt.y,{clickCount:count});
}

test.beforeEach(async({page})=>{
  await isolateExternalFeeds(page);
  await page.routeWebSocket('wss://ws-feed.exchange.coinbase.com',socket=>socket.close());
  await page.route('https://api.exchange.coinbase.com/products/BTC-USD/candles**',route=>{
    const last=Math.floor(Date.now()/60000)*60-60;
    const data=Array.from({length:120},(_,i)=>{
      const time=last-(119-i)*60,open=100+i*0.05,close=open+0.03;
      return [time,open-0.1,close+0.1,open,close,10+i];
    }).reverse();
    return route.fulfill({status:200,contentType:'application/json',
      headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify(data)});
  });
});

test('chart legend controls open real menus and the price series can be hidden and restored',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('#chart-data-recovery')).toHaveCount(0);
  const chart=page.locator('#chart-top-legend-header');
  await expect(chart).toContainText('BTCUSD');
  await chart.getByRole('button',{name:'Hide price series'}).click();
  await expect(chart.getByRole('button',{name:'Show price series'})).toBeVisible();
  await chart.getByRole('button',{name:'Show price series'}).click();
  await expect(chart.getByRole('button',{name:'Hide price series'})).toBeVisible();
  await chart.getByRole('button',{name:'Chart options'}).click();
  await expect(page.getByRole('menu',{name:'Chart options menu'})).toBeVisible();
  await page.getByRole('menuitem',{name:'Fit all candles'}).click();
  await expect(page.getByRole('menu',{name:'Chart options menu'})).toHaveCount(0);
  await chart.getByRole('button',{name:'Edit chart indicators'}).click();
  await expect(page.locator('#indicators-modal-window')).toBeVisible();
  await page.getByRole('button',{name:'Close Indicators',exact:true}).click();
  await chart.getByRole('button',{name:'Change chart symbol'}).click();
  await expect(page.locator('#symbol-search-modal-window')).toBeVisible();
  await page.locator('#close-symbol-search-modal').click();
  await page.getByRole('button',{name:'Indicators',exact:true}).click();
  await expect(page.locator('#indicators-modal-window')).toBeVisible();
  await page.locator('#close-indicators-modal-btn').click();
  expect(errors).toEqual([]);
});

test('drawings stay active when enabled, locking blocks deletion, and zoom/favorites toggles work',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('#chart-data-recovery')).toHaveCount(0);
  const tools=page.locator('#tradingview-left-toolbar');
  await tools.getByRole('button',{name:'Zoom chart in'}).click();
  const keep=tools.getByTitle('Stay in Drawing Mode');
  await keep.click();
  await expect(keep).toHaveAttribute('aria-pressed','true');
  await page.getByTitle('Trend Line').click();
  const overlay=page.locator('#tradingview-drawing-overlay');
  await expect(overlay).toBeVisible();
  await overlay.click({position:{x:210,y:160}});
  await overlay.click({position:{x:300,y:200}});
  await expect(page.locator('#drawing-selected-bar')).toHaveCount(0);
  await expect(page.locator('#left-tool-line-group')).toHaveClass(/bg-\[#2962ff\]/);
  await tools.getByTitle('Lock All Drawings').click();
  await expect(tools.getByTitle('Unlock All Drawings')).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('#drawing-selected-bar')).toHaveCount(0);
  await expect(page.locator('#clear-all-drawings-btn')).toBeDisabled();
  await tools.getByTitle('Unlock All Drawings').click();
  await expect(page.locator('#clear-all-drawings-btn')).toBeEnabled();
  await tools.locator('#hide-drawings-toggle-btn').click();
  await expect(overlay).toHaveCount(0);
  await tools.locator('#hide-drawings-toggle-btn').click();
  await expect(overlay).toBeVisible();
  const favorites=page.getByRole('button',{name:'Toggle quick drawing tools'});
  await favorites.click();
  await expect(favorites).toHaveAttribute('aria-pressed','false');
  await favorites.click();
  await expect(favorites).toHaveAttribute('aria-pressed','true');
  expect(errors).toEqual([]);
});

test('damaged toolbar preferences cannot crash chart startup',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('./');
  await page.evaluate(()=>{
    localStorage.setItem('tv_starred_drawing_tools','{not-json');
    localStorage.setItem('tv_selected_line_tool','not-a-drawing-tool');
    localStorage.setItem('tv_drawing_locked','not-json');
    localStorage.setItem('tv_drawing_stay_mode','not-json');
  });
  await page.reload();
  await expect(page.locator('#tradingview-app-root')).toBeVisible();
  await expect(page.locator('#chart-top-legend-header')).toContainText('BTCUSD');
  await expect(page.locator('#tradingview-left-toolbar')).toBeVisible();
  expect(errors).toEqual([]);
});


test('bottom-bar date navigation rejects unloaded dates and time scale inputs adjust the active chart',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('#chart-data-recovery')).toHaveCount(0);
  await page.locator('#go-to-chart-date-btn').click();
  const panel=page.getByRole('dialog',{name:'Go to chart date'});
  await expect(panel).toBeVisible();
  await panel.getByLabel('Chart date').fill('2000-01-01');
  await panel.getByRole('button',{name:'Go'}).click();
  await expect(panel.getByRole('alert')).toContainText('No loaded market candles');
  await panel.getByLabel('Chart date').fill(new Date(Date.now()-45*60000).toISOString().slice(0,10));
  await panel.getByRole('button',{name:'Go'}).click();
  await expect(panel).toHaveCount(0);
  await page.locator('#time-scale-settings-btn').click();
  const settings=page.getByRole('dialog',{name:'Time scale settings'});
  await expect(settings).toBeVisible();
  await settings.getByLabel('Bar spacing').fill('9');
  await settings.getByLabel('Right offset').fill('8');
  await expect(settings.getByRole('alert')).toHaveCount(0);
  await settings.getByRole('button',{name:'Close'}).click();
  await expect(settings).toHaveCount(0);
  expect(errors).toEqual([]);
});


test('sidebar calendar discloses unavailable data, help opens shortcuts, and unsupported social actions are disabled',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('./');
  await page.locator('#right-tab-calendar').click();
  await expect(page.locator('#plutrade-calendar-availability')).toBeVisible();
  await expect(page.locator('#plutrade-calendar-availability')).toContainText('feed is not connected');
  await expect(page.getByRole('button',{name:'Community Ideas unavailable'})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Public and Private Chats unavailable'})).toBeDisabled();
  await page.getByTitle('Keyboard Shortcuts & Help').click();
  await expect(page.locator('#right-sidebar-content-pane').getByText('PluTrade Keyboard Shortcuts',{exact:true})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#right-sidebar-content-pane').getByText('PluTrade Keyboard Shortcuts',{exact:true})).toHaveCount(0);
  expect(errors).toEqual([]);
});


test('trade journal tools navigate to filters, evaluator, risk center and historical replay',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('./');
  await page.locator('#right-tab-trade-journal').click();
  await expect(page.locator('#trade-journal-root-modal')).toBeVisible();
  await page.getByTitle('Open trade filters').click();
  const filter=page.getByRole('dialog',{name:'Journal filter options'});
  await expect(filter.getByLabel('Filter Symbol')).toHaveValue('All');
  await page.getByTitle('Open risk and profit what-if evaluator').click();
  await expect(page.locator('#journal-evaluator-tab')).toBeVisible();
  await page.getByTitle('Open paper trading Risk Center').click();
  await expect(page.locator('#trade-journal-root-modal')).toHaveCount(0);
  await expect(page.locator('#plutrade-risk-center')).toBeVisible();
  await page.locator('#right-tab-trade-journal').click();
  await expect(page.locator('#trade-journal-root-modal')).toBeVisible();
  await page.locator('#trade-journal-root-modal').getByTitle('Open historical replay',{exact:true}).click();
  await expect(page.locator('#trade-journal-root-modal')).toHaveCount(0);
  await expect(page.locator('#plutrade-historical-lab')).toBeVisible();
  expect(errors).toEqual([]);
});


test('drawing Delete and Alt shortcuts do not steal keystrokes from symbol search',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto('./');
  await expect(page.locator('#chart-data-recovery')).toHaveCount(0);
  await page.getByTitle('Trend Line').click();
  const overlay=page.locator('#tradingview-drawing-overlay');
  await overlay.click({position:{x:210,y:160}});
  await overlay.click({position:{x:300,y:200}});
  await expect(page.locator('#drawing-selected-bar')).toHaveCount(0);
  const line=overlay.locator('[data-drawing-type="trendline"] line').first();
  await selectDrawingLine(page,line);
  await expect(page.locator('#drawing-selected-bar')).toBeVisible();
  await page.locator('#chart-top-legend-header')
    .getByRole('button',{name:'Change chart symbol'}).click();
  const dialog=page.locator('#symbol-search-modal-window');
  await expect(dialog).toBeVisible();
  const entry=dialog.locator('input').first();
  await entry.fill('BTCC');
  await entry.press('Backspace');
  await expect(entry).toHaveValue('BTC');
  await entry.press('Delete');
  await expect(entry).toHaveValue('BTC');
  await entry.press('Alt+h');
  await expect(entry).toBeFocused();
  await expect(page.locator('#drawing-selected-bar')).toHaveCount(0);
  await page.locator('#close-symbol-search-modal').click();
  await expect(page.locator('#drawing-selected-bar')).toHaveCount(0);
  await expect(line).toBeVisible();
  expect(errors).toEqual([]);
});


test('starred drawing shortcuts stay visible; redundant favorites button is gone and flyouts dismiss instantly',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto('./');
  const shortcut=page.locator('#left-toolbar-starred-tools');
  await expect(shortcut.locator('button')).toHaveCount(2);
  await expect(page.getByRole('button',{name:'Toggle favorite drawing tools'})).toHaveCount(0);

  const flyout=page.locator('#tradingview-lines-flyout-menu');
  await page.locator('#left-tool-line-group').click();
  await expect(flyout).toBeVisible();
  await expect(flyout.locator('#line-flyout-trendline')).toBeVisible();
  await flyout.locator('#line-flyout-ray').click();
  await expect(flyout).toHaveCount(0);
  await expect(page.locator('#left-tool-line-group')).toHaveAttribute('title','Ray');

  await page.locator('#left-tool-line-group').click();
  await expect(flyout).toBeVisible();
  await page.locator('#chart-timeframe-bar').dispatchEvent('pointerdown',{pointerType:'touch',bubbles:true});
  await expect(flyout).toHaveCount(0);
  await page.locator('#left-tool-line-group').click();
  await expect(flyout).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(flyout).toHaveCount(0);

  await page.locator('#color-picker-trigger-btn').click();
  await expect(page.locator('#drawing-color-menu')).toBeVisible();
  await page.locator('#chart-timeframe-bar').dispatchEvent('pointerdown',{pointerType:'touch',bubbles:true});
  await expect(page.locator('#drawing-color-menu')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('multi-click drawings complete across existing geometry and future chart space',async({page})=>{
  await page.goto('./');
  await expect(page.locator('#chart-data-recovery')).toHaveCount(0);
  const overlay=page.locator('#tradingview-drawing-overlay');
  const draw=async(x:number,y:number)=>{await overlay.click({position:{x,y}});};
  await page.getByTitle('Trend Line').click();
  await draw(210,160);
  await expect(overlay).toHaveAttribute('data-draft-points','1');
  await expect(overlay.getByTestId('drawing-draft-preview')).toBeVisible();
  await draw(300,200);
  await expect(overlay.locator('[data-drawing-type="trendline"]')).toHaveCount(1);
  await expect(overlay).toHaveAttribute('data-draft-points','0');
  await page.getByTitle('Trend Line').click();
  await draw(380,120);
  await draw(300,200);
  await expect(overlay.locator('[data-drawing-type="trendline"]')).toHaveCount(2);
  await expect(overlay).toHaveAttribute('data-draft-points','0');
  await page.locator('#time-scale-settings-btn').click();
  const settings=page.getByRole('dialog',{name:'Time scale settings'});
  await settings.getByLabel('Right offset').fill('30');
  await settings.getByRole('button',{name:'Close'}).click();
  await page.locator('#left-tool-rectangle').click();
  await draw(210,160);
  const box=await overlay.boundingBox();
  if(!box)throw Error('Chart overlay unavailable');
  await draw(Math.floor(box.width-120),220);
  await expect(overlay.locator('[data-drawing-type="rectangle"]')).toHaveCount(1);
  await expect(overlay).toHaveAttribute('data-draft-points','0');
  await page.locator('#left-tool-rectangle').click();
  await draw(210,160);
  await page.keyboard.press('Escape');
  await expect(overlay).toHaveAttribute('data-draft-points','0');
  await expect(overlay.locator('[data-drawing-type="rectangle"]')).toHaveCount(1);
});

test('drawing dash edits do not reload market history or move the geometry',async({page})=>{
  let historyRequests=0;
  page.on('request',request=>{if(request.url().includes('api.exchange.coinbase.com/products/BTC-USD/candles'))historyRequests++;});
  await page.goto('./');
  await expect(page.locator('#chart-data-recovery')).toHaveCount(0);
  await page.getByTitle('Trend Line').click();
  const overlay=page.locator('#tradingview-drawing-overlay');
  await overlay.click({position:{x:210,y:160}});
  await overlay.click({position:{x:300,y:200}});
  const line=overlay.locator('[data-drawing-type="trendline"] line').first();
  await expect(line).toBeVisible();
  await expect(page.locator('#drawing-selected-bar')).toHaveCount(0);
  await selectDrawingLine(page,line);
  const bar=page.locator('#drawing-selected-bar');
  await expect(bar).toBeVisible();
  const dashed=bar.getByRole('button',{name:'Dashed drawing line'});
  const geometry=await line.evaluate(el=>['x1','y1','x2','y2'].map(k=>el.getAttribute(k)));
  const before=historyRequests;
  await dashed.click();
  await expect(line).toHaveAttribute('stroke-dasharray','5 4');
  await bar.getByLabel('Drawing line width').selectOption('2.5');
  await expect(line).toHaveAttribute('stroke-width','2.5');
  await bar.getByRole('button',{name:'Square dotted drawing line'}).click();
  await expect(line).toHaveAttribute('stroke-dasharray','2.5 5');
  await expect(line).toHaveAttribute('stroke-linecap','butt');
  await bar.getByRole('button',{name:'Solid drawing line'}).click();
  await expect(line).toHaveAttribute('stroke-dasharray','none');
  await bar.getByRole('button',{name:'Drawing color',exact:true}).click();
  const picker=bar.getByRole('dialog',{name:'Drawing color spectrum'});
  await expect(picker).toBeVisible();
  await picker.getByLabel('Drawing color hex').fill('#a148f2');
  await expect(line).toHaveAttribute('stroke','#a148f2');
  await bar.getByRole('button',{name:'Drawing color',exact:true}).click();
  await expect(picker).toHaveCount(0);
  await expect.poll(()=>line.evaluate(el=>['x1','y1','x2','y2'].map(k=>el.getAttribute(k)))).toEqual(geometry);
  expect(historyRequests).toBe(before);
  await expect(page.locator('#chart-data-recovery')).toHaveCount(0);
  await bar.getByRole('button',{name:'Drawing settings'}).click();
  const program=page.locator('#conditional-order-builder-modal');
  await expect(program).toBeVisible();
  await program.getByRole('button',{name:'Close drawing program'}).click();
  await expect(program).toHaveCount(0);
  await selectDrawingLine(page,line,2);
  await expect(program).toBeVisible();
});

test('Shift snaps the live preview and saved endpoint without rounding to candle centers, outside click dismisses editors',async({page})=>{
  await page.goto('./');
  await expect(page.locator('#chart-data-recovery')).toHaveCount(0);
  await page.getByTitle('Trend Line').click();
  const overlay=page.locator('#tradingview-drawing-overlay');
  const bounds=await overlay.boundingBox();
  expect(bounds).toBeTruthy();
  const x=bounds!.x+125,y=bounds!.y+115;
  await page.mouse.click(x,y);
  await page.mouse.move(x+93,y+64);
  const preview=overlay.locator('[data-drawing-preview] line');
  const diagonalError=(locator:Locator)=>locator.evaluate(el=>{
    const l=el as SVGLineElement;
    return Math.abs(Math.abs(l.x2.baseVal.value-l.x1.baseVal.value)-Math.abs(l.y2.baseVal.value-l.y1.baseVal.value));
  });
  await expect(preview).toBeVisible();
  expect(await diagonalError(preview)).toBeGreaterThan(5);
  await page.keyboard.down('Shift');
  await expect.poll(()=>diagonalError(preview)).toBeLessThan(1.1);
  await page.keyboard.up('Shift');
  await expect.poll(()=>diagonalError(preview)).toBeGreaterThan(5);
  await page.keyboard.down('Shift');
  await page.mouse.click(x+93,y+64);
  await page.keyboard.up('Shift');
  const line=overlay.locator('[data-drawing-type="trendline"] line:not([data-drawing-hit-area])').last();
  await expect(line).toBeVisible();
  expect(await diagonalError(line)).toBeLessThan(1.1);
  const bar=page.locator('#drawing-selected-bar');
  await expect(bar).toHaveCount(0);
  await selectDrawingLine(page,line);
  await expect(bar).toBeVisible();
  await bar.getByRole('button',{name:'Drawing color',exact:true}).click();
  await expect(bar.getByRole('dialog',{name:'Drawing color spectrum'})).toBeVisible();
  await page.mouse.click(x+5,y+105);
  await expect(bar).toHaveCount(0);
  await selectDrawingLine(page,line);
  await bar.getByRole('button',{name:'Drawing settings'}).click();
  const program=page.locator('#conditional-order-builder-modal');
  await expect(program).toBeVisible();
  await page.mouse.click(x+5,y-45);
  await expect(program).toHaveCount(0);
  await expect(line).toBeVisible();
});
