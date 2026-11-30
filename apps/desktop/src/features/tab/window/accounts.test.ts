// @vitest-environment jsdom
// Switching a repository's account from the window: main makes the switch, and the window says what
// stays with the account it had, in one toast for all its tabs, or why it came to nothing.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { notices } from '../../../window/commands/notices.tsx';
import type { PullView, Switched, Tab, TabAccounts } from '../contract.ts';
import {
  accountsOf,
  askedFor,
  menus,
  notePress,
  openAccounts,
  refusals,
  repoKey,
  setAccountButton,
  switchesStore,
  switchTo,
  takeAccounts,
} from './accounts.ts';
import { unlistedWords, type LeftBehind } from './accountWords.ts';
import { showPull, showTabs } from './store.ts';
import { onSwitch } from './switched.ts';

const asked = vi.hoisted(() => ({
  switches: [] as { id: string; login: string }[],
  answer: undefined as ((came: Switched) => void) | undefined,
  fail: undefined as ((error: Error) => void) | undefined,
  accounts: undefined as TabAccounts | undefined,
  /** Why main can't say a tab's accounts. */
  unlisted: undefined as Error | undefined,
}));

vi.mock('./main.ts', () => ({
  main: () => ({
    switchAccount: (input: { id: string; login: string }) => {
      asked.switches.push(input);
      return new Promise<Switched>((resolve, reject) => {
        asked.answer = resolve;
        asked.fail = reject;
      });
    },
    accountsFor: ({ id }: { id: string }) =>
      asked.unlisted
        ? Promise.reject(asked.unlisted)
        : Promise.resolve(asked.accounts && { ...asked.accounts, id }),
  }),
}));

const REPO = { owner: 'rozed-dev', repo: 'e2e' };
const pull = (id: string, number: number, repo = REPO): Tab => ({
  id,
  kind: 'pull',
  ...repo,
  number,
});

/** Has main say a pull request's tab, `a`, and a glossary's, that acts as `login`, are open. */
function both(login: string): void {
  showTabs({
    tabs: [pull('a', 80), { id: 'g', kind: 'glossary', ...REPO, login }],
    active: 'a',
  });
}

/** Has main say view `id` acts as `login`. */
function acts(id: string, login: string): void {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only who it acts as is read.
  showPull({ id, acting: { kind: 'account', login } } as PullView);
}

/** The toasts that say so, with their action. */
const said = () => notices().map(({ title, action }) => [title, action?.label]);

const left = new Map<string, LeftBehind | (() => Promise<LeftBehind>)>();
/** The views counted, and whose. */
const counted: string[] = [];
/** The drafts each account has of a repository's, in none of its tabs alone. */
const inRepo = new Map<string, number>();
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  stop = onSwitch({
    left(view, from) {
      counted.push(`${view} ${from}`);
      const found = left.get(view) ?? { drafts: 0, pending: 0 };
      return typeof found === 'function' ? found() : found;
    },
    leftInRepo: ({ owner, repo }, from) => ({
      drafts: inRepo.get(`${owner}/${repo} ${from}`) ?? 0,
      pending: 0,
    }),
  });
  // The header of the tab on screen, which its menu opens from.
  setAccountButton('a', document.createElement('button'));
  showTabs({
    tabs: [pull('a', 80), pull('b', 81), pull('c', 9, { owner: 'o', repo: 'r' })],
    active: 'a',
  });
  for (const id of ['a', 'b', 'c']) acts(id, 'rozed-bot');
});

afterEach(() => {
  stop();
  left.clear();
  counted.length = 0;
  inRepo.clear();
  for (const id of ['a', 'b', 'a:82']) setAccountButton(id, null);
  vi.runAllTimers();
  vi.useRealTimers();
  asked.switches.length = 0;
  for (const id of ['a', 'b']) refusals.set(id, undefined);
  showTabs({ tabs: [{ id: 'r', kind: 'recent' }], active: 'r' });
});

/** Switches the repository from tab `a`, leaving a draft, and answers the toast's "Switch back". */
async function switchedBack(came: Switched, shown: () => void): Promise<void> {
  left.set('a', { drafts: 1, pending: 0 });
  const done = switchTo('a', REPO, 'elle-kzn');
  acts('a', 'elle-kzn');
  acts('b', 'elle-kzn');
  asked.answer?.({ kind: 'switched', login: 'elle-kzn' });
  await done;
  shown();
  notices()
    .find(({ action }) => action?.label === 'Switch back')
    ?.action?.onClick();
  asked.answer?.(came);
  await vi.advanceTimersByTimeAsync(0);
}

