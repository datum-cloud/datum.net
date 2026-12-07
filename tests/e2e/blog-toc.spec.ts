import { test, expect, type Page } from '@playwright/test';

// "On this page" in the blog sidebar must highlight the section the reader jumped to. It used to
// highlight the next item whenever the clicked section was short: the next heading sat inside
// the top 30% of the window too, and the highlight followed whichever heading entered last.
// This post's first section is ~300px tall, so on a tall window it is "short" in that sense.
const POST = '/blog/network-vs-compute';
test.use({ viewport: { width: 1280, height: 1400 } });

// The page scrolls smoothly, so the highlight passes through other sections on the way; only
// the state after the scroll has stopped matters to the reader.
async function waitForScrollEnd(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let last = window.scrollY;
        let still = 0;
        const tick = () => {
          still = window.scrollY === last ? still + 1 : 0;
          last = window.scrollY;
          if (still >= 10) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      })
  );
}

test.describe('Blog "On this page" highlight', () => {
  test('highlights the clicked section, going down and back up', async ({ page }) => {
    await page.goto(POST);
    const links = page.locator('[data-blog-sidebar] [data-toc-link]');
    const count = await links.count();
    test.skip(count < 3, 'Post needs at least 3 sections to exercise the highlight');

    // The last sections can be too short to scroll to the top of the window, so the clicks stop
    // before them; down then up covers both scroll directions.
    const reachable = [...Array(count - 2).keys()];
    for (const index of [...reachable, ...[...reachable].reverse()]) {
      const link = links.nth(index);
      await link.click();
      await waitForScrollEnd(page);
      await expect(link, `section ${index + 1} after clicking it`).toHaveAttribute(
        'aria-current',
        'true'
      );
      await expect(page.locator('[data-blog-sidebar] [aria-current="true"]')).toHaveCount(1);
    }
  });
});
