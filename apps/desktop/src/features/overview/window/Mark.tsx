// The overview's mark in the header's view switch: whether there's an overview, whether it's out of
// date or can't be shown, and one that came after the tab went to another view for want of it,
// until it's seen.

import { Tooltip } from '@lo/ui';

import { useTabState, type PullTab } from '../../tab/window/shared.ts';
import { knownOf, markWords } from './facts.ts';
import { useStanding } from './hooks.ts';
import { offered, openings } from './opening.ts';
import { useOverviewMark } from './shared.ts';

export function OverviewMark({ tab }: { tab: PullTab }) {
  const mark = useOverviewMark(tab.id);
  const known = knownOf(useStanding(tab.id));
  const ready = useTabState(openings, tab.id, (opened) => offered(opened, known));
  // Its room is kept while Lo finds out, so the switch doesn't move as the mark comes.
  if (mark === undefined) {
    return <span className="lo-ovmark lo-ovmark--pending" aria-hidden="true" data-lo-ovmark="" />;
  }
  const words = markWords(mark, ready);
  return (
    <Tooltip label={words}>
      <span
        className={`lo-ovmark lo-ovmark--${mark} ${ready ? 'lo-ovmark--ready move-fill' : ''}`}
        role="img"
        aria-label={words}
        data-lo-ovmark={mark}
      />
    </Tooltip>
  );
}
