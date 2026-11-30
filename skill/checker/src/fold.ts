/**
 * `fold`: what a pull request's merge, or its closing, does to the repository's definitions, the
 * store at `refs/lo/terms`.
 *
 * When it merges, the terms people added that wait for it are added to the store. One the store has
 * by then, with another definition, becomes a suggestion for that term, and waits on where the term
 * can't take one. When it closes without merging, they're dropped. They're in the store, which only
 * those with push access write, under the pull request's number, so nothing it, or its fork, holds
 * can add a term.
 *
 * Then a merged pull request's overview is read from the base repository's `refs/lo/pr/<n>`, else
 * its fork's, else the base repository's copy of the fork's, and checked as Lo checks one. Each term
 * its glossary marks `(changed)` gets a suggestion, if the store has the term, with another
 * definition. Each is written by an agent, by the account the overview's commit maps to, from the
 * pull request, when it merged. A fork's commit may give anyone's address, so for an overview read
 * from the fork or its copy, the account counts only when it's the one that opened the pull request.
 * Otherwise, as when GitHub maps the commit to no account, it's by the commit's git name, which
 * isn't verified. A fork may change its overview at any time, between the merge and this too, and
 * all it can do so is suggest. Unmarked entries do nothing, and neither does a stack's overview,
 * which isn't read: only people add a term to the definitions, or change one.
 *
 * The store is pushed fast-forward only. When it moved meanwhile, it's read again and the change
 * made again to what it holds. A repository without one gets none. A pull request's overview is
 * folded once: when the store's last {@link HISTORY} commits hold the one that folded it, nothing
 * is suggested again, even when its suggestion was dismissed since. Past those, a term that has the
 * pull request's suggestion, or that it changed, in its definition or its changes, is left as it
 * is. Terms that wait are no longer there once they're added, so running it again, as for one that
 * someone added after the merge, adds only what's left.
 */

import {
  addWaiting,
  fittedStoreText,
  parseStore,
  readStore,
  sameDefinition,
  STORE_FILE,
  STORE_LIMITS,
  STORE_REF,
  termRefusal,
  withoutLocks,
  withoutWaiting,
  withSuggestion,
  type Account,
  type Added,
  type GlossaryEntry,
  type Store,
  type Suggestion,
} from '@lo/artifact';

import { gitCode } from './code.ts';
import { keptRefOf, refOf } from './commit.ts';
import { run, type Git } from './git.ts';
import { plain, type PullRequest } from './github.ts';
import { judgeOverview } from './judge.ts';
import { HISTORY, pullOf, WorkflowError, type WorkflowOptions } from './keep.ts';
import type { CommitHeader } from './listing.ts';
import type { Remote } from './remote.ts';

/** How many times the store is read and pushed before `fold` gives up on it moving. */
export const ATTEMPTS = 5;

/** Who commits the store: GitHub's own account for workflows. */
const COMMITTER = 'github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>';

export interface FoldOptions extends WorkflowOptions {
  /** The time now: the store's commit's, and a suggestion's when GitHub doesn't say when it merged. */
  now?: () => Date;
  /** Waits `ms` milliseconds, before the store is read again. */
  pause?: (ms: number) => Promise<void>;
  /** Runs before each push of the store. */
  beforePush?: () => Promise<void>;
}

/** What suggesting a definition of one term did. */
export type Suggested =
  | { kind: 'suggested' | 'same' | 'folded' | 'missing'; name: string }
  | { kind: 'refused'; name: string; why: string };

/** Makes the changes to the store that the pull request `options` names, as it is now, makes. */
export async function fold(options: FoldOptions): Promise<void> {
  const { pr, base, log, workspace } = options;
  const pull = await pullOf(options);
  if (pull.state === 'open') {
    log.info(`#${pr} is open, so it changes nothing in the repository's definitions.`);
    return;
  }
  if (!(await workspace.list(base.remote, [STORE_REF])).has(STORE_REF)) {
    log.info(`${base.name} has no definitions, at ${STORE_REF}, so #${pr} changes nothing there.`);
    return;
  }
  switch (pull.state) {
    case 'closed':
      await dropWaiting(options);
      return;
    case 'merged':
      // First, and by itself: what a fork's overview holds never keeps the repository's own from it.
      await mergeWaiting(options);
      await suggestChanges(options, pull);
      return;
    default:
      pull.state satisfies never;
      throw new WorkflowError(`#${pr} is ${JSON.stringify(pull.state)}.`);
  }
}

