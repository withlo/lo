// Edit term in the window: it opens on a term as the store holds it, or its draft; the notes that
// dim Save, and why it's dimmed without one; one paragraph; the draft kept as it closes and
// discarded; and what saving came to: closed, the conflict with theirs for "Save mine", a failure
// with why, and an answer lost, which "Check again" settles. And why it can't open.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GlossaryTab, PullState } from '../../tab/contract.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab, PullView } from '../../tab/window/shared.ts';
import { readDraft, readTerms } from '../background/index.ts';
import type { EditOutcome, StoreState, TermEdit, TermNow } from '../contract.ts';
import {
  changeAliases,
  changeDefinition,
  checkEdit,
  closeEdit,
  discardDraft,
  editNotes,
  editRefusal,
  editStore,
  editWith,
  forgetDrafts,
  openEdit,
  saveEdit,
  saveLabel,
  saveOff,
  termDraftsIn,
  type EditNote,
  type EditOpen,
} from './edit.ts';
import { storeStates, terms } from './terms.ts';

const TAB: PullTab = { id: 't1', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 80 };
const REPO = { owner: 'rozed-dev', name: 'e2e' };

/** A term of `terms.json`, as an agent defined it. */
function agents(name: string, definition: string, aliases: string[] = []) {
  return {
    term: name,
    definition,
    ...(aliases.length > 0 ? { aliases } : {}),
    written: 'agent',
    by: { login: 'elle-kzn' },
    from: '#80',
    at: '2026-11-11T09:30:00Z',
  };
}

/** `terms.json` of `bucket` and `tenant`, as agents defined them. */
function storeBytes(): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      format: 1,
      terms: {
        bucket: agents('bucket', 'The tokens a tenant has.', ['buckets']),
        tenant: agents('tenant', 'Who pays.'),
      },
      waiting: {
        '#80': {
          lease: {
            term: 'lease',
            definition: 'How long a bucket is held.',
            aliases: ['leases'],
            written: 'human',
            by: { login: 'elle-kzn' },
            at: '2026-11-12T09:30:00Z',
          },
        },
      },
    }),
  );
}

/** Tab {@link TAB}'s repository's definitions, as read, and what main says of them. */
function given(state: Partial<StoreState> = {}): void {
  const read = readTerms(storeBytes());
  if (!read.ok) throw new Error(read.problem.message);
  terms.set(TAB.id, {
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
  storeStates.set(TAB.id, {
    id: TAB.id,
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

/** The tab's pull request as the window has it: only who it acts as is read. */
const said = vi.hoisted(() => ({ pull: undefined as unknown }));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  pullOf: () => said.pull,
}));

/** The tab acting as `login`, or as nobody. */
function acting(login: string | undefined, state: PullState = 'open', reading = false): void {
  const view: Pick<PullView, 'id' | 'acting' | 'connection' | 'reading'> = {
    id: TAB.id,
    acting: login === undefined ? { kind: 'anonymous' } : { kind: 'account', login },
    connection: { kind: 'live' },
    ...(reading ? { reading } : {}),
  };
  said.pull = { ...view, header: { state } };
}

/** What main is asked, and answers each edit and check with. */
let sent: TermEdit[];
let answers: EditOutcome[];
let checked: string[];

function open(): EditOpen {
  const now = editStore.getState().open;
  if (!now) throw new Error('Edit term isn’t open.');
  return now;
}

/** How many drafts of {@link REPO}'s terms `ravi-k` has, whatever case each is named in. */
function draftsOfRavi(): number {
  return termDraftsIn({ owner: 'Rozed-Dev', name: 'e2e' }, 'Ravi-K');
}

/** Lets the background process's reads of the draft land. */
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round++) await Promise.resolve();
}

/** Waits until saving has been sent: once the edit as written has been read. */
async function sending(): Promise<void> {
  for (let round = 0; round < 50 && open().step.kind !== 'working'; round++) {
    await Promise.resolve();
  }
  expect(open().step).toEqual({ kind: 'working' });
}

