// A pull request as the open box and the Recent list show it, whether Lo opened it lately, the stack
// on screen holds it, or GitHub's search found it: its key, its link, and what typing filters it by.

import type { PullLink } from '@lo/review';

import type { Layer } from '../../stacks/window/shared.ts';
import { TITLE_LIMIT, type Heading, type PullState } from '../../tab/contract.ts';
import type { Tab } from '../../tab/window/shared.ts';

/** A pull request in a list: what Lo knows of it so far, with nothing for what it doesn't. */
export interface ListedPull extends PullLink {
  readonly title: string | null;
  readonly state: PullState | null;
  readonly author: string | null;
  /** How many of its files are viewed. */
  readonly viewed?: { readonly viewed: number; readonly files: number } | null | undefined;
  /** The account it opens as, where Lo can tell. */
  readonly login?: string | null | undefined;
}

/** A pull request's key, `owner/repo#number`, as GitHub's names ignore case. */
export function rowKey({ owner, repo, number }: PullLink): string {
  return `${owner}/${repo}#${number}`.toLowerCase();
}

/** A pull request's link, as Lo writes one. */
export function rowLink({ owner, repo, number }: PullLink): string {
  return `https://github.com/${owner}/${repo}/pull/${number}`;
}

/**
 * What `pull`'s row says that its tab shows until GitHub does: its title and state, where the row has
 * both, since one that came after the other would move it.
 */
export function headingOf({ title, state }: ListedPull): Heading | undefined {
  if (title === null || title.length > TITLE_LIMIT || state === null) return undefined;
  return { title, state };
}

/** The link to the issue that has the number of the pull request named. */
export function issueLink({ owner, repo, number }: PullLink): string {
  return `https://github.com/${owner}/${repo}/issues/${number}`;
}

/**
 * The names that repositories of more than one owner have among `pulls`, lowercase: one of those says
 * nothing of whose it is.
 */
export function sharedNames(
  pulls: readonly Pick<PullLink, 'owner' | 'repo'>[],
): ReadonlySet<string> {
  const owners = new Map<string, string>();
  const shared = new Set<string>();
  for (const { owner, repo } of pulls) {
    const name = repo.toLowerCase();
    const by = owner.toLowerCase();
    const first = owners.get(name);
    if (first === undefined) owners.set(name, by);
    else if (first !== by) shared.add(name);
  }
  return shared;
}

/**
 * Whether `pull` matches `query`: each of its words is somewhere in the pull request's repository,
 * number, title, author or account, ignoring case.
 */
export function matches(pull: ListedPull, query: string): boolean {
  const { owner, repo, number, title, author, login } = pull;
  const text = `${owner}/${repo}#${number} #${number} ${title ?? ''} ${author ?? ''} ${login ?? ''}`;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.every((word) => text.toLowerCase().includes(word));
}

/** The layers of the stack that `tab`, on screen, is in, as `rows` has them, for a list. */
export function layerPulls(tab: Tab | undefined, rows: readonly Layer[]): ListedPull[] {
  if (tab?.kind !== 'pull') return [];
  const { owner, repo } = tab;
  return rows.map(({ number, title, state, author, viewed }) => ({
    owner,
    repo,
    number,
    title,
    state,
    author,
    viewed: viewed?.source === 'layers' && viewed.files > 0 ? viewed : null,
  }));
}
