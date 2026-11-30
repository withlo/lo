// @vitest-environment jsdom
// Edit term as it's drawn: the caret stays where it's put as the dialog draws again; the fields are
// held, and "Discard draft" gone, while it saves and while it isn't known whether it did; and a
// conflict says who changed the term, a git name quoted and not verified, and their other forms
// where they aren't those written; ⌘⏎ waits for an input method; and a definition that couldn't be
// read is read again from its note's "Try again".

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import { readDraft, readTerms } from '../background/index.ts';
import type { EditOutcome, TermNow } from '../contract.ts';
import {
  changeDefinition,
  closeEdit,
  editStore,
  editWith,
  forgetDrafts,
  openEdit,
  saveEdit,
} from './edit.ts';
import { EditTermDialog } from './EditTerm.tsx';
import { storeStates, terms } from './terms.ts';

vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  pullOf: () => ({ id: 't1', acting: { kind: 'account', login: 'ravi-k' } }),
}));

const TAB: PullTab = { id: 't1', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 80 };
const REPO = { owner: 'rozed-dev', name: 'e2e' };

/** What main answers each edit with, and its answer to the next, once it's given. */
let answers: EditOutcome[];
/** How many edits main was asked to save. */
let saves: number;
/** Whether the background process fails to read what's written. */
let unreadable: boolean;
/** How many times it was asked to read what's written, and what each read waits for, if anything. */
let reads: number;
let gate: PromiseWithResolvers<void> | undefined;
let held: PromiseWithResolvers<EditOutcome> | undefined;
let undo: () => void;

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  createRegistry([], 'mac');
});

beforeEach(() => {
  answers = [];
  saves = 0;
  unreadable = false;
  reads = 0;
  gate = undefined;
  held = undefined;
  forgetDrafts();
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
  });
  undo = editWith({
    edit: () => {
      saves += 1;
      return held?.promise ?? Promise.resolve(answers.shift() ?? { kind: 'saved' });
    },
    check: async () => ({ kind: 'saved' }),
    draft: async (input) => {
      reads += 1;
      await gate?.promise;
      if (unreadable) throw new Error('The background process stopped.');
      return readDraft(input);
    },
  });
});

afterEach(() => {
  act(() => forgetDrafts());
  undo();
  vi.restoreAllMocks();
});

/** Draws the dialog, open on bucket, and lets what it reads land. */
async function render(): Promise<void> {
  const host = document.createElement('div');
  host.id = 'root';
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  act(() => root.render(<EditTermDialog />));
  await act(async () => {
    openEdit(TAB.id, 'bucket', Date.parse('2026-11-28T12:00:00Z'));
    await Promise.resolve();
  });
}

const dialog = () => document.querySelector<HTMLElement>('[data-testid="edit-term"]');

function field(): HTMLTextAreaElement {
  const found = dialog()?.querySelector('textarea');
  if (!found) throw new Error('No definition field.');
  return found;
}

function aliases(): HTMLInputElement {
  const found = dialog()?.querySelector('input');
  if (!found) throw new Error('No other forms field.');
  return found;
}

/** "Discard draft", where the dialog has it. */
function discard(): HTMLButtonElement[] {
  return [...(dialog()?.querySelectorAll('button') ?? [])].filter(
    (button) => button.textContent === 'Discard draft',
  );
}

/** Types `text` where the caret is in the definition's field, as a keyboard would. */
function type(text: string): void {
  const element = field();
  const at = element.selectionStart;
  const value = `${element.value.slice(0, at)}${text}${element.value.slice(element.selectionEnd)}`;
  act(() => {
    // The element's own setter is React's, which wouldn't hear the change: the prototype's is the
    // browser's.
    Reflect.set(HTMLTextAreaElement.prototype, 'value', value, element);
    element.setSelectionRange(at + text.length, at + text.length);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Presses ⏎ in the definition’s field as `init` says: whether nothing stopped what it does. */
function press(init: KeyboardEventInit): boolean {
  let done = true;
  act(() => {
    done = field().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }),
    );
  });
  return done;
}

/** Lets the background process's reads land, and draws what they say. */
async function landed(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 10; round++) await Promise.resolve();
  });
}

test('puts the caret at the end as it opens, and leaves it where it’s put as the dialog draws again', async () => {
  await render();
  const end = 'The tokens a tenant has.'.length;
  expect(field().selectionStart).toBe(end);
  // Typed in the middle: the caret stays after what was typed, as what's typed is read.
  act(() => field().setSelectionRange(4, 4));
  type('few ');
  expect(field().value).toBe('The few tokens a tenant has.');
  expect(field().selectionStart).toBe(8);
  await landed();
  expect(field().selectionStart).toBe(8);
  type('x');
  expect(field().selectionStart).toBe(9);
  // A selection made stays one as the dialog draws again.
  act(() => field().setSelectionRange(4, 7));
  await act(async () => changeDefinition(field().value));
  await landed();
  expect([field().selectionStart, field().selectionEnd]).toEqual([4, 7]);
});

