import { cva } from 'class-variance-authority';
import { createContext, useContext, useId, useState, type ReactNode, type Ref } from 'react';

import { Button } from './Button.tsx';
import { Collapse } from './Collapse.tsx';
import { CopyButton, useCopy } from './CopyButton.tsx';
import { Icon } from './Icon.tsx';
import { Key } from './Key.tsx';

/**
 * The one thing to do about a problem. Its label starts with a verb: "Try again". A name that's
 * code stays code in it: "Open `settings.json`".
 */
export interface ProblemAction {
  label: ReactNode;
  onClick: () => void;
  /** Its key, as the system shows each key of it. */
  keys?: readonly string[] | undefined;
  /**
   * It's being done: the button is busy, and says `working`. Pass `false` while it rests, for an
   * action that can be busy, as to a `Button`.
   */
  busy?: boolean | undefined;
  /** What the button says while busy: "Trying again…". */
  working?: string | undefined;
  /**
   * Why it can't be done now, in a few words: "Offline". The button is then dimmed, as a `Button`
   * with a hint is. Pass `null` while it can, for an action that can't at times.
   */
  refused?: string | null | undefined;
  /** The button, for what gives it focus, as details that open on the one thing to do. */
  ref?: Ref<HTMLButtonElement> | undefined;
}

export interface ProblemProps {
  /**
   * What failed, in a few words with no status code in them: "Couldn't fetch the diff". Nothing
   * for one `inline` in what's titled that already, as a panel can be: then it only says why.
   */
  title?: ReactNode;
  /**
   * Why, or what to do about it, in a sentence, and any retry: "Offline. Retrying in 8 s.". What
   * counts down in it is a `Countdown`, so the alert it's in reads the same throughout.
   */
  reason?: ReactNode;
  action?: ProblemAction | undefined;
  /**
   * Other ways on, beside the one thing to do, for a failed view that can also be left: "Open on
   * GitHub", "Close tab". Drawn quieter than `action`, after it; in a status item's details, after
   * Details too, as "Show log" is.
   */
  others?: readonly ProblemAction[] | undefined;
  /**
   * What came back, as it came: the status, GitHub's own words, a path. It stays behind a Details
   * button, with a Copy button, and is the only place raw text shows. Copy goes through the window's
   * `CopyRoute`.
   */
  details?: string | undefined;
  /**
   * Commands that put it right, such as one that installs what's missing: each on its own line,
   * as code, with Copy. Not in a view (`layout="view"`).
   */
  commands?: readonly string[] | undefined;
  /**
   * `view` when a whole view failed and this takes its place, with nothing drawn behind it;
   * `inline` when an action failed, shown by its control: above a dialog's foot, in a panel;
   * `details` in a popover, as a status item's details are, which is its box, so it has none of its
   * own, and each part takes a row of the popover's width.
   */
  layout?: 'view' | 'inline' | 'details' | undefined;
  /**
   * `warn` while it's a wait, not a failure: Lo tries again by itself, or it waits for something
   * else to let go, or to know whether what was sent went. As the status item's amber ball, its
   * triangle and ground are amber. `danger` once it failed. Without one, it's the tone of where it
   * is ({@link ProblemTone}), else `danger`.
   */
  tone?: 'danger' | 'warn' | undefined;
}

/**
 * The tone a `Problem` takes inside it that names none of its own: a dialog's, `warn`, while
 * whether what it sent went isn't known and "Check again" looks.
 */
export const ProblemTone = createContext<'danger' | 'warn'>('danger');

const problem = cva('min-w-0 text-ui', {
  variants: {
    layout: {
      view: 'flex h-full flex-col items-center justify-center gap-12 p-32 text-center',
      inline: 'flex flex-col rounded-md border p-12 text-small',
      details: 'flex flex-col text-small',
    },
    tone: { danger: '', warn: '' },
  },
  compoundVariants: [
    { layout: 'inline', tone: 'danger', class: 'border-danger-border bg-danger-bg' },
    { layout: 'inline', tone: 'warn', class: 'border-warning-border bg-warning-bg' },
  ],
});

const triangle = cva('flex-none', {
  variants: { tone: { danger: 'text-danger', warn: 'text-warning' } },
});

/**
 * Something that went wrong, in one shape wherever it shows: what failed, why, the one
 * thing to do about it, and the raw text behind Details. It's said once, here: no toast or second
 * line repeats it. A screen reader hears what failed and why at once, as an alert, and not its
 * buttons. Nothing in it changes on a timer except through `Countdown`, so the alert is read once.
 */
