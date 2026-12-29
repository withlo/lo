// @vitest-environment jsdom
// Where `yl` and `gx` link to from a line or a file, by the revision on screen: a page of GitHub's that
// numbers it as the reader sees it, or none, said in the status bar.

import { createHash } from 'node:crypto';

import type { HeaderTarget, LineTarget, Target } from '@lo/ui/commands';
import { beforeEach, expect, test, vi } from 'vitest';

import { installBridge } from '../window/test/bridge.ts';
import type { FileVersions, Version } from './diff/contract.ts';
import type * as tabs from './diff/window/tabs.ts';
import type * as whole from './diff/window/whole.ts';
import type { ComparisonView, RevisionRow } from './revisions/contract.ts';
import { views } from './revisions/window/store.ts';
import type * as tabShared from './tab/window/shared.ts';
import type { TreeState } from './tree/contract.ts';
import { states } from './tree/window/store.ts';

const PULL = 'https://github.com/rozed-dev/e2e/pull/80/files';
const BLOB = 'https://github.com/rozed-dev/e2e/blob';
const R1 = '1'.repeat(40);
const R2 = '2'.repeat(40);
const R3 = '3'.repeat(40);
const R4 = '4'.repeat(40);
/** Where the diff's changes start, and where a comparison from the base does. */
const START = 'a'.repeat(40);
const BASE = 'b'.repeat(40);

/** The diff on screen, or the whole file, and the pull request it's of. */
const now = vi.hoisted(() => ({
  ready: undefined as unknown,
  whole: false,
  run: false,
  shown: '',
  newer: null as string | null,
  local: undefined as unknown,
}));

vi.mock('./tab/window/shared.ts', async (real) => ({
  ...(await real<typeof tabShared>()),
  activeTab: () => ({ kind: 'pull', id: 'v1', owner: 'rozed-dev', repo: 'e2e', number: 80 }),
  pullOf: () => ({ shown: now.shown, newer: now.newer }),
  localCopyOf: () => now.local,
  runOf: () => (now.run ? { layers: [79, 80] } : undefined),
}));
vi.mock('./diff/window/tabs.ts', async (real) => {
  const loader = {
    snapshot: () => ({ ready: now.ready, state: now.ready }),
    files: () => FILES,
  };
  return {
    ...(await real<typeof tabs>()),
    loaderOf: () => loader,
    drawnFor: () => ({
      loader,
      tab: 'v1',
      pull: { owner: 'rozed-dev', repo: 'e2e', number: 80 },
    }),
  };
});
vi.mock('./diff/window/whole.ts', async (real) => ({
  ...(await real<typeof whole>()),
  wholeDrawn: () => (now.whole ? { view: () => undefined } : undefined),
}));

const { default: diff } = await import('./diff/window/index.ts');
const { default: tree } = await import('./tree/window/index.ts');
const { opened } = await import('./diff/window/whole.ts');

/** A changed file, as the diff lists it. */
function changed(over: Partial<FileVersions> & Pick<FileVersions, 'path'>): FileVersions {
  return {
    previous: null,
    change: 'modified',
    additions: 1,
    deletions: 1,
    old: null,
    new: null,
    start: 'shown',
    generated: null,
    large: null,
    submodule: null,
    reach: 0,
    conflicted: false,
    since: null,
    ...over,
  };
}

const MOVED = changed({
  path: { text: 'src/new.ts' },
  previous: { text: 'src/old.ts' },
  change: 'renamed',
});
const GONE = changed({ path: { text: 'src/gone.ts' }, change: 'deleted' });
const VIEWED = changed({ path: { text: 'src/viewed.ts' }, since: { label: 'r2', why: 'viewed' } });
const FILES = [MOVED, GONE, VIEWED];

/** Where GitHub's page of changes has the file at `path`. */
const place = (path: string) => `#diff-${createHash('sha256').update(path).digest('hex')}`;
const MOVED_AT = place('src/new.ts');

/** Revisions r1 to r4, or as many as `forced` says of the later ones whether each was forced. */
function revisions(...forced: (boolean | null)[]): RevisionRow[] {
  return [R1, R2, R3, R4].slice(0, forced.length + 1).map((head, index) => ({
    head,
    number: index + 1,
    pushedAt: { kind: 'unknown' },
    forced: index === 0 ? null : (forced[index - 1] ?? null),
    pusher: null,
    rebased: false,
    available: true,
  }));
}

const PLAIN = revisions(false, false, false);
/** The last push was forced, and so the ones before it may have none of their commits left. */
const FORCED = revisions(false, false, true);

function view(over: Partial<ComparisonView>): ComparisonView {
  return {
    id: 'v1',
    status: 'ready',
    revisions: PLAIN,
    base: null,
    markers: { review: null, lastSeen: null },
    shown: R4,
    comparison: null,
    pending: null,
    offered: null,
    waitingFor: null,
    settled: true,
    replay: null,
    conflicted: 0,
    uncertain: false,
    problem: null,
    ...over,
  };
}