/** Bucket as elle-kzn changed it meanwhile, with no other forms. */
const THEIRS: TermNow = {
  term: 'bucket',
  definition: 'Theirs, with `code`.',
  aliases: [],
  written: 'human',
  by: { login: 'elle-kzn' },
  from: 'lo',
  at: '2026-11-28T11:58:00Z',
};

let undo: () => void;

beforeEach(() => {
  sent = [];
  answers = [];
  checked = [];
  forgetDrafts();
  acting('ravi-k');
  given();
  undo = editWith({
    edit: async ({ edit }) => {
      sent.push(edit);
      return answers.shift() ?? { kind: 'saved' };
    },
    check: async ({ commit }) => {
      checked.push(commit);
      return answers.shift() ?? { kind: 'saved' };
    },
    draft: async (input) => readDraft(input),
  });
});

afterEach(() => {
  undo();
  forgetDrafts();
  vi.restoreAllMocks();
});

/** The notes now, each with what it's about. */
function notes(): EditNote[] {
  const known = terms.get(TAB.id);
  return editNotes(open(), known.kind === 'read' ? known.terms.names : undefined);
}

/** A note about the definition, or about its other forms. */
const ofDefinition = (text: string): EditNote => ({ about: 'definition', text });
const ofAliases = (text: string): EditNote => ({ about: 'aliases', text });

