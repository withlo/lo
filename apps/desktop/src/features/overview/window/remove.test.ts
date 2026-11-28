// Delete term in the window: it opens on a row of the glossary's tab, as the tab's account, and
// nowhere else; why it can't; and what deleting came to: closed, a failure with why, and an answer
// lost, which "Check again" settles, sending nothing.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GlossaryTab } from '../../tab/contract.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import { readTerms } from '../background/index.ts';
import type { EditOutcome, StoreState } from '../contract.ts';
import {
  checkDelete,
  closeDelete,
  confirmDelete,
  deleteReady,
  deleteStore,
  deleteWith,
  forgetDelete,
  openDelete,
  type DeleteOpen,
} from './remove.ts';
import { storeStates, terms } from './terms.ts';

const TAB: GlossaryTab = {
  id: 'g1',
  kind: 'glossary',
  owner: 'rozed-dev',
  repo: 'e2e',
  login: 'tess-okafor',
};
const REPO = { owner: 'rozed-dev', name: 'e2e' };

/** The tab on screen, as the window has it. */
const said = vi.hoisted(() => ({ tab: undefined as unknown }));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => said.tab,
}));

/** The glossary's tab's definitions, bucket's among them, read, and what main says of them. */
function given(state: Partial<StoreState> = {}): void {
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
  storeStates.set(TAB.id, {
    id: TAB.id,
    repository: REPO,
    found: { kind: 'file', commit: 'a'.repeat(40), id: 'b'.repeat(40), size: 10 },
    saved: false,
    checkedAt: 1,
    problem: null,
    push: true,
    ...state,
  });
}

/** Bucket's row, as its keys and menu name it. */
const ROW = { kind: 'term', term: 'buckets', row: true } as const;

/** What main is asked, and answers each delete and check with. */
let asked: { id: string; key: string; term: string }[];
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
    expect(asked).toEqual([{ id: 'g1', key: 'bucket', term: 'bucket' }]);
    expect(deleteStore.getState().open).toBeUndefined();
  });

  it('isn’t offered outside the glossary’s tab, nor off a row', () => {
    expect(deleteReady({ kind: 'term', term: 'bucket' })).toBe('');
    said.tab = { id: 'p1', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 80 };
    expect(deleteReady(ROW)).toBe('');
    openDelete(ROW);
    expect(deleteStore.getState().open).toBeUndefined();
  });

  it('says why it can’t, in the refusals’ words', () => {
    expect(deleteReady({ ...ROW, term: 'quota' })).toBe('Not in the glossary');
    given({ push: false });
    expect(deleteReady(ROW)).toBe('Needs push access to rozed-dev/e2e');
    terms.set(TAB.id, { kind: 'reading' });
    expect(deleteReady(ROW)).toBe('Reading the glossary…');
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