/** Drops the terms waiting for the pull request `options` name, which closed without merging. */
async function dropWaiting(options: FoldOptions): Promise<void> {
  const { pr } = options;
  await change(options, `Drop the terms waiting for pull request #${pr}`, async (store) => {
    const waiting = store.waiting.get(pr);
    if (!waiting) {
      const text = `#${pr} closed without merging, and no term waits for it.`;
      return { next: store, lines: [info(text)] };
    }
    // Read again, after each store is: one that's open once more keeps what waits for it, what
    // someone added since with it.
    const { state } = await pullOf(options);
    if (state !== 'closed') {
      const text = `#${pr} is ${state} now, so the terms waiting for it stay.`;
      return { next: store, lines: [info(text)] };
    }
    const lines = [...waiting.values()].map(({ term }) =>
      info(`Dropped ${named(term)}, which waited for #${pr}: it closed without merging.`),
    );
    return { next: withoutWaiting(store, pr), lines };
  });
}

/** Adds the terms waiting for the pull request `options` name, which merged. */
async function mergeWaiting(options: FoldOptions): Promise<void> {
  const { pr } = options;
  await change(options, `Add the terms that waited for pull request #${pr}`, async (store) => {
    const { store: next, added } = addWaiting(store, pr);
    return { next, lines: added.map((each) => saidOfAdded(each, pr)) };
  });
}

/** Suggests the definitions the overview of `pull`, which merged, marks as changed. */
async function suggestChanges(options: FoldOptions, pull: PullRequest): Promise<void> {
  const { pr, log, workspace } = options;
  const now = options.now ?? (() => new Date());
  const source = await overviewOf(options, pull);
  if (!source) {
    log.info(`#${pr} has no overview, so it suggests no definitions.`);
    return;
  }
  const id = (await workspace.fetch(source.remote, [{ from: source.ref, to: 'overview' }])).get(
    source.ref,
  )!;
  const judged = await judgeOverview(workspace.git, id, { pr });
  if (!judged.ok) {
    log.warning(
      `#${pr}'s overview, ${source.ref} in ${source.name} at ${id}, isn't one Lo shows, so it suggests no definitions. ${judged.why}`,
    );
    return;
  }
  log.info(`Read #${pr}'s overview from ${source.ref} in ${source.name}, at ${id}.`);
  const marked: GlossaryEntry[] = [];
  for (const entry of judged.parsed.glossary) {
    if (entry.mark === undefined) continue;
    if (entry.definition === undefined || entry.unstorable !== undefined) {
      log.warning(
        `${named(entry.name)} is marked (${entry.mark}), and its definition ${entry.unstorable ?? 'is more than one paragraph'}, so it isn't suggested.`,
      );
      continue;
    }
    marked.push(entry);
  }
  if (marked.length === 0) {
    log.info(`#${pr}'s overview marks no term (changed), so it suggests no definitions.`);
    return;
  }

  const by = await authorOf(options, pull, judged.commit, source.forked);
  const at = pull.mergedAt ?? timeOf(now());
  await change(options, foldSubject(pr), async (store, tip) => {
    const earlier = await foldedIn(workspace.git, tip, pr);
    if (earlier !== undefined) {
      const text = `${STORE_REF} has #${pr}'s suggestions already, from ${earlier}, so they aren't made again.`;
      return { next: store, lines: [info(text)] };
    }
    const { next, suggested } = suggestInto(store, marked, { written: 'agent', by, from: pr, at });
    return { next, lines: suggested.map((each) => saidOfSuggested(each, pr)) };
  });
}

/** A line for the log. */
interface Line {
  kind: 'info' | 'warning';
  text: string;
}

function info(text: string): Line {
  return { kind: 'info', text };
}

