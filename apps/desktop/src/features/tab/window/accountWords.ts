// The menu of accounts a tab's repository may act as, in the design's words: its rows, why each
// that can't be switched to can't, and what fixes it; why it couldn't open; why a switch was refused;
// and what stayed with the account a repository had. Nothing here draws anything.

import { sameLogin } from '@lo/github';
import type { ContextMenuItem } from '@lo/ui';

import { explain, REMEDY_LABELS, remedyOf, type Cause } from '../../../window/explain.ts';
import type { AccountStanding, Switched, TabAccounts } from '../contract.ts';

/** What puts right why an account can't be used: GitHub's page for it, or signing it in again. */
export type AccountFix =
  | { readonly kind: 'link'; readonly label: string; readonly url: string }
  | { readonly kind: 'signIn'; readonly label: string };

/** A row of the menu, as it opened: its account, whether it has a second line, and what's under it. */
interface AccountRow {
  readonly login: string;
  readonly second: boolean;
  readonly fix: AccountFix | undefined;
}

/**
 * The menu's rows as it opened, which none is added to, removed from or moved among while it's
 * open: only what each says changes.
 */
export type AccountRows = readonly AccountRow[];

/** The reason line of `cause`, as a dimmed row has it, with no full stop. */
function shortly(cause: Cause): string {
  return explain(cause)?.replace(/\.$/, '') ?? 'Can’t check access';
}

/**
 * Why an account can't be switched to, under its name, as it stands with `accounts`' repository:
 * nothing where it can. The account in use isn't checked to be in use.
 */
function whyNot(
  standing: AccountStanding,
  accounts: TabAccounts,
  inUse: boolean,
): string | undefined {
  switch (standing.kind) {
    case 'can':
      return undefined;
    case 'checking':
      return inUse ? undefined : CHECKING;
    case 'sending':
      return standing.review === undefined
        ? `Still sending as ${standing.login}`
        : `Your review of #${standing.review} is waiting`;
    case 'cant': {
      const { cause } = standing;
      if (cause.kind === 'signedOut') return 'Signed out';
      return cause.kind === 'hidden' || cause.kind === 'private'
        ? `Can’t see ${accounts.owner}/${accounts.repo}`
        : shortly(cause);
    }
    default:
      standing satisfies never;
      return CHECKING;
  }
}

/** What's said of an account GitHub hasn't been asked about yet. */
const CHECKING = 'Checking…';

/** What puts right why an account can't be used, if anything does. */
function fixOf(cause: Cause, link: { label: string; url: string } | null): AccountFix | undefined {
  if (cause.kind === 'signedOut') return { kind: 'signIn', label: REMEDY_LABELS.signInAgain };
  return link ? { kind: 'link', ...link } : undefined;
}

/** Whether `login` is the account `accounts`' tab acts as. */
function using(accounts: TabAccounts, login: string): boolean {
  return accounts.using !== null && sameLogin(accounts.using, login);
}

/** The menu's rows as it opens on `accounts`. */
export function rowsOf(accounts: TabAccounts): AccountRows {
  return accounts.accounts.map(({ login, standing }) => ({
    login,
    second: whyNot(standing, accounts, using(accounts, login)) !== undefined,
    fix: standing.kind === 'cant' ? fixOf(standing.cause, standing.link) : undefined,
  }));
}

/** What a row of the menu does when it's chosen. */
export type AccountChosen =
  | { readonly kind: 'account'; readonly login: string }
  | { readonly kind: 'fix'; readonly fix: AccountFix }
  | { readonly kind: 'add' };

const ACCOUNT = 'account ';
const FIX = 'fix ';
const ADD = 'add';

/**
 * The menu of `rows`, as `accounts` stand now, over the row that adds one: "Sign in with GitHub…"
 * with none to add to. A row with a second line keeps it, whatever comes to be on it; one without
 * gets none: it stays one to choose, which main refuses, saying why.
 */