export function Problem({
  title,
  reason,
  action,
  others = [],
  details,
  commands = [],
  layout = 'inline',
  tone: given,
}: ProblemProps) {
  const around = useContext(ProblemTone);
  const tone = given ?? around;
  const view = layout === 'view';
  const copy = useCopy();
  // In a view, the text sits 12 px under the buttons, in a roomier well with a hairline, since
  // the well's fill is the view's own ground, as the overview's other wells have; inline, under
  // the line, on the problem's own fill.
  const { more, shown } = useDetails(
    details,
    view ? 'pt-12' : 'pt-8',
    view ? 'p-12 inset-ring inset-ring-border' : 'p-8',
  );
  const button = (each: ProblemAction, main: boolean, key?: number) => (
    <Button
      key={key}
      variant={main ? (view ? 'primary' : 'secondary') : 'ghost'}
      size={view ? 'md' : 'sm'}
      ref={each.ref}
      busy={each.busy}
      working={each.working}
      disabled={typeof each.refused === 'string'}
      hint={each.refused}
      onClick={each.onClick}
    >
      {each.label}
      {each.keys && <Key keys={each.keys} decorative />}
    </Button>
  );
  const act = (action || others.length > 0) && (
    <>
      {action && button(action, true)}
      {others.map((each, index) => button(each, false, index))}
    </>
  );
  // Each command whole, on a line that scrolls, not breaks, with Copy at its end.
  const wells = commands.map((command) => (
    <div key={command} className="flex items-center gap-8 rounded-sm bg-bg-well px-8 py-6">
      <pre className="m-0 min-w-0 flex-1 overflow-x-auto whitespace-pre text-fg code-small select-text">
        <code>{command}</code>
      </pre>
      <CopyButton size="sm" onCopy={() => copy(command)} />
    </div>
  ));
  // Beside the small text of a panel's and of details: a view's has none.
  const icon = <Icon name="triangle-exclamation-point" size={12} className={triangle({ tone })} />;
  if (layout === 'details') {
    return (
      <div className={problem({ layout, tone })}>
        <div className="flex flex-col gap-8">
          {/* What failed on its own row, after its triangle, and why under it, full width. */}
          <div role="alert" className="flex flex-col gap-2">
            <p className="m-0 flex items-center gap-8 font-semibold text-fg">
              {icon}
              {title}
            </p>
            {/* The space is for what reads the alert as one run of text; it takes no room. */}
            {reason !== undefined && ' '}
            {reason !== undefined && <p className="m-0 text-fg-muted">{reason}</p>}
          </div>
          {wells}
          {/* One row: the one thing to do first, then Details, then the other ways on; a ghost
            button first sits on the line's edge, as the text above it does. */}
          {(act || more) && (
            <div className={`flex flex-wrap items-center gap-6 ${action ? '' : '-ms-8'}`}>
              {action && button(action, true)}
              {more}
              {others.map((each, index) => button(each, false, index))}
            </div>
          )}
        </div>
        {details !== undefined && shown}
      </div>
    );
  }
  return (
    <div className={problem({ layout, tone })}>
      {view ? (
        // One column, centred, as wide as what failed and why: the buttons under it, and the
        // text behind Details as wide as it, so the text adds no width as it opens.
        <div className="flex max-w-read-measure flex-col items-center gap-12">
          <div role="alert" className="flex flex-col gap-4">
            <p className="m-0 text-title">{title}</p>
            {reason !== undefined && <p className="m-0 text-fg-muted">{reason}</p>}
          </div>
          {(act || more) && (
            <div className="flex flex-col items-center self-stretch">
              <div className="flex items-center gap-8">
                {act}
                {more}
              </div>
              {details !== undefined && <div className="w-0 min-w-full">{shown}</div>}
            </div>
          )}
        </div>
      ) : (
        <div className="flex items-start gap-8">
          <span className="mt-2 flex flex-none">{icon}</span>
          {/* What failed on a line of its own, and why under it. */}
          <div role="alert" className="flex min-w-0 flex-1 flex-col">
            {title !== undefined && <p className="m-0 font-semibold text-fg">{title}</p>}
            {/* The space is for what reads the alert as one run of text; it takes no room. */}
            {title !== undefined && reason !== undefined && ' '}
            {reason !== undefined && (
              <p className={title === undefined ? 'm-0 text-fg' : 'm-0 text-fg-muted'}>{reason}</p>
            )}
          </div>
          {/* On the title's line, and no taller than it, so the box is as deep under its words
              as over them. */}
          {(act || more) && (
            <div className="flex h-1lh flex-none items-center gap-6">
              {more}
              {act}
            </div>
          )}
        </div>
      )}
      {!view && wells.length > 0 && <div className="mt-8 flex flex-col gap-8">{wells}</div>}
      {!view && details !== undefined && shown}
    </div>
  );
}

/**
 * The raw text behind Details, wherever something that failed shows it: `more`, the Details button
 * that opens it, and `shown`, what opens, the text with Copy in a well, under a gap of `gap` inside
 * what opens, so a closed one takes no room. `well` is the well's padding, and a hairline where
 * its fill is the surface it sits on. `open` says whether it's open. Nothing for no `details`.
 */
export function useDetails(
  details: string | undefined,
  gap?: string,
  well = 'p-8',
): { more: ReactNode; shown: ReactNode; open: boolean } {
  const copy = useCopy();
  const [detailed, setDetailed] = useState(false);
  const id = useId();
  if (details === undefined) return { more: null, shown: null, open: false };
  const more = (
    <Button
      variant="ghost"
      size="sm"
      aria-expanded={detailed}
      aria-controls={id}
      onClick={() => setDetailed((was) => !was)}
    >
      Details
    </Button>
  );
  const shown = (
    <div id={id}>
      <Collapse open={detailed}>
        <div className={gap}>
          <div className={`flex items-start gap-8 rounded-sm bg-bg-well text-start ${well}`}>
            <pre className="m-0 problem-details min-w-0 flex-1 overflow-auto wrap-anywhere whitespace-pre-wrap text-fg-muted code-small">
              {details}
            </pre>
            <CopyButton size="sm" onCopy={() => copy(details)} />
          </div>
        </div>
      </Collapse>
    </div>
  );
  return { more, shown, open: detailed };
}
