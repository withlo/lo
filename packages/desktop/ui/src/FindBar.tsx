import { useLayoutEffect, useRef, useState, type Ref } from 'react';

import { CommandButton } from './CommandButton.tsx';
import type { Found } from './find.ts';
import { HintButton } from './HintButton.tsx';
import { Icon } from './Icon.tsx';
import { Input } from './Input.tsx';
import { useHeld, whenSettled } from './motion.ts';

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
  /** What the view found: nothing for a view with nothing to search yet. */
  found: Found | undefined;
  commands: FindCommands;
  fieldRef?: Ref<HTMLInputElement> | undefined;
  /** It goes under the header pinned over the view's top, as the diff's is. */
  underHeader?: boolean | undefined;
}

/**
 * The find bar, at the top right of the view it searches: a field, which match the reader is at and
 * of how many, and the buttons that step, show what's collapsed and close it. It's over the view and
 * moves none of it, and nothing in it moves as the count changes: what comes, comes before the field.
 * Its buttons leave focus where it is.
 */
export function FindBar({
  open,
  text,
  onText,
  found,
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
  const says = useHeld(open, text === '' || found === undefined ? '' : foundWords(found));
  const more = useHeld(open, found?.more ?? 0);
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
      {more > 0 && (
        <HintButton command={commands.more} chip={false}>
          {counted(more)} more collapsed
        </HintButton>
      )}
      <div className="w-field-w min-w-0">
        <Input
          ref={fieldRef}
          type="text"
          aria-label="Find"
          placeholder="Find"
          autoComplete="off"
          spellCheck={false}
          value={text}
          onChange={(event) => onText(event.target.value)}
        />
      </div>
      <span
        role="status"
        className="lo-num min-w-64 flex-none whitespace-nowrap text-fg-muted text-small"
      >
        {says}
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

/** What was found, in words: "3 of 12", or "12 matches" while the reader is at none of them. */
export function foundWords({ count, over, at }: Found): string {
  if (count === 0) return 'No matches';
  const all = over ? `${counted(count)}+` : counted(count);
  if (at > 0) return `${counted(at)} of ${all}`;
  return count === 1 ? '1 match' : `${all} matches`;
}
