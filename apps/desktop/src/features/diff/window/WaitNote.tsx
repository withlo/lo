// What the note over the diff says while the next one waits, ready but for what the reader is at: a
// comment they're writing, or lines they've selected, that it doesn't have, a thread they've opened
// that it doesn't have either, a peek, a file whose lines are slow to come, or something of theirs
// that it comes after by itself, such as a dialog. All but the last have a button that shows it now,
// as `⌘R` does. A press on "your selection" goes back to that, as a key at it does.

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
  /** Goes back to what's selected in the view on screen. */
  onBack: () => void;
}) {
  const refresh = useControl('tab.refresh');
  const revisions = useRevisions(tab);
  const squeezed = useHintsSqueezed();
  const pushed = range === undefined && at !== drawn;
  const name = range ?? (pushed ? revisionLabel(revisions, at ?? '') : undefined);
  const subject = name ?? (pushed ? 'The newest push' : 'The new base');
  const says = `${subject} ${saysOf(waits)}`;
  const text = waits === 'selection' ? `${says} ${SELECTION}` : says;
  const shows = `Show ${name ?? 'latest'}`;
  const keys = refresh?.off === undefined ? refresh?.keys : undefined;
  return (
    <span className="flex min-w-0 items-center gap-8">
      <Tooltip label={text} cut>
        <span role="status" data-fit className="truncate">
          <Glyphs text={says} />
          {waits === 'selection' && (
            <>
              {' '}
              <LinkButton onClick={onBack}>{SELECTION}</LinkButton>
            </>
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

/** What a view waits for that a press goes back to. */
const SELECTION = 'your selection';

/** What the note says of a view that `waits`, after its name, and before what a press goes back to. */
function saysOf(waits: Wait): string {
  if (waits === 'comment') return 'waits for your comment';
  if (waits === 'selection') return 'waits for';
  if (waits === 'thread') return 'waits for the open thread';
  if (waits === 'lines') return 'waits for this file’s lines';
  return 'is ready';
}
