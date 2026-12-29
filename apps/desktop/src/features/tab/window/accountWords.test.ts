import { describe, expect, it } from 'vitest';

import type { AccountStanding, TabAccounts } from '../contract.ts';
import {
  chosenOf,
  menuOf,
  othersMay,
  refusedWords,
  rowsOf,
  staysWords,
  unlistedWords,
} from './accountWords.ts';

const SSO = {
  label: 'Authorize on GitHub',
  url: 'https://github.com/orgs/rozed-dev/sso?authorization_request=A',
};
const APPROVE = { label: 'Request approval on GitHub', url: 'https://github.com/settings/x' };

/** The accounts of rozed-dev/e2e's tab, which acts as rozed-bot, each as it stands there. */
function accounts(
  standings: Readonly<Record<string, AccountStanding>>,
  using: string | null = 'rozed-bot',
): TabAccounts {
  return {
    id: 't1',
    owner: 'rozed-dev',
    repo: 'e2e',
    using,
    order: 1,
    accounts: Object.entries(standings).map(([login, standing]) => ({ login, standing })),
  };
}

const can: AccountStanding = { kind: 'can' };
const cant = (
  cause: Extract<AccountStanding, { kind: 'cant' }>['cause'],
  link: Extract<AccountStanding, { kind: 'cant' }>['link'] = null,
): AccountStanding => ({ kind: 'cant', cause, link });

/** The menu as it opens, a line a row: its label, its reason, and whether it's ticked or busy. */
function rows(given: TabAccounts): string[][] {
  return menuOf(rowsOf(given), given).map((section) =>
    section.map(({ label, disabled, chosen, busy, under }) =>
      [
        under === true ? `  ${label}` : label,
        disabled,
        chosen === true ? '✓' : undefined,
        busy === true ? '…' : undefined,
      ]
        .filter((part) => part !== undefined)
        .join(' | '),
    ),
  );
}

describe('the menu of accounts', () => {
  it('lists every account, the one in use ticked, over the row that adds one', () => {
    expect(rows(accounts({ 'rozed-bot': can, 'elle-kzn': can }))).toEqual([
      ['rozed-bot | ✓', 'elle-kzn'],
      ['Add account…'],
    ]);
    // Read as nobody, any of them can be chosen; with none, one is signed in.
    expect(rows(accounts({ 'elle-kzn': can }, null))).toEqual([['elle-kzn'], ['Add account…']]);
    expect(rows(accounts({}, null))).toEqual([['Sign in with GitHub…']]);
  });

  it('says why an account can’t be switched to, and under it what fixes that', () => {
    const given = accounts({
      'rozed-bot': can,
      hidden: cant({ kind: 'hidden', login: 'hidden' }),
      sso: cant({ kind: 'sso', org: 'rozed-dev' }, SSO),
      unapproved: cant({ kind: 'unapproved', org: 'rozed-dev' }, APPROVE),
      out: cant({ kind: 'signedOut', login: 'out' }),
      broken: cant({ kind: 'github' }),
      silent: cant({ kind: 'timeout' }),
      away: cant({ kind: 'offline' }),
      odd: cant({ kind: 'unknown' }),
      sending: { kind: 'sending', login: 'rozed-bot' },
      waiting: { kind: 'sending', login: 'rozed-bot', review: 94 },
      unchecked: { kind: 'checking' },
    });
    expect(rows(given)).toEqual([
      [
        'rozed-bot | ✓',
        'hidden | Can’t see rozed-dev/e2e',
        'sso | rozed-dev requires single sign-on',
        '  Authorize on GitHub',
        'unapproved | rozed-dev hasn’t approved Lo',
        '  Request approval on GitHub',
        'out | Signed out',
        '  Sign in again',
        'broken | GitHub returned an error',
        'silent | GitHub didn’t respond',
        'away | Offline',
        'odd | Can’t check access',
        'sending | Still sending as rozed-bot',
        'waiting | Your review of #94 is waiting',
        'unchecked | Checking… | …',
      ],
      ['Add account…'],
    ]);
  });

  it('doesn’t check the account in use to be in use, but says it’s signed out', () => {
    expect(rows(accounts({ 'Rozed-Bot': { kind: 'checking' } }))).toEqual([
      ['Rozed-Bot | ✓'],
      ['Add account…'],
    ]);
    expect(
      rows(accounts({ 'rozed-bot': cant({ kind: 'signedOut', login: 'rozed-bot' }) })),
    ).toEqual([['rozed-bot | Signed out | ✓', '  Sign in again'], ['Add account…']]);
  });

  it('adds, removes and moves no row while it’s open, and holds a second line’s room', () => {
    const opened = accounts({
      'rozed-bot': can,
      'elle-kzn': { kind: 'checking' },
      'mira-chen': can,
      'ravi-k': cant({ kind: 'sso', org: 'rozed-dev' }, SSO),
    });
    const held = rowsOf(opened);
    const later = accounts({
      'mira-chen': { kind: 'sending', login: 'rozed-bot' },
      'elle-kzn': cant({ kind: 'sso', org: 'rozed-dev' }, SSO),
      'ravi-k': can,
      'rozed-bot': can,
      'new-one': can,
    });
    const [listed] = menuOf(held, later);
    expect(listed?.map(({ id }) => id)).toEqual(menuOf(held, opened)[0]?.map(({ id }) => id));
    const row = (login: string) => listed?.find(({ label }) => label === login);
    expect(row('elle-kzn')?.disabled).toBe('rozed-dev requires single sign-on');
    expect(row('elle-kzn')?.busy).toBe(false);
    expect(row('elle-kzn')?.room).toContain('Can’t see rozed-dev/e2e');
    // It can be now: its second line stays, with nothing on it.
    expect(row('ravi-k')?.disabled).toBeUndefined();
    expect(row('ravi-k')?.room).toBeDefined();
    // With no second line to say why, it stays one to choose, and main says why not.
    expect(row('mira-chen')?.disabled).toBeUndefined();
    expect(row('mira-chen')?.room).toBeUndefined();
  });

  it('knows what each row does', () => {
    const given = accounts({
      add: can,
      'rozed-bot': can,
      sso: cant({ kind: 'sso', org: 'rozed-dev' }, SSO),
      out: cant({ kind: 'signedOut', login: 'out' }),
    });
    const held = rowsOf(given);
    const does = menuOf(held, given)
      .flat()
      .map(({ id }) => chosenOf(held, id));
    expect(does).toEqual([
      { kind: 'account', login: 'add' },
      { kind: 'account', login: 'rozed-bot' },
      { kind: 'account', login: 'sso' },
      { kind: 'fix', fix: { kind: 'link', ...SSO } },
      { kind: 'account', login: 'out' },
      { kind: 'fix', fix: { kind: 'signIn', label: 'Sign in again' } },
      { kind: 'add' },
    ]);
    expect(chosenOf(held, 'account nobody')).toBeUndefined();
  });

  it('knows whether another account may see the repository', () => {
    const hidden = cant({ kind: 'hidden', login: 'elle-kzn' });
    expect(othersMay(accounts({ 'rozed-bot': can }))).toBe(false);
    expect(othersMay(accounts({ 'rozed-bot': can, 'elle-kzn': hidden }))).toBe(false);
    expect(othersMay(accounts({ 'rozed-bot': can, 'elle-kzn': { kind: 'checking' } }))).toBe(true);
    expect(othersMay(accounts({ 'rozed-bot': hidden, 'elle-kzn': can }))).toBe(true);
  });
});

