// A term as a glossary lists it, wherever one does: an overview's Glossary section and the repo's
// glossary. Three columns: the term with its tags under it, its definition (and the one a Changed
// term replaces), and the row's end controls, its `⋯` and the chevron that expands it. Expanded, the
// definition's column goes on with who it's by, its lock, the other names it goes by, the
// suggestions waiting on it and its earlier definitions. In its own box under 420 px wide it's one
// column: the term and its tags, the end controls on the term's line, then the definition.

import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';

import { Button } from '../Button.tsx';
import { Collapse } from '../Collapse.tsx';
import { runControl } from '../commands/control.ts';
import { CommandButton } from '../CommandButton.tsx';
import { CommitName, plainName } from '../CommitName.tsx';
import { withoutBidi } from '../controls.ts';
import { EmptyState } from '../EmptyState.tsx';
import { handOffFocus, UNFOCUSABLE } from '../focus.ts';
import { LinkButton } from '../LinkButton.tsx';
import { MoreButton } from '../MoreButton.tsx';
import { reveal } from '../reveal.ts';
import { Tag } from '../Tag.tsx';
import { Chevron } from './Chevron.tsx';
import type { TermWriter } from './TermByline.tsx';
import type { TermHint } from './TermCard.tsx';
import { TermBefore, TermTags, type TermMarks } from './TermTags.tsx';

/** How many of a term's earlier definitions show before "Show 12 more". */
export const EARLIER_SHOWN = 5;

/** A definition a merged pull request offered for a locked term. */
export interface TermSuggestion {
  /** What tells it from the term's other suggestions. */
  key: string;
  /** Its definition, as the caller draws it. */
  definition: ReactNode;
  /** Who offered it: a `TermByline`. */
  byline: ReactNode;
  /** "Accept": the command that makes it the term's definition, on this suggestion. */
  accept?: Pick<TermHint, 'command' | 'target'> | undefined;
  /** "Dismiss": the command that drops it, on this suggestion. */
  dismiss?: Pick<TermHint, 'command' | 'target'> | undefined;
  /** Accept or Dismiss is at work on it, until the store shows it: "Accepting…", "Dismissing…". */
  busy?: 'accept' | 'dismiss' | undefined;
  /** The keys of Accept and Dismiss act on it, so its buttons give them: the term's oldest. */
  keyed?: boolean | undefined;
}

/** One of a term's earlier definitions, which an edit, an accepted suggestion or a merge replaced. */
export interface TermEarlier {
  /** What tells it from the term's other earlier definitions. */
  key: string;
  /** The definition, as the caller draws it. */
  definition: ReactNode;
  /** Who it was by: a `TermByline`. */
  byline: ReactNode;
  /**
   * It's the term's definition in the glossary now, which leads its history where neither the
   * row's definition nor its Before is it: after an "In the glossary" tag, and not muted as an
   * earlier one is.
   */
  now?: boolean | undefined;
}

/** What a term's row holds expanded, from the store. */
export interface TermDetails {
  /** Who its definition is by: a `TermByline`. */
  byline?: ReactNode;
  /**
   * Who locked it, as a byline names them, and when, as Lo writes a time past: "Locked by elle-kzn ·
   * 2 d ago".
   */
  locked?: { by: TermWriter; when: string } | undefined;
  /** The other names it goes by: "Also written as buckets, token bucket". */
  aliases?: readonly string[] | undefined;
  /** What merged pull requests offered for it, a locked term: oldest first. */
  suggestions?: readonly TermSuggestion[] | undefined;
  /** Its earlier definitions, newest first. */
  earlier: readonly TermEarlier[];
  /** The store keeps no more of its earlier definitions than these: "Earlier changes aren’t listed." */
  capped?: boolean | undefined;
}

