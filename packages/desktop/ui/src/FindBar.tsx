import { useLayoutEffect, useRef, useState, type Ref } from 'react';

import { CommandButton } from './CommandButton.tsx';
import { type Found, isComing, type Missed, type Unsearched } from './find.ts';
import { HintButton } from './HintButton.tsx';
import { Icon } from './Icon.tsx';
import { Input } from './Input.tsx';
import { useSlow } from './Loading.tsx';
import { useHeld, whenSettled } from './motion.ts';
import { Tooltip } from './Tooltip.tsx';

/** The commands a find bar's buttons run, by id. */
export interface FindCommands {
  readonly next: string;
  readonly previous: string;
  /** Shows the matches in what the view has collapsed. */
  readonly more: string;
  readonly close: string;
}

export interface FindBarProps {
  /** Whether it's there: it comes and goes with the Pop move. */
  open: boolean;
  text: string;
  onText: (text: string) => void;
  /** What the view found: nothing for one that hasn't searched yet, or has nothing to. */
  found: Found | undefined;
  /** What of the view is searched, where that isn't all there is to read in it. */
  within?: 'code' | undefined;
  commands: FindCommands;
  fieldRef?: Ref<HTMLInputElement> | undefined;
  /** It goes under the header pinned over the view's top, as the diff's is. */
  underHeader?: boolean | undefined;
}

/**
 * The find bar, at the top right of the view it searches: a field, which match the reader is at and
 * of how many, and the buttons that step, show what's collapsed and close it. What the view has that
 * isn't searched, it says too. It's over the view and moves none of it, and nothing in it moves as
 * the count changes: what comes, comes before the field. Its buttons leave focus where it is.
 */
export function FindBar({
  open,
  text,
  onText,
  found,
  within,
  commands,
  fieldRef,
  underHeader = false,
}: FindBarProps) {
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open || !shown) return undefined;
    return whenSettled(bar.current, () => setShown(false));
  }, [open, shown]);
  const looking = found?.looking === true;
  const slow = useSlow(looking);
  // What it says of the letters before stays for the moment those since take, and what it says as it
  // closes stays until it's gone.
  const { says, more, missed } = useHeld(open && !looking, wordsOf(text, found, within));
  if (!open && !shown) return null;
  return (
    <div
      ref={bar}
      role="search"
      aria-label="Find"
      data-lo-scope="find"
      data-ending-style={open ? undefined : ''}
      inert={!open}
      className={`move-pop find-bar flex items-center gap-8 rounded-md bg-bg-overlay p-4 text-fg shadow-pop move-pop-down text-ui ${underHeader ? 'mt-file-header-h' : ''}`}
    >
      {missed !== '' && (
        <Tooltip label={missed} cut>
          <span className="min-w-0 shrink-first truncate ps-4 text-fg-muted text-small">
            {missed}
          </span>
        </Tooltip>
      )}
      {more !== '' && (
        <HintButton command={commands.more} chip={false}>
          {more}
        </HintButton>
      )}
      <div className="w-field-w min-w-0">
        <Input
          ref={fieldRef}
          type="text"
          aria-label="Find"
          placeholder={within === 'code' ? 'Find in code' : 'Find'}
          autoComplete="off"
          spellCheck={false}
          value={text}
          onChange={(event) => onText(event.target.value)}
        />
      </div>
      <span className="lo-num grid shrink-first text-fg-muted text-small">
        <span role="status" className="col-start-1 row-start-1 whitespace-nowrap">
          {slow ? 'Searching…' : says}
        </span>
        {/* The room of the most it says, while the bar has it. */}
        <span aria-hidden="true" className="invisible col-start-1 row-start-1 h-0">
          No matches in code
        </span>
      </span>
      <div className="flex flex-none items-center gap-2">
        <Step command={commands.previous} label="Previous match" icon="chevron-up" />
        <Step command={commands.next} label="Next match" icon="chevron-down" />
        <Step command={commands.close} label="Close find" icon="x" />
      </div>
    </div>
  );
}

/** One of the bar's icon buttons. A press leaves focus where it is, in the field or the view. */
function Step({
  command,
  label,
  icon,
}: {
  command: string;
  label: string;
  icon: 'chevron-up' | 'chevron-down' | 'x';
}) {
  return (
    <CommandButton
      command={command}
      variant="ghost"
      size="sm"
      icon
      aria-label={label}
      onMouseDown={(event) => event.preventDefault()}
    >
      <Icon name={icon} size={16} />
    </CommandButton>
  );
}

/** A count as it's read: `12,408`. */
function counted(count: number): string {
  return count.toLocaleString('en-US');
}

/** What the bar says of what was found: nothing with nothing typed, or nothing searched yet. */
function wordsOf(text: string, found: Found | undefined, within: 'code' | undefined) {
  if (text === '' || found === undefined) return { says: '', more: '', missed: '' };
  const { count, more, missed } = found;
  const collapsed = count === 0 ? 'collapsed' : 'more collapsed';
  return {
    says: foundWords(found, within),
    more: more === 0 ? '' : `${counted(more)} ${collapsed}`,
    missed: missedWords(missed),
  };
}

/**
 * What was found, in words: "3 of 12", or "12 matches" while the reader is at none of them. There's
 * no match only once all there is to search has been, and `within` says what that is.
 */
export function foundWords({ count, at, more, missed }: Found, within?: 'code'): string {
  if (at > 0) return `${counted(at)} of ${counted(count)}`;
  if (count > 0) return count === 1 ? '1 match' : `${counted(count)} matches`;
  if (more > 0) return 'None shown';
  if (isComing(missed)) return 'No matches so far';
  return within === 'code' ? 'No matches in code' : 'No matches';
}

/** Each thing that isn't searched, for one of it and for more: the same words where they don't count. */
const MISSED: Readonly<Record<Unsearched, readonly [one: string, more: string]>> = {
  reading: ['1 file still to come', '# files still to come'],
  leftOut: ['more files still to come', 'more files still to come'],
  code: ['1 code block still to come', '# code blocks still to come'],
  olderReading: ['older events still to come', 'older events still to come'],
  large: ['1 file too large', '# files too large'],
  failed: ['1 file not read', '# files not read'],
  unchanged: ['unchanged code not read', 'unchanged code not read'],
  older: ['older events not read', 'older events not read'],
  hidden: ['1 hidden comment', '# hidden comments'],
  section: ['1 section collapsed', '# sections collapsed'],
  row: ['1 row collapsed', '# rows collapsed'],
  step: ['1 step’s code not searched', '# steps’ code not searched'],
  figure: ['1 figure not searched', '# figures not searched'],
  comments: ['comments on code not searched', 'comments on code not searched'],
};

/** What a view has that isn't searched, in few words: "2 files still to come · 1 file too large". */
export function missedWords(missed: Missed): string {
  const words = missed
    .map(({ what, count }) => {
      const [one, more] = MISSED[what];
      return count === 1 ? one : more.replace('#', counted(count));
    })
    .join(' · ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
