import {test,expect} from '@playwright/test';
import {openPaperWorkspace} from './workspace-navigation';
import {isolateExternalFeeds} from './market-fixtures';
test('only one open browser tab may write paper trading data',async({page,context})=>{
  await isolateExternalFeeds(page);
  await page.goto('./');
  await openPaperWorkspace(page);
  await expect(page.getByRole('button',{name:'Create order'})).toBeEnabled();
  const second=await context.newPage();
  await isolateExternalFeeds(second);
  await second.goto('./');
  await openPaperWorkspace(second);
  await expect(second.getByRole('button',{name:'Create order'})).toBeDisabled();
  await page.close();
  await expect(second.getByRole('button',{name:'Create order'})).toBeEnabled({timeout:12000});
  await second.close();
});