export function menuOf(
  rows: AccountRows,
  accounts: TabAccounts,
): readonly (readonly ContextMenuItem[])[] {
  const room = [
    CHECKING,
    `Can’t see ${accounts.owner}/${accounts.repo}`,
    `${accounts.owner} requires single sign-on`,
    `${accounts.owner} hasn’t approved Lo`,
  ];
  const listed = rows.flatMap(({ login, second, fix }): ContextMenuItem[] => {
    const now = accounts.accounts.find((each) => sameLogin(each.login, login));
    const inUse = using(accounts, login);
    const why = second && now ? whyNot(now.standing, accounts, inUse) : undefined;
    const row: ContextMenuItem = {
      id: ACCOUNT + login,
      label: login,
      chosen: inUse,
      disabled: why,
      busy: why === CHECKING,
      ...(second ? { room } : {}),
    };
    return fix === undefined ? [row] : [row, { id: FIX + login, label: fix.label, under: true }];
  });
  const add = {
    id: ADD,
    label: rows.length === 0 ? REMEDY_LABELS.signIn : REMEDY_LABELS.addAccount,
  };
  return listed.length === 0 ? [[add]] : [listed, [add]];
}

/** What the row of the menu of `rows` named `id` does. */
export function chosenOf(rows: AccountRows, id: string): AccountChosen | undefined {
  if (id === ADD) return { kind: 'add' };
  const named = (prefix: string) =>
    id.startsWith(prefix) ? rows.find(({ login }) => login === id.slice(prefix.length)) : undefined;
  const row = named(ACCOUNT);
  if (row) return { kind: 'account', login: row.login };
  const fix = named(FIX)?.fix;
  return fix && { kind: 'fix', fix };
}

/**
 * Whether an account but the one in use may be able to see the repository: GitHub says one can, or
 * hasn't said of one yet.
 */
export function othersMay(accounts: TabAccounts): boolean {
  return accounts.accounts.some(
    ({ login, standing }) => !using(accounts, login) && standing.kind !== 'cant',
  );
}

/**
 * Why a repository couldn't be switched to an account, or the menu couldn't open to choose one, with
 * what to do about it.
 */
export interface SwitchRefused {
  /** The account it was to be switched to: none where the menu couldn't open. */
  readonly login: string | undefined;
  readonly title: string;
  readonly reason: string | undefined;
  readonly details: string | undefined;
  /** Trying again, to switch or to open the menu, or what puts it right. */
  readonly action: { readonly kind: 'again'; readonly label: string } | AccountFix | undefined;
}

/** Why switching to `login` came to nothing, as main said, or why main couldn't be asked. */
export function refusedWords(
  login: string,
  came: Exclude<Switched, { kind: 'switched' }> | { kind: 'unasked'; said: string | undefined },
): SwitchRefused {
  const title = `Couldn’t switch to ${login}`;
  const again = { kind: 'again', label: REMEDY_LABELS.tryAgain } as const;
  switch (came.kind) {
    case 'sending':
      return {
        login,
        title,
        reason:
          came.review === undefined
            ? `Something is still sending as ${came.login}.`
            : `Your review of #${came.review} waits for a comment that isn’t confirmed yet.`,
        details: undefined,
        action: again,
      };
    case 'refused': {
      const { cause, link, details } = came;
      const remedy = remedyOf(cause);
      return {
        login,
        title,
        reason: explain(cause),
        details,
        action:
          fixOf(cause, link) ??
          (remedy === 'tryAgain' && cause.kind !== 'private' ? again : undefined),
      };
    }
    case 'unasked':
      return { login, title, reason: undefined, details: came.said, action: again };
    default:
      came satisfies never;
      return { login, title, reason: undefined, details: undefined, action: again };
  }
}

/** Why the menu couldn't open: main couldn't say the accounts, with what it `said` of why. */
export function unlistedWords(said: string | undefined): SwitchRefused {
  return {
    login: undefined,
    title: 'Couldn’t list your accounts',
    reason: undefined,
    details: said,
    action: { kind: 'again', label: REMEDY_LABELS.tryAgain },
  };
}

/** What an account leaves behind in a repository's tabs as it's switched from. */
export interface LeftBehind {
  readonly drafts: number;
  readonly pending: number;
}

/** "3 drafts and a pending review stay with rozed-bot": nothing where nothing does. */
export function staysWords({ drafts, pending }: LeftBehind, login: string): string | undefined {
  const parts = [
    ...(drafts === 0 ? [] : [drafts === 1 ? '1 draft' : `${drafts} drafts`]),
    ...(pending === 0 ? [] : [pending === 1 ? 'a pending review' : `${pending} pending reviews`]),
  ];
  if (parts.length === 0) return undefined;
  const said = parts.join(' and ');
  const one = drafts + pending === 1;
  return `${said.charAt(0).toUpperCase()}${said.slice(1)} ${one ? 'stays' : 'stay'} with ${login}`;
}