/**
 * Pushes the store as `make` makes it from what `refs/lo/terms` holds, the commit `tip`, in a
 * commit named `subject`, and logs what it says of it. Nothing is pushed when it makes the store it
 * was given. When the ref moved meanwhile, it's read and made again, {@link ATTEMPTS} times in all.
 */
async function change(
  options: FoldOptions,
  subject: string,
  make: (store: Store, tip: string) => Promise<{ next: Store; lines: readonly Line[] }>,
): Promise<void> {
  const { pr, base, log, workspace } = options;
  const now = options.now ?? (() => new Date());
  const pause = options.pause ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));
  const say = (lines: readonly Line[]): void => {
    for (const { kind, text } of lines) log[kind](text);
  };
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    if (attempt > 1) await pause(1_000 * attempt + Math.floor(Math.random() * 1_000));
    const tip = (await workspace.fetch(base.remote, [{ from: STORE_REF, to: 'terms' }])).get(
      STORE_REF,
    )!;
    const store = await storeAt(workspace.git, tip);
    const { next, lines } = await make(store, tip);
    if (next === store) {
      say(lines);
      return;
    }
    const text = fittedStoreText(withoutLocks(next));
    if (text === undefined) {
      throw new WorkflowError(
        `With #${pr}'s change, ${STORE_FILE} would be larger than ${STORE_LIMITS.size / 1024 / 1024} MiB, the most the store may be, so it isn't made.`,
      );
    }
    const reread = parseStore(text);
    if (!reread.ok) {
      throw new WorkflowError(
        `With #${pr}'s change, ${STORE_FILE} wouldn't be one Lo reads, so it isn't made: ${reread.problem.message}`,
      );
    }
    const commit = await storeCommit(workspace.git, text, tip, subject, now());
    await options.beforePush?.();
    const pushed = await workspace.push(base.remote, commit, STORE_REF);
    switch (pushed.kind) {
      case 'pushed':
        say(lines);
        log.info(`Pushed ${commit} to ${STORE_REF}, after ${tip}.`);
        return;
      case 'moved':
        log.info(
          `${STORE_REF} moved as #${pr}'s change was made (${pushed.said}), so it's made again to what it holds now.`,
        );
        continue;
      case 'refused':
        throw new WorkflowError(`${base.name} refused #${pr}'s change: ${pushed.said}`);
      default:
        pushed satisfies never;
        throw new WorkflowError(`Pushing to ${STORE_REF} gave ${JSON.stringify(pushed)}.`);
    }
  }
  throw new WorkflowError(
    `${STORE_REF} moved each of the ${ATTEMPTS} times #${pr}'s change was made, so it isn't. Run the workflow again for #${pr}.`,
  );
}

/**
 * Where the overview of `pull` is: the base repository's, else its fork's, else the copy, and
 * whether it came from the fork, as the copy did.
 */
async function overviewOf(
  { pr, base, fork, log, workspace }: WorkflowOptions,
  pull: PullRequest,
): Promise<{ name: string; remote: Remote; ref: string; forked: boolean } | undefined> {
  const own = refOf({ pr });
  const kept = keptRefOf({ pr });
  const listed = await workspace.list(base.remote, [own, kept]);
  if (listed.has(own)) return { name: base.name, remote: base.remote, ref: own, forked: false };
  if (pull.head && pull.head.id !== pull.base.id) {
    const theirs = { name: pull.head.name, remote: fork(pull.head.name), ref: own, forked: true };
    try {
      if ((await workspace.list(theirs.remote, [own])).has(own)) return theirs;
    } catch (error) {
      log.warning(
        `${pull.head.name}, #${pr}'s fork, couldn't be read, so its copy is read if there's one. ${messageOf(error)}`,
      );
    }
  }
  if (listed.has(kept)) return { name: base.name, remote: base.remote, ref: kept, forked: true };
  return undefined;
}

/**
 * Who wrote the overview's commit: the account GitHub maps its author to, in the base repository
 * or else the fork, or its git name, which isn't verified. A fork's commit, `forked`, may give
 * anyone's address, so its account counts only when it's the one that opened the pull request.
 */
