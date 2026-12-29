// The note over a pull request's tab's diff: what it compares, "r3 → r5 · since last opened",
// and what to know about how, such as that it compares across a rebase. It's there only while it has
// something the header doesn't say (`noteOf`), so the whole pull request has its height, and it
// comes and goes in an Open, the diff keeping its lines where they are. One line, which ends with
// Compare revisions, and a ring while the diff waits for its next view. Narrow, it gives up the key
// chips, then Compare revisions, then the note's facts after the first, last first: what it compares
// is never cut. While the diff holds the view it drew, the note says what that view compares, and
// changes with it. Where the next is ready and waits, as for a comment being written, it ends with
// that, and no longer says what's being compared. That goes last: narrow, what the view compares goes
// before it, and its button is never cut. The note is there for it alone where it has nothing else
// to say.

import { Collapse, Glyphs, HintButton, HintRow, Spinner, Tooltip } from '@lo/ui';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef } from 'react';

import { useKeys } from '../../../window/commands/registry.ts';
import { usePull, useTabState, type PullTab } from '../../tab/window/shared.ts';
import { noteOf, type Note as Said } from './model.ts';
import { catchUp, views } from './store.ts';

const tones = {
  plain: 'text-fg-muted',
  info: 'bg-info-bg text-fg',
  warn: 'bg-warning-bg text-fg',
} as const;

export function Note({
  tab,
  held = false,
  waits,
}: {
  tab: PullTab;
  held?: boolean | undefined;
  /** What says that the next view waits, as for a comment, with what shows it now, while it does. */
  waits?: ReactNode;
}) {
  const view = useTabState(views, tab.id);
  const pull = usePull(tab.id);
  useEffect(() => {
    // A run of layers compares no revisions, so it has no comparison to ask for.
    if (tab.run === undefined && views.get(tab.id) === undefined) catchUp(tab.id);
  }, [tab.id, tab.run]);
  // What the view on screen compares, while the diff holds it.
  const drawn = useRef(view);
  useLayoutEffect(() => {
    if (!held) drawn.current = view;
  });
  const of = held ? drawn.current : view;
  const says = Boolean(waits);
  // The bar over a run says what it is, and a tab acting as nobody compares no revisions.
  const none = tab.run !== undefined || pull?.acting?.kind === 'anonymous';
  // What's compared next is there once it waits.
  const note = none ? undefined : noteOf(says && of ? { ...of, pending: null } : of);
  return (
    <Collapse open={note !== undefined || says} className="flex-none">
      {note ? (
        <Bar note={note} held={held} waits={says ? waits : undefined} />
      ) : (
        says && (
          <HintRow className="h-diffnote-h flex-none items-center border-b border-border-subtle px-16 text-fg-muted text-small">
            {waits}
          </HintRow>
        )
      )}
    </Collapse>
  );
}

/** The note `note`, with a ring at its end while the diff is `held`, or what the next `waits` for. */
function Bar({ note, held, waits }: { note: Said; held: boolean; waits: ReactNode }) {
  useKeys();
  const [first = '', ...rest] = note.text.split(FACTS);
  const count = rest.length;
  // What the bar gives up after its key chips: Compare revisions, then the note's facts after its
  // first, last first, each named by its turn, and then the first, for what the next view waits for.
  // A note of as many facts gives up the same steps.
  const gives = waits ? count + 1 : count;
  const steps = useMemo(
    () => ['hint', ...Array.from({ length: gives }, (_, index) => `drop${index + 1}`)],
    [gives],
  );
  return (
    <HintRow
      className={`h-diffnote-h flex-none items-center gap-16 border-b border-border-subtle px-16 text-small ${tones[note.tone]}`}
      more={steps}
    >
      {/* The note is what it says; the bar's controls after it are their own. */}
      <div
        role="note"
        aria-label="Comparison"
        data-lo-diffnote={note.tone}
        className="flex min-w-0 flex-1 items-center"
      >
        <Tooltip label={note.text} cut>
          {/* Never cut: what it compares stays whole, and each fact after it is whole or gone. */}
          <span data-fit className="flex min-w-0 overflow-hidden">
            <span
              data-gives={waits ? `drop${count + 1}` : undefined}
              data-heard
              className="flex-none"
            >
              <Glyphs text={first} />
            </span>
            {rest.map((fact, index) => (
              <span
                // The last fact goes first, and given up, it's still heard.
                data-gives={`drop${count - index}`}
                data-heard
                key={`${index}:${fact}`}
                className="flex-none whitespace-pre"
              >
                {FACTS}
                <Glyphs text={fact} />
              </span>
            ))}
          </span>
        </Tooltip>
      </div>
      <span data-gives="hint" className="flex flex-none">
        <HintButton command="revisions.picker">Compare revisions</HintButton>
      </span>
      {waits ?? (held && <Spinner />)}
    </HintRow>
  );
}

/** What joins the note's facts: "base → r2 · whole pull request". */
const FACTS = ' · ';
