import type { Page } from '@playwright/test';
import { expect, workshopTab } from './helpers.ts';

/** Creates an example story (such as `The Empty Seat`) from New story's template strip into the GM's story library. */
export async function copyExampleStory(page: Page, name: string): Promise<void> {
  await workshopTab(page, 'story');
  const sec = page.locator('#view-workshop [data-ws="story"]');
  await sec.locator('[data-new]').tap();
  const dlg = page.locator('.stm-overlay [role=dialog]');
  await dlg.locator('[data-mk-starts] [data-start]', { hasText: name }).tap();
  await expect(dlg.locator('#stm-name')).toHaveValue(name);
  await dlg.locator('[data-apply]').tap();
  await expect(dlg).toHaveCount(0);
  await expect(sec.locator('li[data-id]', { hasText: name })).toBeVisible();
}
