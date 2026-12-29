// A pull request's timeline: read from GitHub while its diff is on screen, shown from there with `,
// its description, its push and its reviews drawn as rows, and moved through with j and k. Without
// git, so the tab has only what GitHub says.

import { writeFileSync } from 'node:fs';

import { utf8 } from '@lo/testing';
import { serveReplay, type ReplayServer } from '@lo/testing/server';
import type { Page } from '@playwright/test';

import { appFolder, DIFF_FIRST, expect, FIND, KEYCHAIN, test as base } from './app.ts';
import { serveBodies } from './bodies.ts';

/** The cassette, recorded from the app on rozed-dev/e2e#23: one push, and ten reviews. */
const CASSETTE = 'app_timeline';
const NUMBER = 23;

/** A stand-in token, never a real one: the cassette answers for it as rozed-bot. */
const TOKEN = 'gho_FAKE_E2E_ACCOUNT';

const test = base.extend<{ github: ReplayServer; githubOrigin: string }>({
  // oxlint-disable-next-line no-empty-pattern
  github: async ({}, use) => {
    const server = await serveReplay(CASSETTE);
    await use(server);
    await server.close();
  },
  githubOrigin: async ({ github }, use) => {
    const front = await serveBodies(CASSETTE, new URL(github.urls.api).origin);
    await use(front.origin);
    await front.close();
  },
  launch: async ({ githubOrigin }, use) => {
    const tokenFile = base.info().outputPath('token');
    writeFileSync(tokenFile, `${TOKEN}\n`);
    await use({
      args: [appFolder, ...KEYCHAIN],
      env: { LO_GITHUB: githubOrigin, LO_TEST_TOKEN_FILE: tokenFile, LO_GIT: 'none' },
    });
  },
});

// The diff, not the overview, is what the tab opens on.
test.use({ settings: DIFF_FIRST });

/** Waits for the account from the token file, then opens #23's tab, and answers with its id. */
async function open(page: Page): Promise<string> {
  await expect
    .poll(async () => JSON.stringify(await page.evaluate(() => window.lo.invoke('accounts.list'))))
    .toContain('rozed-bot');
  const reply = await page.evaluate(
    (number) =>
      window.lo.invoke('tab.open', { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number }),
    NUMBER,
  );
  if (!reply.ok) throw new Error(JSON.stringify(reply));
  return String(reply.value);
}

/** What main kept of the HTML of tab `id`'s description, as its reply. */
function keptDescription(page: Page, id: string): Promise<string> {
  return page.evaluate(async (tab) => {
    const shown = JSON.stringify(
      await window.lo.invoke('timeline.show', { id: tab, waited: true, shown: true }),
    );
    const description: unknown = JSON.parse(shown).value.timeline.timeline.description.body;
    const asked = { id: tab, posts: [], description };
    return JSON.stringify(await window.lo.invoke('comments.kept', asked));
  }, id);
}

/**
 * Waits for the middle view `id` to take focus, as each does once it's shown. A focus move drops
 * keys typed before it, so the next keys wait for it.
 */
async function focusedOn(page: Page, id: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            document.activeElement
              ?.closest('[data-lo-middle-view]')
              ?.getAttribute('data-lo-middle-view') ?? null,
        ),
      { timeout: 20_000 },
    )
    .toBe(id);
}

