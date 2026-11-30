// Edit term and Add to glossary in the window: it opens on a term as the store holds it, as it waits
// for the pull request, or as only the overview defines it, or on its draft; the notes that
// dim Save, and why it's dimmed without one; one paragraph; the draft kept as it closes and
// discarded; and what saving came to: closed, the conflict with theirs for "Save mine", a failure
// with why, and an answer lost, which "Check again" settles. And why it can't open.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { IpcError } from '../../../ipc/contract.ts';
import type { GlossaryTab, PullState } from '../../tab/contract.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab, PullView } from '../../tab/window/shared.ts';
import { readDraft, readTerms } from '../background/index.ts';
import type { EditOutcome, StoreState, TermEdit, TermNow } from '../contract.ts';
import { definitionsOf } from './definitions.ts';
import {
  addRefusal,
  adds,
  changeAliases,
  changeDefinition,
  changeName,
  changeRefusal,
  changeWhen,
  charactersIn,
  checkEdit,
  closeEdit,
  discardDraft,
  editNotes,
  editRefusal,
  editStore,
  editWith,
  forgetDrafts,
  leaveEdit,
  markedFields,
  namesFor,
  offeredPull,
  openAdd,
  openEdit,
  saveEdit,
  saveLabel,
  saveOff,
  saveTried,
  termDraftsIn,
  waitingChangeable,
  waitsIn,
  wordsOf,
  type EditNote,
  type EditOpen,
} from './edit.ts';
import { JOINED_UNKNOWN, OFFLINE } from './says.ts';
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

/** What's read of the tab's pull request: who it acts as, how it stands with GitHub and its state. */
type SaidPull = Pick<PullView, 'id' | 'acting' | 'connection' | 'reading'> & {
  header: { state: PullState };
};

/** The tab's pull request as the window has it, and how its overview defines `limiter`. */
const said = vi.hoisted((): { pull: SaidPull | undefined; limiter: string } => ({
  pull: undefined,
  limiter: '',
}));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  pullOf: () => said.pull,
}));

/** What the overview on screen defines, of its own: `limiter`, and `bucket` another way. */
vi.mock('./hooks.ts', () => ({
  definitionsNow: (tab: PullTab) => {
    const glossary = ['limiter', 'bucket'].map((key) => ({ name: key, key, children: [] }));
    const entries = [
      {
        name: 'limiter',
        key: 'limiter',
        line: 9,
        definition: said.limiter,
      },
    ];
    return definitionsOf(glossary, entries, terms.get(tab.id), {
      kind: 'pull',
      number: tab.number,
      state: said.pull?.header.state,
    });
  },
}));

/** The tab acting as `login`, or as nobody. */
function acting(login: string | undefined, state: PullState = 'open', reading = false): void {
  said.pull = {
    id: TAB.id,
    acting: login === undefined ? { kind: 'anonymous' } : { kind: 'account', login },
    connection: { kind: 'live' },
    header: { state },
    ...(reading ? { reading } : {}),
  };
}

/**
 * #80 merged, and the definitions read since say what waited for it, `key`'s term as well as the
 * one they hold waiting, didn't join.
 */
function late(key?: string): void {
  acting('ravi-k', 'merged');
  const known = terms.get(TAB.id);
  if (known.kind !== 'read') throw new Error('The definitions aren’t read.');
  const held = known.terms.waiting.get(80) ?? [];
  const more = held.slice(0, 1).map((each) => ({ ...each, key: key ?? '', term: key ?? '' }));
  const waiting = new Map([[80, key === undefined ? held : more]]);
  terms.set(TAB.id, { ...known, terms: { ...known.terms, waiting }, merged: 80 });
}

/** What main is asked, and answers each edit and check with. */
let sent: TermEdit[];
/** The account each edit named. */
let sentAs: string[];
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

