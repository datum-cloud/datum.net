import { test, expect } from '@playwright/test';
import { mockPortal, postName } from './portal';

test.describe('Roadmap from the feedback service', () => {
  test('lists a column in issue-number order, as GitHub does, not by votes', async ({ page }) => {
    await mockPortal(page);
    await page.goto('/roadmap');
    const column = page
      .locator('.roadmap-column')
      .filter({ has: page.locator(`[data-roadmap-item="${postName(101)}"]`) });
    await expect(column.locator('.roadmap-item--trigger')).toHaveText([
      'Bare metal servers',
      'Private peering',
    ]);
  });

  test('votes from the drawer, with the confirmation above it', async ({ page }) => {
    const portal = await mockPortal(page, { signedIn: true });
    await page.goto('/roadmap');
    await expect(page.locator('.nav-actions [data-portal-user-menu-trigger]')).toBeVisible();
    await page.locator(`[data-roadmap-item="${postName(101)}"]`).click();
    const drawer = page.locator('roadmap-drawer dialog');
    await expect(drawer).toBeVisible();

    await drawer.locator('[data-vote-action]').click();
    // Behind the modal drawer the toast could not be seen or dismissed: a click there fails.
    const toast = page.locator('[data-feedback-toast]');
    await expect(toast).toContainText('Upvote captured');
    await toast.getByRole('button', { name: 'Dismiss' }).click();
    await expect(toast).toBeHidden();
    await expect(drawer).toBeVisible();

    expect(portal.votes).toEqual([`POST ${postName(101)}`]);
    // The row behind the drawer and the drawer agree.
    const counts = page.locator(
      `[data-feedback-vote="${postName(101)}"] [data-feedback-vote-count]`
    );
    await expect(counts).toHaveText(['10', '10']);
    await expect(drawer.locator('[data-feedback-voters]')).toHaveText('10 voters');
  });

  test('opens a post from a shared link', async ({ page }) => {
    await mockPortal(page);
    await page.goto(`/roadmap#issue-${postName(103)}`);
    const drawer = page.locator('roadmap-drawer dialog');
    await expect(drawer.locator('[data-title]')).toHaveText('Private peering');
    await expect(drawer.getByText('Details of Private peering')).toBeVisible();
  });
});

test.describe('Releases from the feedback service', () => {
  test('lists releases that have artwork and links to their pages', async ({ page, request }) => {
    const markdown = await (await request.get('/releases.md')).text();
    expect(markdown).toMatch(/## Upcoming[\s\S]*Hedy[\s\S]*## Previous milestones[\s\S]*Kwolek/);
    expect(markdown).not.toContain('Nocover');

    await mockPortal(page);
    await page.goto('/releases');
    await expect(page.locator('body')).not.toContainText('Nocover');
    await page.locator('a[href*="/releases/"][href*="hedy" i]').first().click();
    await expect(page.getByText('About Hedy')).toBeVisible();
  });
});
