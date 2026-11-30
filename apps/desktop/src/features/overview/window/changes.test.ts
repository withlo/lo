// @vitest-environment jsdom
// Lock term, Unlock term, Accept suggestion and Dismiss suggestion in the window: what each sends,
// with what the reader saw it change, at work until the definitions show it, every change to the
// term refused meanwhile with its verb; Unlock term asking first where it dismisses suggestions; a
// suggestion's own, or the oldest; and what failed, in the term's row where it's on screen,
// else in a toast, with "Check again" where GitHub's answer was lost, until it no longer applies;
// Accept over a definition edited since, a conflict. In a glossary's tab, as on an overview's row.

import { IGNORED_ATTRIBUTE } from '@lo/ui/overview';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Notices from '../../../window/commands/notices.tsx';
import type { GlossaryTab } from '../../tab/contract.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab, PullView } from '../../tab/window/shared.ts';
import { readTerms } from '../background/index.ts';
import type { EditOutcome, TermChange, TermNow } from '../contract.ts';
import {
  cancelUnlock,
  changeFailure,
  changeFailures,
  changeWith,
  confirmUnlock,
  DEFINITION_EDITED,
  leaveChanges,
  lockReady,
  NEW_SUGGESTIONS,
  runChange,
  SUGGESTION_GONE,
  suggestionReady,
  TERM_DELETED,
  unlockAsking,
  unlockLabel,
} from './changes.ts';
import { editRefusal } from './edit.ts';
import { storeStates, terms } from './terms.ts';
import { working, workingOn } from './working.ts';

const TAB: PullTab = { id: 't1', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 80 };
const REPO = { owner: 'rozed-dev', name: 'e2e' };

/** The repo's glossary's tab, as its own account, in place of the pull request's. */
const GLOSSARY: GlossaryTab = {
  id: TAB.id,
  kind: 'glossary',
  owner: 'rozed-dev',
  repo: 'e2e',
  login: 'tess-okafor',
};

/** Another repo's pull request's tab, whose definitions hold a term of the same key. */
const OTHER: PullTab = { id: 't2', kind: 'pull', owner: 'rozed-dev', repo: 'other', number: 5 };

