// What's typed in the open box, as Lo reads it: a pull request, by its link or its name, as in
// `#80`, `e2e#80` or `rozed-dev/e2e#80`; another link, with its scheme or without, which main reads;
// or words, which filter what the box lists and which GitHub's search looks for in titles.

import { hasAddress } from '@lo/github';
import { parsePullLink, type PullLink } from '@lo/review';

/** A repository, as GitHub names it. */
export type RepoName = Pick<PullLink, 'owner' | 'repo'>;

export type Typed =
  | { readonly kind: 'empty' }
  /**
   * A pull request, and its link as Lo writes one; `bare` for a number alone, which may be the start
   * of a longer one or a word of a title.
   */
  | {
      readonly kind: 'pull';
      readonly pull: PullLink;
      readonly link: string;
      readonly bare: boolean;
    }
  | { readonly kind: 'link'; readonly link: string }
  | { readonly kind: 'words'; readonly words: string };

/** What starts a link: a scheme, or GitHub's own address without one. */
const LINK = /^(?:[a-z][a-z\d+.-]*:\/\/|lo:|(?:www\.)?github\.com\/)/i;

/** A number, after `#` or not: `80`, `#80`. */
const BARE = /^#?(\d+)$/;

/** A pull request's number in a repository named: `e2e#80`, `rozed-dev/e2e#80`. */
const NAMED = /^(?:([^\s/#]+)\/)?([^\s/#]+)#(\d+)$/;

/** The path of a pull request's page: `rozed-dev/e2e/pull/80/files`. */
const PATH = /^([^\s/#]+)\/([^\s/#]+)\/pull\/(\d+)(?:[/?#]\S*)?$/;

/**
 * Reads `text`. A number alone is a pull request of the repository on screen, `here`, or else of the
 * first of `repos`, those opened lately; a repository without its owner is the first of those that
 * has its name.
 */
export function readTyped(
  text: string,
  here: RepoName | undefined,
  repos: readonly RepoName[],
): Typed {
  const typed = text.trim();
  if (typed === '') return { kind: 'empty' };
  const link = LINK.test(typed) || (!/\s/.test(typed) && hasAddress(typed));
  if (link) return pullIn(typed) ?? { kind: 'link', link: typed };
  const known = here === undefined ? repos : [here, ...repos];
  const named = nameIn(typed, known);
  const pull =
    named && pullIn(`https://github.com/${named.owner}/${named.repo}/pull/${named.number}`);
  return pull ? { ...pull, bare: BARE.test(typed) } : { kind: 'words', words: typed };
}

/** The pull request `text` names, among `known` where it leaves its repository or its owner out. */
function nameIn(text: string, known: readonly RepoName[]) {
  const [, bare] = BARE.exec(text) ?? [];
  if (bare !== undefined) {
    const [first] = known;
    return first && { owner: first.owner, repo: first.repo, number: bare };
  }
  const [, owner, repo, number] = NAMED.exec(text) ?? PATH.exec(text) ?? [];
  if (repo === undefined || number === undefined) return undefined;
  if (owner !== undefined) return { owner, repo, number };
  const same = known.find((each) => each.repo.toLowerCase() === repo.toLowerCase());
  return same && { owner: same.owner, repo: same.repo, number };
}

/** The pull request `link` is to, if it's one's. */
function pullIn(link: string): Extract<Typed, { kind: 'pull' }> | undefined {
  try {
    const pull = parsePullLink(link);
    const { owner, repo, number } = pull;
    return {
      kind: 'pull',
      pull,
      link: `https://github.com/${owner}/${repo}/pull/${number}`,
      bare: false,
    };
  } catch {
    return undefined;
  }
}
