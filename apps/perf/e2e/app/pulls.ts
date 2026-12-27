// The pull requests the app bench opens, and the git repositories behind them: a recorded large
// one with its real files, and small made-up ones, enough for ten tabs. Each repository is a bare
// one under the cache folder, which the made GitHub reads and the app fetches from.

import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { git, gitBytes } from '@lo/testing/git';
import { madePull, type MadeComment, type MadePull, type MadeThread } from '@lo/testing/github';

import { cacheFolder, fetchPullRequest, repoFolder } from '../../src/data/cache.ts';
import { type Manifest, readManifest } from '../../src/data/manifest.ts';
import { fillerText } from '../../src/window/filler.ts';

/** Changed when what's written here changes, so a repository written before is written again. */
const VERSION = 'refs/bench/version-2';

/** The account the bench's Lo is signed in as. */
export const VIEWER = 'lo-bench';

/** The large pull request the bench opens, by its manifest. */
export const LARGE = 'kubernetes-125488';

/** Where the small ones are, and how many there are. */
export const SMALL = { owner: 'lo-bench', repo: 'small', count: 12 } as const;

/** The other pull requests open in the large one's repository, which finding its stack lists. */
const OTHERS = 300;

/** The folder the app's git fetches from, `<owner>/<name>.git` under it: `LO_GIT_REMOTE`. */
export function remoteFolder(cache = cacheFolder()): string {
  return join(cache, 'app');
}

export interface Bench {
  readonly remote: string;
  readonly large: MadePull;
  readonly small: readonly MadePull[];
  /** Every pull request the made GitHub holds. */
  readonly pulls: MadePull[];
}

/** Writes the repositories that aren't there yet, and reads the pull requests from them. */
export async function prepare(): Promise<Bench> {
  const remote = remoteFolder();
  const large = await largePull(remote, readManifest(LARGE));
  const small = smallPulls(remote);
  return { remote, large, small, pulls: [large, ...othersBeside(large), ...small] };
}

