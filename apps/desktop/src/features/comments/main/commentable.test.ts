import { parseOid, type Repo } from '@lo/git';
import type { PullFile } from '@lo/github';
import { expect, test, vi } from 'vitest';

import type { PullTabInfo } from '../../tab/service.ts';
import type { Numbering } from '../contract.ts';
import { CommentableReads, fromListing, type CommentablePoller } from './commentable.ts';

const HEAD = 'a'.repeat(40);
const OLDER = 'b'.repeat(40);
const BASE = 'c'.repeat(40);
/** Where a stack's layer's own changes start. */
const LAYER = 'd'.repeat(40);

/** What numbers the lines of the whole pull request at `HEAD`. */
const ON: Numbering = { commit: HEAD, comparison: null, compareFrom: null, start: BASE };

const PATCH = '@@ -1,3 +1,4 @@\n one\n-two\n+2\n+2b\n three';

function file(overrides: Partial<PullFile>): PullFile {
  return {
    filename: 'src/a.ts',
    status: 'modified',
    additions: 2,
    deletions: 1,
    changes: 3,
    patch: PATCH,
    ...overrides,
  };
}

test('GitHub’s listing gives a file’s hunks, none for a binary file, and says what isn’t in it', () => {
  expect(fromListing([file({})], true, 'src/a.ts')).toEqual({
    kind: 'diff',
    hunks: [{ old: 0, new: 0, kinds: ' -++ ' }],
  });
  expect(fromListing([file({ patch: undefined, changes: 0 })], true, 'src/a.ts')).toEqual({
    kind: 'diff',
    hunks: [],
  });
  expect(fromListing([file({})], true, 'src/b.ts')).toEqual({ kind: 'notInDiff' });
  // A patch GitHub left out of a file with changes, or a listing cut short, says nothing.
  expect(fromListing([file({ patch: undefined })], true, 'src/a.ts')).toBeUndefined();
  expect(fromListing([file({})], false, 'src/b.ts')).toBeUndefined();
});

function info(overrides: Partial<PullTabInfo> = {}): PullTabInfo {
  return {
    id: 't1',
    repository: { owner: 'rozed-dev', name: 'e2e' },
    number: 94,
    acting: { kind: 'account', login: 'rozed-bot' },
    head: { fork: null, forked: false },
    state: 'open',
    shown: HEAD,
    latest: HEAD,
    provisional: false,
    local: {
      kind: 'ready',
      head: HEAD,
      base: BASE,
      mergeBase: BASE,
      offline: false,
      folder: '/cache/e2e.git',
    },
    compareFrom: undefined,
    drawn: true,
    run: undefined,
    ...overrides,
  };
}

function reads(view: PullTabInfo, comparing?: { head: string; base: string }, listing = file({})) {
  const compared = comparing && {
    key: 'r1..r2',
    new: { head: parseOid(comparing.head), base: parseOid(comparing.base) },
  };
  const listed = vi.fn<() => Promise<unknown>>(() =>
    Promise.resolve({ files: [listing], head: HEAD, cutShort: undefined }),
  );
  const patch = vi.fn<() => Promise<unknown>>(() =>
    Promise.resolve({ binary: false as const, hunks: Buffer.from(`${PATCH}\n`) }),
  );
  const made = new CommentableReads({
    view: () => view,
    poller: () =>
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are read.
      Promise.resolve({
        pullRequest: () => ({ details: { headRefOid: HEAD } }),
        pullFiles: listed,
      } as unknown as CommentablePoller),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only `patch` is read.
    clone: () => Promise.resolve({ patch } as unknown as Repo),
    comparing: () => compared,
    log: () => {},
  });
  return { made, listed, patch };
}

