import { test, expect, type Page } from '@playwright/test';
import { mockPortal, postName } from './portal';

const titles = (page: Page) => page.locator('[data-feedback-list-items] .feedback-post--title');
const voteButton = (page: Page, number: number) =>
  page.locator(`[data-feedback-list-items] [data-feedback-vote="${postName(number)}"]`);
const toast = (page: Page) => page.locator('[data-feedback-toast]');

test.describe('Feedback list', () => {
  test('shows open posts from our org only, trending first', async ({ page }) => {
    await mockPortal(page);
    await page.goto('/feedback');
    await expect(titles(page).first()).toHaveText('Bare metal servers');
    // Shipped posts can't be voted for, and the sandbox org holds the team's test posts.
    await page.goto('/feedback?page=2');
    await expect(titles(page)).toHaveCount(23);
    await expect(page.getByText('Already shipped feature')).toHaveCount(0);
    await expect(page.getByText('Sandbox only post')).toHaveCount(0);
  });

  test('sorts and filters from the menu, in a URL that can be shared', async ({ page }) => {
    await mockPortal(page);
    await page.goto('/feedback');
    const menu = page.locator('.feedback-menu');

    await menu.locator('summary').click();
    await menu.getByRole('link', { name: 'Most upvotes' }).click();
    await expect(page).toHaveURL(/\/feedback\?sort=top$/);
    await expect(titles(page).first()).toHaveText('Private peering');

    await menu.locator('summary').click();
    await menu.getByRole('link', { name: 'Planning' }).click();
    // The sort is kept when a filter is added.
    await expect(page).toHaveURL(/status=planning&sort=top$/);
    await expect(titles(page)).toHaveText(['Private peering', 'Bare metal servers']);
  });

  test('searches, and says so when nothing matches', async ({ page }) => {
    await mockPortal(page);
    await page.goto('/feedback');
    const search = page.getByRole('searchbox', { name: 'Search feedback' });

    await search.fill('audit');
    await search.press('Enter');
    await expect(titles(page)).toHaveText(['Audit log export']);

    await search.fill('zzzz');
    await search.press('Enter');
    await expect(page.getByText('No feedback matches.')).toBeVisible();
  });

  test('shows more posts on request and stops offering when all are shown', async ({ page }) => {
    await mockPortal(page);
    await page.goto('/feedback');
    await expect(titles(page)).toHaveCount(20);
    await page.getByRole('link', { name: 'Show more' }).click();
    await expect(titles(page)).toHaveCount(23);
    await expect(page.getByRole('link', { name: 'Show more' })).toHaveCount(0);
  });
});

test.describe('Voting', () => {
  test('sends a signed-out visitor to log in, then finishes their vote', async ({ page }) => {
    const portal = await mockPortal(page);
    await page.goto('/feedback?sort=top');
    await voteButton(page, 101).click();

    await expect(toast(page)).toContainText('Upvote captured');
    // Back on the same view, voted once, without clicking again.
    await expect(page).toHaveURL(/\/feedback\?sort=top$/);
    expect(portal.logins).toEqual([page.url()]);
    expect(portal.votes).toEqual([`POST ${postName(101)}`]);
    await expect(voteButton(page, 101)).toHaveAttribute('aria-pressed', 'true');
    await expect(voteButton(page, 101)).toHaveText('10');
  });

  test('does not bounce between login and the site when the portal still refuses', async ({
    page,
  }) => {
    const portal = await mockPortal(page, {
      voteFailure: { status: 401, body: { error: 'unauthenticated' } },
    });
    await page.goto('/feedback');
    await voteButton(page, 101).click();

    await expect(toast(page)).toContainText('Your vote didn’t go through');
    expect(portal.logins).toHaveLength(1);
    await expect(voteButton(page, 101)).toHaveText('9');
  });

  test('marks earlier votes and takes one back', async ({ page }) => {
    const portal = await mockPortal(page, { signedIn: true, votes: [postName(101)] });
    await page.goto('/feedback');
    const button = voteButton(page, 101);
    await expect(button).toHaveAttribute('aria-pressed', 'true');

    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await expect(button).toHaveText('8');
    expect(portal.votes).toEqual([`DELETE ${postName(101)}`]);
  });

  test('puts the count back when the vote could not be stored', async ({ page }) => {
    await mockPortal(page, {
      signedIn: true,
      voteFailure: { status: 503, body: { error: 'feedback_unavailable' } },
    });
    await page.goto('/feedback');
    // Signed in only once the session check has answered.
    await expect(page.locator('.nav-actions [data-portal-user-menu-trigger]')).toBeVisible();
    await voteButton(page, 101).click();

    await expect(toast(page)).toContainText('Feedback is unavailable right now.');
    await expect(voteButton(page, 101)).toHaveText('9');
    await expect(voteButton(page, 101)).toHaveAttribute('aria-pressed', 'false');
  });

  test('leads from a duplicate to the post it was merged into', async ({ page }) => {
    await mockPortal(page, {
      signedIn: true,
      voteFailure: { status: 409, body: { error: 'post_merged', mergedInto: postName(103) } },
    });
    await page.goto('/feedback');
    await expect(page.locator('.nav-actions [data-portal-user-menu-trigger]')).toBeVisible();
    await voteButton(page, 101).click();

    await toast(page).getByRole('link', { name: 'View that post' }).click();
    await expect(page.locator('roadmap-drawer [data-title]')).toHaveText('Private peering');
  });
});

