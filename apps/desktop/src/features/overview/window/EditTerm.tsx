// Edit term, in the tab feature's `tab.dialogs` slot: the term, which can't be renamed; its
// definition, one paragraph written in a field that grows from three lines to eight, with what it
// may hold and how long it is under it; the definition as it will read; its other forms; the notes
// that dim Save, each under the field it's about; and a draft kept from before with "Discard draft".
// For a term the glossary doesn't have, it's Add to glossary, with a field for the term; and for a
// new term, or one that waits, on an open pull request, it says when it joins: as that merges, or
// now. Save pressed while it's dimmed marks the fields in its way, says under each what it lacks, and
// focuses the first.
// "Save" (`⌘⏎`) says "Saving…" while main writes it, when nothing leaves it; saved, the dialog closes
// and focus goes back where it was. A term changed since it opened comes back over the field, theirs
// as it reads, with its other forms where they aren't those written, and "Save mine"; a failure says
// why, with "Try again"; and an answer lost, "Check again", which only looks. While it's saved, and
// while it isn't known whether it was, the fields are held as they are.

import {
  Button,
  Callout,
  CommitName,
  Dialog,
  handOffFocus,
  Input,
  plainName,
  SegmentedControl,
  Ticks,
  type DialogAction,
  type ProblemProps,
} from '@lo/ui';
import { ariaShortcut, keyLabels, parseKeys, systemStrokes } from '@lo/ui/commands';
import { DefinitionPreview } from '@lo/ui/overview';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useStore } from 'zustand';

import { registry } from '../../../window/commands/registry.ts';
import { useAccounts } from '../../accounts/window/shared.ts';
import { useTabState } from '../../tab/window/shared.ts';
import type { TermNow } from '../contract.ts';
import {
  aliasesText,
  changeAliases,
  changeDefinition,
  changedAgo,
  changeName,
  changeWhen,
  charactersIn,
  checkDraftAgain,
  checkEdit,
  closeEdit,
  DEFINITION_LIMIT,
  dialogStateOf,
  discardDraft,
  draftLine,
  editHeld,
  editNotes,
  editStore,
  formsDiffer,
  markedFields,
  namesFor,
  offeredPull,
  saveEdit,
  saveLabel,
  saveOff,
  saveTried,
  shownNotes,
  tooLongBy,
  UNCHECKED,
  wordsOf,
  type EditConflict,
  type EditField,
  type EditNote,
  type EditOpen,
} from './edit.ts';
import { useNow } from './hooks.ts';
import { terms } from './terms.ts';

/** A key written in Lo's notation as this system shows it. */
function labels(keys: string): string[] {
  const { system } = registry();
  return keyLabels(systemStrokes(parseKeys(keys), system), system);
}

/** A key written in Lo's notation as `aria-keyshortcuts` says it, for a screen reader. */
function shortcut(keys: string): string | undefined {
  return ariaShortcut(systemStrokes(parseKeys(keys), registry().system));
}

/** What a definition may hold, as it's written. */
const HOLDS = ['`code`', '[words](code:src/cost.ts#L12)', '[words](term:bucket)'];

/** Whether a key is part of an IME composition, including the keydown that starts one. */
function composing(event: KeyboardEvent): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}

/**
 * Whether `event` is `⌘⏎` on macOS, `Ctrl+⏎` elsewhere: never while an input method composes,
 * whose text isn't in the field until it's committed.
 */
function isSave(event: KeyboardEvent): boolean {
  if (event.key !== 'Enter' || event.altKey || event.shiftKey || composing(event)) return false;
  return registry().system === 'mac'
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
}

/**
 * "Changed by elle-kzn · 2 min ago": who changed the term, by their login, or by the name their
 * commit gave, quoted, cut short and not verified, as a term's byline draws it; and when.
 */
export function Changed({ term, now }: { term: TermNow; now: number }) {
  const { by } = term;
  const when = changedAgo(term, now);
  return (
    <p className="m-0 text-fg text-ui-strong">
      {'login' in by ? (
        `Changed by ${by.login}`
      ) : plainName(by.name) === '' ? (
        'Changed · not verified'
      ) : (
        <>
          Changed by <CommitName name={by.name} /> · not verified
        </>
      )}
      {when !== undefined && ` · ${when}`}
    </p>
  );
}