/** Why a switch to elle-kzn came to nothing, and what's offered. */
function words(came: Parameters<typeof refusedWords>[1]) {
  const { title, reason, action } = refusedWords('elle-kzn', came);
  return [title, reason, action?.label];
}

/** The same for `cause`, with GitHub's `link` to fix it, if it has one. */
function refused(
  cause: Extract<AccountStanding, { kind: 'cant' }>['cause'],
  link: typeof SSO | null = null,
) {
  return words({ kind: 'refused', cause, link });
}

describe('a switch that came to nothing', () => {
  const TITLE = 'Couldn’t switch to elle-kzn';

  it('says why, and what to do about it', () => {
    expect(refused({ kind: 'offline' })).toEqual([TITLE, 'Offline.', 'Try again']);
    expect(refused({ kind: 'timeout' })).toEqual([TITLE, 'GitHub didn’t respond.', 'Try again']);
    expect(refused({ kind: 'github' })).toEqual([TITLE, 'GitHub returned an error.', 'Try again']);
    expect(words({ kind: 'sending', login: 'rozed-bot' })).toEqual([
      TITLE,
      'Something is still sending as rozed-bot.',
      'Try again',
    ]);
    expect(words({ kind: 'sending', login: 'rozed-bot', review: 94 })).toEqual([
      TITLE,
      'Your review of #94 waits for a comment that isn’t confirmed yet.',
      'Try again',
    ]);
    expect(refused({ kind: 'sso', org: 'rozed-dev' }, SSO)).toEqual([
      TITLE,
      'rozed-dev requires single sign-on.',
      'Authorize on GitHub',
    ]);
    expect(refused({ kind: 'unapproved', org: 'rozed-dev' }, APPROVE)).toEqual([
      TITLE,
      'rozed-dev hasn’t approved Lo.',
      'Request approval on GitHub',
    ]);
    expect(refused({ kind: 'signedOut', login: 'elle-kzn' })).toEqual([
      TITLE,
      'elle-kzn is signed out.',
      'Sign in again',
    ]);
    // Nothing helps but waiting, or being let in.
    expect(refused({ kind: 'hidden', login: 'elle-kzn' })).toEqual([
      TITLE,
      'It doesn’t exist, or elle-kzn can’t see it.',
      undefined,
    ]);
    expect(refused({ kind: 'rateLimit', resets: Date.now() + 60_000 })[2]).toBeUndefined();
    // What isn't known has no reason, and what main said is behind Details.
    expect(words({ kind: 'unasked', said: 'The tab closed.' })).toEqual([
      TITLE,
      undefined,
      'Try again',
    ]);
    expect(refusedWords('elle-kzn', { kind: 'unasked', said: 'The tab closed.' }).details).toBe(
      'The tab closed.',
    );
  });
});

it('says the menu couldn’t open, with what main said behind Details', () => {
  expect(unlistedWords('The database is locked.')).toMatchObject({
    title: 'Couldn’t list your accounts',
    reason: undefined,
    details: 'The database is locked.',
    action: { kind: 'again', label: 'Try again' },
  });
});

/** What rozed-bot leaves behind. */
function stays(drafts: number, pending: number): string | undefined {
  return staysWords({ drafts, pending }, 'rozed-bot');
}

it('says what stays with the account switched from', () => {
  expect(stays(0, 0)).toBeUndefined();
  expect(stays(1, 0)).toBe('1 draft stays with rozed-bot');
  expect(stays(3, 0)).toBe('3 drafts stay with rozed-bot');
  expect(stays(0, 1)).toBe('A pending review stays with rozed-bot');
  expect(stays(0, 2)).toBe('2 pending reviews stay with rozed-bot');
  expect(stays(1, 1)).toBe('1 draft and a pending review stay with rozed-bot');
  expect(stays(3, 1)).toBe('3 drafts and a pending review stay with rozed-bot');
});
