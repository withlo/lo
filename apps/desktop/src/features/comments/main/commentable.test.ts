import { parseOid, type Repo } from '@lo/git';
import { expect, test, vi } from 'vitest';

import type { PullTabInfo } from '../../tab/service.ts';
import type { Numbering } from '../contract.ts';
import { CommentableReads } from './commentable.ts';

const HEAD = 'a'.repeat(40);
const OLDER = 'b'.repeat(40);
const BASE = 'c'.repeat(40);
/** Where a stack's layer's own changes start. */
const LAYER = 'd'.repeat(40);

/** What numbers the lines of the whole pull request at `HEAD`. */
const ON: Numbering = { commit: HEAD, comparison: null, compareFrom: null, start: BASE };

const PATCH = '@@ -1,3 +1,4 @@\n one\n-two\n+2\n+2b\n three';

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

function reads(view: PullTabInfo, comparing?: { head: string; base: string }) {
  const compared = comparing && {
    key: 'r1..r2',
    new: { head: parseOid(comparing.head), base: parseOid(comparing.base) },
  };
  const patch = vi.fn<() => Promise<unknown>>(() =>
    Promise.resolve({ binary: false as const, hunks: Buffer.from(`${PATCH}\n`) }),
  );
  const made = new CommentableReads({
    view: () => view,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only `patch` is read.
    clone: () => Promise.resolve({ patch } as unknown as Repo),
    comparing: () => compared,
    log: () => {},
  });
  return { made, patch };
}

test('the local copy says which lines take a comment, from where the revision branched off', async () => {
  const { made, patch } = reads(info());
  const said = await made.read('t1', ON, 'src/a.ts', null);
  expect(said).toEqual({ kind: 'diff', hunks: [{ old: 0, new: 0, kinds: ' -++ ' }] });
  expect(patch).toHaveBeenCalledWith(BASE, HEAD, expect.anything(), undefined);

  // An older revision compared in the newer column diffs from where it branched off.
  const compared = reads(info(), { head: OLDER, base: '9'.repeat(40) });
  const between = { commit: OLDER, comparison: 'r1..r2', compareFrom: null, start: null };
  await compared.made.read('t1', between, 'src/a.ts', 'src/old.ts');
  expect(compared.patch).toHaveBeenCalledWith(
    '9'.repeat(40),
    OLDER,
    expect.anything(),
    expect.anything(),
  );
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
  ['another head', info(), undefined, { ...ON, commit: OLDER }],
])('with %s on screen by now, Lo can’t tell', async (_, view, two, on) => {
  const { made, patch } = reads(view, two);
  expect(await made.read('t1', on, 'src/a.ts', null)).toEqual({ kind: 'unknown' });
  expect(patch).not.toHaveBeenCalled();
});

test('a layer’s own lines are told, and the whole pull request’s in a block beside a comparison', async () => {
  const own = reads(LAYERED);
  expect(await own.made.read('t1', ON_LAYER, 'src/a.ts', null)).toMatchObject({ kind: 'diff' });
  expect(own.patch).toHaveBeenCalledWith(LAYER, HEAD, expect.anything(), undefined);
  const beside = reads(info(), COMPARED);
  expect(await beside.made.read('t1', ON, 'src/a.ts', null)).toMatchObject({ kind: 'diff' });
  expect(beside.patch).toHaveBeenCalledWith(BASE, HEAD, expect.anything(), undefined);
});

test('before the copy is in, or of GitHub’s files, which don’t say where they start, Lo can’t tell', async () => {
  for (const [view, on] of [
    [info(), { ...ON, start: null }],
    [info({ local: { kind: 'waiting' } }), ON],
  ] as const) {
    const { made, patch } = reads(view);
    expect(await made.read('t1', on, 'src/a.ts', null)).toEqual({ kind: 'unknown' });
    expect(patch).not.toHaveBeenCalled();
  }
});
