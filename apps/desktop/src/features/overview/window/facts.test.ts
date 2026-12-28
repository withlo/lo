// What a tab's overview is, as the window knows it, and what the view switch's mark and the status
// bar make of it.

import { parseArtifact, type CheckedArtifact } from '@lo/artifact';
import { describe, expect, it } from 'vitest';

import type { ComparisonView } from '../../revisions/contract.ts';
import type { PullView } from '../../tab/contract.ts';
import type { OverviewCommit, OverviewState } from '../contract.ts';
import type { CheckedOverview } from './checking.ts';
import {
  copyOf,
  knownOf,
  markOf,
  markWords,
  newestHead,
  promptKindOf,
  revisionAt,
  standingOf,
  type Standing,
} from './facts.ts';

const HEAD = 'a'.repeat(40);
const NEWER = 'e'.repeat(40);

function commitOf(id = 'c'.repeat(40)): OverviewCommit {
  return {
    id,
    source: 'base',
    repository: { owner: 'o', name: 'r' },
    byline: { login: 'ravi-k', name: 'Ravi', at: 0 },
    entries: [],
    truncated: false,
    read: true,
  };
}

function stateOf(change: Partial<OverviewState> = {}): OverviewState {
  return {
    id: 't1',
    ref: 'refs/lo/pr/7',
    watching: true,
    found: 'unknown',
    overview: null,
    newer: null,
    saved: false,
    problem: null,
    code: 'waiting',
    ...change,
  };
}

const parsed = parseArtifact(
  `---\nformat: 1\npr: 7\ncommit: ${HEAD}\n---\n\n## tl;dr\n\nIt reads.\n`,
);

function resultOf(commit: OverviewCommit, checked: CheckedArtifact): CheckedOverview {
  return {
    kind: 'checked',
    key: commit.id,
    commit,
    parsed,
    checked,
    figures: new Map(),
    coming: [],
    code: { kind: 'none' },
  };
}

const shown = (commit: OverviewCommit, header = HEAD): CheckedOverview =>
  resultOf(commit, {
    outcome: { kind: 'shown', header: { format: 1, pr: 7, commit: header }, code: [], figures: [] },
    findings: [],
  });

describe('what a tab’s overview is', () => {
  it('is being read until main says what the ref holds, and none when it holds none', () => {
    expect(standingOf(undefined, undefined)).toEqual({ kind: 'reading', coming: false });
    expect(standingOf(stateOf(), undefined)).toEqual({ kind: 'reading', coming: false });
    // The ref holds one, which main is still reading.
    expect(standingOf(stateOf({ found: 'commit' }), undefined)).toEqual({
      kind: 'reading',
      coming: true,
    });
    expect(standingOf(stateOf({ found: 'none' }), undefined)).toEqual({
      kind: 'none',
      notCommit: false,
    });
    expect(standingOf(stateOf({ found: 'notCommit' }), undefined)).toEqual({
      kind: 'none',
      notCommit: true,
    });
  });

  it('failed when the ref couldn’t be read and there’s nothing to show, but none still stands', () => {
    const problem = {
      kind: 'offline',
      cause: { kind: 'offline' },
      message: 'down',
      retryAt: 5,
    } as const;
    const failed = { kind: 'failed', problem, there: false };
    expect(standingOf(stateOf({ problem }), undefined)).toEqual(failed);
    // Known to hold one, which couldn't be fetched.
    expect(standingOf(stateOf({ problem, found: 'commit' }), undefined)).toEqual({
      ...failed,
      there: true,
    });
    expect(standingOf(stateOf({ problem, found: 'none' }), undefined).kind).toBe('none');
  });

  it('is being checked until the window has checked the commit on screen', () => {
    const commit = commitOf();
    expect(standingOf(stateOf({ found: 'commit', overview: commit }), undefined).kind).toBe(
      'checking',
    );
    // A result for the commit before is no word on this one.
    const before = shown(commitOf('d'.repeat(40)));
    expect(standingOf(stateOf({ found: 'commit', overview: commit }), before).kind).toBe(
      'checking',
    );
  });

  it('is what its check found once checked', () => {
    const commit = commitOf();
    const state = stateOf({ found: 'commit', overview: commit });
    expect(standingOf(state, shown(commit))).toMatchObject({
      kind: 'shown',
      header: { commit: HEAD },
    });
    expect(
      standingOf(state, resultOf(commit, { outcome: { kind: 'invalid' }, findings: [] })).kind,
    ).toBe('invalid');
    expect(
      standingOf(state, resultOf(commit, { outcome: { kind: 'newer', format: 3 }, findings: [] })),
    ).toMatchObject({ kind: 'newer', format: 3 });
    expect(
      standingOf(state, { kind: 'failed', key: 'k', commit, why: 'The port closed.' }),
    ).toMatchObject({ kind: 'unchecked', why: 'The port closed.' });
  });

  it('says whether it shows, for opening on it', () => {
    const commit = commitOf();
    expect(knownOf({ kind: 'reading', coming: false })).toBe('unknown');
    expect(knownOf({ kind: 'reading', coming: true })).toBe('coming');
    expect(knownOf({ kind: 'checking', commit })).toBe('coming');
    expect(knownOf(standingOf(stateOf({ found: 'commit', overview: commit }), shown(commit)))).toBe(
      'shown',
    );
    expect(knownOf({ kind: 'none', notCommit: false })).toBe('other');
    // A check that failed is tried again, so it says nothing yet.
    expect(knownOf({ kind: 'unchecked', commit, why: 'Main moved on.' })).toBe('unknown');
    expect(knownOf({ kind: 'newer', commit, format: 2 })).toBe('other');
    // One that can't be shown is known not to, so a tab opens on its timeline without waiting.
    expect(knownOf({ kind: 'invalid', commit, findings: [] })).toBe('other');
    expect(
      knownOf({
        kind: 'tooLarge',
        commit,
        what: 'bytes',
        sizes: { bytes: 1, entries: 1, kinds: [] },
      }),
    ).toBe('other');
  });
});

