// The line under a pull request's tab's diff once every file it shows is viewed: "All 7 files viewed",
// with what's next, each a button for its command: "Approve…", unless you've approved the revision on
// screen, "Submit review…" and "Merge panel". One that can't run now, as "Approve…" on a pull request of
// your own, isn't there. It comes with the last mark, and goes with it where GitHub didn't take it.
// While the diff holds the view it drew, the line stays as it was too. Narrow, it gives up its key
// chips, then its buttons from the last.

import { Glyphs, HintButton, HintRow, Swap, useControl } from '@lo/ui';
import { useLayoutEffect, useMemo, useRef } from 'react';

import { useApproved } from '../../review/window/shared.ts';
import { useViewedMarks, viewedCountIn } from '../../revisions/window/shared.ts';
import { usePull, type PullTab } from '../../tab/window/shared.ts';
import type { FileVersions } from '../contract.ts';

/** What the line reads of a file to find its mark. */
type Shown = Pick<FileVersions, 'path' | 'previous'>;

/** What the line gives up after its key chips, in turn. */
const DROPS = ['drop1', 'drop2'];

/**
 * What the line says of a diff of `total` files, all of them viewed, or of the part of the pull
 * request it shows, `range`, as "r1 → r3".
 */
export function allViewed(total: number, range: string | undefined): string {
  const files =
    total === 1 ? '1 file' : total === 2 ? 'Both files' : `All ${total.toLocaleString('en')} files`;
  return range === undefined ? `${files} viewed` : `${files} in ${range} viewed`;
}

/**
 * The line under tab `tab`'s diff of `files`, none while it isn't known which files changed, or
 * GitHub listed only some; of `range`, where it doesn't show the whole pull request. `held` while the
 * diff holds the view it drew.
 */
export function AllViewed({
  tab,
  files,
  range,
  held,
}: {
  tab: PullTab;
  files: readonly Shown[] | undefined;
  range: string | undefined;
  held: boolean;
}) {
  const marks = useViewedMarks(tab.id);
  const now = useMemo(() => {
    if (files === undefined || files.length === 0) return undefined;
    const { viewed, total } = viewedCountIn(marks, files);
    return viewed === total ? allViewed(total, range) : undefined;
  }, [marks, files, range]);
  const drawn = useRef(now);
  useLayoutEffect(() => {
    if (!held) drawn.current = now;
  });
  const says = held ? drawn.current : now;
  return (
    <div className="relative flex-none">
      <span role="status" className="sr-only">
        {says}
      </span>
      <Swap id={says === undefined ? 'none' : 'viewed'}>
        {says !== undefined && <Line tab={tab} says={says} />}
      </Swap>
    </div>
  );
}

function Line({ tab, says }: { tab: PullTab; says: string }) {
  // Read for its changes: whether each command can run follows the pull request and the account.
  usePull(tab.id);
  const approved = useApproved(tab.id);
  return (
    <HintRow
      className="h-diffnote-h items-center gap-16 border-t border-border-subtle px-16 text-small"
      more={DROPS}
    >
      {/* Heard above, as it comes. */}
      <span aria-hidden="true" className="flex flex-none items-center gap-8">
        <span className="ball ball-viewed" />
        <Glyphs text={says} />
      </span>
      <span className="flex flex-none items-center gap-2">
        {approved !== true && (
          // Only its room, until Lo knows.
          <span className={approved === undefined ? 'invisible contents' : 'contents'}>
            <Next command="review.approve" />
          </span>
        )}
        <Next command="review.submit" drop="drop2" />
        <Next command="merge.panel" drop="drop1" />
      </span>
    </HintRow>
  );
}

/** A button for `command`, while it can run, which the line gives up at `drop`. */
function Next({ command, drop }: { command: string; drop?: string }) {
  const control = useControl(command);
  if (!control || control.off !== undefined) return null;
  return (
    <span data-gives={drop} className="flex flex-none">
      <HintButton command={command} />
    </span>
  );
}
