// @vitest-environment jsdom
// Lock term, Unlock term, Accept suggestion and Dismiss suggestion in the window: what each sends,
// at work until the definitions show it, every change to the term refused meanwhile with its verb;
// a suggestion's own, or the oldest; and what failed, under the term's row where it's on screen,
// else in a toast, with "Check again" where GitHub's answer was lost.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Notices from '../../../window/commands/notices.tsx';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab, PullView } from '../../tab/window/shared.ts';
import { readTerms } from '../background/index.ts';
import type { EditOutcome, TermChange } from '../contract.ts';
import {
  changeFailure,
  changeWith,
  lockReady,
  runChange,
  suggestionReady,
  TERM_DELETED,
} from './changes.ts';
import { editRefusal } from './edit.ts';
import { storeStates, terms } from './terms.ts';
import { workingOn } from './working.ts';

const TAB: PullTab = { id: 't1', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 80 };
const REPO = { owner: 'rozed-dev', name: 'e2e' };

const said = vi.hoisted(() => ({ pull: undefined as unknown, notes: [] as unknown[][] }));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  pullOf: () => said.pull,
  activeTab: () => TAB,
}));
vi.mock('../../../window/commands/notices.tsx', async (original) => ({
  ...(await original<typeof Notices>()),
  notify: (...args: unknown[]) => void said.notes.push(args),
}));

/** A suggestion pull request `from` offered at `at`, as `terms.json` holds it. */
function offered(from: number, at: string) {
  return {
    definition: `Offered by pull request ${from}.`,
    by: { login: 'mona' },
    from: `#${from}`,
    at,
  };
}

/** Bucket, locked or not, with suggestions from #70, the newer, and #64. */
function given(locked: boolean, suggestions = locked): void {
  const read = readTerms(
    new TextEncoder().encode(
      JSON.stringify({
        format: 1,
        terms: {
          bucket: {
            term: 'bucket',
            definition: 'The tokens a tenant has.',
            written: 'agent',
            by: { login: 'elle-kzn' },
            from: '#80',
            at: '2026-11-11T09:30:00Z',
            ...(locked
              ? { locked: { by: { login: 'elle-kzn' }, at: '2026-11-12T09:30:00Z' } }
              : {}),
            ...(suggestions
              ? {
                  suggestions: [
                    offered(70, '2026-11-20T09:30:00Z'),
                    offered(64, '2026-11-14T09:30:00Z'),
                  ],
                }
              : {}),
          },
        },
      }),
    ),
  );
  if (!read.ok) throw new Error(read.problem.message);
  terms.set(TAB.id, {
    kind: 'read',
    repository: REPO,
    terms: {
      format: read.format,
      terms: new Map(read.terms.map((term) => [term.key, term])),
      names: new Map(read.names),
    },
    saved: false,
    checkedAt: 1,
    problem: null,
  });
}

/** What main is asked, and the answers it gives, each once asked. */
let sent: TermChange[];
let checked: string[];
let answer: (change: TermChange) => Promise<EditOutcome>;
let release: () => void;

beforeEach(() => {
  sent = [];
  checked = [];
  said.notes = [];
  said.pull = {
    id: TAB.id,
    acting: { kind: 'account', login: 'rozed-bot' },
  } satisfies Pick<PullView, 'id' | 'acting'>;
  storeStates.set(TAB.id, {
    id: TAB.id,
    repository: REPO,
    found: { kind: 'file', commit: 'a'.repeat(40), id: 'b'.repeat(40), size: 10 },
    saved: false,
    checkedAt: 1,
    problem: null,
    push: true,
  });
  answer = () => Promise.resolve({ kind: 'saved' });
  release = changeWith({
    change: ({ change }) => {
      sent.push(change);
      return answer(change);
    },
    check: ({ commit }) => {
      checked.push(commit);
      return Promise.resolve({ kind: 'saved' });
    },
  });
});

afterEach(() => {
  release();
  vi.useRealTimers();
  document.body.replaceChildren();
});

/** Lets what main answered land. */
async function landed(): Promise<void> {
  for (let round = 0; round < 5; round++) await Promise.resolve();
}

const BUCKET = { kind: 'term', term: 'bucket' } as const;
const ROW = { kind: 'term', term: 'bucket', row: true } as const;