/** Shows the whole pull request at `at`, among `rows`, with r4 the newest on GitHub. */
function showsHead(at: string, rows: RevisionRow[] = PLAIN): void {
  now.shown = at;
  now.newer = at === R4 ? null : R4;
  views.set('v1', view({ shown: at, revisions: rows }));
  drawn(at, null);
}

/**
 * Compares `from`, or the base, with `to`, among `rows`, with r4 on screen otherwise: the older side's
 * lines are commit `start`'s, if they're one's.
 */
function compares(from: string | null, to: string, rows: RevisionRow[], start?: string): void {
  now.shown = R4;
  now.newer = null;
  views.set('v1', view({ comparison: { from, to }, revisions: rows, ...(start && { start }) }));
  drawn(to, `${from ?? 'base'}..${to}`);
}

/** The diff, the whole file and the tree, all of the files at `at`. */
function drawn(at: string, comparison: string | null): void {
  now.ready = {
    at,
    comparison,
    start: comparison === null ? START : null,
    files: FILES,
    entries: FILES.map((versions) => ({ id: versions.path.text, versions })),
  };
  const state: TreeState = {
    id: 'v1',
    at,
    listing: { kind: 'loading' },
    from: 'local',
    changes: [MOVED, GONE].map(({ path, previous, change }) => ({
      path,
      previous,
      change,
      generated: null,
    })),
    changesFrom: 'local',
    partial: false,
    problem: null,
    omitted: 0,
    compared: null,
    start: null,
  };
  states.set('v1', state);
  now.local = { kind: 'ready', head: at, base: BASE, mergeBase: START };
}

beforeEach(() => {
  now.whole = false;
  now.run = false;
  opened.set('v1', undefined);
  showsHead(R4);
});

const on = (side: Version, line: number, { path } = MOVED): LineTarget => ({
  kind: 'line',
  at: { file: path.text, side, line },
});
const header = ({ path } = MOVED): HeaderTarget => ({
  kind: 'header',
  file: path.text,
  side: 'new',
});

/** What command `id` does with `target`: the address it copies or opens, or why it can't run. */
async function does(id: string, target: Target): Promise<unknown> {
  const { calls } = installBridge({
    'tab.copy': () => undefined,
    'tab.openExternal': () => undefined,
  });
  const command = [...(diff.commands ?? []), ...(tree.commands ?? [])].find(
    (each) => each.id === id,
  );
  const can = command?.handler?.enabled?.(target);
  await command?.handler?.run(target);
  if (can === true) await vi.waitUntil(() => calls.length > 0);
  const links = calls.map(([channel, input]) =>
    Reflect.get(Object(input), channel === 'tab.copy' ? 'text' : 'url'),
  );
  return can === true ? links[0] : [can, ...links].join(', ');
}

/** The link to `target`, the same copied and opened. */
async function linkTo(target: LineTarget): Promise<unknown> {
  const copied = await does('diff.copyLink', target);
  expect(await does('diff.openOnGithub', target)).toBe(copied);
  return copied;
}

/** The page opened from the tree for the file at `path`. */
const opens = (path: string) => does('tree.openOnGithub', { kind: 'file', file: path });

/** Shows `version` of the file at `path` whole. */
function open(path: string, version: Version): void {
  opened.set('v1', {
    key: path,
    id: path,
    path: { text: path },
    version,
    ask: { at: undefined, focus: false, count: 0 },
  });
}

const NONE = 'No link to this line';

test('links to the pull request’s changes with the newest revision on screen', async () => {
  expect(await linkTo(on('new', 12))).toBe(`${PULL}${MOVED_AT}R12`);
  expect(await linkTo(on('old', 3))).toBe(`${PULL}${MOVED_AT}L3`);
  expect(await does('diff.openOnGithub', header())).toBe(`${PULL}${MOVED_AT}`);
});

test('links to the changes up to the revision on screen, while a newer push waits', async () => {
  showsHead(R3);
  expect(await linkTo(on('new', 12))).toBe(`${PULL}/${R3}${MOVED_AT}R12`);
  expect(await linkTo(on('old', 3))).toBe(`${PULL}/${R3}${MOVED_AT}L3`);
  expect(await does('diff.openOnGithub', header())).toBe(`${PULL}/${R3}${MOVED_AT}`);
  // And of an older one compared with the base, with the newest loaded.
  compares(null, R1, PLAIN, BASE);
  expect(await linkTo(on('new', 12))).toBe(`${PULL}/${R1}${MOVED_AT}R12`);
  expect(await linkTo(on('old', 3))).toBe(`${PULL}/${R1}${MOVED_AT}L3`);
});

test('links to the file at its commit where a force-push may have dropped the revision', async () => {
  // Forced, not known to be plain, or not among the revisions read yet.
  for (const rows of [FORCED, revisions(false, false, null), revisions(false, false)]) {
    showsHead(R3, rows);
    expect(await linkTo(on('new', 12))).toBe(`${BLOB}/${R3}/src/new.ts#L12`);
    expect(await linkTo(on('old', 3))).toBe(`${BLOB}/${START}/src/old.ts#L3`);
    expect(await does('diff.openOnGithub', header())).toBe(`${BLOB}/${R3}/src/new.ts`);
    expect(await does('diff.openOnGithub', header(GONE))).toBe(`${BLOB}/${START}/src/gone.ts`);
  }
  compares(null, R1, FORCED, BASE);
  expect(await linkTo(on('new', 12))).toBe(`${BLOB}/${R1}/src/new.ts#L12`);
  expect(await linkTo(on('old', 3))).toBe(`${BLOB}/${BASE}/src/old.ts#L3`);
});