const said = vi.hoisted(() => ({
  pull: undefined as unknown,
  tab: undefined as unknown,
  open: [] as { id: string }[],
  notes: [] as unknown[][],
  /** What each toast's action runs, in the order they showed. */
  actions: [] as (() => void)[],
}));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  pullOf: () => said.pull,
  activeTab: () => said.tab,
  tabHolding: (id: string) => said.open.find((tab) => tab.id === id),
}));
vi.mock('../../../window/commands/notices.tsx', async (original) => ({
  ...(await original<typeof Notices>()),
  notify: (...args: Parameters<typeof Notices.notify>) => {
    said.notes.push(args);
    const action = args[2]?.action;
    if (action) said.actions.push(action.onClick);
  },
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

/**
 * Bucket, locked or not, with suggestions from #70, the newer, and #64, defined `definition`, in
 * the definitions of tab `tab`.
 */
function given(locked: boolean, suggestions = locked, definition = OURS, tab = TAB.id): void {
  const read = readTerms(
    new TextEncoder().encode(
      JSON.stringify({
        format: 1,
        terms: {
          bucket: {
            term: 'bucket',
            definition,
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
  terms.set(tab, {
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
    readable: true,
  });
}

/** Bucket's definition as the reader saw it, and as someone else edited it meanwhile. */
const OURS = 'The tokens a tenant has.';
const THEIRS = 'What a tenant spends from.';

/** Bucket as main found it, edited meanwhile to {@link THEIRS}, its suggestions as they were. */
const EDITED: TermNow = {
  term: 'bucket',
  definition: THEIRS,
  aliases: [],
  written: 'human',
  by: { login: 'ravi-k' },
  from: 'lo',
  at: '2026-11-27T09:30:00Z',
  suggestions: [
    { from: 70, at: '2026-11-20T09:30:00Z' },
    { from: 64, at: '2026-11-14T09:30:00Z' },
  ],
};

/**
 * Bucket's row, on screen, as the overview draws it, or the glossary's tab (`glossary`); in the
 * Ignored group, open, where the reader ignores the term (`ignored`).
 */
function onScreen({ glossary = false, ignored = false } = {}): void {
  const scroller = document.createElement('div');
  if (glossary) scroller.setAttribute('data-lo-page-body', '');
  else scroller.className = 'lo-ov';
  const row = document.createElement('div');
  row.setAttribute('data-lo-term-row', '');
  row.setAttribute('data-lo-term', 'bucket');
  if (ignored) {
    const group = document.createElement('div');
    group.setAttribute(IGNORED_ATTRIBUTE, '');
    group.append(row);
    scroller.append(group);
  } else {
    scroller.append(row);
  }
  document.body.append(scroller);
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 600, 800);
  row.getBoundingClientRect = () => new DOMRect(0, 200, 600, 40);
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
  said.actions = [];
  said.tab = TAB;
  said.open = [TAB];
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
    readable: true,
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
  working.setState({ at: new Map() });
  changeFailures.setState({ at: new Map() });
  unlockAsking.setState({ asking: undefined });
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

describe('unlocking a term', () => {
  it('unlocks one without suggestions at once, dismissing none', () => {
    given(true, false);
    expect(unlockLabel(BUCKET)).toBeUndefined();
    runChange(BUCKET, 'unlock');
    expect(sent).toEqual([{ kind: 'unlock', dismissing: [] }]);
    expect(unlockAsking.getState().asking).toBeUndefined();
  });

  it('asks first on one with suggestions, and dismisses those it gave, or leaves it locked', () => {
    given(true);
    expect(unlockLabel(BUCKET)).toBe('Unlock term…');
    runChange(BUCKET, 'unlock');
    expect(sent).toEqual([]);
    expect(unlockAsking.getState().asking).toMatchObject({ term: 'bucket' });
    cancelUnlock();
    expect(unlockAsking.getState().asking).toBeUndefined();
    expect(sent).toEqual([]);
    runChange(BUCKET, 'unlock');
    confirmUnlock();
    expect(sent).toEqual([
      {
        kind: 'unlock',
        dismissing: [
          { from: 70, at: '2026-11-20T09:30:00Z' },
          { from: 64, at: '2026-11-14T09:30:00Z' },
        ],
      },
    ]);
    expect(workingOn(TAB.id, 'bucket')?.verb).toBe('Unlocking…');
  });

  it('says where suggestions came since, in the row, with Unlock term… to ask again', async () => {
    given(true, false);
    onScreen();
    answer = () => Promise.resolve({ kind: 'changed', term: EDITED });
    runChange(BUCKET, 'unlock');
    await landed();
    const failure = changeFailure(TAB.id, 'bucket');
    expect(failure).toMatchObject({
      title: 'Couldn’t unlock the term',
      reason: NEW_SUGGESTIONS,
      action: { label: 'Unlock term…' },
    });
    given(true);
    failure?.action.run();
    expect(unlockAsking.getState().asking?.dismissing).toHaveLength(2);
  });

  it('asks again from a toast in the tab it failed in, whichever is on screen, and not once that tab has closed', async () => {
    given(true, false);
    answer = () => Promise.resolve({ kind: 'changed', term: EDITED });
    runChange(BUCKET, 'unlock');
    await landed();
    given(true);
    const [again = () => {}] = said.actions;
    // Another repo's tab on screen, its definitions with a locked term of the same key.
    said.tab = OTHER;
    said.open = [TAB, OTHER];
    given(true, true, OURS, OTHER.id);
    again();
    expect(unlockAsking.getState().asking).toMatchObject({ tab: TAB.id, key: 'bucket' });
    cancelUnlock();
    said.open = [OTHER];
    again();
    expect(unlockAsking.getState().asking).toBeUndefined();
    expect(sent).toEqual([{ kind: 'unlock', dismissing: [] }]);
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
      { kind: 'accept', suggestion: { from: 64, at: '2026-11-14T09:30:00Z' }, base: OURS },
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

  it('accepted over a definition edited since is a conflict in the row, which accepts over theirs', async () => {
    given(true);
    onScreen();
    answer = () => Promise.resolve({ kind: 'changed', term: EDITED });
    runChange({ ...ROW, suggestion: 70 }, 'accept');
    await landed();
    const failure = changeFailure(TAB.id, 'bucket');
    expect(failure).toMatchObject({
      reason: DEFINITION_EDITED,
      conflict: EDITED,
      action: { label: 'Accept suggestion' },
    });
    // The definitions read again show theirs: it still applies.
    given(true, true, THEIRS);
    expect(changeFailure(TAB.id, 'bucket')).toBe(failure);
    answer = () => Promise.resolve({ kind: 'saved' });
    failure?.action.run();
    expect(sent.at(-1)).toEqual({
      kind: 'accept',
      suggestion: { from: 70, at: '2026-11-20T09:30:00Z' },
      base: THEIRS,
    });
    expect(changeFailure(TAB.id, 'bucket')).toBeUndefined();
  });

  it('gone since is said in a toast, with nothing to try again, even with the definition edited too', async () => {
    given(true);
    onScreen();
    const gone = { ...EDITED, suggestions: [{ from: 64, at: '2026-11-14T09:30:00Z' }] };
    answer = () => Promise.resolve({ kind: 'changed', term: gone });
    runChange({ ...ROW, suggestion: 70 }, 'accept');
    await landed();
    expect(changeFailure(TAB.id, 'bucket')).toBeUndefined();
    expect(said.notes).toEqual([['Couldn’t accept the suggestion', SUGGESTION_GONE]]);
  });

  it('dismissed since is said in a toast too', async () => {
    given(true);
    onScreen();
    answer = () => Promise.resolve({ kind: 'changed', term: { ...EDITED, definition: OURS } });
    runChange({ ...ROW, suggestion: 70 }, 'dismiss');
    await landed();
    expect(changeFailure(TAB.id, 'bucket')).toBeUndefined();
    expect(said.notes).toEqual([['Couldn’t dismiss the suggestion', SUGGESTION_GONE]]);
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
      ['Couldn’t lock the term', TERM_DELETED],
      [
        'Couldn’t lock the term',
        expect.any(String),
        { details: 'fetch failed', action: { label: 'Try again', onClick: expect.any(Function) } },
      ],
    ]);
  });

  it('says so in the row where it’s on screen, and a lost answer is checked, sending nothing', async () => {
    given(false);
    onScreen();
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
    failure?.action.run();
    expect(changeFailure(TAB.id, 'bucket')).toBeUndefined();
    await landed();
    expect(checked).toEqual(['c'.repeat(40)]);
    expect(sent).toHaveLength(1);
  });

  it('goes from the row once it no longer applies: the term locked meanwhile', async () => {
    given(false);
    onScreen();
    answer = () =>
      Promise.resolve({
        kind: 'refused',
        why: 'push',
        details: null,
      } as const satisfies EditOutcome);
    runChange(BUCKET, 'lock');
    await landed();
    expect(changeFailure(TAB.id, 'bucket')).toBeDefined();
    // Read again as it was, it still applies.
    given(false);
    expect(changeFailure(TAB.id, 'bucket')).toBeDefined();
    given(true, false);
    expect(changeFailure(TAB.id, 'bucket')).toBeUndefined();
  });

  it('says so in a toast where the term’s row is in the Ignored group, which draws no failure', async () => {
    given(false);
    onScreen({ ignored: true });
    answer = () =>
      Promise.resolve({
        kind: 'refused',
        why: 'push',
        details: null,
      } as const satisfies EditOutcome);
    runChange(BUCKET, 'lock');
    await landed();
    expect(changeFailure(TAB.id, 'bucket')).toBeUndefined();
    expect(said.notes).toEqual([
      [
        'Couldn’t lock the term',
        'rozed-bot doesn’t have push access to rozed-dev/e2e.',
        expect.objectContaining({ action: expect.objectContaining({ label: 'Try again' }) }),
      ],
    ]);
  });

  it('checks again only while nothing else is at work on the term', async () => {
    given(false);
    onScreen();
    answer = () => Promise.resolve({ kind: 'unconfirmed', commit: 'c'.repeat(40), details: null });
    runChange(BUCKET, 'lock');
    await landed();
    const failure = changeFailure(TAB.id, 'bucket');
    answer = () => new Promise(() => {});
    runChange(BUCKET, 'lock');
    expect(workingOn(TAB.id, 'bucket')?.verb).toBe('Locking…');
    failure?.action.run();
    await landed();
    expect(checked).toEqual([]);
  });
});

describe('as its repository is switched to another account', () => {
  it('goes from the tab’s rows, and closes what Unlock term… asks, in that tab alone', async () => {
    given(false);
    onScreen();
    answer = () => Promise.resolve({ kind: 'refused', why: 'push', details: null });
    runChange(BUCKET, 'lock');
    await landed();
    leaveChanges(OTHER.id);
    expect(changeFailure(TAB.id, 'bucket')).toBeDefined();
    leaveChanges(TAB.id);
    expect(changeFailure(TAB.id, 'bucket')).toBeUndefined();
    given(true);
    runChange(BUCKET, 'unlock');
    leaveChanges(OTHER.id);
    expect(unlockAsking.getState().asking).toBeDefined();
    leaveChanges(TAB.id);
    expect(unlockAsking.getState().asking).toBeUndefined();
  });

  it('says what it checked for the account it had in a toast, never in the rows of the new one', async () => {
    given(false);
    onScreen();
    said.tab = GLOSSARY;
    answer = () => Promise.resolve({ kind: 'unconfirmed', commit: 'c'.repeat(40), details: null });
    runChange(BUCKET, 'lock');
    await landed();
    const failure = changeFailure(TAB.id, 'bucket');
    release();
    release = changeWith({
      change: () => answer({ kind: 'lock' }),
      check: () => Promise.resolve({ kind: 'unconfirmed', commit: 'c'.repeat(40), details: null }),
    });
    failure?.action.run();
    said.tab = { ...GLOSSARY, login: 'elle-kzn' };
    leaveChanges(TAB.id);
    await landed();
    expect(changeFailures.getState().at.size).toBe(0);
    expect(said.notes.map(([title]) => title)).toEqual(['Lock not confirmed']);
  });
});

describe('in a glossary’s tab', () => {
  it('runs on its rows as its account, and says what failed in the row there', async () => {
    said.tab = GLOSSARY;
    // Whoever a pull request's tab acts as, the glossary's tab acts as its own account.
    said.pull = undefined;
    given(true);
    onScreen({ glossary: true });
    expect(lockReady(BUCKET)).toBe(true);
    expect(suggestionReady(ROW)).toBe(true);
    answer = () =>
      Promise.resolve({
        kind: 'refused',
        why: 'push',
        details: null,
      } as const satisfies EditOutcome);
    runChange(ROW, 'dismiss');
    expect(sent).toEqual([
      { kind: 'dismiss', suggestion: { from: 64, at: '2026-11-14T09:30:00Z' } },
    ]);
    expect(editRefusal(GLOSSARY, 'bucket')).toBe('Dismissing…');
    await landed();
    expect(changeFailure(TAB.id, 'bucket')).toMatchObject({
      title: 'Couldn’t dismiss the suggestion',
      reason: 'tess-okafor doesn’t have push access to rozed-dev/e2e.',
    });
    expect(said.notes).toEqual([]);
  });
});
