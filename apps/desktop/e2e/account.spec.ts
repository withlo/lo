// Choosing the account a pull request's repo acts as, from its header: Lo, started on the replay
// server as rozed-bot and elle-kzn, imported from a stand-in gh, on the comments fixture
// (`testing/fixtures/comments.sh`), rozed-dev/e2e#94, with its diff on screen. `ga` opens the menu
// under the header's button; switching closes the box being written, keeps its text with the
// account that wrote it, says so, and moves nothing else; "Switch back" brings it back. An account
// GitHub hides the repo from says so in its row, and one GitHub hides it from since, under the
// button, which then still says who the tab acts as.

import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { COMMENTS_PULL, writeCommentsRemote } from '@lo/testing/git';
import { serveReplay } from '@lo/testing/server';
import type { Page } from '@playwright/test';

import {
  appFolder,
  DIFF_FIRST,
  expect,
  frontOf,
  KEYCHAIN,
  keysToDiff,
  test as base,
  type Front,
} from './app.ts';
import { serveBodies } from './bodies.ts';

/** The cassette of #94's reads, which answers for either account. */
const CASSETTE = 'app_comments';

/** The accounts the stand-in gh has, each with a stand-in token that says whose it is. */
const ACCOUNTS = ['rozed-bot', 'elle-kzn', 'mira-chen'] as const;
type Account = (typeof ACCOUNTS)[number];

const tokenOf = (login: Account): string => `gho_FAKE_${login.replace('-', '_')}`;

/** A stand-in gh in `folder`, signed in to every account. */
function fakeGh(folder: string): string {
  const program = join(folder, 'gh');
  const hosts = ACCOUNTS.map((login, index) => ({
    state: 'success',
    active: index === 0,
    host: 'github.com',
    login,
    tokenSource: 'keyring',
    scopes: 'read:org, repo, workflow',
  }));
  writeFileSync(join(folder, 'status.json'), JSON.stringify({ hosts: { 'github.com': hosts } }));
  const tokens = ACCOUNTS.map(
    (login) => `  "auth token --hostname github.com --user=${login}") echo "${tokenOf(login)}" ;;`,
  );
  writeFileSync(
    program,
    `#!/bin/sh
case "$*" in
  "--version") echo "gh version 2.103.3 (2026-10-26)" ;;
  "auth status --json hosts --hostname github.com") cat "$(dirname "$0")/status.json" ;;
${tokens.join('\n')}
  *) echo "no oauth token found for github.com" >&2; exit 1 ;;
esac
`,
  );
  chmodSync(program, 0o755);
  return program;
}

/** Where the app fetches people's pictures from GitHub. */
const PICTURES = '/images/avatars.githubusercontent.com/';

/** GitHub, which hides rozed-dev/e2e from some of the accounts. */
class Sight {
  readonly hidden = new Set<Account>(['mira-chen']);

  /**
   * Its answer to a request at `url` with `token`: as recorded of rozed-bot, whole, whoever asks and
   * whatever they had of it already. Each account's picture is rozed-bot's.
   */
  async answer(origin: string, url: string, body: string, token: string | undefined) {
    const login = ACCOUNTS.find((each) => tokenOf(each) === token) ?? 'rozed-bot';
    const { pathname, search } = new URL(url, origin);
    if (pathname.startsWith(PICTURES)) return fetch(`${origin}${PICTURES}rozed-bot${search}`);
    if (this.hidden.has(login) && !pathname.endsWith('/user')) {
      return Response.json({ message: 'Not Found' }, { status: 404 });
    }
    const said = await fetch(`${origin}${url}`, {
      method: body === '' ? 'GET' : 'POST',
      headers: { authorization: 'Bearer any' },
      ...(body === '' ? {} : { body: body.replaceAll(`"${login}"`, '"rozed-bot"') }),
      redirect: 'manual',
    });
    if (!pathname.endsWith('/user')) return said;
    const user: unknown = await said.json();
    const own = { ...Object(user), login, id: 1_000 + ACCOUNTS.indexOf(login) };
    return new Response(JSON.stringify(own), { headers: said.headers });
  }
}

const test = base.extend<{ sight: Sight; front: Front }>({
  // Playwright reads a fixture's dependencies from its first parameter, which must be a pattern.
  // oxlint-disable-next-line no-empty-pattern
  sight: async ({}, use) => {
    await use(new Sight());
  },
  front: async ({ sight }, use) => {
    const server = await serveReplay(CASSETTE);
    const bodies = await serveBodies(CASSETTE, new URL(server.urls.api).origin);
    const front = await frontOf(bodies.origin, (url, body, token) =>
      sight.answer(bodies.origin, url, body, token),
    );
    await use(front);
    await front.close();
    await bodies.close();
    await server.close();
  },
  launch: async ({ front }, use) => {
    // In a folder only this user can change, as Lo runs no other gh.
    const folder = realpathSync(mkdtempSync(join(tmpdir(), 'lo-gh-')));
    await use({
      args: [appFolder, ...KEYCHAIN],
      env: {
        LO_GITHUB: front.origin,
        LO_GH: fakeGh(folder),
        LO_GIT_REMOTE: writeCommentsRemote(test.info().outputPath('remote')),
      },
    });
    rmSync(folder, { recursive: true, force: true });
  },
});

// The diff, not the overview, is what these tests open on.
test.use({ settings: DIFF_FIRST });

async function invoke(page: Page, channel: string, input: unknown): Promise<unknown> {
  const reply = await page.evaluate(([name, value]) => window.lo.invoke(name, value), [
    channel,
    input,
  ] as const);
  if (!reply.ok) throw new Error(`${channel}: ${JSON.stringify(reply)}`);
  return reply.value;
}

