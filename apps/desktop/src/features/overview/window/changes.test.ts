// @vitest-environment jsdom
// Accept suggestion and Dismiss suggestion in the window: what each sends, with what the reader saw
// it change, at work until the definitions show it, every change to the term refused meanwhile with
// its verb; a suggestion's own, of two from one pull request too, or the oldest; and what failed,
// in the term's row where it's on screen, else in a toast, with "Check again" where GitHub's answer
// was lost, until it no longer applies; Accept over a definition edited since, a conflict. In a
// glossary's tab, as on an overview's row.

import { IGNORED_ATTRIBUTE } from '@lo/ui/overview';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { IpcError } from '../../../ipc/contract.ts';
import type * as Notices from '../../../window/commands/notices.tsx';
import type { GlossaryTab } from '../../tab/contract.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab, PullView } from '../../tab/window/shared.ts';
import { readTerms } from '../background/index.ts';
import type { EditOutcome, TermChange, TermNow } from '../contract.ts';
import {
  changeFailure,
  changeFailures,
  changeWith,
  DEFINITION_EDITED,
  leaveChanges,
  runChange,
  SUGGESTION_GONE,
  suggestionReady,
  TERM_DELETED,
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
  notes: [] as unknown[][],
  /** What each toast's action runs, in the order they showed. */
  actions: [] as (() => void)[],
}));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  pullOf: () => said.pull,
  activeTab: () => said.tab,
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
 * Bucket, defined `definition`, with `suggestions`, newest first, in the definitions of tab `tab`:
 * from #70 and #64 unless it says.
 */
function given(
  suggestions: readonly ReturnType<typeof offered>[] = OFFERED,
  definition = OURS,
  tab = TAB.id,
): void {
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
            ...(suggestions.length > 0 ? { suggestions } : {}),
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
      waiting: new Map(read.waiting),
    },
    saved: false,
    checkedAt: 1,
    problem: null,
    readable: true,
  });
}

/** Bucket's suggestions, newest first, and how a change names each. */
const OFFERED = [offered(70, '2026-11-20T09:30:00Z'), offered(64, '2026-11-14T09:30:00Z')];
const NEWER = { from: 70, at: '2026-11-20T09:30:00Z' };
const OLDER = { from: 64, at: '2026-11-14T09:30:00Z' };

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
  suggestions: [NEWER, OLDER],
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
  said.pull = {
    id: TAB.id,
    acting: { kind: 'account', login: 'rozed-bot' },
    connection: { kind: 'live' },
  } satisfies Pick<PullView, 'id' | 'acting' | 'connection'>;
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
});

/** Lets what main answered land. */
async function landed(): Promise<void> {
  for (let round = 0; round < 5; round++) await Promise.resolve();
}

const BUCKET = { kind: 'term', term: 'bucket' } as const;
const ROW = { kind: 'term', term: 'bucket', row: true } as const;