/** An empty bare repository at `folder` that serves any commit or file by its ID, as GitHub's do. */
function initialize(folder: string): void {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  git(folder, 'init', '--quiet', '--bare', '--template=', '.');
  git(folder, 'config', 'uploadpack.allowFilter', 'true');
  git(folder, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
}

function isWritten(folder: string): boolean {
  if (!existsSync(join(folder, 'config'))) return false;
  return git(folder, 'for-each-ref', '--format=%(refname)', 'refs/bench/').includes(VERSION);
}

/**
 * The recorded pull request `manifest` describes: its repository's whole tree at both its commits,
 * with the contents of the files it changes, which the perf cache holds, as one commit on another.
 * The real commits' histories aren't there, so these have IDs of their own.
 */
async function largePull(remote: string, manifest: Manifest): Promise<MadePull> {
  const folder = repoFolder(remote, manifest.repo);
  const [owner = '', repo = ''] = manifest.repo.split('/');
  if (!isWritten(folder)) {
    await fetchPullRequest(manifest);
    initialize(folder);
    const cached = join(repoFolder(cacheFolder(), manifest.repo), 'objects');
    mkdirSync(join(folder, 'objects', 'info'), { recursive: true });
    writeFileSync(join(folder, 'objects', 'info', 'alternates'), `${cached}\n`);
    fetchAttributes(folder, manifest);
    const base = git(folder, 'commit-tree', '-m', 'Base', `${manifest.base}^{tree}`);
    const head = git(folder, 'commit-tree', '-m', 'Change', '-p', base, `${manifest.head}^{tree}`);
    git(folder, 'update-ref', 'refs/heads/master', base);
    git(folder, 'update-ref', `refs/pull/${manifest.number}/head`, head);
    git(folder, 'update-ref', VERSION, base);
  }
  const base = git(folder, 'rev-parse', 'refs/heads/master');
  const head = git(folder, 'rev-parse', `refs/pull/${manifest.number}/head`);
  return madePull(folder, base, head, {
    owner,
    repo,
    number: manifest.number,
    title: 'A large change across the whole repository',
    body: `${fillerText(600, 1)}\n\n- ${fillerText(80, 2)}\n- ${fillerText(90, 3)}`,
    author: 'author',
    baseBranch: 'master',
    headBranch: 'large-change',
    comments: Array.from({ length: 60 }, (_, index) => comment(index, 100 + ((index * 37) % 700))),
    threads: manifest.threads.map((thread, index): MadeThread => ({
      id: `T${index}`,
      path: thread.path,
      side: thread.side === 'left' ? 'LEFT' : 'RIGHT',
      line: thread.line,
      outdated: thread.outdated,
      resolved: index % 3 === 0,
      comments: thread.comments.map((length, at) => comment(1000 + index * 50 + at, length)),
    })),
  });
}

/**
 * The `.gitattributes` files of both trees, which say what's generated and Lo reads with any diff.
 * They aren't among the files a manifest names, so they come from the public repository, once.
 */
function fetchAttributes(folder: string, { repo, base, head }: Manifest): void {
  const ids = [base, head].flatMap((commit) =>
    git(folder, 'ls-tree', '-r', commit)
      .split('\n')
      .filter((line) => /(?:^|[\t/])\.gitattributes$/.test(line))
      .map((line) => line.split(/[ \t]/)[2]!),
  );
  gitBytes(
    folder,
    [
      '-c',
      'fetch.negotiationAlgorithm=noop',
      'fetch',
      '--quiet',
      '--no-tags',
      '--no-write-fetch-head',
      '--filter=blob:none',
      '--stdin',
      `https://github.com/${repo}.git`,
    ],
    `${[...new Set(ids)].join('\n')}\n`,
  );
}

const people = ['ada', 'grace', 'linus', 'barbara', 'dennis'];

/** The `index`th comment, `length` characters long. */
function comment(index: number, length: number): MadeComment {
  return {
    id: `C${index}`,
    author: people[index % people.length]!,
    body: fillerText(length, index),
    createdAt: new Date(Date.UTC(2026, 11, 1, 12) + index * 60_000).toISOString(),
  };
}

/** The other open pull requests of `pull`'s repository, with a title and branches alone. */
function othersBeside(pull: MadePull): MadePull[] {
  return Array.from({ length: OTHERS }, (_, index) => {
    const number = pull.number - 1 - index;
    const oid = index.toString(16).padStart(40, 'a');
    return {
      ...pull,
      number,
      title: `Another change, ${number}`,
      body: '',
      head: { branch: `other-${number}`, oid },
      files: [],
      commits: [{ oid, headline: 'Change', author: 'author', committedDate: pull.createdAt }],
      comments: [],
      threads: [],
      viewed: new Set<string>(),
    };
  });
}

/** How many files the small repository has, and how many each of its pull requests changes. */
const FILES = 400;
const CHANGED = 8;

/** Lines of made-up TypeScript for the `index`th file, with `changed` at some of its functions. */
function source(index: number, changed: boolean): string {
  return Array.from({ length: 24 }, (_, at) => {
    const edited = changed && at % 6 === 2;
    const name = `step${index}_${at}`;
    return [
      `/** ${fillerText(60 + ((index * 7 + at * 13) % 60), index + at)} */`,
      `export function ${name}(input: readonly number[], limit = ${at * 10}): number {`,
      ...(edited ? [`  if (input.length === 0) return limit;`, `  let count = 0;`] : []),
      `  let total = 0;`,
      `  for (const value of input) {`,
      edited
        ? `    if (value > limit) count += 1;\n    total += Math.min(value, limit) * ${index + 1};`
        : `    total += value * ${index + 1};`,
      `  }`,
      `  return ${edited ? 'count === input.length ? limit : total' : 'total'};`,
      `}`,
      '',
    ].join('\n');
  }).join('\n');
}

const pathOf = (index: number): string =>
  `packages/part${Math.floor(index / 40)}/src/module${index}.ts`;

/** Text as `git fast-import` reads it: its length in bytes, then itself. */
const data = (text: string): string => `data ${Buffer.byteLength(text)}\n${text}\n`;

/** The small pull requests, each on the same commit and changing files of its own. */
function smallPulls(remote: string): MadePull[] {
  const folder = repoFolder(remote, `${SMALL.owner}/${SMALL.repo}`);
  if (!isWritten(folder)) {
    initialize(folder);
    const by = `committer Lo <bench@lo.invalid> 1796115600 +0000\n`;
    const stream = [`commit refs/heads/main\nmark :1\n${by}${data('Start')}`];
    for (let index = 0; index < FILES; index++) {
      stream.push(`M 100644 inline ${pathOf(index)}\n${data(source(index, false))}`);
    }
    for (let number = 1; number <= SMALL.count; number++) {
      stream.push(`commit refs/pull/${number}/head\n${by}${data(`Change ${number}`)}from :1\n`);
      for (const index of changedBy(number)) {
        stream.push(`M 100644 inline ${pathOf(index)}\n${data(source(index, true))}`);
      }
    }
    gitBytes(folder, ['fast-import', '--quiet'], stream.join(''));
    git(folder, 'update-ref', VERSION, 'refs/heads/main');
  }
  const base = git(folder, 'rev-parse', 'refs/heads/main');
  return Array.from({ length: SMALL.count }, (_, index) => {
    const number = index + 1;
    const head = git(folder, 'rev-parse', `refs/pull/${number}/head`);
    const path = pathOf(changedBy(number)[0]!);
    return madePull(folder, base, head, {
      owner: SMALL.owner,
      repo: SMALL.repo,
      number,
      title: `Small change ${number}: count what's over the limit`,
      body: fillerText(300, number),
      author: 'author',
      baseBranch: 'main',
      headBranch: `change-${number}`,
      labels: [{ name: 'enhancement', color: 'a2eeef' }],
      comments: Array.from({ length: 4 }, (_unused, at) => comment(number * 100 + at, 160)),
      threads: [
        {
          id: `S${number}`,
          path,
          side: 'RIGHT',
          line: 23,
          comments: [comment(number * 100 + 50, 120), comment(number * 100 + 51, 60)],
        },
      ],
    });
  });
}

const changedBy = (number: number): number[] =>
  Array.from({ length: CHANGED }, (_, at) => (number * 31 + at * 17) % FILES);