async function authorOf(
  { pr, base, github, log }: WorkflowOptions,
  pull: PullRequest,
  commit: CommitHeader,
  forked: boolean,
): Promise<Account> {
  const name = { name: gitName(commit.author.name) };
  let login = await github.commitLogin(base.name, commit.id);
  if (login === undefined && pull.head && pull.head.id !== pull.base.id) {
    login = await github.commitLogin(pull.head.name, commit.id).catch(() => undefined);
  }
  if (login === undefined) return name;
  if (forked && login.toLowerCase() !== pull.author?.toLowerCase()) {
    log.info(
      `#${pr}'s overview's commit, from its fork, maps to ${login}, who didn't open #${pr}, so its suggestions are by the commit's git name, ${named(name.name)}, which isn't verified.`,
    );
    return name;
  }
  return { login };
}

/**
 * The commit, among the last {@link HISTORY} of the store's history from `tip`, that folded #`pr`'s
 * overview in, if one did.
 */
async function foldedIn(git: Git, tip: string, pr: number): Promise<string | undefined> {
  const listed = await run(git, [
    'log',
    `--max-count=${HISTORY}`,
    '--no-show-signature',
    '--format=%H %s',
    tip,
    '--',
  ]);
  const subject = foldSubject(pr);
  for (const line of listed.toString('utf8').split('\n')) {
    const space = line.indexOf(' ');
    if (space !== -1 && line.slice(space + 1) === subject) return line.slice(0, space);
  }
  return undefined;
}

/** The subject of the commit that holds the suggestions from #`pr`'s overview. */
function foldSubject(pr: number): string {
  return `Definitions from pull request #${pr}`;
}

/** The most bytes of a git name the store holds. */
const NAME_LIMIT = STORE_LIMITS.name;

/**
 * `name`, a commit's author's, as the store may hold it: with no invisible or control character,
 * each run of spaces as one and none at either end, in at most {@link NAME_LIMIT} bytes, or
 * "unknown" when that leaves nothing.
 */
export function gitName(name: string): string {
  const plainName = name
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let kept = '';
  let bytes = 0;
  for (const char of plainName) {
    bytes += Buffer.byteLength(char);
    if (bytes > NAME_LIMIT) break;
    kept += char;
  }
  return kept.trim() || 'unknown';
}

/** The store in the commit `id`. Throws when it's one Lo can't read: nothing changes in it. */
async function storeAt(git: Git, id: string): Promise<Store> {
  const code = gitCode(git, [STORE_FILE]);
  try {
    const read = await readStore(
      (path, cap, signal) => code.read(id, path, cap, signal),
      AbortSignal.timeout(30_000),
    );
    if (read.ok) return read.store;
    throw new WorkflowError(
      `The repository's definitions, at ${STORE_REF} (${id}), can't be read, so nothing changes in them: ${read.problem.message}`,
    );
  } finally {
    code.close();
  }
}

/**
 * `store` with a suggestion, from `given`, for each term `marked` in an overview's glossary, and
 * what each one did.
 */
export function suggestInto(
  store: Store,
  marked: readonly GlossaryEntry[],
  given: Omit<Suggestion, 'definition'>,
): { next: Store; suggested: Suggested[] } {
  let next = store;
  const suggested: Suggested[] = [];
  for (const { name, key, definition } of marked) {
    if (definition === undefined) continue;
    const owner = next.names.get(key);
    const current = owner === undefined ? undefined : next.terms.get(owner);
    if (!current) {
      suggested.push({ kind: 'missing', name });
      continue;
    }
    if (
      current.from === given.from ||
      current.changes.some(({ from }) => from === given.from) ||
      current.suggestions.some(({ from }) => from === given.from)
    ) {
      suggested.push({ kind: 'folded', name });
      continue;
    }
    if (sameDefinition(current.definition, definition)) {
      suggested.push({ kind: 'same', name });
      continue;
    }
    const changed = withSuggestion(next, current.key, { definition, ...given });
    if (!changed) {
      const why = `people wrote the ${STORE_LIMITS.suggestions} suggestions it has, the most it holds.`;
      suggested.push({ kind: 'refused', name, why });
      continue;
    }
    const why = termRefusal(changed.terms.get(current.key)!);
    if (why !== undefined) {
      suggested.push({ kind: 'refused', name, why });
      continue;
    }
    next = changed;
    suggested.push({ kind: 'suggested', name });
  }
  return { next, suggested };
}