test('links to a commit reviewed and never pushed by the file, whatever came after', async () => {
  const [first, second, ...rest] = PLAIN;
  if (!first || !second) throw new Error('No revisions.');
  showsHead(R2, [first, { ...second, number: null }, ...rest]);
  expect(await linkTo(on('new', 12))).toBe(`${BLOB}/${R2}/src/new.ts#L12`);
  // One between two pushes says nothing of either.
  showsHead(R1, [first, { ...second, number: null, forced: null }, ...rest]);
  expect(await linkTo(on('new', 12))).toBe(`${PULL}/${R1}${MOVED_AT}R12`);
});

test('links to what changed between two revisions compared', async () => {
  compares(R1, R3, PLAIN, R1);
  expect(await linkTo(on('new', 12))).toBe(`${PULL}/${R1}..${R3}${MOVED_AT}R12`);
  expect(await linkTo(on('old', 3))).toBe(`${PULL}/${R1}..${R3}${MOVED_AT}L3`);
  // Once either is gone from the pull request, to each side's own file.
  compares(R1, R4, FORCED, R1);
  expect(await linkTo(on('new', 12))).toBe(`${BLOB}/${R4}/src/new.ts#L12`);
  expect(await linkTo(on('old', 3))).toBe(`${BLOB}/${R1}/src/old.ts#L3`);
});

test('has no link to an older side’s line that’s no commit’s', async () => {
  // r1's changes, replayed onto r3's base.
  compares(R1, R3, PLAIN);
  expect(await linkTo(on('old', 3))).toBe(NONE);
  expect(await linkTo(on('new', 12))).toBe(`${PULL}/${R1}..${R3}${MOVED_AT}R12`);
  compares(R1, R4, FORCED);
  expect(await linkTo(on('old', 3))).toBe(NONE);
  expect(await does('diff.openOnGithub', header(GONE))).toBe('No link to this file');
  // A file that shows from where it was viewed, in the pull request's newest changes.
  showsHead(R4);
  expect(await linkTo(on('old', 3, VIEWED))).toBe(NONE);
  expect(await linkTo(on('new', 12, VIEWED))).toBe(`${PULL}${place('src/viewed.ts')}R12`);
});

test('links to a file of a run of layers at its commit, whose changes no page has', async () => {
  now.run = true;
  expect(await linkTo(on('new', 12))).toBe(`${BLOB}/${R4}/src/new.ts#L12`);
  expect(await linkTo(on('old', 3))).toBe(`${BLOB}/${START}/src/old.ts#L3`);
});

test('links a whole file as the diff does, and one that isn’t changed at its commit', async () => {
  now.whole = true;
  open('src/new.ts', 'old');
  expect(await linkTo(on('new', 3))).toBe(`${PULL}${MOVED_AT}L3`);
  showsHead(R3, FORCED);
  expect(await linkTo(on('new', 3))).toBe(`${BLOB}/${START}/src/old.ts#L3`);
  open('src/new.ts', 'new');
  expect(await linkTo(on('new', 12))).toBe(`${BLOB}/${R3}/src/new.ts#L12`);
  showsHead(R3);
  expect(await linkTo(on('new', 12))).toBe(`${PULL}/${R3}${MOVED_AT}R12`);
  // From where the comparison starts, though the diff shows it from where it was viewed.
  open('src/viewed.ts', 'old');
  expect(await linkTo(on('new', 3))).toBe(`${PULL}/${R3}${place('src/viewed.ts')}L3`);
  open('README.md', 'new');
  expect(await linkTo(on('new', 7))).toBe(`${BLOB}/${R3}/README.md#L7`);
});

test('opens a file of the tree where the revision on screen has it', async () => {
  expect(await opens('src/new.ts')).toBe(`${PULL}${MOVED_AT}`);
  showsHead(R3);
  expect(await opens('src/new.ts')).toBe(`${PULL}/${R3}${MOVED_AT}`);
  expect(await opens('README.md')).toBe(`${BLOB}/${R3}/README.md`);
  showsHead(R3, FORCED);
  expect(await opens('src/new.ts')).toBe(`${BLOB}/${R3}/src/new.ts`);
  expect(await opens('src/gone.ts')).toBe(`${BLOB}/${START}/src/gone.ts`);
  // Two revisions compared, only one of the pull request's files changed between them.
  compares(R1, R3, PLAIN, R1);
  states.update('v1', (state) => state && { ...state, compared: state.changes?.slice(0, 1) ?? [] });
  expect(await opens('src/new.ts')).toBe(`${PULL}/${R1}..${R3}${MOVED_AT}`);
  expect(await opens('src/gone.ts')).toBe(`${PULL}/${R3}${place('src/gone.ts')}`);
});