const SENDING: Switched = { kind: 'sending', login: 'elle-kzn' };
const REFUSED = 'Couldn’t switch to rozed-bot';

/** The toast that says switching back came to nothing. */
const refusedNote = () => notices().findLast(({ title }) => title === REFUSED);

describe('switching', () => {
  it('asks main once, and is at work in each of the repo’s tabs until they act as the account', async () => {
    const done = switchTo('a', REPO, 'elle-kzn');
    void switchTo('b', REPO, 'mira-chen');
    expect(asked.switches).toEqual([{ id: 'a', login: 'elle-kzn' }]);
    expect(switchesStore.getState().has(repoKey({ owner: 'Rozed-Dev', repo: 'E2E' }))).toBe(true);
    // Main's answer comes before what it pushes.
    asked.answer?.({ kind: 'switched', login: 'elle-kzn' });
    await vi.advanceTimersByTimeAsync(10);
    expect(switchesStore.getState().size).toBe(1);
    acts('a', 'elle-kzn');
    acts('b', 'elle-kzn');
    await done;
    expect(switchesStore.getState().size).toBe(0);
    expect(said()).toEqual([]);
  });

  it('waits for what main pushes a second at most', async () => {
    const done = switchTo('a', REPO, 'elle-kzn');
    asked.answer?.({ kind: 'switched', login: 'elle-kzn' });
    await vi.advanceTimersByTimeAsync(1_000);
    await done;
    expect(switchesStore.getState().size).toBe(0);
  });

  it('says once what stays with the account it had, over all its tabs, with the way back', async () => {
    left.set('a', { drafts: 2, pending: 1 });
    left.set('b', { drafts: 1, pending: 0 });
    const done = switchTo('a', REPO, 'elle-kzn');
    acts('a', 'elle-kzn');
    acts('b', 'elle-kzn');
    asked.answer?.({ kind: 'switched', login: 'elle-kzn' });
    await done;
    expect(said()).toEqual([['3 drafts and a pending review stay with rozed-bot', 'Switch back']]);
    // From a tab of the repo that's still open.
    showTabs({ tabs: [pull('b', 81)], active: 'b' });
    notices()[0]?.action?.onClick();
    expect(asked.switches.at(-1)).toEqual({ id: 'b', login: 'rozed-bot' });
    asked.answer?.({ kind: 'switched', login: 'rozed-bot' });
    acts('b', 'rozed-bot');
    await vi.advanceTimersByTimeAsync(10);
  });

  it('counts what main keeps, and what’s the repository’s, once over all its tabs', async () => {
    left.set('a', () => Promise.resolve({ drafts: 1, pending: 0 }));
    left.set('b', () => Promise.reject(new Error('The tab closed.')));
    inRepo.set('rozed-dev/e2e rozed-bot', 2);
    const logged = vi.spyOn(console, 'error').mockReturnValue();
    const done = switchTo('a', REPO, 'elle-kzn');
    acts('a', 'elle-kzn');
    acts('b', 'elle-kzn');
    asked.answer?.({ kind: 'switched', login: 'elle-kzn' });
    await done;
    expect(said()).toEqual([['3 drafts stay with rozed-bot', 'Switch back']]);
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it('counts what’s the repository’s where only its merge queue and its glossary are open, once they act as the account', async () => {
    const pages = (login: string) =>
      showTabs({
        tabs: [
          { id: 'q', kind: 'queue', ...REPO, branch: 'main', login },
          { id: 'g', kind: 'glossary', ...REPO, login },
          { id: 'o', kind: 'glossary', owner: 'o', repo: 'r', login: 'rozed-bot' },
        ],
        active: 'g',
      });
    pages('rozed-bot');
    inRepo.set('rozed-dev/e2e rozed-bot', 2);
    inRepo.set('rozed-dev/e2e elle-kzn', 5);
    const done = switchTo('g', REPO, 'elle-kzn');
    asked.answer?.({ kind: 'switched', login: 'elle-kzn' });
    await vi.advanceTimersByTimeAsync(10);
    // Main's answer comes before what it pushes.
    expect(switchesStore.getState().size).toBe(1);
    expect(said()).toEqual([]);
    pages('elle-kzn');
    await done;
    expect(said()).toEqual([['2 drafts stay with rozed-bot', 'Switch back']]);
    // From another of its tabs, as the one it was asked from closed.
    showTabs({
      tabs: [{ id: 'q', kind: 'queue', ...REPO, branch: 'main', login: 'elle-kzn' }],
      active: 'q',
    });
    notices()[0]?.action?.onClick();
    expect(asked.switches.at(-1)).toEqual({ id: 'q', login: 'rozed-bot' });
    asked.answer?.({ kind: 'switched', login: 'rozed-bot' });
    await vi.advanceTimersByTimeAsync(1_000);
  });

  it('says what stays with each account its tabs acted as, with no way back to one that was removed', async () => {
    inRepo.set('rozed-dev/e2e rozed-bot', 1);
    inRepo.set('rozed-dev/e2e mira-chen', 2);
    left.set('a', { drafts: 3, pending: 0 });
    // Removed: the glossary's tab names it still, while the pull request's took another.
    both('mira-chen');
    const signedIn = ['elle-kzn', 'rozed-bot'].map((login) => ({
      login,
      standing: { kind: 'can' as const },
    }));
    for (const first of ['page', 'pull']) {
      takeAccounts({ id: 'a', ...REPO, using: 'rozed-bot', order: 1_000, accounts: signedIn });
      const done = switchTo('a', REPO, 'elle-kzn');
      if (first === 'page') both('elle-kzn');
      acts('a', 'elle-kzn');
      both('elle-kzn');
      asked.answer?.({ kind: 'switched', login: 'elle-kzn' });
      await done;
      expect(new Map(said().map(([title, action]) => [title, action]))).toEqual(
        new Map([
          ['2 drafts stay with mira-chen', undefined],
          ['4 drafts stay with rozed-bot', 'Switch back'],
        ]),
      );
      vi.runAllTimers();
      acts('a', 'rozed-bot');
      both('mira-chen');
    }
  });

  it('counts it once over them and its pull requests’ tabs, whichever main says first', async () => {
    inRepo.set('rozed-dev/e2e rozed-bot', 1);
    both('rozed-bot');
    const done = switchTo('a', REPO, 'elle-kzn');
    both('elle-kzn');
    acts('a', 'elle-kzn');
    asked.answer?.({ kind: 'switched', login: 'elle-kzn' });
    await done;
    expect(said()).toEqual([['1 draft stays with rozed-bot', 'Switch back']]);
  });

  it('says why switching back came to nothing under the button of the layer on screen', async () => {
    await switchedBack(SENDING, () => {
      const stack = { layers: [80, 82], root: 'main' };
      showTabs({
        tabs: [{ id: 'a', kind: 'pull', ...REPO, number: 80, stack, layer: 82 }, pull('b', 81)],
        active: 'a',
      });
      setAccountButton('a', null);
      setAccountButton('a:82', document.createElement('button'));
    });
    expect(asked.switches.at(-1)).toEqual({ id: 'a:82', login: 'rozed-bot' });
    expect(refusals.get('a:82')?.title).toBe(REFUSED);
    expect(refusals.get('a')).toBeUndefined();
    refusals.set('a:82', undefined);
  });

  it('says it in a toast where no header that can say it is on screen, which asks again', async () => {
    await switchedBack(SENDING, () =>
      showTabs({
        tabs: [{ id: 'q', kind: 'queue', ...REPO, branch: 'main', login: 'elle-kzn' }],
        active: 'q',
      }),
    );
    expect(asked.switches.at(-1)).toEqual({ id: 'q', login: 'rozed-bot' });
    expect(refusedNote()).toMatchObject({
      body: 'Something is still sending as elle-kzn.',
      action: { label: 'Try again' },
    });
    const before = asked.switches.length;
    refusedNote()?.action?.onClick();
    expect(asked.switches).toHaveLength(before + 1);
    asked.answer?.({ kind: 'switched', login: 'rozed-bot' });
    await vi.advanceTimersByTimeAsync(0);
  });

  it('says in a toast that no tab is left to switch back from', async () => {
    await switchedBack(SENDING, () =>
      showTabs({ tabs: [{ id: 'r', kind: 'recent' }], active: 'r' }),
    );
    expect(asked.switches.at(-1)).toEqual({ id: 'a', login: 'elle-kzn' });
    expect(refusedNote()?.body).toBe('No tab of rozed-dev/e2e is open.');
  });

  it('says why it came to nothing under the button, until it’s asked again', async () => {
    const done = switchTo('a', REPO, 'elle-kzn');
    asked.answer?.({ kind: 'sending', login: 'rozed-bot' });
    await done;
    expect(refusals.get('a')?.reason).toBe('Something is still sending as rozed-bot.');
    expect(switchesStore.getState().size).toBe(0);
    const again = switchTo('a', REPO, 'elle-kzn');
    expect(refusals.get('a')).toBeUndefined();
    asked.fail?.(new Error('The tab closed.'));
    await again;
    expect(refusals.get('a')).toMatchObject({
      title: 'Couldn’t switch to elle-kzn',
      reason: undefined,
      details: 'The tab closed.',
    });
    expect(said()).toEqual([]);
  });

  it('says nothing of a tab that came to act as another account by itself, and asks nothing', async () => {
    left.set('a', { drafts: 2, pending: 0 });
    acts('a', 'elle-kzn');
    await vi.advanceTimersByTimeAsync(10);
    expect(said()).toEqual([]);
    // As while the repository is being switched to another account yet.
    const done = switchTo('a', REPO, 'mira-chen');
    acts('b', 'elle-kzn');
    expect(counted).toEqual([]);
    acts('b', 'mira-chen');
    expect(counted).toEqual(['b elle-kzn']);
    asked.answer?.({ kind: 'sending', login: 'rozed-bot' });
    await done;
  });

  it('lets go of what it doesn’t say, though main fails to say it', async () => {
    const unhandled: unknown[] = [];
    const heard = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', heard);
    try {
      left.set('a', () => Promise.reject(new Error('This tab never acted as rozed-bot.')));
      // One that came to act as another account by itself, as where its account was removed.
      acts('a', 'elle-kzn');
      // One switched, though main answers that it wasn't.
      const done = switchTo('a', REPO, 'mira-chen');
      acts('a', 'mira-chen');
      asked.answer?.({ kind: 'sending', login: 'rozed-bot' });
      await done;
      await vi.advanceTimersByTimeAsync(10);
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', heard);
    }
  });
});

/** What main says of tab `a`'s accounts, with `login` among them. */
function accounts(order: number, login: string): TabAccounts {
  return {
    id: 'a',
    ...REPO,
    using: 'rozed-bot',
    order,
    accounts: [{ login, standing: { kind: 'can' } }],
  };
}

describe('the menu', () => {
  it('keeps the newest of what main says, whichever comes last', () => {
    takeAccounts(accounts(2, 'newer'));
    takeAccounts(accounts(1, 'older'));
    expect(accountsOf.get('a')?.accounts[0]?.login).toBe('newer');
    takeAccounts(accounts(3, 'newest'));
    expect(accountsOf.get('a')?.accounts[0]?.login).toBe('newest');
  });

  it('opens with the rows main says, where it was asked for last, and not from a button that’s gone', async () => {
    asked.accounts = accounts(4, 'elle-kzn');
    const [first, second] = [document.createElement('button'), document.createElement('button')];
    document.body.append(first, second);
    const one = openAccounts('a', first, true);
    const two = openAccounts('b', second, false);
    await Promise.all([one, two]);
    expect(menus.get('a')).toBeUndefined();
    expect(menus.get('b')).toMatchObject({ opener: second, keyed: false });
    menus.set('b', undefined);
    const gone = openAccounts('a', first, true);
    first.remove();
    await gone;
    expect(menus.get('a')).toBeUndefined();
    second.remove();
  });

  it('says under the button why it couldn’t open, where main can’t say the accounts and never has', async () => {
    const logged = vi.spyOn(console, 'error').mockReturnValue();
    asked.unlisted = new Error('The database is locked.');
    accountsOf.set('a', undefined);
    const opener = document.createElement('button');
    document.body.append(opener);
    await openAccounts('a', opener, true);
    expect(menus.get('a')).toBeUndefined();
    expect(refusals.get('a')).toEqual(unlistedWords('The database is locked.'));
    refusals.set('a', undefined);
    // Not where another was asked for since, or the button has gone.
    const older = openAccounts('a', opener, true);
    opener.remove();
    await openAccounts('a', opener, true);
    await older;
    expect(refusals.get('a')).toBeUndefined();
    // What main said before is listed still.
    document.body.append(opener);
    takeAccounts(accounts(6, 'elle-kzn'));
    await openAccounts('a', opener, true);
    expect(refusals.get('a')).toBeUndefined();
    expect(menus.get('a')).toBeDefined();
    menus.set('a', undefined);
    opener.remove();
    asked.unlisted = undefined;
    logged.mockRestore();
  });

  it('opens by the pointer for a command its press runs, though microtasks run first', async () => {
    asked.accounts = accounts(5, 'elle-kzn');
    const opener = document.createElement('button');
    document.body.append(opener);
    const opened = async (press?: { detail: number }) => {
      if (press) notePress(press);
      // Between what hears a press on its way to the button and the button.
      await Promise.resolve();
      askedFor('a', opener);
      await vi.advanceTimersByTimeAsync(0);
      const keyed = menus.get('a')?.keyed;
      menus.set('a', undefined);
      return keyed;
    };
    expect(await opened({ detail: 1 })).toBe(false);
    expect(await opened({ detail: 0 })).toBe(true);
    // Once the press is over, the command's key opens it.
    expect(await opened()).toBe(true);
    opener.remove();
  });
});