export interface TermRowProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'title'> {
  /** The term, as its definition names it: "bucket". */
  term: string;
  /** Its tags, under it: New or Changed, Locked, and its suggestions. */
  marks?: TermMarks | undefined;
  /** Its definition, as the caller draws it: an overview's own may be several blocks. */
  definition: ReactNode;
  /** On a Changed term, the definition it replaces, under the "Before" tag. */
  before?: ReactNode;
  /** It has a menu, which its `⋯` opens under itself, as a right-click on the row does. */
  menu?: boolean | undefined;
  /**
   * The command its chevron runs, Expand term and then Collapse term, on the term: on a term the
   * store holds. Without it, no chevron, and the room it takes is kept.
   */
  expand?: Pick<TermHint, 'command' | 'target'> | undefined;
  /** It's expanded: what `details` holds shows under its definition. */
  expanded?: boolean | undefined;
  /** What it holds expanded. */
  details?: TermDetails | undefined;
  /**
   * What went wrong with what was asked of it, under its definition: an inline `Problem`. As it
   * comes, it's brought into view, wherever in the row the reader is.
   */
  problem?: ReactNode;
  /**
   * It's in the Ignored group, in `lo-fg-muted`, with "Stop ignoring" in its chevron's place, which
   * calls `onStopIgnoring`.
   */
  ignored?: boolean | undefined;
  onStopIgnoring?: (() => void) | undefined;
  /** Its term is a stop for `Tab`, as in an overview's Glossary section. */
  stop?: boolean | undefined;
  /** The row the keyboard is on, in a list that holds focus itself: the row's chips show. */
  focused?: boolean | undefined;
  /** The row the reader went to from the term in the text, tinted until they move on. */
  reached?: boolean | undefined;
  /** Its term's id, which the term in the text is described by and goes to. */
  termId?: string | undefined;
  /** Its definition's id, which the term in the text is described by. */
  definitionId?: string | undefined;
  /** Its term, the element a `Tab` stops at and a jump to the row focuses. */
  termRef?: Ref<HTMLSpanElement> | undefined;
}

/**
 * A term's row in a glossary. It draws what it's given. Its end controls show on the row under the
 * pointer or with focus, and keep their room otherwise; neither is a stop for `Tab`, since the
 * term's own keys do what they do: `⏎` expands, `Menu` opens its menu. So the term is a button that
 * says whether the row is expanded, which a click on it expands and collapses as its chevron does,
 * and focus in what the row holds expanded goes back to it as the row collapses.
 */
