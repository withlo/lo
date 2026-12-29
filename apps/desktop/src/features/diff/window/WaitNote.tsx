// What the note over the diff says while the next one waits, ready but for what the reader is at: a
// comment they're writing on lines it doesn't have, something they have in hand that can't go on in
// it, as lines they've selected or a thread they've opened, a file whose lines are slow to come, or
// something of theirs that it comes after by itself, such as a dialog. All but the last have a button
// that shows it now, as `⌘R` does. A press on what they have in hand, as on "your selection", goes
// back to that, wherever they've scrolled since.

import {
  Button,
  Glyphs,
  Key,
  keyAria,
  LinkButton,
  LOADING_SLOW_MS,
  Tooltip,
  useControl,
  useHintsSqueezed,
  useSlow,
} from '@lo/ui';
import { GOES_BACK, type InHand } from '@lo/ui/code';
import { useLayoutEffect, useRef } from 'react';

import { revisionLabel, useRevisions } from '../../revisions/window/shared.ts';
import { LASTING, type Wait } from './waits.ts';

/**
 * What the note over the diff says the next view waits for, `waits` being what it does now: once it
 * has for long enough to see, and until it's there, as it `goes` in, so the note goes in the frame
 * it comes. Nothing for what's moving, which is over in a second.
 */
export function useSaysWait(waits: Wait | undefined, goes: boolean): Wait | undefined {
  const own = waits !== undefined && waits !== 'lines' && waits !== 'moving';
  const seen = useSlow(own);
  // A file's lines are as any load is: the ring says it, until it's slow.
  const slow = useSlow(waits === 'lines', LOADING_SLOW_MS);
  const last = useRef<Wait>(undefined);
  const now = (own && seen) || slow ? waits : undefined;
  const says = now ?? (goes ? last.current : undefined);
  useLayoutEffect(() => {
    last.current = says;
  });
  return says;
}

/**
 * Says what the next view of tab `tab` waits for, with a button that shows it now for what may take
 * long. A comment is kept as a draft then.
 */
export function WaitNote({
  tab,
  waits,
  at,
  range,
  drawn,
  onShow,
  onBack,
}: {
  tab: string;
  waits: Wait;
  /** The head the next view is of. */
  at: string | undefined;
  /** What it compares, where that's two revisions: "r1 → r3". */
  range: string | undefined;
  /** The head on screen. */
  drawn: string | undefined;
  onShow: () => void;
  /** Goes back to `what` the reader has in hand in the view on screen. */
  onBack: (what: keyof InHand) => void;
}) {
  const refresh = useControl('tab.refresh');
  const revisions = useRevisions(tab);
  const squeezed = useHintsSqueezed();
  const pushed = range === undefined && at !== drawn;
  const name = range ?? (pushed ? revisionLabel(revisions, at ?? '') : undefined);
  const subject = name ?? (pushed ? 'The newest push' : 'The new base');
  const held = isInHand(waits) ? waits : undefined;
  // Words in a thread are in sight as long as they're waited for, so there's nowhere to go back to.
  const back = held === 'words' ? undefined : held;
  const text = `${subject} ${saysOf(waits)}`;
  const says = back ? text.slice(0, -IN_HAND[back].length) : text;
  const shows = `Show ${name ?? 'latest'}`;
  const keys = refresh?.off === undefined ? refresh?.keys : undefined;
  return (
    <span className="flex min-w-0 items-center gap-8">
      <Tooltip label={text} cut>
        <span role="status" data-fit className="truncate">
          <Glyphs text={says} />
          {back && (
            <span {...{ [GOES_BACK]: '' }}>
              <LinkButton onClick={() => onBack(back)}>{IN_HAND[back]}</LinkButton>
            </span>
          )}
        </span>
      </Tooltip>
      {LASTING.has(waits) && (
        <Button
          variant="secondary"
          size="sm"
          {...(keys && keyAria(keys, refresh?.shortcut))}
          hint={squeezed ? shows : undefined}
          hintKeys={squeezed ? keys : undefined}
          // Focus stays in the comment until the next view is there.
          onMouseDown={(event) => event.preventDefault()}
          onClick={onShow}
        >
          <Glyphs text={shows} />
          {keys && <Key keys={keys} decorative />}
        </Button>
      )}
    </span>
  );
}

/** What the reader may have in hand, as the note names it. */
const IN_HAND: Readonly<Record<keyof InHand, string>> = {
  selected: 'your selection',
  words: 'your selection',
  threads: 'the open thread',
  peek: 'the open definitions',
  note: 'the open overview note',
};

/** Whether what's waited for is something the reader has in hand. */
function isInHand(waits: Wait): waits is keyof InHand {
  return Object.hasOwn(IN_HAND, waits);
}

/** What the note says of a view that `waits`, after its name. */
function saysOf(waits: Wait): string {
  if (waits === 'comment') return 'waits for your comment';
  if (isInHand(waits)) return `waits for ${IN_HAND[waits]}`;
  if (waits === 'lines') return 'waits for this file’s lines';
  return 'is ready';
}
