import {expect,type Page} from '@playwright/test';

/** Alerts now live in the shared right rail, including on desktop. */
export async function openAlertForm(page:Page){
  const panel=page.locator('#tradingview-alerts-panel');
  if(!await panel.isVisible())await page.getByRole('button',{name:'Alerts',exact:true}).click();
  await expect(panel).toBeVisible();
  await panel.getByRole('button',{name:'Create Alert',exact:true}).click();
  await expect(page.locator('#alerts-modal-window')).toBeVisible();
}

/** The old collapsed strip is intentionally hidden by the unified desktop/mobile UI. */
export async function openPaperWorkspace(page:Page){
  await expect(page.locator('html')).toHaveAttribute('data-plutrade-shortcuts-ready','true');
  const workspace=page.locator('#paper-trading-open-panel');
  if(!await workspace.isVisible())await page.keyboard.press('Shift+P');
  await expect(workspace).toBeVisible();
}
