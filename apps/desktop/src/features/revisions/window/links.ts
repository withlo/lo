// GitHub's links to the files and lines a pull request's tab shows, as `yl` copies them and `gx`
// opens them. GitHub numbers a file's lines by the revision its page is of, so each link is to the
// revision on screen: in the pull request's changes, up to that revision or between the two compared,
// while GitHub shows those. It does only while the pull request still has their commits: once a
// force-push drops one, that page says it can't find it, though the file at that commit still opens,
// so the link is to that. Pure functions of what main sent, so they're tested without a window.

import type { FileVersions, Version } from '../../diff/contract.ts';
import type { Change, TreePath } from '../../tree/contract.ts';
import type { Compared, ComparisonView } from '../contract.ts';

/** A pull request on github.com. */
export interface PullName {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
}

/** A changed file, as the diff and the tree list it. */
export interface LinkedFile {
  readonly path: TreePath;
  readonly previous: TreePath | null;
  readonly change: Change;
  /** The revision it shows from, in place of where the comparison starts, if it does. */
  readonly since?: FileVersions['since'];
}

/** A line of a file, or for no `line` the file, in one of its versions. */
export interface Spot {
  readonly side: Version;
  readonly line?: number | undefined;
}

/** What a tab's changed files on screen are of. */
export interface Shows {
  /** What they changed between. */
  readonly compared: Compared;
  /** The commit their older side's lines are of, where they're one's and it's known. */
  readonly older: string | undefined;
  /** The pull request's newest head on GitHub, if that's known. */
  readonly newest: string | undefined;
  /** The pull request's revisions, if they're known. */
  readonly view: ComparisonView | undefined;
  /** Whether they're a run of a stack's layers', whose changes no one pull request's page has. */
  readonly run: boolean;
}

/** A page that has a file: the changes of a pull request, `range` of them, or the file at a commit. */
export type Page =
  | { readonly kind: 'changes'; readonly range: string }
  | { readonly kind: 'file'; readonly commit: string };

/**
 * Whether the pull request with revisions `view` still has the commits of the one with head `head`:
 * no push after it, up to the `newest`, was forced. A force-push may keep some of them, which isn't
 * told here, and nor is it for a commit that was reviewed and never pushed.
 */
function still(view: ComparisonView | undefined, head: string, newest: string | undefined) {
  const revisions = view?.revisions ?? [];
  const at = revisions.findIndex((revision) => revision.head === head);
  if (at < 0 || revisions[at]?.number === null || revisions.at(-1)?.head !== newest) return false;
  return revisions.slice(at + 1).every(({ number, forced }) => number === null || forced === false);
}

/** The part of the pull request's changes that `shows`, after `/files`, if GitHub has a page of it. */
function rangeOf({ compared: { from, to }, newest, view, run }: Shows): string | undefined {
  if (run) return undefined;
  if (from === null && (newest === undefined || to === newest)) return '';
  if (!still(view, to, newest)) return undefined;
  if (from === null) return `/${to}`;
  return still(view, from, newest) ? `/${from}..${to}` : undefined;
}

/** Where a link to `file` as a whole goes: its older version once it's deleted. */
export function wholeSpot({ change }: LinkedFile): Spot {
  return { side: change === 'deleted' ? 'old' : 'new' };
}

/**
 * GitHub's page that has `spot` in `file`, one of those `shows` has, numbered as it is on screen: none
 * for a line of an older side that's no commit's, or that isn't known.
 */
export function pageOf(shows: Shows, file: LinkedFile, { side, line }: Spot): Page | undefined {
  const { from, to } = shows.compared;
  const older = file.since ? undefined : shows.older;
  const numbered = side === 'new' || (from === null && !file.since) || older !== undefined;
  if (line !== undefined && !numbered) return undefined;
  const range = rangeOf(shows);
  if (range !== undefined) return { kind: 'changes', range };
  const commit = side === 'new' ? to : older;
  return commit === undefined ? undefined : { kind: 'file', commit };
}

/** The SHA-256 of `text` in hex, as GitHub names a file's place in a pull request's changes. */
async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** `path`'s bytes, as git stores them: its bytes in hex when it isn't UTF-8, else its text's. */
function bytesOf(path: TreePath): Uint8Array {
  if (path.hex === undefined) return new TextEncoder().encode(path.text);
  return Uint8Array.from(path.hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}

/** `path` for an address, each byte that isn't safe in one escaped, its slashes kept. */
function addressPath(path: TreePath): string {
  let address = '';
  for (const byte of bytesOf(path)) {
    const character = String.fromCharCode(byte);
    address += /[A-Za-z0-9\-._~/]/.test(character)
      ? character
      : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return address;
}

/** The page of `pull`'s changes, `range` of them: all of them for none. */
export function changesLink({ owner, repo, number }: PullName, range = ''): string {
  return `https://github.com/${owner}/${repo}/pull/${number}/files${range}`;
}

/** The page of the file at `path` in commit `commit` of `pull`'s repository, at a line if given. */
export function fileLink(
  { owner, repo }: PullName,
  commit: string,
  path: TreePath,
  line?: number,
): string {
  const page = `https://github.com/${owner}/${repo}/blob/${commit}/${addressPath(path)}`;
  return line === undefined ? page : `${page}#L${line}`;
}

/**
 * The link to `spot` in `file` of `pull`, on `page`. In the changes, `L` and the old line's number are
 * a line's on the old side, and `R` and the new line's one's on the new. GitHub finds no path there
 * that isn't UTF-8, so the link to one is to the changes as a whole.
 */
export async function linkOn(
  page: Page,
  pull: PullName,
  { path, previous }: LinkedFile,
  { side, line }: Spot,
): Promise<string> {
  if (page.kind === 'file') {
    return fileLink(pull, page.commit, side === 'old' ? (previous ?? path) : path, line);
  }
  const changes = changesLink(pull, page.range);
  if (path.hex !== undefined) return changes;
  const file = `${changes}#diff-${await sha256(path.text)}`;
  return line === undefined ? file : `${file}${side === 'old' ? 'L' : 'R'}${line}`;
}