/**
 * The term changed since the dialog opened: who by and when, then theirs as it reads, and its
 * other forms where they aren't those `written`, which "Save mine" would write over.
 */
function Conflict({
  conflict,
  written,
  now,
}: {
  conflict: EditConflict;
  written: string;
  now: number;
}) {
  const { term } = conflict;
  if (!term) {
    return (
      <Callout tone="warning" role="status">
        This term was deleted elsewhere.
      </Callout>
    );
  }
  return (
    <Callout tone="warning" role="status">
      <Changed term={term} now={now} />
      <div className="mt-4">
        {conflict.read?.ok ? (
          <DefinitionPreview blocks={conflict.read.blocks} />
        ) : (
          <p className="lo-selectable m-0 text-fg">{term.definition}</p>
        )}
      </div>
      {formsDiffer(term, written) && (
        <p className="lo-selectable m-0 mt-4 text-fg-muted text-small">
          {term.aliases.length > 0
            ? `Also written as ${aliasesText(term.aliases)}`
            : 'No other forms'}
        </p>
      )}
    </Callout>
  );
}

/**
 * {@link UNCHECKED}, with "Try again", busy while it reads. Read, the note goes, and focus on its
 * button goes to `save`, the dialog's main button, which it was in the way of.
 */
function Unchecked({ busy, save }: { busy: boolean; save: RefObject<HTMLButtonElement | null> }) {
  const again = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = again.current;
    return () => handOffFocus([button], () => [save.current]);
  }, [save]);
  return (
    <li className="flex items-center gap-8 text-danger text-small">
      <span className="min-w-0">{UNCHECKED}</span>
      <Button
        ref={again}
        variant="ghost"
        size="sm"
        busy={busy}
        onClick={() => void checkDraftAgain()}
      >
        Try again
      </Button>
    </li>
  );
}

/** The notes about a field, under it, if it has any: what dims Save, or what it lacks. */
function Notes({ id, notes }: { id: string; notes: readonly EditNote[] }) {
  if (notes.length === 0) return null;
  return (
    <ul id={id} aria-label="Notes" className="m-0 flex list-none flex-col gap-4 p-0">
      {notes.map(({ text, heard }) => (
        <li key={text} className="text-danger text-small">
          {heard ? <span role="alert">{text}</span> : text}
        </li>
      ))}
    </ul>
  );
}

/**
 * A new term's name: an `Input` of its own, labelled "Term". `field` is the field the dialog focuses
 * as it opens, where that's this one.
 */
function TermField({
  open,
  notes,
  marked,
  field,
}: {
  open: EditOpen;
  notes: readonly EditNote[];
  marked: boolean;
  field: RefObject<HTMLInputElement | null>;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-6">
      <label htmlFor={`${id}-term`} className="text-fg text-ui-strong">
        Term
      </label>
      <Input
        id={`${id}-term`}
        ref={field}
        value={open.term}
        readOnly={editHeld(open)}
        invalid={marked}
        aria-describedby={notes.length > 0 ? `${id}-term-notes` : undefined}
        onChange={(event) => changeName(event.currentTarget.value)}
      />
      <Notes id={`${id}-term-notes`} notes={notes} />
    </div>
  );
}

/** When a term that can wait for pull request `pull` joins the glossary: as that merges, or now. */
function Joins({ open, pull }: { open: EditOpen; pull: number }) {
  const { owner, name } = open.repository;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-12 text-small">
        <span className="font-semibold text-fg">Joins the glossary</span>
        <SegmentedControl
          label="Joins the glossary"
          kind="choice"
          size="sm"
          items={[
            { value: 'merge', label: `When #${pull} merges` },
            { value: 'now', label: 'Now' },
          ]}
          value={open.when}
          disabled={editHeld(open)}
          onChange={changeWhen}
        />
      </div>
      <p role="status" className="m-0 text-fg-muted text-small">
        {open.when === 'merge'
          ? `Readers of #${pull} see it now. It joins the glossary when #${pull} merges.`
          : `Everyone reading ${owner}/${name} sees it at once.`}
      </p>
    </div>
  );
}

/**
 * The dialog's body: everything but its foot. `term` is a new term's field and `field` the
 * definition's, of which the dialog focuses one as it opens, and `aliases` the other forms';
 * `marked`, the fields in Save's way once it has been tried; and `save`, its main button.
 */
