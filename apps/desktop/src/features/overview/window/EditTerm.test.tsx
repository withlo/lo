// @vitest-environment jsdom
// Edit term as it's drawn: the caret stays where it's put as the dialog draws again; the fields are
// held, and "Discard draft" gone, while it saves and while it isn't known whether it did; and a
// conflict says who changed the term, a git name quoted and not verified, and their other forms
// where they aren't those written; ⌘⏎ waits for an input method; and a definition that couldn't be
// read is read again from its note's "Try again". Add to glossary has a field for its term and says
// when it joins; and Save pressed while it's dimmed marks what's in its way and goes to it.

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
  changeName,
  closeEdit,
  editStore,
  editWith,
  forgetDrafts,
  openAdd,
  openEdit,
  saveEdit,
} from './edit.ts';
import { EditTermDialog } from './EditTerm.tsx';
import { storeStates, terms } from './terms.ts';

vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  pullOf: () => ({
    id: 't1',
    acting: { kind: 'account', login: 'ravi-k' },
    connection: { kind: 'live' },
  }),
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

/** Draws the dialog, open on bucket, or as `opening` opens it, and lets what it reads land. */
async function render(
  opening = () => openEdit(TAB, 'bucket', Date.parse('2026-11-28T12:00:00Z')),
): Promise<void> {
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
    opening();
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

test('says the definition can’t be checked where it couldn’t be read, with Save dimmed, and reads it again on Try again, once at a time, handing focus to the definition', async () => {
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

  // Read, the note goes, and focus goes from its button to the field.
  await act(async () => gate?.resolve());
  await landed();
  expect(notes()).toEqual([]);
  expect(document.activeElement).toBe(field());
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
    openEdit(TAB, 'bucket', Date.parse('2026-11-28T12:01:00Z'));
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

/** A field of the dialog by its label. */
function labelled(label: string): HTMLInputElement {
  const found = [...(dialog()?.querySelectorAll('label') ?? [])].find(
    (each) => each.textContent === label,
  );
  const control = found && document.getElementById(found.htmlFor);
  if (!(control instanceof HTMLInputElement)) throw new Error(`No ${label} field.`);
  return control;
}

/** What the preview shows. */
function previewed(): string | null | undefined {
  return dialog()?.querySelector('[aria-label="Preview"]')?.textContent;
}

/** What describes `element` to a screen reader. */
function described(element: Element): string {
  const ids = element.getAttribute('aria-describedby')?.split(' ') ?? [];
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

/** The fields marked as what's in Save's way. */
function marked(): (Element | null)[] {
  return [...(dialog()?.querySelectorAll('[aria-invalid="true"]') ?? [])];
}

/** The segments that say when the term joins, as `name (chosen)`. */
function joins(): HTMLButtonElement[] {
  return [...(dialog()?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])];
}

test('Add to glossary starts in its term, and Add pressed while it’s dimmed marks what’s in its way and goes to the first', async () => {
  await render(() => openAdd(TAB, ''));
  await landed();
  const title = () => dialog()?.querySelector('h2')?.textContent;
  expect(title()).toBe('Add to glossary');
  const term = labelled('Term');
  expect(document.activeElement).toBe(term);
  expect(heard(save())).toBe('Add');
  expect(save().getAttribute('aria-description')).toBe('Enter a term');
  expect(marked()).toEqual([]);
  expect(notes()).toEqual([]);
  act(() => save().click());
  expect(marked()).toEqual([term, field()]);
  // Each says so under it, until it holds something.
  expect(notes()).toEqual(['Enter a term', 'Enter a definition']);
  expect(described(term)).toBe(notes()[0]);
  // Read out, as focus may be in the field already.
  const alerts = [...(dialog()?.querySelectorAll('[role="alert"]') ?? [])];
  expect(alerts.map(({ textContent }) => textContent)).toEqual(notes());
  expect(described(field())).toContain(notes()[1]);
  act(() => changeName('Buckets'));
  await landed();
  expect(notes()).toEqual(['“Buckets” is already in the glossary.', 'Enter a definition']);
  expect(save().getAttribute('aria-description')).toBe('Already in the glossary');
  act(() => changeName('quota'));
  await landed();
  expect(marked()).toEqual([field()]);
  act(() => save().click());
  expect(document.activeElement).toBe(field());
  act(() => changeDefinition('How much a tenant may spend.'));
  await landed();
  expect(marked()).toEqual([]);
  expect(notes()).toEqual([]);
  act(() => save().click());
  await landed();
  expect(saves).toBe(1);
  expect(dialog()?.hasAttribute('data-open')).not.toBe(true);
});

test('says a definition past its length is too long to preview, not that there’s none', async () => {
  await render();
  act(() => changeDefinition('x'.repeat(412)));
  await landed();
  expect(previewed()).toContain('Too long to preview');
  act(() => changeDefinition(''));
  await landed();
  expect(previewed()).toContain('Nothing to preview');
});

test('draws none of a definition that hides some of its text, and counts what it hides', async () => {
  await render(() => openAdd(TAB, 'quota'));
  act(() => changeDefinition(`Who pays.${'\u{E0100}'.repeat(32)}`));
  await landed();
  const preview = dialog()?.querySelector('[aria-label="Preview"]');
  expect(preview?.textContent).toContain('Nothing to preview');
  expect(dialog()?.textContent).toContain('38 / 400');
  expect(notes()).toEqual(['A control or invisible character can’t be in a definition']);
  act(() => save().click());
  await landed();
  expect(saves).toBe(0);
});

test('says when a new term joins, and who sees it, and nothing of it for one the glossary has', async () => {
  await render(() => openAdd(TAB, 'quota'));
  // With its term written, it starts in its definition.
  await landed();
  expect(document.activeElement).toBe(field());
  expect(joins().map((each) => each.textContent)).toEqual(['When #80 merges', 'Now']);
  expect(dialog()?.textContent).toContain(
    'Readers of #80 see it now. It joins the glossary when #80 merges.',
  );
  act(() => joins()[1]?.click());
  expect(dialog()?.textContent).toContain('Everyone reading rozed-dev/e2e sees it at once.');
  act(() => closeEdit());
  await act(async () => void openEdit(TAB, 'bucket'));
  expect(dialog()?.querySelector('h2')?.textContent).toBe('Edit term');
  expect(joins()).toEqual([]);
  expect(dialog()?.querySelector('h3')?.textContent).toBe('bucket');
});
