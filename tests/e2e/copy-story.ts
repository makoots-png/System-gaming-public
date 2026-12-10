import type { Page } from '@playwright/test';
import { expect, workshopTab } from './helpers.ts';

/** Duplicates an example story (such as `The Empty Seat`) from Workshop -> Stories to copy into the GM's story library. */
export async function copyExampleStory(page: Page, name: string): Promise<void> {
  await workshopTab(page, 'story');
  const sec = page.locator('#view-workshop [data-ws="story"]');
  const fold = sec.locator('[data-examples]');
  if (!(await fold.evaluate((el: HTMLDetailsElement) => el.open))) {
    await fold.locator('summary').tap();
  }
  await sec.getByRole('button', { name: `Duplicate ${name}` }).tap();
  await expect(page.locator('#toasts .toast', { hasText: `${name} is in your stories.` })).toBeVisible();
}
