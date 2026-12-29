import {test,expect} from '@playwright/test';
import {isolateExternalFeeds} from './market-fixtures';
import {seedPerformanceAccounts} from './account-performance-fixture';

test('desktop bottom account picker shows the active ledger performance',async ({page})=>{
  await isolateExternalFeeds(page);
  await seedPerformanceAccounts(page);
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto('./');
  const button=page.locator('#mobile-active-account-btn');
  await expect(button).toBeVisible();
  await button.click();
  const picker=page.getByRole('dialog',{name:'Choose trading account'});
  await expect(picker.locator('[data-account-metric="balance"]')).toHaveText('$1,030.00');
  await expect(picker.locator('[data-account-metric="pnl"]')).toHaveText('+$50.00');
  await expect(picker.locator('[data-account-metric="pnl-percent"]')).toHaveText('+5.00%');
  await expect(picker.locator('[data-account-metric="fees-percent"]')).toHaveText('1.00%');
  await picker.getByRole('button',{name:'Use account Loss QA'}).click();
  await expect(button).toContainText('Loss QA');
  await button.click();
  await expect(picker.locator('[data-account-metric="balance"]')).toHaveText('475.00 USDT');
  await expect(picker.locator('[data-account-metric="pnl"]')).toHaveText('-35.00 USDT');
  await expect(picker.locator('[data-account-metric="pnl-percent"]')).toHaveText('-7.00%');
  await expect(picker.locator('[data-account-metric="fees-percent"]')).toHaveText('1.00%');
  expect(errors).toEqual([]);
});