describe('Edit term', () => {
  it('opens on the term as the store holds it, by any name, and dims Save until it changes', async () => {
    expect(openEdit(TAB.id, 'buckets')).toBe(true);
    await settle();
    expect(open()).toMatchObject({
      key: 'bucket',
      term: 'bucket',
      base: { definition: 'The tokens a tenant has.', aliases: ['buckets'] },
      definition: 'The tokens a tenant has.',
      aliases: 'buckets',
      draftAt: undefined,
      step: { kind: 'ask' },
    });
    expect(saveOff(open(), notes())).toBe('Nothing changed');
    expect(saveLabel(open())).toBe('Save');
    changeDefinition('What a tenant spends from.');
    await settle();
    expect(saveOff(open(), notes())).toBeUndefined();
    changeDefinition('   ');
    expect(saveOff(open(), notes())).toBe('Write a definition first');
    expect(openEdit(TAB.id, 'quota')).toBe(false);
  });

  it('keeps the definition one paragraph: a pasted line break is a space', () => {
    openEdit(TAB.id, 'bucket');
    changeDefinition('What a tenant\nspends\r\nfrom.');
    expect(open().definition).toBe('What a tenant spends from.');
  });

  it('counts a definition’s length against the store’s limit in bytes too, and its other forms against theirs', async () => {
    openEdit(TAB.id, 'bucket');
    // 300 characters of 8 bytes each: 2,400 bytes, past the 2,048 a definition may be.
    changeDefinition('👍🏽'.repeat(300));
    await settle();
    expect(notes()).toEqual([ofDefinition('Too long by 44 characters')]);
    expect(saveOff(open(), notes())).toBe('Too long by 44 characters');
    changeDefinition('👍🏽'.repeat(256));
    changeAliases(Array.from({ length: 21 }, (_, index) => `pail ${index}`).join(', '));
    await settle();
    expect(notes()).toEqual([ofAliases('At most 20 other forms')]);
  });

  it('notes what can’t be saved, each dimming Save, the first its reason', async () => {
    openEdit(TAB.id, 'bucket');
    changeDefinition('x'.repeat(401));
    await settle();
    expect(notes()).toEqual([ofDefinition('Too long by 1 character')]);
    expect(saveOff(open(), notes())).toBe('Too long by 1 character');
    changeDefinition('Spent **fast**.');
    await settle();
    expect(notes()).toEqual([ofDefinition('Bold text can’t be in a definition')]);
    changeDefinition('See [it](https://example.com).');
    await settle();
    expect(notes()).toEqual([ofDefinition('Links go into the code or to a term')]);
    changeDefinition('Spent by a [tenant](term:tenant), in a [bukket](term:bukket).');
    changeAliases('pail, Tenant');
    await settle();
    expect(notes()).toEqual([
      ofDefinition('No term matches “bukket”'),
      ofAliases('“Tenant” is another term'),
    ]);
  });

  it('keeps an edit not saved as the term’s draft, which “Discard draft” takes back', async () => {
    openEdit(TAB.id, 'bucket', 1_000);
    changeDefinition('Mine.');
    closeEdit(2_000);
    expect(openEdit(TAB.id, 'bucket', 3_000)).toBe(true);
    expect(open()).toMatchObject({ definition: 'Mine.', draftAt: 2_000 });
    discardDraft();
    expect(open()).toMatchObject({ definition: 'The tokens a tenant has.', draftAt: undefined });
    closeEdit(4_000);
    openEdit(TAB.id, 'bucket', 5_000);
    expect(open().draftAt).toBeUndefined();
  });

  it('counts an account’s drafts of the repository’s terms, the one open as it would be left', () => {
    openEdit(TAB.id, 'bucket', 1_000);
    expect(draftsOfRavi()).toBe(0);
    changeDefinition('Mine.');
    expect(draftsOfRavi()).toBe(1);
    closeEdit(2_000);
    openEdit(TAB.id, 'tenant', 3_000);
    changeDefinition('Who pays for it.');
    closeEdit(4_000);
    expect(draftsOfRavi()).toBe(2);
    expect(termDraftsIn(REPO, 'elle-kzn')).toBe(0);
    expect(termDraftsIn({ ...REPO, name: 'e2e2' }, 'ravi-k')).toBe(0);
    // Taken back as the dialog has it, and left.
    openEdit(TAB.id, 'bucket', 5_000);
    changeDefinition('The tokens a tenant has.');
    expect(draftsOfRavi()).toBe(1);
  });

  it('saves as written, from the term as it opened, and closes', async () => {
    openEdit(TAB.id, 'bucket');
    changeDefinition('  What a tenant spends from.  ');
    changeAliases('buckets, , token bucket');
    await saveEdit();
    expect(sent).toEqual([
      {
        key: 'bucket',
        term: 'bucket',
        base: { definition: 'The tokens a tenant has.', aliases: ['buckets'] },
        definition: 'What a tenant spends from.',
        aliases: ['buckets', 'token bucket'],
      },
    ]);
    expect(editStore.getState().open).toBeUndefined();
    // Saved, the draft goes.
    openEdit(TAB.id, 'bucket');
    expect(open().draftAt).toBeUndefined();
  });

  it('waits for the edit as written to be read before it saves, and saves none that can’t be read', async () => {
    openEdit(TAB.id, 'bucket');
    await settle();
    // Saved before what's typed is read: the notes are of what was read before.
    changeDefinition('In a [bukket](term:bukket).');
    await saveEdit();
    expect(sent).toEqual([]);
    expect(notes()).toEqual([ofDefinition('No term matches “bukket”')]);

    vi.spyOn(console, 'error').mockImplementation(() => {});
    undo();
    undo = editWith({
      edit: async ({ edit }) => {
        sent.push(edit);
        return { kind: 'saved' };
      },
      check: async () => ({ kind: 'saved' }),
      draft: () => Promise.reject(new Error('refused')),
    });
    changeDefinition('Mine.');
    await saveEdit();
    expect(sent).toEqual([]);
    expect(notes()).toEqual([{ about: 'reading', text: 'The definition can’t be checked' }]);
    expect(saveOff(open(), notes())).toBe('The definition can’t be checked');
  });

  it('reads again on Save an edit whose read failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let failing = true;
    undo();
    undo = editWith({
      edit: async ({ edit }) => {
        sent.push(edit);
        return { kind: 'saved' };
      },
      check: async () => ({ kind: 'saved' }),
      draft: async (input) => {
        if (failing) throw new Error('refused');
        return readDraft(input);
      },
    });
    openEdit(TAB.id, 'bucket');
    changeDefinition('Mine.');
    await settle();
    expect(saveOff(open(), notes())).toBe('The definition can’t be checked');
    failing = false;
    await saveEdit();
    expect(sent.map(({ definition }) => definition)).toEqual(['Mine.']);
  });

  it('takes a read only into the opening it was asked for: never into another term’s with the same text', async () => {
    const reads: { term: string; land: () => void }[] = [];
    undo();
    undo = editWith({
      edit: async ({ edit }) => {
        sent.push(edit);
        return { kind: 'saved' };
      },
      check: async () => ({ kind: 'saved' }),
      draft: (input) =>
        new Promise((resolve) => {
          reads.push({ term: input.term, land: () => resolve(readDraft(input)) });
        }),
    });
    /** Lets the reads for `term` land. */
    const land = async (term: string) => {
      for (const read of reads.filter((each) => each.term === term)) read.land();
      await settle();
    };
    // Bucket's other form "bucket" names bucket itself, which tenant's names another term.
    openEdit(TAB.id, 'bucket');
    changeAliases('bucket');
    closeEdit();
    openEdit(TAB.id, 'tenant');
    changeDefinition('The tokens a tenant has.');
    changeAliases('bucket');
    await land('bucket');
    const saving = saveEdit();
    await land('tenant');
    await saving;
    await land('tenant');
    expect(sent).toEqual([]);
    expect(notes()).toEqual([ofAliases('“bucket” is another term')]);
  });

  it('saves nothing where the dialog closed and opened again, on another term’s draft, while Save waited for the read', async () => {
    const reads: (() => void)[] = [];
    undo();
    undo = editWith({
      edit: async ({ edit }) => {
        sent.push(edit);
        return { kind: 'saved' };
      },
      check: async () => ({ kind: 'saved' }),
      draft: (input) =>
        new Promise((resolve) => {
          reads.push(() => resolve(readDraft(input)));
        }),
    });
    openEdit(TAB.id, 'tenant');
    changeDefinition('Whoever pays.');
    closeEdit();
    openEdit(TAB.id, 'bucket');
    changeDefinition('Mine.');
    const saving = saveEdit();
    closeEdit();
    openEdit(TAB.id, 'tenant');
    // The draft's read lands first, then the one Save waits for.
    reads.pop()?.();
    await settle();
    for (const read of reads.splice(0)) read();
    await saving;
    await settle();
    expect(sent).toEqual([]);
    expect(open()).toMatchObject({
      key: 'tenant',
      definition: 'Whoever pays.',
      step: { kind: 'ask' },
    });
  });

  it('comes back over the field with theirs, changed since, and “Save mine” saves over theirs', async () => {
    const theirs = THEIRS;
    answers.push({ kind: 'changed', term: theirs });
    openEdit(TAB.id, 'bucket');
    changeDefinition('Mine.');
    await saveEdit();
    await settle();
    expect(open()).toMatchObject({
      step: { kind: 'ask' },
      base: { definition: 'Theirs, with `code`.', aliases: [] },
      conflict: { term: theirs, read: { ok: true } },
      definition: 'Mine.',
    });
    expect(saveLabel(open())).toBe('Save mine');
    await saveEdit();
    expect(sent.at(-1)?.base).toEqual({ definition: 'Theirs, with `code`.', aliases: [] });
    expect(editStore.getState().open).toBeUndefined();
  });

  it('keeps a conflict with the draft Cancel keeps: opened again, it’s over the field, with “Save mine”', async () => {
    answers.push({ kind: 'changed', term: THEIRS });
    openEdit(TAB.id, 'bucket');
    changeDefinition('Mine.');
    await saveEdit();
    closeEdit();
    openEdit(TAB.id, 'bucket');
    expect(open()).toMatchObject({
      definition: 'Mine.',
      base: { definition: 'Theirs, with `code`.', aliases: [] },
      conflict: { term: THEIRS },
    });
    expect(saveLabel(open())).toBe('Save mine');
  });

  it('adds back a term deleted since', async () => {
    answers.push({ kind: 'changed', term: null });
    openEdit(TAB.id, 'bucket');
    changeDefinition('Mine.');
    await saveEdit();
    expect(open()).toMatchObject({ base: null, conflict: { term: null } });
    expect(saveOff(open(), notes())).toBeUndefined();
    await saveEdit();
    expect(sent.at(-1)?.base).toBeNull();
  });

  it('says why it failed, as the account and the repository have it', async () => {
    const reasons: [EditOutcome, string][] = [
      [
        { kind: 'refused', why: 'push', details: null },
        'ravi-k doesn’t have push access to rozed-dev/e2e.',
      ],
      [{ kind: 'refused', why: 'rule', details: 'x' }, 'A rule in rozed-dev/e2e blocks it.'],
      [{ kind: 'refused', why: 'changing', details: null }, 'The glossary kept changing.'],
      [{ kind: 'failed', cause: { kind: 'offline' }, details: null }, 'Offline.'],
      [{ kind: 'unreadable', why: { kind: 'tooLarge' } }, 'It’s larger than 2 MB.'],
    ];
    for (const [outcome, reason] of reasons) {
      answers.push(outcome);
      openEdit(TAB.id, 'bucket');
      changeDefinition('Mine.');
      await saveEdit();
      expect(open().step).toMatchObject({ kind: 'failed', reason });
      closeEdit();
    }
  });

  it('settles an answer lost with “Check again”, which only looks', async () => {
    const commit = 'c'.repeat(40);
    answers.push({ kind: 'unconfirmed', commit, details: 'fetch failed' });
    openEdit(TAB.id, 'bucket');
    changeDefinition('Mine.');
    await saveEdit();
    expect(open().step).toEqual({
      kind: 'unconfirmed',
      commit,
      details: 'fetch failed',
      checking: false,
    });
    answers.push({ kind: 'failed', cause: { kind: 'timeout' }, details: null });
    await checkEdit();
    expect(checked).toEqual([commit]);
    expect(sent).toHaveLength(1);
    expect(open().step).toMatchObject({ kind: 'failed', reason: 'GitHub didn’t respond.' });
  });

  it('holds the fields while it isn’t known whether it saved, and a check that lands after it closed and opened again leaves it be', async () => {
    const commit = 'c'.repeat(40);
    answers.push({ kind: 'unconfirmed', commit, details: 'fetch failed' });
    openEdit(TAB.id, 'bucket', 1_000);
    changeDefinition('Mine.');
    closeEdit(2_000);
    openEdit(TAB.id, 'bucket', 3_000);
    await saveEdit();
    expect(open().step).toMatchObject({ kind: 'unconfirmed' });
    changeDefinition('Mine, and more.');
    changeAliases('pail');
    discardDraft();
    expect(open()).toMatchObject({ definition: 'Mine.', aliases: 'buckets', draftAt: 2_000 });

    // Check again, and the dialog closed and opened again while it looks.
    const looked = Promise.withResolvers<EditOutcome>();
    undo();
    undo = editWith({
      edit: async () => ({ kind: 'saved' }),
      check: () => looked.promise,
      draft: async (input) => readDraft(input),
    });
    const checking = checkEdit();
    closeEdit();
    openEdit(TAB.id, 'bucket');
    changeDefinition('Mine, typed after.');
    looked.resolve({ kind: 'saved' });
    await checking;
    expect(open()).toMatchObject({ definition: 'Mine, typed after.', step: { kind: 'ask' } });
  });

  it('stays open while it saves', async () => {
    const answer = Promise.withResolvers<EditOutcome>();
    undo();
    undo = editWith({
      edit: () => answer.promise,
      check: async () => ({ kind: 'saved' }),
      draft: async (input) => readDraft(input),
    });
    openEdit(TAB.id, 'bucket', 1_000);
    changeDefinition('Mine.');
    closeEdit(2_000);
    // A draft saved as it was reopened keeps "Discard draft" from the fields while it saves.
    openEdit(TAB.id, 'bucket', 3_000);
    const saving = saveEdit();
    await sending();
    closeEdit();
    discardDraft();
    expect(open()).toMatchObject({ step: { kind: 'working' }, definition: 'Mine.' });
    expect(editRefusal(TAB, 'bucket')).toBe('Saving…');
    answer.resolve({ kind: 'saved' });
    await saving;
    expect(editStore.getState().open).toBeUndefined();
  });
});