/** Imports the accounts, opens #94 as rozed-bot, and waits for its diff to have the keys. */
async function open(page: Page): Promise<void> {
  expect(
    JSON.stringify(await invoke(page, 'accounts.importGh', { logins: [...ACCOUNTS] })),
  ).not.toContain('"ok":false');
  const pull = { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: COMMENTS_PULL.number };
  await invoke(page, 'tab.open', pull);
  // Two accounts can see it: the owner's is asked for once.
  await page.getByRole('button', { name: 'Open as rozed-bot' }).click({ timeout: 20_000 });
  await expect(button(page)).toHaveAccessibleName('as rozed-bot');
  await keysToDiff(page);
}

/** The button that says who the tab acts as. */
const button = (page: Page) => page.locator('header').first().locator('[data-squares="account"]');

const menu = (page: Page) => page.getByRole('menu', { name: 'Accounts' });
const row = (page: Page, login: string) => menu(page).getByRole('menuitemradio', { name: login });

/** The comment boxes in the diff. */
const boxes = (page: Page) => page.locator('[data-lo-diff] .lo-diffcomposer');

/** Where the diff is: its scroll and its cursor. */
const place = (page: Page) =>
  page.evaluate(() => {
    const spot = window.loDiff?.probe.cursor()?.at;
    const scroller = document.querySelector('[data-lo-diff] .cm-scroller');
    return JSON.stringify([spot, scroller?.scrollTop]);
  });

test('`ga` switches the repo’s account in the header’s menu, keeping its draft with the account that wrote it', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await open(page);
  for (const key of ['g', 'g', 'j', 'j']) await page.keyboard.press(key);
  await page.keyboard.press('c');
  await expect(boxes(page)).toHaveCount(1);
  await page.keyboard.type('Start lower.');
  await page.keyboard.press('Escape');
  await expect(boxes(page)).toHaveCount(0);
  const before = await place(page);

  await test.step('the menu lists every account, and why one can’t be switched to', async () => {
    for (const key of ['g', 'a']) await page.keyboard.press(key);
    await expect(menu(page)).toContainText('Account for rozed-dev/e2e');
    await expect(button(page)).toHaveAttribute('aria-expanded', 'true');
    await expect(row(page, 'rozed-bot')).toBeChecked();
    await expect(row(page, 'mira-chen')).toContainText('Can’t see rozed-dev/e2e');
    await expect(row(page, 'mira-chen')).toBeDisabled();
    await expect(row(page, 'elle-kzn')).not.toHaveAttribute('aria-disabled', 'true');
    const picture = row(page, 'elle-kzn').locator('img');
    await expect
      .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
    // Beside its name in a row of one line, as in one of two.
    for (const login of ACCOUNTS) {
      const beside = await row(page, login).evaluate((each, name) => {
        const label = [...each.querySelectorAll('span')].findLast(
          (one) => one.textContent === name,
        );
        const middle = (box: DOMRect | undefined) => (box ? box.top + box.height / 2 : Number.NaN);
        return (
          middle(each.querySelector('img')?.getBoundingClientRect()) -
          middle(label?.getBoundingClientRect())
        );
      }, login);
      expect(Math.abs(beside)).toBeLessThanOrEqual(1);
    }
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
  });

  await test.step('`⏎` on one switches to it: nothing moves, and the draft stays behind', async () => {
    for (const key of ['g', 'a']) await page.keyboard.press(key);
    // A key opens it with a row highlighted that can be chosen; a letter goes to an account's.
    await expect(menu(page).locator('[data-highlighted]:not([aria-disabled="true"])')).toHaveCount(
      1,
    );
    await page.keyboard.press('e');
    await expect(row(page, 'elle-kzn')).toHaveAttribute('data-highlighted');
    await page.keyboard.press('Enter');
    await expect(button(page)).toHaveAccessibleName('as elle-kzn', { timeout: 20_000 });
    await expect(page.getByText('1 draft stays with rozed-bot')).toBeVisible();
    expect(await place(page)).toBe(before);
    expect(await invoke(page, 'comments.current', { id: await tabId(page) })).toMatchObject({
      drafts: { login: 'elle-kzn', drafts: [] },
    });
  });

  await test.step('“Switch back” brings it back', async () => {
    await page.getByRole('button', { name: 'Switch back' }).click();
    await expect(button(page)).toHaveAccessibleName('as rozed-bot', { timeout: 20_000 });
    expect(await invoke(page, 'comments.current', { id: await tabId(page) })).toMatchObject({
      drafts: { login: 'rozed-bot', drafts: [{ text: 'Start lower.' }] },
    });
  });
});

/** The id of #94's view on screen. */
async function tabId(page: Page): Promise<string> {
  return (await page.locator('[data-lo-pull]').getAttribute('data-lo-pull')) ?? '';
}

test('an account that can’t see the repo any more isn’t switched to, and the button says why', async ({
  page,
  sight,
}) => {
  test.setTimeout(90_000);
  await open(page);
  await button(page).click();
  await expect(row(page, 'elle-kzn')).not.toHaveAttribute('aria-disabled', 'true');
  sight.hidden.add('elle-kzn');
  await row(page, 'elle-kzn').click();
  const problem = page.getByRole('alert').filter({ hasText: 'Couldn’t switch to elle-kzn' });
  await expect(problem).toContainText('It doesn’t exist, or elle-kzn can’t see it.');
  await expect(button(page)).toHaveAccessibleName('as rozed-bot');
  await page.keyboard.press('Escape');
  await expect(problem).toHaveCount(0);
});