/** What adding a term that waited for #`pr` did, in a line. */
function saidOfAdded(added: Added, pr: number): Line {
  const name = named(added.name);
  switch (added.kind) {
    case 'added': {
      const without =
        added.without.length === 0
          ? ''
          : `, without ${added.without.map(named).join(', ')}, which another term goes by`;
      return info(`Added ${name}, which waited for #${pr}${without}.`);
    }
    case 'suggested': {
      const replaces = added.replaces ? ", in place of its overview's" : '';
      return info(
        `The definitions have ${as(added)} by now, with another definition, so the one that waited for #${pr} is a suggestion${replaces}.`,
      );
    }
    case 'same':
      return info(
        `The definitions have ${as(added)} already, with the definition that waited for #${pr}.`,
      );
    case 'waits':
      return {
        kind: 'warning',
        text: `The definitions have ${as(added)}, with suggestions to settle before the definition that waited for #${pr} can be one, so it waits on. Accept or dismiss some in Lo, then run the workflow again for #${pr}.`,
      };
    default:
      added satisfies never;
      return info(`${name}: ${JSON.stringify(added)}`);
  }
}

/** A term that waited, as the store has it: by its own name, or as another's other form. */
function as({ name, of }: { name: string; of: string }): string {
  return name === of ? named(name) : `${named(name)}, as ${named(of)}`;
}

/** What suggesting a definition of a term did, in a line. */
function saidOfSuggested(suggested: Suggested, pr: number): Line {
  const name = named(suggested.name);
  switch (suggested.kind) {
    case 'suggested':
      return info(`Suggested #${pr}'s definition of ${name}.`);
    case 'same':
      return info(`${name} has #${pr}'s definition already.`);
    case 'folded':
      return info(`${name} has a definition from #${pr} already, suggested or its own.`);
    case 'missing':
      return info(
        `The definitions don't have ${name}, so #${pr}'s definition of it isn't suggested.`,
      );
    case 'refused':
      return {
        kind: 'warning',
        text: `#${pr}'s definition of ${name} isn't suggested: ${suggested.why}`,
      };
    default:
      suggested satisfies never;
      return info(`${name}: ${JSON.stringify(suggested)}`);
  }
}

/** A term's name, quoted, on one line. */
function named(name: string): string {
  return JSON.stringify(plain(name));
}

/** `date` as the store writes a time, to the second, in UTC. */
function timeOf(date: Date): string {
  return date.toISOString().replace(/\.\d+Z$/, 'Z');
}

/**
 * Writes `text` as `terms.json`, the one file of a new commit named `subject` whose parent is
 * `parent`, and returns the commit's id.
 */
async function storeCommit(
  git: Git,
  text: string,
  parent: string,
  subject: string,
  date: Date,
): Promise<string> {
  const blob = await objectId(
    git,
    ['hash-object', '-w', '--stdin', '--no-filters'],
    Buffer.from(text),
  );
  const tree = await objectId(
    git,
    ['mktree', '-z'],
    Buffer.from(`100644 blob ${blob}\t${STORE_FILE}\0`),
  );
  const when = `${Math.floor(date.getTime() / 1000)} +0000`;
  const commit = [
    `tree ${tree}`,
    `parent ${parent}`,
    `author ${COMMITTER} ${when}`,
    `committer ${COMMITTER} ${when}`,
    '',
    subject,
    '',
  ].join('\n');
  return objectId(git, ['hash-object', '-t', 'commit', '-w', '--stdin'], Buffer.from(commit));
}

async function objectId(git: Git, args: readonly string[], input: Uint8Array): Promise<string> {
  const id = (await run(git, args, input)).toString('utf8').trim();
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id)) {
    throw new WorkflowError(`git ${args[0] ?? ''} answered ${JSON.stringify(plain(id))}.`);
  }
  return id;
}

function messageOf(error: unknown): string {
  return plain(error instanceof Error ? error.message : String(error));
}