describe('a suggestion', () => {
  it('is accepted or dismissed by its own button, or `a` and `x` take the oldest, on a row', async () => {
    given();
    expect(suggestionReady(BUCKET)).toBe('');
    expect(suggestionReady(ROW)).toBe(true);
    runChange(ROW, 'accept');
    await landed();
    given([]);
    expect(suggestionReady(ROW)).toBe('');
    runChange({ ...ROW, suggestion: NEWER }, 'dismiss');
    expect(sent).toEqual([{ kind: 'accept', suggestion: OLDER, base: OURS }]);
    given();
    runChange({ ...ROW, suggestion: NEWER }, 'dismiss');
    expect(sent.at(-1)).toEqual({ kind: 'dismiss', suggestion: NEWER });
    expect(workingOn(TAB.id, 'bucket')).toMatchObject({ kind: 'dismiss', suggestion: NEWER });
    await landed();
    given([]);
    expect(workingOn(TAB.id, 'bucket')).toBeUndefined();
  });

  it('is the one its button names, of two from one pull request', async () => {
    const earlier = { from: 70, at: '2026-11-18T09:30:00Z' };
    given([offered(70, NEWER.at), offered(70, earlier.at)]);
    runChange({ ...ROW, suggestion: earlier }, 'accept');
    expect(sent).toEqual([{ kind: 'accept', suggestion: earlier, base: OURS }]);
    await landed();
    // Until the definitions show it: the other going isn't it.
    given([offered(70, earlier.at)]);
    expect(workingOn(TAB.id, 'bucket')).toMatchObject({ suggestion: earlier });
    given([offered(70, NEWER.at)]);
    expect(workingOn(TAB.id, 'bucket')).toBeUndefined();
  });

  it('is at work until the definitions show it, every change to the term refused meanwhile', async () => {
    given();
    runChange(ROW, 'dismiss');
    expect(workingOn(TAB.id, 'bucket')?.verb).toBe('Dismissing…');
    expect(suggestionReady(ROW)).toBe('Dismissing…');
    expect(editRefusal(TAB, 'bucket')).toBe('Dismissing…');
    await landed();
    // Saved, but not shown yet.
    expect(workingOn(TAB.id, 'bucket')?.verb).toBe('Dismissing…');
    given([offered(70, NEWER.at)]);
    expect(workingOn(TAB.id, 'bucket')).toBeUndefined();
    expect(suggestionReady(ROW)).toBe(true);
  });

  it('is refused without push access, as Edit term is', () => {
    given();
    storeStates.set(TAB.id, { ...storeStates.get(TAB.id)!, push: false });
    expect(suggestionReady(ROW)).toBe('Needs push access to rozed-dev/e2e');
  });

  it('accepted over a definition edited since is a conflict in the row, which accepts over theirs', async () => {
    given();
    onScreen();
    answer = () => Promise.resolve({ kind: 'changed', term: EDITED });
    runChange({ ...ROW, suggestion: NEWER }, 'accept');
    await landed();
    const failure = changeFailure(TAB.id, 'bucket');
    expect(failure).toMatchObject({
      reason: DEFINITION_EDITED,
      conflict: EDITED,
      action: { label: 'Accept suggestion' },
    });
    // The definitions read again show theirs: it still applies.
    given(OFFERED, THEIRS);
    expect(changeFailure(TAB.id, 'bucket')).toBe(failure);
    answer = () => Promise.resolve({ kind: 'saved' });
    failure?.action.run();
    expect(sent.at(-1)).toEqual({
      kind: 'accept',
      suggestion: NEWER,
      base: THEIRS,
    });
    expect(changeFailure(TAB.id, 'bucket')).toBeUndefined();
  });

  it('gone since is said in a toast, with nothing to try again, even with the definition edited too', async () => {
    given();
    onScreen();
    const gone = { ...EDITED, suggestions: [OLDER] };
    answer = () => Promise.resolve({ kind: 'changed', term: gone });
    runChange({ ...ROW, suggestion: NEWER }, 'accept');
    await landed();
    expect(changeFailure(TAB.id, 'bucket')).toBeUndefined();
    expect(said.notes).toEqual([['Couldn’t accept the suggestion', SUGGESTION_GONE]]);
  });

  it('dismissed since is said in a toast too', async () => {
    given();
    onScreen();
    answer = () => Promise.resolve({ kind: 'changed', term: { ...EDITED, definition: OURS } });
    runChange({ ...ROW, suggestion: NEWER }, 'dismiss');
    await landed();
    expect(changeFailure(TAB.id, 'bucket')).toBeUndefined();
    expect(said.notes).toEqual([['Couldn’t dismiss the suggestion', SUGGESTION_GONE]]);
  });
});

