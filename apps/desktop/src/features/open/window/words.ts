// The open feature's words for what main says as a kind: why a link opened nothing, why the open
// box can't open a pull request, and what a link that isn't a pull request is. Main never writes
// them, so each is said one way wherever it shows: under the open box's field, under the welcome's,
// or in a note for a link another app handed Lo.

import { explain } from '../../../window/explain.ts';
import { notPull, type Blocked, type GithubPage, type NotPull, type Refusal } from '../contract.ts';
import { rowLink } from './pulls.ts';

/**
 * What a pull request link looks like, said of text that isn't one, with code between backticks:
 * nothing for text too long to be one, which the title says.
 */
export function notPullLine(why: NotPull): string | undefined {
  switch (why) {
    case 'link':
      return 'A pull request link looks like `https://github.com/owner/repo/pull/123`.';
    case 'loLink':
      return 'A pull request link looks like `lo://github.com/owner/repo/pull/123`.';
    case 'long':
      return undefined;
    default:
      throw new Error(`A link Lo doesn’t know: ${JSON.stringify(why satisfies never)}`);
  }
}

/** Whether `why` is that the text isn't a pull request link. */
export function isNotPull(why: Refusal): why is NotPull {
  return (notPull.options as readonly string[]).includes(why);
}

/**
 * Why a link opened nothing, as the reason under "Couldn’t open the link", with code between
 * backticks; or, with no link at all, the reason alone. Nothing where the title says it.
 */
export function refusalReason(why: Refusal): string | undefined {
  if (isNotPull(why)) return notPullLine(why);
  switch (why) {
    case 'empty':
      return 'No link to open';
    case 'insecure':
      return 'It’s `http`, not `https`.';
    case 'defaultBrowser':
      return 'The default browser is Lo.';
    case 'cameBack':
      return 'The browser sent it straight back.';
    default:
      throw new Error(`A refusal Lo doesn’t know: ${JSON.stringify(why satisfies never)}`);
  }
}

/**
 * What the reader can do about a pull request the box can't open, each a row of its own under the
 * pull request's: open one of GitHub's pages, open it anyway, sign in, again for an account signed
 * out, add an account to those that can't see it, or look it up again.
 */
export type BlockedWay =
  | { readonly kind: 'link'; readonly label: string; readonly url: string }
  | { readonly kind: 'openAnyway' }
  | { readonly kind: 'signIn'; readonly again: boolean }
  | { readonly kind: 'addAccount' }
  | { readonly kind: 'retry' };

/** A pull request the box can't open, as an error: its title, one reason, and the ways on. */
export interface BlockedWords {
  readonly title: string;
  readonly reason: string | undefined;
  readonly ways: readonly BlockedWay[];
}

/** What the open box says of `pull`, a pull request it can't open, for `why`. */
export function blockedWords(
  why: Blocked,
  pull: { owner: string; repo: string; number: number },
): BlockedWords {
  const { owner, repo, number } = pull;
  const name = `${owner}/${repo}#${number}`;
  const cant = `Can’t open ${name}`;
  // GitHub's rate limit holds every read until it resets, opening anyway too: the time is all
  // there is to say, with nothing to press.
  if ((why.kind === 'unchecked' || why.kind === 'refused') && why.cause.kind === 'rateLimit') {
    return {
      title: why.kind === 'unchecked' ? `Couldn’t check ${name}` : cant,
      reason: explain(why.cause),
      ways: [],
    };
  }
  switch (why.kind) {
    case 'unchecked':
      return {
        title: `Couldn’t check ${name}`,
        reason: explain(why.cause),
        ways: [{ kind: 'openAnyway' }],
      };
    case 'missing':
      return {
        title: cant,
        reason: `${owner}/${repo} has no #${number}.`,
        ways: [],
      };
    case 'issue':
      return { title: `${name} is an issue`, reason: undefined, ways: [] };
    case 'hidden':
      return {
        title: cant,
        reason: why.signedIn
          ? 'It doesn’t exist, or none of your accounts can see it.'
          : 'It doesn’t exist, or it’s private.',
        ways: [
          why.signedIn ? { kind: 'addAccount' } : { kind: 'signIn', again: false },
          // The browser may be signed in to an account that can see it.
          { kind: 'link', label: ON_GITHUB, url: rowLink(pull) },
        ],
      };
    case 'refused': {
      const [link] = why.links;
      const way: BlockedWay | undefined =
        link !== undefined
          ? { kind: 'link', label: link.label, url: link.url }
          : why.openAnyway
            ? { kind: 'openAnyway' }
            : why.cause.kind === 'signedOut'
              ? { kind: 'signIn', again: true }
              : why.cause.kind === 'unreadable'
                ? { kind: 'retry' }
                : undefined;
      return { title: cant, reason: explain(why.cause), ways: way === undefined ? [] : [way] };
    }
    case 'unknown':
      return { title: cant, reason: undefined, ways: [] };
    default:
      throw new Error(`A block Lo doesn’t know: ${JSON.stringify(why satisfies never)}`);
  }
}

/**
 * What the row of a pull request the box can't open says in place of its title, with its repository
 * called `name`: what's under the rows says the rest.
 */
export function blockedLine(why: Blocked, name: string, number: number): string {
  if (why.kind === 'missing') return `${name} has no #${number}`;
  if (why.kind === 'issue') return `${name} #${number} is an issue`;
  return why.kind === 'unchecked' ? 'Couldn’t check it' : 'Can’t open it';
}

/** What the open box calls a way on, in its row. */
export function wayLabel(way: BlockedWay): string {
  switch (way.kind) {
    case 'link':
      return way.label;
    case 'openAnyway':
      return 'Open anyway';
    case 'signIn':
      return way.again ? 'Sign in again' : 'Sign in with GitHub…';
    case 'addAccount':
      return 'Add account…';
    case 'retry':
      return 'Try again';
    default:
      throw new Error(`A way on Lo doesn’t know: ${JSON.stringify(way satisfies never)}`);
  }
}

/** What opens a page of GitHub's in the browser. */
export const ON_GITHUB = 'Open on GitHub';

/** What the open box says when GitHub's search didn't answer. */
export const SEARCH_FAILED = 'Couldn’t search GitHub';

/** What a page of GitHub's is, in a title: "This link is to an issue". */
const PAGES: Readonly<Record<GithubPage, string>> = {
  issue: 'an issue',
  commit: 'a commit',
  pulls: 'a list of pull requests',
  folder: 'a folder',
  file: 'a file',
  discussion: 'a discussion',
  workflow: 'a workflow',
};

/** What the open box says of a web link that isn't a pull request, and what `⏎` does with it. */
export function webWords(web: { github: boolean; page: GithubPage | null; secure: boolean }): {
  title: string;
  reason: string | undefined;
  action: string;
} {
  if (!web.secure) {
    return {
      title: 'This link isn’t secure',
      reason: 'It’s `http`, not `https`.',
      action: 'Copy link',
    };
  }
  if (!web.github)
    return { title: 'Not a GitHub link', reason: undefined, action: 'Open in browser' };
  return {
    title:
      web.page === null
        ? 'This link isn’t to a pull request'
        : `This link is to ${PAGES[web.page]}`,
    reason: undefined,
    action: ON_GITHUB,
  };
}