/** A pull request's tab, as main says, at `shownHead`, with `newer` pushed since. */
function pull(shownHead: string, newer: string | null): PullView {
  return {
    id: 't1',
    loading: false,
    acting: null,
    header: null,
    connection: { kind: 'live' },
    problem: null,
    shown: shownHead,
    newer,
  };
}

/** A revision Lo knows, at `head`, numbered `number`. */
function revision(head: string, number: number | null) {
  return {
    head,
    number,
    pushedAt: { kind: 'unknown' as const },
    forced: null,
    pusher: null,
    rebased: false,
    available: true,
  };
}

describe('what an overview is a copy of', () => {
  it("is the fork's, the repository's copy of the fork's, or Lo's once GitHub has none", () => {
    const fork = { ...commitOf(), source: 'fork' as const };
    const kept = { ...commitOf(), source: 'kept' as const };
    expect(copyOf(stateOf({ found: 'commit', overview: commitOf() }))).toBeUndefined();
    expect(copyOf(stateOf({ found: 'commit', overview: fork }))).toBe('fork');
    expect(copyOf(stateOf({ found: 'commit', overview: kept }))).toBe('kept');
    // Kept from before, and not yet read again, it's the pull request's as far as Lo knows.
    expect(copyOf(stateOf({ found: 'unknown', overview: fork, saved: true }))).toBe('fork');
    for (const found of ['none', 'notCommit'] as const) {
      expect(copyOf(stateOf({ found, overview: commitOf() }))).toBe('saved');
      expect(copyOf(stateOf({ found, overview: kept }))).toBe('saved');
    }
    expect(copyOf(stateOf({ found: 'none' }))).toBeUndefined();
    expect(copyOf(undefined)).toBeUndefined();
  });
});

describe('the view switch’s mark', () => {
  const commit = commitOf();
  const state = stateOf({ found: 'commit', overview: commit });

  it('is none while Lo finds out, a ring when there’s none or Lo couldn’t check, and red when it can’t be shown', () => {
    expect(markOf({ kind: 'reading', coming: true }, undefined)).toBeUndefined();
    expect(markOf({ kind: 'checking', commit }, undefined)).toBeUndefined();
    expect(markOf({ kind: 'none', notCommit: false }, undefined)).toBe('none');
    expect(markOf({ kind: 'newer', commit, format: 2 }, undefined)).toBe('error');
    const problem = {
      kind: 'offline',
      cause: { kind: 'offline' },
      message: '',
      retryAt: 5,
    } as const;
    expect(markOf({ kind: 'failed', problem, there: false }, undefined)).toBe('unread');
    expect(markOf({ kind: 'failed', problem, there: true }, undefined)).toBe('error');
  });

  it('is current for the newest push, and stale once a push comes after the one it describes', () => {
    const standing: Standing = standingOf(state, shown(commit));
    expect(markOf(standing, newestHead(pull(HEAD, null)))).toBe('current');
    expect(markOf(standing, newestHead(pull(HEAD, NEWER)))).toBe('stale');
    expect(markOf(standing, newestHead(pull(NEWER, null)))).toBe('stale');
    expect(markWords('stale')).toBe('Overview · out of date');
    expect(markWords('error')).toBe('Overview · can’t show');
    expect(markWords('none')).toBe('No overview yet');
    expect(markWords('unread')).toBe('Couldn’t check for an overview');
    // One that came after the tab went to another view for want of it.
    expect(markWords('current', true)).toBe('Overview ready');
    expect(markWords('stale', true)).toBe('Overview ready · out of date');
  });
});

describe('the prompt each overview offers, and its revisions', () => {
  it('writes, updates, fixes or shrinks, and has none for the rest', () => {
    const commit = commitOf();
    expect(promptKindOf({ kind: 'none', notCommit: false })).toBe('write');
    expect(
      promptKindOf(standingOf(stateOf({ found: 'commit', overview: commit }), shown(commit))),
    ).toBe('update');
    expect(promptKindOf({ kind: 'invalid', commit, findings: [] })).toBe('fix');
    expect(
      promptKindOf({
        kind: 'tooLarge',
        commit,
        what: 'bytes',
        sizes: { bytes: 1, entries: 1, kinds: [] },
      }),
    ).toBe('shrink');
    expect(promptKindOf({ kind: 'newer', commit, format: 2 })).toBeUndefined();
    expect(promptKindOf({ kind: 'reading', coming: false })).toBeUndefined();
  });

  it('labels a revision by its number, and no commit that isn’t a revision’s head', () => {
    const view: ComparisonView = {
      id: 't1',
      status: 'ready',
      revisions: [revision(HEAD, 1), revision(NEWER, null)],
      base: null,
      markers: { review: null, lastSeen: null },
      shown: NEWER,
      comparison: null,
      pending: null,
      offered: null,
      waitingFor: null,
      settled: true,
      nothingNewSince: null,
      replay: null,
      conflicted: 0,
      uncertain: false,
      problem: null,
    };
    expect(revisionAt(view, HEAD)).toEqual({ head: HEAD, number: 1 });
    expect(revisionAt(view, NEWER)).toEqual({ head: NEWER, number: undefined });
    expect(revisionAt(view, 'f'.repeat(40))).toBeUndefined();
    expect(revisionAt(undefined, HEAD)).toBeUndefined();
  });
});