test('the local copy says which lines take a comment, from where the revision branched off, with GitHub not asked', async () => {
  const { made, listed, patch } = reads(info());
  const said = await made.read('t1', ON, 'src/a.ts', null);
  expect(said).toEqual({ kind: 'diff', hunks: [{ old: 0, new: 0, kinds: ' -++ ' }] });
  expect(patch).toHaveBeenCalledWith(BASE, HEAD, expect.anything(), undefined);
  expect(listed).not.toHaveBeenCalled();

  // An older revision compared in the newer column diffs from where it branched off.
  const compared = reads(info(), { head: OLDER, base: '9'.repeat(40) });
  const between = { commit: OLDER, comparison: 'r1..r2', compareFrom: null, start: null };
  await compared.made.read('t1', between, 'src/a.ts', 'src/old.ts');
  expect(compared.listed).not.toHaveBeenCalled();
  expect(compared.patch).toHaveBeenCalledWith(
    '9'.repeat(40),
    OLDER,
    expect.anything(),
    expect.anything(),
  );

  // An older revision whose start Lo doesn't know: GitHub lists the head's files alone.
  const older = reads(info());
  const unstarted = { ...ON, commit: OLDER, start: null };
  expect(await older.made.read('t1', unstarted, 'src/a.ts', null)).toEqual({ kind: 'unknown' });
  expect(older.listed).not.toHaveBeenCalled();
});

/** A stack's layer's own changes on screen, and what numbers their lines. */
const LAYERED = info({
  compareFrom: LAYER,
  local: {
    kind: 'ready',
    head: HEAD,
    base: BASE,
    mergeBase: LAYER,
    from: { commit: LAYER, missing: false },
    offline: false,
    folder: '/cache/e2e.git',
  },
});
const ON_LAYER: Numbering = { ...ON, compareFrom: LAYER, start: LAYER };

/** Two revisions compared, `r1..r2`. */
const COMPARED = { head: HEAD, base: LAYER };

test.each<[string, PullTabInfo, typeof COMPARED | undefined, Numbering]>([
  ['a layer that was the whole pull request', LAYERED, undefined, ON],
  ['the whole pull request that was a layer', info(), undefined, ON_LAYER],
  ['a changed base', info(), undefined, { ...ON, start: LAYER }],
  ['no comparison', info(), undefined, { ...ON, comparison: 'r1..r2', start: null }],
  ['another comparison', info(), COMPARED, { ...ON, comparison: 'r0..r2', start: null }],
])('with %s on screen by now, Lo can’t tell, and doesn’t ask GitHub', async (_, view, two, on) => {
  const { made, listed, patch } = reads(view, two);
  expect(await made.read('t1', on, 'src/a.ts', null)).toEqual({ kind: 'unknown' });
  expect(patch).not.toHaveBeenCalled();
  expect(listed).not.toHaveBeenCalled();
});

test('a layer’s own lines are told, and the whole pull request’s in a block beside a comparison', async () => {
  const own = reads(LAYERED);
  expect(await own.made.read('t1', ON_LAYER, 'src/a.ts', null)).toMatchObject({ kind: 'diff' });
  expect(own.patch).toHaveBeenCalledWith(LAYER, HEAD, expect.anything(), undefined);
  const beside = reads(info(), COMPARED);
  expect(await beside.made.read('t1', ON, 'src/a.ts', null)).toMatchObject({ kind: 'diff' });
  expect(beside.patch).toHaveBeenCalledWith(BASE, HEAD, expect.anything(), undefined);
});

test('until the local copy is in, GitHub’s listing of the head’s files says, asked for once', async () => {
  const waiting = info({ local: { kind: 'waiting' } });
  const { made, listed } = reads(waiting);
  for (let times = 0; times < 2; times += 1) {
    expect(await made.read('t1', { ...ON, start: null }, 'src/a.ts', null)).toEqual({
      kind: 'diff',
      hunks: [{ old: 0, new: 0, kinds: ' -++ ' }],
    });
  }
  expect(listed).toHaveBeenCalledOnce();
  // With no patch from GitHub either, Lo can't tell.
  const without = reads(waiting, undefined, file({ patch: undefined }));
  const unstarted = { ...ON, start: null };
  expect(await without.made.read('t1', unstarted, 'src/a.ts', null)).toEqual({ kind: 'unknown' });
});
