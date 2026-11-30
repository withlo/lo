// Delete term in the window: it opens on a row of the glossary's tab, as the tab's account, and on
// one of a term that waits, in its pull request's overview, and nowhere else; why it can't; and
// what deleting came to: closed, the term changed since it opened, which comes back for "Delete
// term" to delete as it is now, a failure with why, and an answer lost, which "Check again"
// settles, sending nothing.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GlossaryTab } from '../../tab/contract.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import { readTerms } from '../background/index.ts';
import type { EditOutcome, StoreState, TermNow } from '../contract.ts';
import { definitionsOf } from './definitions.ts';
import {
  checkDelete,
  closeDelete,
  confirmDelete,
  deleteListed,
  deleteReady,
  deleteStore,
  deleteWith,
  forgetDelete,
  leaveDelete,
  openDelete,
  type DeleteCalls,
  type DeleteOpen,
} from './remove.ts';
import { JOINED_UNKNOWN } from './says.ts';
import { storeStates, terms } from './terms.ts';

const TAB: GlossaryTab = {
  id: 'g1',
  kind: 'glossary',
  owner: 'rozed-dev',
  repo: 'e2e',
  login: 'tess-okafor',
};
const REPO = { owner: 'rozed-dev', name: 'e2e' };
const PULL: PullTab = { id: 'p1', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 80 };

/** The tab on screen, as the window has it, whom {@link PULL} acts as, and whether it merged. */
const said = vi.hoisted(
  (): { tab: { id: string } | undefined; login: string; state: 'open' | 'merged' } => ({
    tab: undefined,
    login: 'ravi-k',
    state: 'open',
  }),
);
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => said.tab,
  pullOf: () => ({
    acting: { kind: 'account', login: said.login },
    header: { state: said.state },
    connection: { kind: 'live' },
  }),
}));
/** What the overview on screen shows: the definitions' own alone. */
vi.mock('./hooks.ts', () => ({
  definitionsNow: (tab: PullTab) =>
    definitionsOf([], [], terms.get(tab.id), { kind: 'pull', number: 80, state: said.state }),
}));

/** A term that waits, as `terms.json` holds it. */
function held(term: string, definition: string, aliases: string[] = []) {
  return {
    term,
    definition,
    ...(aliases.length > 0 ? { aliases } : {}),
    written: 'human',
    by: { login: 'elle-kzn' },
    at: '2026-11-12T09:30:00Z',
  };
}

/**
 * The definitions of the tab on screen, bucket's among them, with `waiting` for #80, read, and what
 * main says of them.
 */