test.describe('Sending feedback', () => {
  const input = (page: Page) => page.getByRole('textbox', { name: 'Your feedback' });
  const submit = (page: Page) => page.getByRole('button', { name: 'Submit' });
  const status = (page: Page) => page.locator('[data-feedback-status]');
  const TEXT = 'Please add IPv6 to every region.';

  test('sends the text with the page it came from and thanks the visitor', async ({ page }) => {
    const portal = await mockPortal(page, { signedIn: true });
    await page.goto('/feedback');
    await expect(page.locator('.nav-actions [data-portal-user-menu-trigger]')).toBeVisible();

    // The portal refuses fewer than 10 characters.
    await input(page).fill('Too short');
    await expect(submit(page)).toBeDisabled();

    await input(page).fill(TEXT);
    await submit(page).click();
    await expect(status(page)).toContainText('Thanks, we’ve got it.');
    await expect(input(page)).toHaveValue('');
    expect(portal.submissions).toEqual([{ body: TEXT, pageUrl: page.url() }]);
  });

  test('keeps the text of a signed-out visitor through login, for them to send', async ({
    page,
  }) => {
    const portal = await mockPortal(page);
    await page.goto('/feedback');
    await input(page).fill(TEXT);
    await submit(page).click();

    await expect.poll(() => portal.logins.length).toBe(1);
    await expect(page.locator('.nav-actions [data-portal-user-menu-trigger]')).toBeVisible();
    await expect(input(page)).toHaveValue(TEXT);
    expect(portal.submissions).toEqual([]);

    await submit(page).click();
    await expect(status(page)).toContainText('Thanks, we’ve got it.');
    expect(portal.submissions).toHaveLength(1);
  });

  test('keeps the text when sending fails, so it can be tried again', async ({ page }) => {
    await mockPortal(page, {
      signedIn: true,
      submitFailure: { status: 403, body: { error: 'email_unverified' } },
    });
    await page.goto('/feedback');
    await expect(page.locator('.nav-actions [data-portal-user-menu-trigger]')).toBeVisible();
    await input(page).fill(TEXT);
    await submit(page).click();

    await expect(status(page)).toContainText('Verify your email address');
    await expect(input(page)).toHaveValue(TEXT);
    await expect(submit(page)).toBeEnabled();
  });

  test('offers similar posts while typing, even over an empty list', async ({ page }) => {
    await mockPortal(page);
    await page.goto('/feedback?q=zzzz');
    const heading = page.locator('[data-feedback-list-heading]');

    await input(page).fill('We need bare metal machines');
    await expect(heading).toHaveText('Similar feedback');
    await expect(titles(page)).toHaveText(['Bare metal servers']);

    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(heading).toHaveText(/Existing feedback/);
    await expect(page.getByText('No feedback matches.')).toBeVisible();
  });
});