export function TermRow({
  term,
  marks,
  definition,
  before,
  menu = false,
  expand,
  expanded = false,
  details,
  problem,
  ignored = false,
  onStopIgnoring,
  stop = false,
  focused = false,
  reached = false,
  termId,
  definitionId,
  termRef,
  className,
  ...row
}: TermRowProps) {
  const held = useId();
  const name = withoutBidi(term);
  const open = expanded && details !== undefined;
  const failed = problem !== undefined && problem !== null;
  const own = useRef<HTMLSpanElement | null>(null);
  const shown = useRef<HTMLDivElement>(null);
  const lead = useRef<HTMLDivElement>(null);
  const said = useRef<HTMLDivElement>(null);
  // The term is the caller's too, as `termRef`.
  const termElement = useCallback(
    (element: HTMLSpanElement | null) => {
      own.current = element;
      if (typeof termRef === 'function') termRef(element);
      else if (termRef) termRef.current = element;
    },
    [termRef],
  );
  // What's leaving takes no focus: focus in it would fall out of the page, so it goes to the term.
  useLayoutEffect(() => {
    if (open) return;
    const box = shown.current;
    if (box?.contains(box.ownerDocument.activeElement) === true) own.current?.focus();
  }, [open]);
  useSeen(failed, lead, said);
  const tags = <TermTags {...marks} />;
  const tagged =
    marks !== undefined &&
    (marks.mark !== undefined || marks.locked === true || (marks.suggestions ?? 0) > 0);
  return (
    <div
      {...row}
      data-key-scope=""
      data-focused={focused ? '' : undefined}
      data-lo-term-row=""
      className={`lo-term-row group/row ${className ?? ''}`}
    >
      <div
        className={[
          'lo-term-row__grid',
          ignored ? 'is-ignored' : '',
          reached ? 'is-target' : '',
          focused ? 'group-focus-visible/list:shadow-ring-inset' : '',
        ].join(' ')}
      >
        <div className="lo-term-row__head">
          <span
            ref={termElement}
            id={termId}
            tabIndex={stop ? 0 : -1}
            // What `Tab` goes between in an overview's block (`linksIn`).
            data-lo-stop={stop ? '' : undefined}
            // `⏎` on it expands the row, as its chevron does.
            role={expand === undefined ? undefined : 'button'}
            aria-expanded={expand === undefined ? undefined : expanded}
            aria-controls={expand !== undefined && open ? held : undefined}
            className="lo-term-row__term"
            // A click does what its chevron does, as a button's does, but for one that ends a
            // drag selecting its words.
            onClick={
              expand === undefined
                ? undefined
                : (event) => {
                    if (selecting(event.currentTarget)) return;
                    runControl(expand.command, expand.target);
                  }
            }
          >
            {name}
          </span>
          {tagged && <div className="flex flex-wrap gap-6">{tags}</div>}
        </div>
        <div className="lo-term-row__definition">
          <div ref={lead} className="lo-term-row__lead">
            {/* What describes the term in the text: its definition, not what failed. */}
            <div id={definitionId}>
              {definition}
              {before !== undefined && <TermBefore>{before}</TermBefore>}
            </div>
            <Collapse open={failed}>
              {failed && (
                <RowProblem term={own} box={said}>
                  {problem}
                </RowProblem>
              )}
            </Collapse>
          </div>
          <Collapse open={open}>
            {details !== undefined && <Details id={held} details={details} box={shown} />}
          </Collapse>
        </div>
        <div className="lo-term-row__end invisible group-focus-within/row:visible group-hover/row:visible group-data-focused/row:visible">
          {menu && <MoreButton label={`More actions for ${name}`} focusable={false} />}
          {ignored ? (
            <Button variant="ghost" size="sm" {...UNFOCUSABLE} onClick={onStopIgnoring}>
              Stop ignoring
            </Button>
          ) : (
            expand !== undefined && (
              <Chevron
                command={expand}
                open={expanded}
                controls={open ? held : undefined}
                focusable={false}
              />
            )
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * What failed of a change to the term, under its definition. As it goes, as its Try again does,
 * focus in it goes to the term, not to the page.
 */
function RowProblem({
  term,
  box,
  children,
}: {
  term: RefObject<HTMLSpanElement | null>;
  box: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  useLayoutEffect(() => {
    const element = box.current;
    return () => handOffFocus([element], () => [term.current]);
  }, [term, box]);
  return (
    <div ref={box} className="lo-term-row__said pt-8">
      {children}
    </div>
  );
}

/**
 * Brings what failed, `said`, into view as it comes, with the definition it's under (`lead`) where
 * both fit, and keeps it there until it has opened: the pane may have no room to scroll to it before,
 * and an overview scrolls to hold what's under it in place. What's there as the row is drawn moves
 * nothing.
 */
function useSeen(
  failed: boolean,
  lead: RefObject<HTMLDivElement | null>,
  said: RefObject<HTMLDivElement | null>,
): void {
  const was = useRef(failed);
  useLayoutEffect(() => {
    if (failed === was.current) return undefined;
    was.current = failed;
    const [whole, box] = [lead.current, said.current];
    const opening = box?.parentElement;
    if (!failed || !whole || !box || !opening) return undefined;
    const show = () => {
      reveal(whole);
      reveal(box);
    };
    show();
    if (typeof ResizeObserver === 'undefined') return undefined;
    // Told after the overview's own observer of its article, which was there first.
    const watch = new ResizeObserver(() => {
      show();
      if (opening.offsetHeight >= box.offsetHeight) watch.disconnect();
    });
    watch.observe(opening);
    return () => watch.disconnect();
  }, [failed, lead, said]);
}

/** Whether words in `element` are selected, as a drag across them ends. */
function selecting(element: Element): boolean {
  const selection = element.ownerDocument.getSelection();
  return (
    selection !== null &&
    !selection.isCollapsed &&
    selection.rangeCount > 0 &&
    element.contains(selection.getRangeAt(0).commonAncestorContainer)
  );
}

/** What a term's row holds expanded, `lo-sp-8` apart, under its definition. */
function Details({
  id,
  details,
  box,
}: {
  id: string;
  details: TermDetails;
  box: Ref<HTMLDivElement>;
}) {
  const { byline, locked, aliases = [], suggestions = [], earlier, capped = false } = details;
  return (
    <div ref={box} id={id} className="flex flex-col gap-8 pt-8">
      {byline}
      {locked !== undefined && (
        <div className="text-fg-muted text-small">
          Locked by <Locker by={locked.by} /> · <span className="lo-num">{locked.when}</span>
        </div>
      )}
      {aliases.length > 0 && (
        <div className="text-fg-muted text-small">
          Also written as {aliases.map((alias) => withoutBidi(alias)).join(', ')}
        </div>
      )}
      {suggestions.length > 0 && (
        <Part label="Suggestions">
          {suggestions.map((suggestion) => (
            <Suggested key={suggestion.key} suggestion={suggestion} />
          ))}
        </Part>
      )}
      <Earlier earlier={earlier} capped={capped} />
    </div>
  );
}

/**
 * Who locked a term, as a byline names them: a login, or the name a commit gives, which anyone can
 * write, quoted, cut short and "not verified".
 */
function Locker({ by }: { by: TermWriter }) {
  if ('login' in by) return withoutBidi(by.login);
  if (plainName(withoutBidi(by.name)) === '') return 'not verified';
  return (
    <>
      <CommitName name={by.name} /> · not verified
    </>
  );
}

/**
 * A labelled part of what a row holds expanded: Suggestions, History. Its label is `lo-sp-16` under
 * what's before it, and `lo-sp-4` over its own.
 */
function Part({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="mt-8 flex flex-col gap-8">
      <div id={id} className="-mb-4 label-caps text-fg-muted text-label">
        {label}
      </div>
      {children}
    </div>
  );
}

/** A suggestion's Accept and Dismiss, in `element`. */
function actionsOf(element: Element | null): HTMLButtonElement[] {
  return element
    ? [...element.querySelectorAll<HTMLButtonElement>('[data-lo-actions] button')]
    : [];
}

/**
 * A suggestion: its definition and byline, with Accept and Dismiss at its end, or under them where
 * that leaves them too narrow, which give their keys only where the keys act on it. As it goes,
 * accepted or dismissed, focus on its buttons goes to the same button of the suggestion that takes
 * its place, else to the term, not to the page.
 */
function Suggested({ suggestion }: { suggestion: TermSuggestion }) {
  const { definition, byline, accept, dismiss, busy, keyed = false } = suggestion;
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = box.current;
    return () => {
      const list = element?.parentElement;
      if (!element || !list) return;
      const mine = actionsOf(element);
      const at = mine.findIndex((each) => each === element.ownerDocument.activeElement);
      // By its place, since what comes after it may be drawn anew.
      const place = [...list.children].indexOf(element);
      const term = element
        .closest('[data-lo-term-row]')
        ?.querySelector<HTMLElement>('.lo-term-row__term');
      handOffFocus([element], () => {
        const theirs = actionsOf(list.isConnected ? (list.children[place] ?? null) : null);
        return [theirs[Math.max(at, 0)], term];
      });
    };
  }, []);
  return (
    <div ref={box} className="flex flex-wrap items-start gap-x-8 gap-y-6">
      <div className="lo-term-row__offered flex min-w-0 flex-col gap-4">
        <div className="text-fg read-comment">{definition}</div>
        {byline}
      </div>
      <div data-lo-actions="" className="flex flex-none items-start gap-4">
        {accept !== undefined && (
          <CommandButton
            size="sm"
            command={accept.command}
            target={accept.target}
            keyless={!keyed}
            busy={busy === 'accept'}
            working="Accepting…"
          >
            Accept
          </CommandButton>
        )}
        {dismiss !== undefined && (
          <CommandButton
            size="sm"
            command={dismiss.command}
            target={dismiss.target}
            keyless={!keyed}
            busy={busy === 'dismiss'}
            working="Dismissing…"
          >
            Dismiss
          </CommandButton>
        )}
      </div>
    </div>
  );
}

/**
 * A term's earlier definitions: five, then the rest on asking, or none. "Show 12 more" goes once
 * it's pressed, and focus goes on to the first of the rest, where reading goes on.
 */
function Earlier({ earlier, capped }: { earlier: readonly TermEarlier[]; capped: boolean }) {
  const [all, setAll] = useState(false);
  const shown = all ? earlier : earlier.slice(0, EARLIER_SHOWN);
  const rest = earlier.length - shown.length;
  const firstOfRest = useRef<HTMLDivElement>(null);
  const handOn = useRef(false);
  useLayoutEffect(() => {
    if (!handOn.current) return;
    handOn.current = false;
    firstOfRest.current?.focus();
  }, [all]);
  return (
    <Part label="History">
      {earlier.length === 0 ? (
        <EmptyState fit="row" icon="history" title="No earlier definitions" />
      ) : (
        shown.map((entry, at) => {
          const first = all && at === EARLIER_SHOWN;
          return (
            <div
              key={entry.key}
              ref={first ? firstOfRest : undefined}
              tabIndex={first ? -1 : undefined}
              className="flex min-w-0 flex-col gap-4 rounded-xs"
            >
              <div className={`read-comment ${entry.now === true ? '' : 'text-fg-muted'}`}>
                {entry.now === true && (
                  <>
                    <Tag>In the glossary</Tag>{' '}
                  </>
                )}
                {entry.definition}
              </div>
              {entry.byline}
            </div>
          );
        })
      )}
      {rest > 0 && (
        <div>
          <LinkButton
            onClick={() => {
              handOn.current = true;
              setAll(true);
            }}
          >{`Show ${rest.toLocaleString('en-US')} more`}</LinkButton>
        </div>
      )}
      {rest === 0 && capped && (
        <div className="text-fg-subtle text-small">Earlier changes aren’t listed.</div>
      )}
    </Part>
  );
}