describe('why Edit term can’t open', () => {
  it('says so in the refusals’ words', () => {
    expect(editRefusal(TAB, 'bucket')).toBe(true);
    expect(editRefusal(TAB, 'quota')).toBe('Not in the glossary');
    expect(editRefusal(TAB, 'leases')).toBe('Joins the glossary when #80 merges');
    acting('rozed-bot', 'merged');
    expect(editRefusal(TAB, 'leases')).toBe('Not in the glossary');
    given({ push: false });
    expect(editRefusal(TAB, 'bucket')).toBe('Needs push access to rozed-dev/e2e');
    acting(undefined);
    expect(editRefusal(TAB, 'bucket')).toBe('Sign in to edit terms');
    acting('ravi-k', 'open', true);
    expect(editRefusal(TAB, 'bucket')).toBe('Reading as ravi-k…');
    acting('ravi-k');
    terms.set(TAB.id, { kind: 'reading' });
    expect(editRefusal(TAB, 'bucket')).toBe('Reading glossary…');
    terms.set(TAB.id, { kind: 'none', repository: REPO, problem: null });
    expect(editRefusal(TAB, 'bucket')).toBe('This repo has no glossary');
  });

  it('in a glossary’s tab, acts as its account, which a term only an overview defines can’t join, nor a copy a failed read kept', () => {
    const glossary: GlossaryTab = {
      id: TAB.id,
      kind: 'glossary',
      owner: 'rozed-dev',
      repo: 'e2e',
      login: 'tess-okafor',
    };
    // Whoever a pull request's tab acts as, the glossary's tab acts as its own account.
    acting(undefined);
    expect(editRefusal(glossary, 'buckets')).toBe(true);
    expect(editRefusal(glossary, 'quota')).toBe('Not in the glossary');
    const known = terms.get(TAB.id);
    if (known.kind !== 'read') throw new Error('The definitions aren’t read.');
    // As kept, until they're read as that account.
    terms.set(TAB.id, { ...known, readable: null });
    expect(editRefusal(glossary, 'bucket')).toBe('Reading as tess-okafor…');
    terms.set(TAB.id, {
      ...known,
      problem: { kind: 'offline', cause: { kind: 'offline' }, message: 'down', retryAt: 5 },
    });
    expect(editRefusal(glossary, 'bucket')).toBe('Offline');
    // Refused, none are there to change.
    terms.set(TAB.id, {
      ...known,
      problem: { kind: 'failed', message: 'Not Found', retryAt: 5 },
      readable: false,
    });
    expect(editRefusal(glossary, 'bucket')).toBe('The glossary can’t be read');
    terms.set(TAB.id, known);
    expect(openEdit(glossary.id, 'bucket', 1_000, glossary.login)).toBe(true);
    expect(open()).toMatchObject({ login: 'tess-okafor', key: 'bucket' });
  });
});