function Body({
  open,
  notes,
  marked,
  now,
  term,
  field,
  aliases,
  save,
}: {
  open: EditOpen;
  notes: readonly EditNote[];
  marked: ReadonlySet<EditField>;
  now: number;
  term: RefObject<HTMLInputElement | null>;
  field: RefObject<HTMLTextAreaElement | null>;
  aliases: RefObject<HTMLInputElement | null>;
  save: RefObject<HTMLButtonElement | null>;
}) {
  const id = useId();
  const count = charactersIn(open.definition);
  const over = tooLongBy(open.definition) > 0;
  const read = open.read?.value?.definition;
  const held = editHeld(open);
  const ofTerm = notes.filter(({ about }) => about === 'term');
  const ofDefinition = notes.filter(({ about }) => about === 'definition');
  const pull = offeredPull(open);
  const ofAliases = notes.filter(({ about }) => about === 'aliases');
  const unchecked = notes.some(({ about }) => about === 'reading');
  // Called as the field comes and goes, never again as the dialog draws: the caret goes to the end
  // once, as it opens, and stays where it's put after.
  const placed = useCallback(
    (element: HTMLTextAreaElement | null) => {
      if (element) {
        const end = element.value.length;
        element.setSelectionRange(end, end);
      }
      field.current = element;
    },
    [field],
  );
  return (
    <>
      {open.conflict && <Conflict conflict={open.conflict} written={open.aliases} now={now} />}
      {open.held === 'none' && (
        <TermField open={open} notes={ofTerm} marked={marked.has('term')} field={term} />
      )}
      <div className="flex flex-col gap-6">
        {open.held === 'none' ? (
          <label htmlFor={`${id}-definition`} className="text-fg text-ui-strong">
            Definition
          </label>
        ) : (
          <h3 id={`${id}-term`} className="lo-selectable m-0 text-fg read-h3">
            {open.term}
          </h3>
        )}
        <textarea
          id={`${id}-definition`}
          ref={placed}
          aria-label="Definition"
          aria-invalid={marked.has('definition') ? true : undefined}
          aria-describedby={
            ofDefinition.length > 0 ? `${id}-holds ${id}-definition-notes` : `${id}-holds`
          }
          value={open.definition}
          readOnly={held}
          onChange={(event) => changeDefinition(event.currentTarget.value)}
          onKeyDown={(event) => {
            // One paragraph: `⏎` types nothing, but an input method's commits what it composed.
            if (event.key === 'Enter' && !composing(event) && !isSave(event)) {
              event.preventDefault();
            }
          }}
          className={`grow-3-8 w-full min-w-0 resize-none rounded-sm border bg-bg-well px-8 py-6 text-fg read-comment placeholder:text-fg-subtle read-only:text-fg-muted hover:border-border-strong focus-visible:shadow-ring ${
            marked.has('definition') ? 'border-danger-border' : 'border-border'
          }`}
        />
        <div className="flex items-baseline gap-12 text-fg-subtle text-small">
          <span id={`${id}-holds`} className="min-w-0 flex-1">
            {HOLDS.map((each, index) => (
              <span key={each}>
                {index > 0 && ' '}
                <code className="code-small">{each}</code>
              </span>
            ))}
          </span>
          <span className={`lo-num flex-none ${over ? 'text-danger' : ''}`}>
            {count} / {DEFINITION_LIMIT}
          </span>
        </div>
        <Notes id={`${id}-definition-notes`} notes={ofDefinition} />
      </div>
      <section aria-label="Preview" className="flex flex-col gap-6">
        <h4 className="m-0 label-caps text-fg-muted text-label">Preview</h4>
        <DefinitionPreview
          blocks={read?.ok ? read.blocks : []}
          empty={over ? 'Too long to preview' : 'Nothing to preview'}
        />
      </section>
      <div className="flex flex-col gap-6">
        <label htmlFor={`${id}-aliases`} className="text-fg text-ui-strong">
          Also written as
        </label>
        <Input
          id={`${id}-aliases`}
          ref={aliases}
          value={open.aliases}
          placeholder="buckets, token bucket"
          invalid={marked.has('aliases')}
          aria-describedby={ofAliases.length > 0 ? `${id}-aliases-notes` : undefined}
          readOnly={held}
          onChange={(event) => changeAliases(event.currentTarget.value)}
        />
        <Notes id={`${id}-aliases-notes`} notes={ofAliases} />
      </div>
      {pull !== undefined && <Joins open={open} pull={pull} />}
      {unchecked && (
        // Save is dimmed by it, and Try again is what's to be done about it.
        <ul aria-label="Notes" className="m-0 flex list-none flex-col gap-4 p-0">
          <Unchecked busy={open.rechecking} save={save} />
        </ul>
      )}
      {open.draftAt !== undefined && !held && (
        <p className="m-0 flex items-center gap-8 text-fg-muted text-small">
          <span className="min-w-0 truncate">{draftLine(open.draftAt, now)}</span>
          <Button variant="ghost" size="sm" onClick={discardDraft}>
            Discard draft
          </Button>
        </p>
      )}
    </>
  );
}

