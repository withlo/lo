/**
 * Pull requests made up for a run of the app that no recording holds, as a large one or ten at
 * once, for {@link serveGitHub} to answer from. A pull request's commits and files are read from its
 * repository's git folder, so what GitHub's API says of them agrees with what git fetches.
 */

import { git, gitBytes } from '../git/index.ts';

export interface MadeComment {
  readonly id: string;
  readonly author: string;
  body: string;
  readonly createdAt: string;
}

export interface MadeThread {
  readonly id: string;
  readonly path: string;
  readonly side: 'LEFT' | 'RIGHT';
  /** The line it's on, or for an outdated one the line it was on. None for a file's thread. */
  readonly line?: number | undefined;
  readonly outdated?: boolean | undefined;
  readonly resolved?: boolean | undefined;
  readonly comments: MadeComment[];
}

export interface MadeFile {
  readonly path: string;
  readonly previousPath?: string | undefined;
  readonly status: 'added' | 'removed' | 'modified' | 'renamed';
  readonly additions: number;
  readonly deletions: number;
  readonly sha: string;
  /** GitHub leaves out the patch of a binary file, and of one past its limits. */
  readonly patch?: string | undefined;
}

export interface MadeCommit {
  readonly oid: string;
  readonly headline: string;
  readonly author: string;
  readonly committedDate: string;
}

export interface MadePull {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
  title: string;
  body: string;
  readonly author: string;
  readonly createdAt: string;
  updatedAt: string;
  readonly base: { readonly branch: string; readonly oid: string };
  readonly head: { readonly branch: string; oid: string };
  files: readonly MadeFile[];
  commits: readonly MadeCommit[];
  readonly labels: readonly { readonly name: string; readonly color: string }[];
  readonly comments: MadeComment[];
  readonly threads: MadeThread[];
  /** The paths the signed-in account marked viewed. */
  readonly viewed: Set<string>;
}

/** What a pull request is besides its commits and files. */
export type MadeAs = Pick<MadePull, 'owner' | 'repo' | 'number' | 'title' | 'body' | 'author'> &
  Partial<Pick<MadePull, 'labels' | 'comments' | 'threads' | 'createdAt' | 'updatedAt'>> & {
    readonly baseBranch: string;
    readonly headBranch: string;
  };

/** When a made pull request was opened, and last changed, unless it says. */
const OPENED = '2026-12-01T09:00:00Z';
const UPDATED = '2026-12-02T09:00:00Z';

/** The longest patch GitHub's list of files gives, in lines: past it, a file has none. */
const MAX_PATCH_LINES = 20_000;

/**
 * The pull request `as` says, from commit `base` to `head` in the repository at `folder`: its files
 * with their patches, as GitHub lists them, and its commits.
 */
export function madePull(folder: string, base: string, head: string, as: MadeAs): MadePull {
  const { baseBranch, headBranch, ...rest } = as;
  return {
    labels: [],
    comments: [],
    threads: [],
    createdAt: OPENED,
    updatedAt: UPDATED,
    ...rest,
    base: { branch: baseBranch, oid: base },
    head: { branch: headBranch, oid: head },
    files: filesBetween(folder, base, head),
    commits: commitsBetween(folder, base, head),
    viewed: new Set(),
  };
}

const STATUS: Record<string, MadeFile['status']> = {
  A: 'added',
  D: 'removed',
  M: 'modified',
  T: 'modified',
  R: 'renamed',
};

/** Every file that differs from `base` to `head`, in the order of their paths, with its patch. */
export function filesBetween(folder: string, base: string, head: string): MadeFile[] {
  const diff = ['diff', '--no-ext-diff', '--no-textconv', '-M50%', '-l0'];
  const raw = gitBytes(folder, [...diff, '--raw', '--abbrev=40', '-z', base, head])
    .toString('utf8')
    .split('\0');
  const found: { path: string; previousPath?: string; status: MadeFile['status']; sha: string }[] =
    [];
  for (let at = 0; at < raw.length - 1;) {
    // `:<old mode> <new mode> <old id> <new id> <status>`, then its path, or a rename's two.
    const [, , , sha = '', kind = ''] = raw[at]!.split(' ');
    const status = STATUS[kind[0] ?? ''];
    if (!status) throw new Error(`git diff gave a status this doesn't know: ${raw[at]}`);
    if (status === 'renamed') {
      found.push({ path: raw[at + 2]!, previousPath: raw[at + 1]!, status, sha });
      at += 3;
    } else {
      found.push({ path: raw[at + 1]!, status, sha });
      at += 2;
    }
  }
  const patches = gitBytes(folder, [...diff, '--no-color', '--patch', base, head])
    .toString('utf8')
    .split(/^(?=diff --git )/m)
    .filter((each) => each !== '');
  if (patches.length !== found.length) {
    throw new Error(`git gave ${patches.length} patches for ${found.length} files.`);
  }
  return found.map((file, index) => {
    const text = patches[index]!;
    const from = text.search(/^@@ /m);
    const patch = from < 0 ? undefined : text.slice(from).replace(/\n$/, '');
    let additions = 0;
    let deletions = 0;
    const lines = patch?.split('\n') ?? [];
    for (const line of lines) {
      if (line.startsWith('+')) additions += 1;
      else if (line.startsWith('-')) deletions += 1;
    }
    return {
      ...file,
      additions,
      deletions,
      ...(patch === undefined || lines.length > MAX_PATCH_LINES ? {} : { patch }),
    };
  });
}

function commitsBetween(folder: string, base: string, head: string): MadeCommit[] {
  return git(folder, 'log', '--reverse', '--format=%H%x00%s%x00%an%x00%cI', `${base}..${head}`)
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [oid = '', headline = '', author = '', committedDate = ''] = line.split('\0');
      return { oid, headline, author, committedDate };
    });
}