describe('locking a term', () => {
  it('is at work until the definitions show it, every change to the term refused meanwhile', async () => {
    given(false);
    expect(lockReady(BUCKET)).toBe(true);
    runChange(BUCKET, 'lock');
    expect(sent).toEqual([{ kind: 'lock' }]);
    expect(workingOn(TAB.id, 'bucket')?.verb).toBe('Locking…');
    expect(lockReady(BUCKET)).toBe('Locking…');
    expect(editRefusal(TAB, 'bucket')).toBe('Locking…');
    await landed();
    // Saved, but not shown yet.
    expect(workingOn(TAB.id, 'bucket')?.verb).toBe('Locking…');
    given(true, false);
    expect(workingOn(TAB.id, 'bucket')).toBeUndefined();
    expect(lockReady(BUCKET)).toBe(true);
  });

  it('is refused without push access, as Edit term is', () => {
    given(false);
    storeStates.set(TAB.id, { ...storeStates.get(TAB.id)!, push: false });
    expect(lockReady(BUCKET)).toBe('Needs push access to rozed-dev/e2e');
  });
});

describe('a suggestion', () => {
  it('is accepted or dismissed by its own button, or `a` and `x` take the oldest, on a row', async () => {
    given(true);
    expect(suggestionReady(BUCKET)).toBe('');
    expect(suggestionReady(ROW)).toBe(true);
    runChange(ROW, 'accept');
    await landed();
    given(true, false);
    runChange({ ...ROW, suggestion: 70 }, 'dismiss');
    expect(sent).toEqual([
      { kind: 'accept', suggestion: { from: 64, at: '2026-11-14T09:30:00Z' } },
    ]);
    given(true);
    runChange({ ...ROW, suggestion: 70 }, 'dismiss');
    expect(sent.at(-1)).toEqual({
      kind: 'dismiss',
      suggestion: { from: 70, at: '2026-11-20T09:30:00Z' },
    });
    expect(workingOn(TAB.id, 'bucket')).toMatchObject({ kind: 'dismiss', from: 70 });
    await landed();
    given(true, false);
    expect(suggestionReady(ROW)).toBe('');
  });
});

describe('a change that failed', () => {
  it('says so in a toast where the row isn’t on screen, with Try again, but not where the term went', async () => {
    given(false);
    answer = () => Promise.resolve({ kind: 'changed', term: null });
    runChange(BUCKET, 'lock');
    await landed();
    expect(workingOn(TAB.id, 'bucket')).toBeUndefined();
    answer = () =>
      Promise.resolve({ kind: 'failed', cause: { kind: 'offline' }, details: 'fetch failed' });
    runChange(BUCKET, 'lock');
    await landed();
    expect(said.notes).toEqual([
      ['Couldn’t lock the term', TERM_DELETED, { details: undefined, action: undefined }],
      [
        'Couldn’t lock the term',
        expect.any(String),
        { details: 'fetch failed', action: { label: 'Try again', onClick: expect.any(Function) } },
      ],
    ]);
  });

  it('says so under the row where it’s on screen, and a lost answer is checked, sending nothing', async () => {
    given(false);
    const scroller = document.createElement('div');
    scroller.className = 'lo-ov';
    const row = document.createElement('div');
    row.setAttribute('data-lo-term-row', '');
    row.setAttribute('data-lo-term', 'bucket');
    scroller.append(row);
    document.body.append(scroller);
    scroller.getBoundingClientRect = () => new DOMRect(0, 0, 600, 800);
    row.getBoundingClientRect = () => new DOMRect(0, 200, 600, 40);
    answer = () => Promise.resolve({ kind: 'unconfirmed', commit: 'c'.repeat(40), details: null });
    runChange(BUCKET, 'lock');
    await landed();
    const failure = changeFailure(TAB.id, 'bucket');
    expect(failure).toMatchObject({
      title: 'Lock not confirmed',
      reason: 'GitHub didn’t respond.',
      action: { label: 'Check again' },
    });
    expect(said.notes).toEqual([]);
    failure?.action?.run();
    expect(changeFailure(TAB.id, 'bucket')).toBeUndefined();
    await landed();
    expect(checked).toEqual(['c'.repeat(40)]);
    expect(sent).toHaveLength(1);
  });
});