test('` steps from the diff to the timeline, read by then; j, k and Tab move through it, and a row’s menu acts on the row', async ({
  page,
  github,
}) => {
  const tab = await open(page);
  await focusedOn(page, 'diff.view');
  await expect
    .poll(() => github.replay.seen.some(({ body }) => /\bquery Timeline\b/.test(utf8(body))), {
      timeout: 20_000,
    })
    .toBe(true);
  await page.keyboard.press('`');

  const timeline = page.getByRole('listbox', { name: 'Timeline' });
  await expect(timeline).toBeFocused({ timeout: 20_000 });
  const rows = timeline.getByRole('option');
  // The description, the push and each submitted review, with a line for each thread it left a
  // comment in: three have one, and the last three.
  await expect(rows).toHaveCount(18);
  await expect(rows.nth(0)).toContainText('opened this');
  await expect(rows.nth(0)).toContainText('Fixture E11 (review writes)');
  await expect(rows.nth(1)).toContainText('pushed 1 commit');
  await expect(rows.nth(1)).toContainText('5a48d22');
  await expect(rows.nth(1)).toContainText('test(e11): change lines in three places');
  await expect(rows.nth(2)).toContainText('left a review · r1');
  await expect(rows.nth(2)).toContainText(
    "Fixture E11: the pending review's summary, submitted as a comment.",
  );
  await expect(rows.nth(6)).toContainText('left a review · r1');
  await expect(rows.nth(7)).toContainText('review.txt · line 10');
  await expect(rows.nth(7)).toContainText("A comment, so the review isn't empty.");

  await test.step('what GitHub rendered of a post is kept, for the next time', async () => {
    await expect.poll(() => keptDescription(page, tab)).toContain('<p dir=');
  });

  // The keyboard starts on the description, the first row.
  const on = async () => {
    const id = await timeline.getAttribute('aria-activedescendant');
    return id === null ? undefined : page.locator(`[id="${id}"]`).textContent();
  };
  await expect.poll(on).toContain('opened this');
  await page.keyboard.press('j');
  await expect.poll(on).toContain('pushed 1 commit');
  await page.keyboard.press('j');
  await expect.poll(on).toContain('left a review · r1');
  await page.keyboard.press('k');
  await expect.poll(on).toContain('pushed 1 commit');
  await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
  // k on the first row stays there, as in the app's other lists.
  await page.keyboard.press('k');
  await page.keyboard.press('k');
  await expect.poll(on).toContain('opened this');

  await test.step('Tab goes through the links and buttons of the row the keyboard is on, and Esc back to the list', async () => {
    const review = rows.nth(6);
    await review.click();
    await expect(timeline).toBeFocused();
    const more = review.getByRole('button', { name: 'More actions' });
    await page.keyboard.press('Tab');
    await expect(more).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(timeline).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(more).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(timeline).toBeFocused();
    await expect(review).toHaveAttribute('aria-selected', 'true');
  });

  await test.step('Find… searches it, and Esc leaves the keyboard on the row with the match', async () => {
    const bar = page.getByRole('search', { name: 'Find' });
    await page.keyboard.press(FIND);
    await expect(bar.getByRole('textbox')).toBeFocused();
    await page.keyboard.type('Three places');
    await expect(bar.getByRole('status')).toHaveText('1 of 1');
    const marked = () => page.evaluate(() => CSS.highlights.get('lo-match-current')?.size);
    expect(await marked()).toBe(1);
    await page.keyboard.press('Escape');
    await expect(bar).toHaveCount(0);
    expect(await marked()).toBe(0);
    await expect(timeline).toBeFocused();
    await expect.poll(on).toContain('pushed 1 commit');
  });

  await test.step('A click on a row cut off by the pane’s top takes the keyboard there and scrolls nothing; a key brings it whole', async () => {
    const row = rows.nth(4);
    // Its top two thirds are above the pane, as in a post read partway down.
    const cut = await row.evaluate((element) => {
      const pane = element.closest('[data-lo-scope="timeline"]')!;
      const { top, height } = element.getBoundingClientRect();
      pane.scrollTop += top - pane.getBoundingClientRect().top + (height * 2) / 3;
      return pane.scrollTop;
    });
    const scrolled = () =>
      row.evaluate((element) => element.closest('[data-lo-scope="timeline"]')!.scrollTop);
    await rows.nth(5).click({ position: { x: 4, y: 4 } });
    const box = (await row.boundingBox())!;
    await page.mouse.click(box.x + 4, box.y + box.height - 4);
    await expect(row).toHaveAttribute('aria-selected', 'true');
    // What a click scrolled would show in the frame after it's drawn.
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    expect(await scrolled()).toBe(cut);
    await page.keyboard.press('k');
    await page.keyboard.press('j');
    await expect.poll(scrolled).toBeLessThan(cut);
  });

  await test.step('` goes round from the timeline, the last middle view, to the overview, the first', async () => {
    await page.keyboard.press('`');
    await focusedOn(page, 'overview.view');
    await page.keyboard.press('~');
    await expect(timeline).toBeFocused();
  });

  await test.step('a row’s menu, from a right-click or its `⋯`, offers what its buttons do, and the keyboard’s row is the palette’s', async () => {
    const menu = page.getByRole('menu', { name: 'Row actions' });
    // A right-click on the push: the keyboard moves to it, and its menu has no review's actions.
    await rows.nth(1).click({ button: 'right' });
    await expect(menu.getByRole('menuitem', { name: /Open on GitHub/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /^Show in diff/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect.poll(on).toContain('pushed 1 commit');
    // Its `⋯`, at the end of its line, opens the same menu: by the pointer, and by Tab and ⏎.
    const more = rows.nth(1).getByRole('button', { name: 'More actions' });
    await rows.nth(1).hover();
    await more.click();
    await expect(menu.getByRole('menuitem', { name: /Open on GitHub/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /^Show in diff/ })).toHaveCount(0);
    // The pointer's press highlights nothing; a key's, the first action that can be done.
    await expect(menu.locator('[data-highlighted]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(timeline).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(more).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu.getByRole('menuitem', { name: /Open on GitHub/ })).toBeVisible();
    await expect(
      menu.locator('[role^="menuitem"]:not([aria-disabled="true"])').first(),
    ).toHaveAttribute('data-highlighted');
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect.poll(on).toContain('pushed 1 commit');
    // ⇧F10 on the thread under a review: its menu shows it in the diff.
    for (let step = 0; step < 6; step += 1) await page.keyboard.press('j');
    await expect.poll(on).toContain('review.txt · line 10');
    await page.keyboard.press('Shift+F10');
    await menu.getByRole('menuitem', { name: /^Show in diff/ }).click();
    await focusedOn(page, 'diff.view');
  });
});