/** Who added lease, which waits for #80, and when. */
const WAITS = { by: { login: 'elle-kzn' }, at: '2026-11-12T09:30:00Z' };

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
  sentAs = [];
  said.limiter = 'What holds a [request](term:lease).';
  answers = [];
  checked = [];
  forgetDrafts();
  acting('ravi-k');
  given();
  undo = editWith({
    edit: async ({ as, edit }) => {
      sent.push(edit);
      sentAs.push(as);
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
  return editNotes(open(), namesFor(open(), terms.get(TAB.id)));
}

/** A note about the definition, or about its other forms. */
const ofDefinition = (text: string, reason?: string): EditNote => ({
  about: 'definition',
  text,
  reason,
});
const ofAliases = (text: string): EditNote => ({ about: 'aliases', text });

describe('Edit term', () => {
  it('opens on the term as the store holds it, by any name, and dims Save until it changes', async () => {
    expect(openEdit(TAB, 'buckets')).toBe(true);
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
    expect(saveOff(open(), notes())).toBe('Enter a definition');
    expect(openEdit(TAB, 'quota')).toBe(false);
  });

  it('keeps the definition one paragraph: a pasted line break is a space', () => {
    openEdit(TAB, 'bucket');
    changeDefinition('What a tenant\nspends\r\nfrom.');
    expect(open().definition).toBe('What a tenant spends from.');
  });

  it('counts a definition’s length against the store’s limit in bytes too, and its other forms against theirs', async () => {
    openEdit(TAB, 'bucket');
    // 300 characters of 8 bytes each: 2,400 bytes, past the 2,048 a definition may be.
    changeDefinition('👍🏽'.repeat(300));
    await settle();
    expect(notes()).toEqual([ofDefinition('Too long by 44 characters', 'Definition is too long')]);
    expect(saveOff(open(), notes())).toBe('Definition is too long');
    changeDefinition('👍🏽'.repeat(256));
    changeAliases(Array.from({ length: 21 }, (_, index) => `pail ${index}`).join(', '));
    await settle();
    expect(notes()).toEqual([ofAliases('At most 20 other forms')]);
  });

  it('notes what can’t be saved, each dimming Save, the first its reason', async () => {
    openEdit(TAB, 'bucket');
    changeDefinition('x'.repeat(401));
    await settle();
    expect(notes()).toEqual([
      ofDefinition('Too long by 1 character', 'Definition is over 400 characters'),
    ]);
    expect(saveOff(open(), notes())).toBe('Definition is over 400 characters');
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
    openEdit(TAB, 'bucket', 1_000);
    changeDefinition('Mine.');
    closeEdit(2_000);
    expect(openEdit(TAB, 'bucket', 3_000)).toBe(true);
    expect(open()).toMatchObject({ definition: 'Mine.', draftAt: 2_000 });
    discardDraft();
    expect(open()).toMatchObject({ definition: 'The tokens a tenant has.', draftAt: undefined });
    closeEdit(4_000);
    openEdit(TAB, 'bucket', 5_000);
    expect(open().draftAt).toBeUndefined();
  });

  it('counts an account’s drafts of the repository’s terms, the one open as it would be left', () => {
    openEdit(TAB, 'bucket', 1_000);
    expect(draftsOfRavi()).toBe(0);
    changeDefinition('Mine.');
    expect(draftsOfRavi()).toBe(1);
    closeEdit(2_000);
    openEdit(TAB, 'tenant', 3_000);
    changeDefinition('Who pays for it.');
    closeEdit(4_000);
    expect(draftsOfRavi()).toBe(2);
    expect(termDraftsIn(REPO, 'elle-kzn')).toBe(0);
    expect(termDraftsIn({ ...REPO, name: 'e2e2' }, 'ravi-k')).toBe(0);
    // Taken back as the dialog has it, and left.
    openEdit(TAB, 'bucket', 5_000);
    changeDefinition('The tokens a tenant has.');
    expect(draftsOfRavi()).toBe(1);
  });

  it('saves as written, from the term as it opened, and closes', async () => {
    openEdit(TAB, 'bucket');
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
        waits: null,
      },
    ]);
    expect(editStore.getState().open).toBeUndefined();
    // Saved, the draft goes.
    openEdit(TAB, 'bucket');
    expect(open().draftAt).toBeUndefined();
  });

  it('waits for the edit as written to be read before it saves, and saves none that can’t be read', async () => {
    openEdit(TAB, 'bucket');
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
    openEdit(TAB, 'bucket');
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
    openEdit(TAB, 'bucket');
    changeAliases('bucket');
    closeEdit();
    openEdit(TAB, 'tenant');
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
    openEdit(TAB, 'tenant');
    changeDefinition('Whoever pays.');
    closeEdit();
    openEdit(TAB, 'bucket');
    changeDefinition('Mine.');
    const saving = saveEdit();
    closeEdit();
    openEdit(TAB, 'tenant');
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
    openEdit(TAB, 'bucket');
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
    openEdit(TAB, 'bucket');
    changeDefinition('Mine.');
    await saveEdit();
    closeEdit();
    openEdit(TAB, 'bucket');
    expect(open()).toMatchObject({
      definition: 'Mine.',
      base: { definition: 'Theirs, with `code`.', aliases: [] },
      conflict: { term: THEIRS },
    });
    expect(saveLabel(open())).toBe('Save mine');
  });

  it('adds back a term deleted since', async () => {
    answers.push({ kind: 'changed', term: null });
    openEdit(TAB, 'bucket');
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
      openEdit(TAB, 'bucket');
      changeDefinition('Mine.');
      await saveEdit();
      expect(open().step).toMatchObject({ kind: 'failed', reason });
      closeEdit();
    }
  });

  it('settles an answer lost with “Check again”, which only looks', async () => {
    const commit = 'c'.repeat(40);
    answers.push({ kind: 'unconfirmed', commit, details: 'fetch failed' });
    openEdit(TAB, 'bucket');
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
    openEdit(TAB, 'bucket', 1_000);
    changeDefinition('Mine.');
    closeEdit(2_000);
    openEdit(TAB, 'bucket', 3_000);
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
    openEdit(TAB, 'bucket');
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
    openEdit(TAB, 'bucket', 1_000);
    changeDefinition('Mine.');
    closeEdit(2_000);
    // A draft saved as it was reopened keeps "Discard draft" from the fields while it saves.
    openEdit(TAB, 'bucket', 3_000);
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

/** What's sent of `limiter`, as the overview defines it. */
function limiter(more: Partial<TermEdit> = {}): TermEdit {
  return {
    key: 'limiter',
    term: 'limiter',
    base: null,
    definition: 'What holds a [request](term:lease).',
    aliases: [],
    waits: { pull: 80, join: 'merge' },
    ...more,
  };
}

describe('Add to glossary', () => {
  it('opens on a term only the overview defines, as that writes it, to wait for the pull request', async () => {
    expect(openEdit(TAB, 'limiter')).toBe(true);
    await settle();
    expect(open()).toMatchObject({
      held: 'none',
      base: null,
      term: 'limiter',
      definition: 'What holds a [request](term:lease).',
      start: 'definition',
      pull: 80,
      when: 'merge',
    });
    expect(wordsOf(open()).title).toBe('Add to glossary');
    expect(saveLabel(open())).toBe('Add');
    // Its definition links to a term that waits with it.
    expect(notes()).toEqual([]);
    expect(saveOff(open(), notes())).toBeUndefined();
    await saveEdit();
    expect(sent).toEqual([limiter()]);
    expect(editStore.getState().open).toBeUndefined();
  });

  it('joins now as chosen, when its links to what waits go nowhere yet', async () => {
    openEdit(TAB, 'limiter');
    changeWhen('now');
    await settle();
    expect(notes()).toEqual([ofDefinition('No term matches “lease”')]);
    changeDefinition('What holds a request.');
    await saveEdit();
    expect(sent).toEqual([limiter({ definition: 'What holds a request.', waits: null })]);
  });

  it('joins now where there’s no open pull request to wait for', async () => {
    acting('ravi-k', 'merged');
    openEdit(TAB, 'limiter');
    changeDefinition('What holds a request.');
    expect(offeredPull(open())).toBeUndefined();
    await saveEdit();
    expect(sent).toEqual([limiter({ definition: 'What holds a request.', waits: null })]);
  });

  it('opens on a new name, whose term it needs first, then its definition, marking each once tried', async () => {
    expect(openAdd(TAB, '')).toBe(true);
    await settle();
    expect(open().start).toBe('term');
    expect(saveOff(open(), notes())).toBe('Enter a term');
    expect([...markedFields(open(), notes())]).toEqual([]);
    saveTried();
    expect([...markedFields(open(), notes())]).toEqual(['term', 'definition']);
    changeName('  Quota   window ');
    expect(saveOff(open(), notes())).toBe('Enter a definition');
    expect([...markedFields(open(), notes())]).toEqual(['definition']);
    changeDefinition('How long a quota counts.');
    await saveEdit();
    expect(sent).toEqual([
      limiter({
        key: 'quota window',
        term: 'Quota window',
        definition: 'How long a quota counts.',
      }),
    ]);
  });

  it('takes no name the glossary has, or that waits, or a term can’t have', async () => {
    openAdd(TAB, '');
    changeDefinition('D.');
    for (const [name, note, reason] of [
      ['Buckets', '“Buckets” is already in the glossary.', 'Already in the glossary'],
      ['lease', '“lease” joins the glossary when #80 merges.', 'Already added'],
      ['a\u202eb', 'Term has an invisible character', undefined],
      ['x'.repeat(2000), 'Term is too long', undefined],
    ] as const) {
      changeName(name);
      await settle();
      expect(notes()).toEqual([{ about: 'term', text: note, reason }]);
      expect(saveOff(open(), notes())).toBe(reason ?? note);
    }
    await saveEdit();
    expect(sent).toEqual([]);
    expect(open().tried).toBe(true);
  });

  it('adds nothing an overview hides in a definition or a name', async () => {
    const hidden = ['\u{E0100}'.repeat(32), '\u034F', '\u2800', '\uFE00', '&#xE0041;', '\u200B'];
    for (const each of hidden) {
      said.limiter = `Who pays.${each}`;
      openEdit(TAB, 'limiter');
      await saveEdit();
      expect(notes()).toEqual([
        ofDefinition('A control or invisible character can’t be in a definition'),
      ]);
      // Nothing drawn that isn't all of it.
      expect(open().read?.value?.definition.ok).toBe(false);
    }
    said.limiter = 'Who pays ❤\uFE0F.';
    openEdit(TAB, 'limiter');
    await settle();
    expect(saveOff(open(), notes())).toBeUndefined();
    for (const name of ['lease\u3164', 'lea\uFE0Fse', 'lease\u{E0100}', 'lease\u2800', '\u2800']) {
      openAdd(TAB, name);
      changeDefinition('D.');
      await saveEdit();
      expect(notes()).toEqual([{ about: 'term', text: 'Term has an invisible character' }]);
    }
    expect(sent).toEqual([]);
  });

  it('counts what’s piled on a character, so that none of a definition hides behind one', () => {
    expect(charactersIn('Who pays.')).toBe(9);
    expect(charactersIn('é👍🏽🇫🇷1\uFE0F\u20E3क्ष')).toBe(5);
    expect(charactersIn(`e${'\u0334'.repeat(400)}`)).toBe(398);
    expect(charactersIn(`Who pays.${'\u{E0100}'.repeat(32)}`)).toBe(38);
    openEdit(TAB, 'bucket');
    changeDefinition(`e${'\u0334'.repeat(410)}`);
    expect(saveOff(open(), notes())).toBe('Definition is over 400 characters');
  });

  it('takes no name or form past a term’s length, and says so without reading it', async () => {
    const long = 'x'.repeat(2_000);
    openAdd(TAB, long);
    changeDefinition('D.');
    await settle();
    expect(open().read).toEqual({ for: expect.any(String), value: undefined });
    expect(notes()).toEqual([{ about: 'term', text: 'Term is too long' }]);
    // Within its 1,024 bytes of UTF-8, and past them.
    changeName('é'.repeat(512));
    await settle();
    expect(notes()).toEqual([]);
    changeName('é'.repeat(513));
    await settle();
    expect(notes()).toEqual([{ about: 'term', text: 'Term is too long' }]);
    changeName('quota');
    changeAliases(`pail, ${long}`);
    await settle();
    expect(notes()).toEqual([ofAliases('Another form is too long')]);
    changeAliases('pail, buc\u200Bket');
    await settle();
    // Which one, as it's seen, without what would turn the note around.
    expect(notes()).toEqual([ofAliases('“buc\u200Bket” has an invisible character')]);
    changeAliases('a\u202Eb, pail, c\u200Bd');
    await settle();
    expect(notes().map(({ text }) => text)).toEqual([
      '“ab” has an invisible character',
      '“c\u200Bd” has an invisible character',
    ]);
    await saveEdit();
    expect(sent).toEqual([]);
  });

  it('opens Edit term on a name that’s a term already, the glossary’s or one that waits', () => {
    openAdd(TAB, 'Buckets');
    expect(open()).toMatchObject({ held: 'glossary', key: 'bucket' });
    expect(offeredPull(open())).toBeUndefined();
    openAdd(TAB, 'leases');
    expect(open()).toMatchObject({ held: 'waiting', key: 'lease', when: 'merge' });
    expect(wordsOf(open()).title).toBe('Edit term');
    openAdd(TAB, 'Limiter');
    expect(open()).toMatchObject({ held: 'none', definition: limiter().definition });
  });

  it('edits one that waits, where it waits, or has it join now', async () => {
    const base = { definition: 'How long a bucket is held.', aliases: ['leases'] };
    openEdit(TAB, 'lease');
    await settle();
    expect(saveOff(open(), notes())).toBe('Nothing changed');
    changeWhen('now');
    expect(saveOff(open(), notes())).toBeUndefined();
    changeWhen('merge');
    changeDefinition('How long it’s held.');
    await saveEdit();
    openEdit(TAB, 'lease');
    changeWhen('now');
    await saveEdit();
    const lease = { key: 'lease', term: 'lease', base, aliases: ['leases'] };
    expect(sent).toEqual([
      { ...lease, definition: 'How long it’s held.', waits: { pull: 80, join: 'merge' } },
      { ...lease, definition: base.definition, waits: { pull: 80, join: 'now' } },
    ]);
  });

  it('adds one that didn’t join as its pull request merged, now, as it waits or edited', async () => {
    const base = { definition: 'How long a bucket is held.', aliases: ['leases'] };
    late();
    expect(adds(TAB, 'leases')).toBe(true);
    openAdd(TAB, 'leases');
    await settle();
    expect(open()).toMatchObject({ held: 'late', term: 'lease', start: 'definition' });
    expect(wordsOf(open()).title).toBe('Add to glossary');
    expect(saveLabel(open())).toBe('Add');
    // There's only now, and nothing need be changed.
    expect(offeredPull(open())).toBeUndefined();
    expect(saveOff(open(), notes())).toBeUndefined();
    await saveEdit();
    openEdit(TAB, 'lease');
    expect(open().draftAt).toBeUndefined();
    changeDefinition('How long it’s held.');
    closeEdit(2_000);
    openEdit(TAB, 'lease', 3_000);
    expect(open()).toMatchObject({ definition: 'How long it’s held.', draftAt: 2_000 });
    discardDraft();
    expect(open().definition).toBe(base.definition);
    changeDefinition('How long it’s held.');
    await saveEdit();
    const lease = { key: 'lease', term: 'lease', base, aliases: ['leases'] };
    // Dropped only as it was seen.
    const waits = { pull: 80, join: 'now', seen: { ...base, ...WAITS } };
    expect(sent).toEqual([
      { ...lease, definition: base.definition, waits },
      { ...lease, definition: 'How long it’s held.', waits },
    ]);
    expect(sentAs).toEqual(['ravi-k', 'ravi-k']);
  });

  it('goes back to asking where one that didn’t join changed meanwhile, or joined, and leaves none waiting', async () => {
    late();
    const theirs: TermNow = { ...THEIRS, term: 'lease', waits: true };
    answers.push({ kind: 'changed', term: theirs });
    openEdit(TAB, 'lease');
    await saveEdit();
    expect(open()).toMatchObject({ held: 'late', base: { definition: theirs.definition } });
    expect(saveLabel(open())).toBe('Save mine');
    answers.push({ kind: 'changed', term: { ...THEIRS, term: 'lease' } });
    await saveEdit();
    expect(open().held).toBe('glossary');
    expect(wordsOf(open()).title).toBe('Edit term');
    await saveEdit();
    // Over the glossary's by then, it's still in the one write, so it doesn't wait for ever.
    const waits = { pull: 80, join: 'now' };
    const { definition, aliases, by, at } = THEIRS;
    const now = { ...waits, seen: { definition, aliases, by, at } };
    const before = { definition: 'How long a bucket is held.', aliases: ['leases'], ...WAITS };
    expect(sent.map((edit) => edit.waits)).toEqual([{ ...waits, seen: before }, now, now]);
    expect(sent.at(-1)?.base).toEqual({ definition: THEIRS.definition, aliases: THEIRS.aliases });
  });

  it('edits the glossary’s term that one didn’t join as, which then waits no more', async () => {
    late('bucket');
    openEdit(TAB, 'bucket');
    expect(open()).toMatchObject({ held: 'glossary', late: { pull: 80 } });
    expect(wordsOf(open()).title).toBe('Edit term');
    expect(saveOff(open(), notes())).toBe('Nothing changed');
    changeDefinition('Mine.');
    await settle();
    await saveEdit();
    expect(sent).toMatchObject([
      { key: 'bucket', waits: { pull: 80, join: 'now', seen: { ...WAITS } } },
    ]);
  });

  it('offers neither, once merged, until it’s known whether it joined, and says so, however it’s asked', () => {
    acting('ravi-k', 'merged');
    const asked = () => [
      editRefusal(TAB, 'leases'),
      addRefusal(TAB, 'lease'),
      waitingChangeable(TAB, 'leases'),
    ];
    expect(asked()).toEqual(Array(3).fill(JOINED_UNKNOWN));
    expect(adds(TAB, 'leases')).toBe(false);
    expect(waitsIn(TAB, 'leases')).toBe(false);
    expect(openEdit(TAB, 'leases')).toBe(false);
    expect(openAdd(TAB, 'lease')).toBe(false);
    expect(editStore.getState().open).toBeUndefined();
    // What the glossary has, and what only the overview defines, are as ever.
    expect(editRefusal(TAB, 'bucket')).toBe(true);
    expect(editRefusal(TAB, 'limiter')).toBe(true);
    // What else is in the way comes first.
    given({ push: false });
    expect(asked()).toEqual(Array(3).fill('Needs push access to rozed-dev/e2e'));
  });

  it('goes back to asking, as an edit of theirs, where someone added it meanwhile', async () => {
    const theirs: TermNow = { ...THEIRS, term: 'Limiter', waits: true };
    answers.push({ kind: 'changed', term: theirs });
    openEdit(TAB, 'limiter');
    changeDefinition('Mine.');
    await saveEdit();
    expect(open()).toMatchObject({
      held: 'waiting',
      term: 'Limiter',
      definition: 'Mine.',
      base: { definition: theirs.definition, aliases: [] },
    });
    expect(saveLabel(open())).toBe('Save mine');
    expect(wordsOf(open()).title).toBe('Edit term');
    // Since then, it joined the glossary.
    answers.push({ kind: 'changed', term: { ...THEIRS, term: 'Limiter' } });
    await saveEdit();
    expect(offeredPull(open())).toBeUndefined();
    await saveEdit();
    expect(sent.map(({ waits }) => waits)).toEqual([
      { pull: 80, join: 'merge' },
      { pull: 80, join: 'merge' },
      null,
    ]);
  });

  it('keeps what’s typed as a draft, by the name it opened on, and none where nothing was typed', () => {
    openAdd(TAB, '', 1_000);
    closeEdit(1_500);
    openAdd(TAB, '', 2_000);
    expect(open().draftAt).toBeUndefined();
    changeName('quota');
    changeDefinition('D.');
    changeWhen('now');
    closeEdit(3_000);
    openAdd(TAB, 'limiter', 4_000);
    expect(open().draftAt).toBeUndefined();
    closeEdit(4_000);
    openAdd(TAB, '', 5_000);
    expect(open()).toMatchObject({
      term: 'quota',
      definition: 'D.',
      when: 'now',
      draftAt: 3_000,
      start: 'definition',
    });
    discardDraft();
    expect(open()).toMatchObject({ term: '', definition: '', when: 'merge' });
  });

  it('says what went wrong in its own words, and that its pull request merged or closed', async () => {
    openEdit(TAB, 'limiter');
    changeDefinition('Mine.');
    expect(wordsOf(open())).toMatchObject({
      saving: 'Adding…',
      failed: 'Couldn’t add the term',
      unconfirmed: 'Add not confirmed',
    });
    for (const [why, reason] of [
      ['merged', '#80 has merged.'],
      ['closed', '#80 is closed.'],
    ] as const) {
      answers.push({ kind: 'refused', why, details: null });
      await saveEdit();
      expect(open().step).toMatchObject({ kind: 'failed', reason });
    }
    // It can still join now.
    changeWhen('now');
    await saveEdit();
    expect(sent.at(-1)?.waits).toBeNull();
  });
});

describe('a repository switched to another account', () => {
  it('names the account the dialog was drawn with, which keeps what it wrote: another’s finds none of it', async () => {
    openEdit(TAB, 'bucket', 1_500);
    changeDefinition('Mine.');
    expect(draftsOfRavi()).toBe(1);
    // Switched with the dialog open, as main says.
    acting('elle-kzn');
    leaveEdit('t2');
    expect(open().definition).toBe('Mine.');
    leaveEdit(TAB.id);
    expect(editStore.getState().open).toBeUndefined();
    expect(draftsOfRavi()).toBe(1);
    expect(termDraftsIn(REPO, 'elle-kzn')).toBe(0);
    openEdit(TAB, 'bucket', 2_000);
    expect(open()).toMatchObject({ definition: 'The tokens a tenant has.', login: 'elle-kzn' });
    changeDefinition('Hers.');
    await saveEdit();
    expect(sentAs).toEqual(['elle-kzn']);
    // Back as it was, with its draft.
    acting('ravi-k');
    openEdit(TAB, 'bucket', 3_000);
    expect(open()).toMatchObject({ definition: 'Mine.', login: 'ravi-k' });
    await saveEdit();
    expect(sentAs).toEqual(['elle-kzn', 'ravi-k']);
  });

  it('sends nothing as the account it has now, where the dialog was drawn with another', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    undo();
    undo = editWith({
      edit: ({ as, edit }) => {
        sent.push(edit);
        sentAs.push(as);
        return Promise.reject(new IpcError('account', 'The tab acts as another account.'));
      },
      check: async () => ({ kind: 'saved' }),
      draft: async (input) => readDraft(input),
    });
    openAdd(TAB, 'quota');
    changeDefinition('What a tenant may spend.');
    // Switched before main said, so the dialog is still open.
    acting('elle-kzn');
    await saveEdit();
    expect(sentAs).toEqual(['ravi-k']);
    expect(open()).toMatchObject({
      term: 'quota',
      definition: 'What a tenant may spend.',
      step: { kind: 'failed', details: 'The tab acts as another account.' },
    });
    // What was typed is kept for the account that wrote it.
    leaveEdit(TAB.id);
    expect(draftsOfRavi()).toBe(1);
    expect(termDraftsIn(REPO, 'elle-kzn')).toBe(0);
  });

  it('stays open while a save is on its way, which ends as the account it was sent as', async () => {
    openAdd(TAB, 'quota');
    changeDefinition('What a tenant may spend.');
    await settle();
    const saving = saveEdit();
    expect(open().step.kind).toBe('working');
    acting('elle-kzn');
    leaveEdit(TAB.id);
    expect(open().step.kind).toBe('working');
    await saving;
    expect(sentAs).toEqual(['ravi-k']);
    expect(editStore.getState().open).toBeUndefined();
    expect(draftsOfRavi()).toBe(0);
  });
});

describe('why Edit term can’t open', () => {
  it('says so in the refusals’ words', () => {
    expect(editRefusal(TAB, 'bucket')).toBe(true);
    expect(editRefusal(TAB, 'leases')).toBe(true);
    expect(editRefusal(TAB, 'limiter')).toBe(true);
    expect(addRefusal(TAB)).toBe(true);
    // A term of nobody's.
    expect(editRefusal(TAB, 'quota')).toBe('');
    // What only the glossary's have: nothing to say of one it doesn't.
    expect(changeRefusal(TAB, 'bucket')).toBe(true);
    expect(changeRefusal(TAB, 'leases')).toBe('');
    expect(changeRefusal(TAB, 'limiter')).toBe('');
    acting('rozed-bot', 'closed');
    expect(editRefusal(TAB, 'leases')).toBe('');
    // One that didn't join is added, and can't be deleted: main deletes none once it merged.
    late();
    expect(editRefusal(TAB, 'leases')).toBe(true);
    expect(waitsIn(TAB, 'leases')).toBe(false);
    expect(waitingChangeable(TAB, 'leases')).toBe('');
    const all = () => [
      ...['bucket', 'limiter'].map((name) => editRefusal(TAB, name)),
      addRefusal(TAB),
      addRefusal(TAB, 'limiter'),
    ];
    given({ push: false });
    expect(all()).toEqual(Array(4).fill('Needs push access to rozed-dev/e2e'));
    acting(undefined);
    expect(all()).toEqual(Array(4).fill('Sign in to edit terms'));
    acting('ravi-k', 'open', true);
    expect(all()).toEqual(Array(4).fill('Reading as ravi-k…'));
    acting('ravi-k');
    terms.set(TAB.id, { kind: 'reading' });
    expect(all()).toEqual(Array(4).fill('Reading glossary…'));
  });

  it('says the tab is offline as its chip does, though its definitions were last read before that, and keeps the draft', () => {
    openEdit(TAB, 'bucket', 1_000);
    changeDefinition('Mine.');
    closeEdit(1_500);
    for (const [cause, why] of [
      ['offline', OFFLINE],
      ['timeout', 'No response'],
    ] as const) {
      acting('ravi-k');
      said.pull = {
        ...said.pull!,
        connection: { kind: 'offline', retryAt: 9_000, cause: { kind: cause }, error: '' },
      };
      const asked = [
        editRefusal(TAB, 'bucket'),
        editRefusal(TAB, 'leases'),
        editRefusal(TAB, 'limiter'),
        addRefusal(TAB),
        changeRefusal(TAB, 'bucket'),
        waitingChangeable(TAB, 'leases'),
      ];
      expect(asked).toEqual(Array(6).fill(why));
      expect([openEdit(TAB, 'bucket'), openAdd(TAB, 'quota')]).toEqual([false, false]);
    }
    expect(editStore.getState().open).toBeUndefined();
    acting('ravi-k');
    expect(openEdit(TAB, 'bucket')).toBe(true);
    expect(open()).toMatchObject({ definition: 'Mine.', draftAt: 1_500 });
  });

  it('adds to a repository with no glossary, which the first term makes', () => {
    given({ push: true });
    terms.set(TAB.id, { kind: 'none', repository: REPO, problem: null });
    expect(editRefusal(TAB, 'limiter')).toBe(true);
    expect(addRefusal(TAB)).toBe(true);
    expect(changeRefusal(TAB, 'limiter')).toBe('This repo has no glossary');
    expect(openAdd(TAB, 'quota')).toBe(true);
    expect(open()).toMatchObject({ repository: REPO, held: 'none', term: 'quota' });
    given({ push: false });
    terms.set(TAB.id, { kind: 'none', repository: REPO, problem: null });
    expect(addRefusal(TAB)).toBe('Needs push access to rozed-dev/e2e');
  });

  it('in a glossary’s tab, acts as its account, adds what joins at once, and changes no copy a failed read kept', () => {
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
    expect(editRefusal(glossary, 'quota')).toBe('');
    expect(addRefusal(glossary)).toBe(true);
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
    expect(openEdit(glossary, 'bucket', 1_000)).toBe(true);
    expect(open()).toMatchObject({ login: 'tess-okafor', key: 'bucket' });
    expect(openAdd(glossary, '')).toBe(true);
    expect(open()).toMatchObject({ login: 'tess-okafor', held: 'none', pull: undefined });
  });
});