test('saves nothing on ⌘⏎ while an input method composes, and lets its ⏎ commit what it composed', async () => {
  await render();
  act(() => changeDefinition('Mine'));
  await landed();
  expect(press({ metaKey: true, isComposing: true })).toBe(true);
  expect(press({ isComposing: true })).toBe(true);
  await landed();
  expect(saves).toBe(0);
  // Composed, ⏎ types nothing, and ⌘⏎ saves.
  expect(press({})).toBe(false);
  press({ metaKey: true });
  await landed();
  expect(saves).toBe(1);
});

/** The dialog's main button. */
function save(): HTMLButtonElement {
  const found = dialog()?.querySelector<HTMLButtonElement>(
    'button[aria-keyshortcuts="Meta+Enter"]',
  );
  if (!found) throw new Error('No main button.');
  return found;
}

/** What `element` says to a screen reader: its text, without what's hidden from one. */
function heard(element: Element): string {
  const copy = element.cloneNode(true);
  if (!(copy instanceof Element)) return '';
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return copy.textContent;
}

/** The dialog's notes, each with its button, if it has one. */
function notes(): string[] {
  return [...(dialog()?.querySelectorAll('[aria-label="Notes"] li') ?? [])].map(heard);
}

/** The note's "Try again". */
function again(): HTMLButtonElement {
  const found = [
    ...(dialog()?.querySelectorAll<HTMLButtonElement>('[aria-label="Notes"] button') ?? []),
  ].find((button) => heard(button) === 'Try again');
  if (!found) throw new Error('No Try again.');
  return found;
}

test('says the definition can’t be checked where it couldn’t be read, with Save dimmed, and reads it again on Try again, once at a time, handing focus to Save', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await render();
  unreadable = true;
  act(() => changeDefinition('Mine.'));
  await landed();
  expect(notes()).toEqual(['The definition can’t be checkedTry again']);
  expect(save().getAttribute('aria-disabled')).toBe('true');
  act(() => save().click());
  await landed();
  expect(saves).toBe(0);

  // Busy while it reads: pressed again, it reads nothing more.
  unreadable = false;
  gate = Promise.withResolvers();
  const before = reads;
  act(() => again().focus());
  act(() => again().click());
  act(() => again().click());
  await landed();
  expect(reads - before).toBe(1);
  expect(again().getAttribute('aria-busy')).toBe('true');

  // Read, the note goes, and focus goes from its button to Save.
  await act(async () => gate?.resolve());
  await landed();
  expect(notes()).toEqual([]);
  expect(document.activeElement).toBe(save());
  expect(save().getAttribute('aria-disabled')).toBeNull();
  act(() => save().click());
  await landed();
  expect(saves).toBe(1);
});

test('holds the fields, with no “Discard draft”, while it saves and while it isn’t known whether it did', async () => {
  await render();
  act(() => changeDefinition('Mine.'));
  act(() => closeEdit(Date.parse('2026-11-28T12:00:00Z')));
  await act(async () => {
    openEdit(TAB.id, 'bucket', Date.parse('2026-11-28T12:01:00Z'));
    await Promise.resolve();
  });
  expect(discard()).toHaveLength(1);
  expect(field().readOnly).toBe(false);

  held = Promise.withResolvers();
  let saving: Promise<void> = Promise.resolve();
  await act(async () => {
    saving = saveEdit();
    for (let round = 0; round < 10; round++) await Promise.resolve();
  });
  expect(editStore.getState().open?.step.kind).toBe('working');
  expect(field().readOnly).toBe(true);
  expect(aliases().readOnly).toBe(true);
  expect(discard()).toHaveLength(0);

  await act(async () => {
    held?.resolve({ kind: 'unconfirmed', commit: 'c'.repeat(40), details: null });
    await saving;
  });
  expect(editStore.getState().open?.step.kind).toBe('unconfirmed');
  expect(field().readOnly).toBe(true);
  expect(aliases().readOnly).toBe(true);
  expect(discard()).toHaveLength(0);
});

test('says who changed the term meanwhile, a git name quoted and not verified, and their other forms where they aren’t those written', async () => {
  const theirs: TermNow = {
    term: 'bucket',
    definition: 'Theirs.',
    aliases: [],
    written: 'agent',
    by: { name: '"Mona" · lo-bot' },
    from: 12,
    at: '2026-11-28T11:58:00Z',
  };
  answers.push({ kind: 'changed', term: theirs });
  await render();
  act(() => changeDefinition('Mine.'));
  await act(async () => {
    await saveEdit();
  });
  await landed();
  const callout = dialog()?.querySelector('[role="status"]');
  expect(callout?.querySelector('p')?.textContent).toMatch(
    /^Changed by “Mona lo-bot” · not verified · /,
  );
  expect(callout?.textContent).toContain('Theirs.');
  // Theirs has none, and the field has buckets: Save mine would write it back.
  expect(callout?.textContent).toContain('No other forms');

  answers.push({ kind: 'changed', term: { ...theirs, aliases: ['buckets'] } });
  await act(async () => {
    await saveEdit();
  });
  await landed();
  expect(dialog()?.querySelector('[role="status"]')?.textContent).not.toContain('other forms');
  expect(dialog()?.querySelector('[role="status"]')?.textContent).not.toContain('Also written');
});