describe('a change that failed', () => {
  it('says so in a toast where the row isn’t on screen, with Try again, but not where the term went', async () => {
    given();
    answer = () => Promise.resolve({ kind: 'changed', term: null });
    runChange(ROW, 'dismiss');
    await landed();
    expect(workingOn(TAB.id, 'bucket')).toBeUndefined();
    answer = () =>
      Promise.resolve({ kind: 'failed', cause: { kind: 'offline' }, details: 'fetch failed' });
    runChange(ROW, 'dismiss');
    await landed();
    expect(said.notes).toEqual([
      ['Couldn’t dismiss the suggestion', TERM_DELETED],
      [
        'Couldn’t dismiss the suggestion',
        expect.any(String),
        { details: 'fetch failed', action: { label: 'Try again', onClick: expect.any(Function) } },
      ],
    ]);
  });

  it('says so in the row where it’s on screen, and a lost answer is checked, sending nothing', async () => {
    given();
    onScreen();
    answer = () => Promise.resolve({ kind: 'unconfirmed', commit: 'c'.repeat(40), details: null });
    runChange(ROW, 'dismiss');
    await landed();
    const failure = changeFailure(TAB.id, 'bucket');
    expect(failure).toMatchObject({
      title: 'Dismiss not confirmed',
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

  it('goes from the row once it no longer applies: the suggestion dismissed meanwhile', async () => {
    given();
    onScreen();
    answer = () =>
      Promise.resolve({
        kind: 'refused',
        why: 'push',
        details: null,
      } as const satisfies EditOutcome);
    runChange(ROW, 'dismiss');
    await landed();
    expect(changeFailure(TAB.id, 'bucket')).toBeDefined();
    // Read again as it was, it still applies.
    given();
    expect(changeFailure(TAB.id, 'bucket')).toBeDefined();
    given([]);
    expect(changeFailure(TAB.id, 'bucket')).toBeUndefined();
  });

  it('says so in a toast where the term’s row is in the Ignored group, which draws no failure', async () => {
    given();
    onScreen({ ignored: true });
    answer = () =>
      Promise.resolve({
        kind: 'refused',
        why: 'push',
        details: null,
      } as const satisfies EditOutcome);
    runChange(ROW, 'dismiss');
    await landed();
    expect(changeFailure(TAB.id, 'bucket')).toBeUndefined();
    expect(said.notes).toEqual([
      [
        'Couldn’t dismiss the suggestion',
        'rozed-bot doesn’t have push access to rozed-dev/e2e.',
        expect.objectContaining({ action: expect.objectContaining({ label: 'Try again' }) }),
      ],
    ]);
  });

  it('tries again from a toast in the tab it failed in, whichever is on screen', async () => {
    given();
    answer = () =>
      Promise.resolve({ kind: 'failed', cause: { kind: 'offline' }, details: 'fetch failed' });
    runChange(ROW, 'dismiss');
    await landed();
    const [again = () => {}] = said.actions;
    // Another repo's tab on screen, its definitions with a term of the same key.
    said.tab = OTHER;
    given(OFFERED, OURS, OTHER.id);
    again();
    expect(workingOn(TAB.id, 'bucket')).toMatchObject({ suggestion: OLDER });
    expect(workingOn(OTHER.id, 'bucket')).toBeUndefined();
    await landed();
  });

  it('checks again only while nothing else is at work on the term', async () => {
    given();
    onScreen();
    answer = () => Promise.resolve({ kind: 'unconfirmed', commit: 'c'.repeat(40), details: null });
    runChange(ROW, 'dismiss');
    await landed();
    const failure = changeFailure(TAB.id, 'bucket');
    answer = () => new Promise(() => {});
    runChange(ROW, 'dismiss');
    expect(workingOn(TAB.id, 'bucket')?.verb).toBe('Dismissing…');
    failure?.action.run();
    await landed();
    expect(checked).toEqual([]);
  });
});

describe('as its repository is switched to another account', () => {
  it('goes from the tab’s rows, in that tab alone', async () => {
    given();
    onScreen();
    answer = () => Promise.resolve({ kind: 'refused', why: 'push', details: null });
    runChange(ROW, 'dismiss');
    await landed();
    leaveChanges(OTHER.id);
    expect(changeFailure(TAB.id, 'bucket')).toBeDefined();
    leaveChanges(TAB.id);
    expect(changeFailure(TAB.id, 'bucket')).toBeUndefined();
  });

  it('sends as the account the tab drew, or not at all', async () => {
    given();
    onScreen();
    const asked: string[] = [];
    release();
    release = changeWith({
      change: ({ as }) => {
        asked.push(as);
        return Promise.reject(new IpcError('account', 'The tab acts as another account now.'));
      },
      check: () => Promise.resolve({ kind: 'saved' }),
    });
    runChange(ROW, 'dismiss');
    // Switched as the change is on its way: it names the account it was drawn as.
    said.pull = {
      id: TAB.id,
      acting: { kind: 'account', login: 'elle-kzn' },
      connection: { kind: 'live' },
    } satisfies Pick<PullView, 'id' | 'acting' | 'connection'>;
    await landed();
    expect(asked).toEqual(['rozed-bot']);
    // It failed as the account it was asked as, whose rows are no longer on screen.
    expect(changeFailures.getState().at.size).toBe(0);
    expect(said.notes.map(([title]) => title)).toEqual(['Couldn’t dismiss the suggestion']);
  });

  it('says what it checked for the account it had in a toast, never in the rows of the new one', async () => {
    given();
    onScreen();
    said.tab = GLOSSARY;
    answer = () => Promise.resolve({ kind: 'unconfirmed', commit: 'c'.repeat(40), details: null });
    runChange(ROW, 'dismiss');
    await landed();
    const failure = changeFailure(TAB.id, 'bucket');
    release();
    release = changeWith({
      change: ({ change }) => answer(change),
      check: () => Promise.resolve({ kind: 'unconfirmed', commit: 'c'.repeat(40), details: null }),
    });
    failure?.action.run();
    said.tab = { ...GLOSSARY, login: 'elle-kzn' };
    leaveChanges(TAB.id);
    await landed();
    expect(changeFailures.getState().at.size).toBe(0);
    expect(said.notes.map(([title]) => title)).toEqual(['Dismiss not confirmed']);
  });
});

describe('in a glossary’s tab', () => {
  it('runs on its rows as its account, and says what failed in the row there', async () => {
    said.tab = GLOSSARY;
    // Whoever a pull request's tab acts as, the glossary's tab acts as its own account.
    said.pull = undefined;
    given();
    onScreen({ glossary: true });
    expect(suggestionReady(ROW)).toBe(true);
    answer = () =>
      Promise.resolve({
        kind: 'refused',
        why: 'push',
        details: null,
      } as const satisfies EditOutcome);
    runChange(ROW, 'dismiss');
    expect(sent).toEqual([{ kind: 'dismiss', suggestion: OLDER }]);
    expect(editRefusal(GLOSSARY, 'bucket')).toBe('Dismissing…');
    await landed();
    expect(changeFailure(TAB.id, 'bucket')).toMatchObject({
      title: 'Couldn’t dismiss the suggestion',
      reason: 'tess-okafor doesn’t have push access to rozed-dev/e2e.',
    });
    expect(said.notes).toEqual([]);
  });
});