function given(
  state: Partial<StoreState> = {},
  { waiting }: { waiting: Record<string, ReturnType<typeof held>> } = {
    waiting: { lease: held('lease', 'How long a bucket is held.', ['leases']) },
  },
): void {
  const id = said.tab?.id ?? '';
  const read = readTerms(
    new TextEncoder().encode(
      JSON.stringify({
        format: 1,
        terms: {
          bucket: {
            term: 'bucket',
            definition: 'The tokens a tenant has.',
            aliases: ['buckets'],
            written: 'agent',
            by: { login: 'elle-kzn' },
            from: '#80',
            at: '2026-11-11T09:30:00Z',
          },
        },
        waiting: { '#80': waiting },
      }),
    ),
  );
  if (!read.ok) throw new Error(read.problem.message);
  terms.set(id, {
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
  storeStates.set(id, {
    id,
    repository: REPO,
    found: { kind: 'file', commit: 'a'.repeat(40), id: 'b'.repeat(40), size: 10 },
    saved: false,
    checkedAt: 1,
    problem: null,
    readable: true,
    push: true,
    ...state,
  });
}

/** Bucket's row, as its keys and menu name it. */
const ROW = { kind: 'term', term: 'buckets', row: true } as const;

/** What main is asked, and answers each delete and check with. */
let asked: Parameters<DeleteCalls['remove']>[0][];
let checked: string[];
let answers: EditOutcome[];
let undo: () => void;

function open(): DeleteOpen {
  const now = deleteStore.getState().open;
  if (!now) throw new Error('Delete term isn’t open.');
  return now;
}

beforeEach(() => {
  said.tab = TAB;
  said.login = 'ravi-k';
  said.state = 'open';
  asked = [];
  checked = [];
  answers = [];
  forgetDelete();
  given();
  undo = deleteWith({
    remove: async (input) => {
      asked.push(input);
      return answers.shift() ?? { kind: 'saved' };
    },
    check: async ({ commit }) => {
      checked.push(commit);
      return answers.shift() ?? { kind: 'saved' };
    },
    draft: async ({ definition }) => ({
      plain: true,
      definition: { ok: true, blocks: [], terms: [definition] },
      aliases: [],
    }),
  });
});

afterEach(() => {
  undo();
  forgetDelete();
});

describe('Delete term', () => {
  it('opens on a row of the glossary’s tab, by any name its term goes by, and deletes it as the tab’s account', async () => {
    expect(deleteReady(ROW)).toBe(true);
    openDelete(ROW);
    expect(open()).toMatchObject({
      tab: 'g1',
      key: 'bucket',
      term: 'bucket',
      login: 'tess-okafor',
      step: { kind: 'ask' },
    });
    const deleting = confirmDelete();
    expect(open().step).toEqual({ kind: 'working' });
    expect(deleteReady(ROW)).toBe('Deleting…');
    closeDelete();
    expect(open().step).toEqual({ kind: 'working' });
    await deleting;
    expect(asked).toEqual([
      {
        id: 'g1',
        as: 'tess-okafor',
        key: 'bucket',
        term: 'bucket',
        base: { definition: 'The tokens a tenant has.', aliases: ['buckets'] },
        waits: null,
      },
    ]);
    expect(deleteStore.getState().open).toBeUndefined();
  });

  it('isn’t offered in an overview for the glossary’s own, nor off a row', () => {
    expect(deleteReady({ kind: 'term', term: 'bucket' })).toBe('');
    said.tab = PULL;
    given();
    expect(deleteReady(ROW)).toBe('');
    expect(deleteListed(ROW)).toBe(false);
    openDelete(ROW);
    expect(deleteStore.getState().open).toBeUndefined();
  });

  it('opens on the row, in its pull request’s overview, of a term that waits, and deletes that', async () => {
    said.tab = PULL;
    given();
    const row = { kind: 'term', term: 'leases', row: true } as const;
    expect(deleteListed(row)).toBe(true);
    expect(deleteReady(row)).toBe(true);
    expect(deleteListed({ kind: 'term', term: 'leases' })).toBe(false);
    openDelete(row);
    expect(open()).toMatchObject({ key: 'lease', waits: 80, suggests: false, login: 'ravi-k' });
    answers.push({ kind: 'refused', why: 'merged', details: null });
    await confirmDelete();
    expect(open().step).toMatchObject({ kind: 'failed', reason: '#80 has merged.' });
    await confirmDelete();
    const base = { definition: 'How long a bucket is held.', aliases: ['leases'] };
    const lease = { id: 'p1', as: 'ravi-k', key: 'lease', term: 'lease', base, waits: 80 };
    expect(asked).toEqual([lease, lease]);
    // One the glossary has by now would only be suggested.
    const pail = { kind: 'term', term: 'bucket', row: true } as const;
    given({}, { waiting: { bucket: held('bucket', 'Another.') } });
    openDelete(pail);
    expect(open()).toMatchObject({ key: 'bucket', waits: 80, suggests: true });
    given({ push: false });
    expect(deleteReady(row)).toBe('Needs push access to rozed-dev/e2e');
  });

  it('isn’t offered once its pull request merged: why, until it’s known whether it joined, and then nothing', () => {
    said.tab = PULL;
    said.state = 'merged';
    given();
    const row = { kind: 'term', term: 'leases', row: true } as const;
    for (const why of [JOINED_UNKNOWN, '']) {
      expect(deleteListed(row)).toBe(false);
      expect(deleteReady(row)).toBe(why);
      openDelete(row);
      expect(deleteStore.getState().open).toBeUndefined();
      const known = terms.get(PULL.id);
      if (known.kind === 'read') terms.set(PULL.id, { ...known, merged: 80 });
    }
  });

  it('says why it can’t, in the refusals’ words', () => {
    expect(deleteReady({ ...ROW, term: 'quota' })).toBe('');
    given({ push: false });
    expect(deleteReady(ROW)).toBe('Needs push access to rozed-dev/e2e');
    terms.set(TAB.id, { kind: 'reading' });
    expect(deleteReady(ROW)).toBe('Reading glossary…');
  });

  it('comes back as the term is now where it changed since it opened, and then deletes that', async () => {
    const theirs: TermNow = {
      term: 'bucket',
      definition: 'What a tenant spends from.',
      aliases: [],
      written: 'human',
      by: { login: 'elle-kzn' },
      from: 'lo',
      at: '2026-11-28T09:30:00Z',
    };
    answers.push({ kind: 'changed', term: theirs });
    openDelete(ROW);
    await confirmDelete();
    await vi.waitFor(() => expect(open().conflict?.read).toBeDefined());
    expect(open()).toMatchObject({
      step: { kind: 'ask' },
      base: { definition: 'What a tenant spends from.', aliases: [] },
      conflict: { term: theirs, read: { ok: true, terms: ['What a tenant spends from.'] } },
    });
    await confirmDelete();
    expect(asked.map(({ base }) => base.definition)).toEqual([
      'The tokens a tenant has.',
      'What a tenant spends from.',
    ]);
    expect(deleteStore.getState().open).toBeUndefined();
  });

  it('closes as its tab’s repo is switched to another account, and for no other, nor while it’s deleting', async () => {
    openDelete(ROW);
    leaveDelete('g2');
    expect(open().key).toBe('bucket');
    leaveDelete('g1');
    expect(deleteStore.getState().open).toBeUndefined();
    openDelete(ROW);
    const deleting = confirmDelete();
    leaveDelete('g1');
    expect(open().step).toEqual({ kind: 'working' });
    await deleting;
  });

  it('names the account it was drawn with, in an overview too, whoever its tab acts as by now', async () => {
    said.tab = PULL;
    given();
    openDelete({ kind: 'term', term: 'leases', row: true });
    said.login = 'elle-kzn';
    await confirmDelete();
    expect(asked).toMatchObject([{ as: 'ravi-k', key: 'lease', waits: 80 }]);
  });

  it('says why it failed, and stays open to try again', async () => {
    answers.push({ kind: 'refused', why: 'push', details: 'Resource not accessible' });
    openDelete(ROW);
    await confirmDelete();
    expect(open().step).toEqual({
      kind: 'failed',
      reason: 'tess-okafor doesn’t have push access to rozed-dev/e2e.',
      details: 'Resource not accessible',
    });
    await confirmDelete();
    expect(deleteStore.getState().open).toBeUndefined();
  });

  it('checks a delete whose answer was lost, sending nothing again', async () => {
    answers.push({ kind: 'unconfirmed', commit: 'c'.repeat(40), details: null });
    openDelete(ROW);
    await confirmDelete();
    expect(open().step).toMatchObject({ kind: 'unconfirmed', commit: 'c'.repeat(40) });
    await checkDelete();
    expect(checked).toEqual(['c'.repeat(40)]);
    expect(asked).toHaveLength(1);
    expect(deleteStore.getState().open).toBeUndefined();
  });
});