/** What the failure over the buttons says. */
function problemOf(open: EditOpen): Omit<ProblemProps, 'layout' | 'action'> | undefined {
  const { step } = open;
  if (step.kind === 'failed') {
    return {
      title: wordsOf(open).failed,
      reason: step.reason === undefined ? undefined : <Ticks text={step.reason} />,
      details: step.details,
    };
  }
  if (step.kind === 'unconfirmed') {
    return {
      title: wordsOf(open).unconfirmed,
      reason: 'GitHub didn’t respond.',
      details: step.details,
    };
  }
  return undefined;
}

/** The dialog, open while the store says. */
export function EditTermDialog(): ReactNode {
  const open = useStore(editStore, (state) => state.open);
  const accounts = useAccounts();
  // The definitions, whose names the notes check what's written against.
  const known = useTabState(terms, open?.tab ?? '');
  const now = useNow(open !== undefined, 30_000);
  const primary = useRef<HTMLButtonElement>(null);
  const term = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const aliases = useRef<HTMLInputElement>(null);
  const isOpen = open !== undefined;

  // A held key that would save does nothing more: a held `⌘⏎` never saves twice.
  useEffect(() => {
    if (!isOpen) return undefined;
    const held = (event: globalThis.KeyboardEvent) => {
      if (event.repeat && event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener('keydown', held, true);
    return () => document.removeEventListener('keydown', held, true);
  }, [isOpen]);

  const notes = open ? editNotes(open, namesFor(open, known)) : [];
  const unconfirmed = open?.step.kind === 'unconfirmed';
  const action: DialogAction | undefined = open && {
    label: saveLabel(open),
    working: wordsOf(open).saving,
    onRun: () => void (unconfirmed ? checkEdit() : saveEdit()),
    keys: labels('cmd+enter'),
    shortcut: shortcut('cmd+enter'),
    disabled: unconfirmed ? undefined : saveOff(open, notes),
    onRefused: () => {
      saveTried();
      const fields = { term, definition: field, aliases };
      const first = markedFields({ ...open, tried: true }, notes)
        .values()
        .next().value;
      if (first !== undefined) fields[first].current?.focus();
    },
    again: unconfirmed ? 'Check again' : undefined,
    unconfirmed,
    busy: open.step.kind === 'unconfirmed' && open.step.checking,
    widest: 'Check again',
  };
  // Who it's saved as is worth saying only where it could be someone else.
  const as =
    open?.login !== undefined && (accounts?.length ?? 0) >= 2 ? `as ${open.login}` : undefined;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(next) => {
        if (!next) closeEdit();
      }}
      title={open && wordsOf(open).title}
      description={as}
      size="md"
      state={open && dialogStateOf(open.step)}
      action={action}
      problem={open && problemOf(open)}
      leaveKeys={labels('esc')}
      mainRef={primary}
      initialFocus={open?.start === 'term' ? term : field}
      onKeyDown={(event) => {
        if (!isSave(event) || event.repeat) return;
        event.preventDefault();
        primary.current?.click();
      }}
      container={document.getElementById('root')}
      testId="edit-term"
    >
      {open && (
        // Each opening draws its own field, which takes the caret to its end once.
        <Body
          key={open.session}
          open={open}
          notes={shownNotes(open, notes)}
          marked={markedFields(open, notes)}
          now={now}
          term={term}
          field={field}
          aliases={aliases}
          save={primary}
        />
      )}
    </Dialog>
  );
}
