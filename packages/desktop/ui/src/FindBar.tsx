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
 * isn't searched, it says too, whole or in its short form. It's over the view and moves none of it,
 * and nothing in it moves as the count changes: what comes, comes before the field, or under it in
 * a narrow view. Its buttons leave focus where it is.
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
  const { says, more, missed, short } = useHeld(open && !looking, wordsOf(text, found, within));
  if (!open && !shown) return null;
  return (
    <div
      ref={bar}
      role="search"
      aria-label="Find"
      data-lo-scope="find"
      data-ending-style={open ? undefined : ''}
      inert={!open}
      className={`move-pop find-bar rounded-md bg-bg-overlay p-4 text-fg shadow-pop move-pop-down text-ui ${underHeader ? 'mt-file-header-h' : ''}`}
    >
      {(missed !== '' || more !== '') && (
        <div className="flex find-notes items-center gap-8">
          {missed !== '' && <MissedWords whole={missed} short={short} />}
          {more !== '' && (
            <HintButton command={commands.more} chip={false}>
              {more}
            </HintButton>
          )}
        </div>
      )}
      <div className="find-row items-center gap-8">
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
        <span className="lo-num grid whitespace-nowrap text-fg-muted text-small">
          <span role="status" className="col-start-1 row-start-1">
            {slow ? 'Searching…' : says}
          </span>
          {/* The room of the most it says, while the bar has it. */}
          <span aria-hidden="true" className="invisible col-start-1 row-start-1 h-0">
            No matches in code
          </span>
        </span>
        <div className="flex items-center gap-2">
          <Step command={commands.previous} label="Previous match" icon="chevron-up" />
          <Step command={commands.next} label="Next match" icon="chevron-down" />
          <Step command={commands.close} label="Close find" icon="x" />
        </div>
      </div>
    </div>
  );
}

/**
 * What isn't searched: `whole` where the bar has room for that, or else `short`, never cut. A screen
 * reader always hears it whole, and the short form's tooltip says it whole too.
 */
function MissedWords({ whole, short }: { whole: string; short: string }) {
  return (
    <div className="whole-or-short ps-4 text-fg-muted text-small">
      <span aria-hidden="true">{short}</span>
      <Tooltip label={whole} cut>
        <span>
          <span aria-hidden="true">{short}</span>
          <span>{whole}</span>
        </span>
      </Tooltip>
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
  if (text === '' || found === undefined) return { says: '', more: '', missed: '', short: '' };
  const { count, more } = found;
  const collapsed = count === 0 ? 'collapsed' : 'more collapsed';
  const missed = missedWords(found.missed);
  const short = missedInShort(found.missed);
  return {
    says: foundWords(found, within),
    more: more === 0 ? '' : `${counted(more)} ${collapsed}`,
    missed,
    short: short.length < missed.length ? short : missed,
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

/**
 * Each thing that isn't searched, for one of it and for more, the same words where they don't
 * count, and why it isn't.
 */
const MISSED: Readonly<Record<Unsearched, readonly [one: string, more: string, why: string]>> = {
  reading: ['1 file', '# files', 'still to come'],
  leftOut: ['more files', 'more files', 'still to come'],
  code: ['1 code block', '# code blocks', 'still to come'],
  olderReading: ['older events', 'older events', 'still to come'],
  large: ['1 file', '# files', 'too large'],
  failed: ['1 file', '# files', 'not read'],
  unchanged: ['unchanged code', 'unchanged code', 'not read'],
  older: ['older events', 'older events', 'not read'],
  hidden: ['1 hidden comment', '# hidden comments', ''],
  section: ['1 section', '# sections', 'collapsed'],
  row: ['1 row', '# rows', 'collapsed'],
  step: ['1 step’s code', '# steps’ code', 'not searched'],
  figure: ['1 figure', '# figures', 'not searched'],
  comments: ['comments on code', 'comments on code', 'not searched'],
};

/**
 * What a view has that isn't searched, in few words: "2 files still to come · 1 file too large".
 * Neighbours with one reason say it once: "2 steps’ code, 1 figure not searched".
 */
export function missedWords(missed: Missed): string {
  const said: { things: string[]; why: string }[] = [];
  for (const { what, count } of missed) {
    const [one, more, why] = MISSED[what];
    const thing = count === 1 ? one : more.replace('#', counted(count));
    const last = said.at(-1);
    if (last?.why === why) last.things.push(thing);
    else said.push({ things: [thing], why });
  }
  const words = said.map(({ things, why }) => `${things.join(', ')} ${why}`.trim()).join(' · ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The same where there's no room for that: that more is still to come, which the reader can wait
 * for, or else how much isn't searched, where all of it can be counted.
 */
export function missedInShort(missed: Missed): string {
  if (isComing(missed)) return 'More still to come';
  if (missed.some(({ what }) => MISSED[what][0] === MISSED[what][1])) return 'Not all searched';
  const parts = missed.reduce((sum, { count }) => sum + count, 0);
  return `${counted(parts)} ${parts === 1 ? 'part' : 'parts'} not searched`;
}
