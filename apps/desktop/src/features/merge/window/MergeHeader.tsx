// The header's merge status, a dot and one line, and the merge panel that hangs from it, which a click
// on it opens where it was clicked, and `m` at its end. Before the first read it says "Checking…". A
// merge Lo sent shows there from the press: "Merging…", then "Merged", or that it couldn't, and why.

import { MergeStatus } from '@lo/ui';
import { keyLabels } from '@lo/ui/commands';
import { useEffect, useState } from 'react';
import { useStore } from 'zustand';

import { useMenuTarget } from '../../../window/commands/menus.tsx';
import { registry, useKeys } from '../../../window/commands/registry.ts';
import { usePull, useTabState, type PullTab } from '../../tab/window/shared.ts';
import { closePanel, openPanel, STATUS_ROW } from './actions.ts';
import { main } from './main.ts';
import { MergePanel } from './MergePanel.tsx';
import { catchUpQueue, queues } from './queued.ts';
import { sentOf } from './sent.ts';
import { standingLine } from './standing.ts';
import { merging, panels, shipping, statuses, takeStatus } from './store.ts';

/** The first key of command `id`, as this system shows it. */
function keyOf(id: string): string[] | undefined {
  const [first] = registry().keysOf(id);
  return first && keyLabels(first, registry().system);
}

/** Asks main for view `id`'s status, once the window has none for it, as after a reload. */
function catchUp(id: string): void {
  main()
    .state({ id })
    .then((view) => {
      if (!statuses.getState().views.has(id)) takeStatus({ id, view });
    })
    .catch((error: unknown) => console.error('Lo couldn’t ask whether it can merge:', error));
}

/**
 * Whether the pull request the header stands for has just merged, from a status drawn before, with
 * approve and ship's dialog not open to end on the mark's kiss: then the header's dot fills instead.
 */
function useLanded(kind: string | undefined): boolean {
  const [seen, setSeen] = useState(kind);
  const [landed, setLanded] = useState(false);
  if (seen !== kind) {
    setSeen(kind);
    setLanded(kind === 'merged' && seen !== undefined && shipping.getState().dialog === undefined);
  }
  return landed;
}

/** The merge status in a pull request's header, and the merge panel over it. */
export function MergeHeader({ tab }: { tab: PullTab }) {
  useKeys();
  const view = useStore(statuses, (state) => state.views.get(tab.id));
  const queue = useStore(queues, (state) => state.views.get(tab.id));
  // Read for its changes: a merge Lo sent, which may have merged it.
  useStore(merging);
  const open = useTabState(panels, tab.id, (panel) => panel.open);
  const pull = usePull(tab.id);
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const statusMenu = useMenuTarget({ kind: 'row', row: STATUS_ROW });
  useEffect(() => {
    if (!statuses.getState().views.has(tab.id)) catchUp(tab.id);
    if (!queues.getState().views.has(tab.id)) catchUpQueue(tab.id);
    // The panel closes as its tab leaves the screen.
    return () => closePanel(tab.id);
  }, [tab.id]);
  const sent = sentOf(tab);
  const state = pull?.header?.state;
  const ended =
    state === 'merged' || sent?.job.state.kind === 'merged'
      ? 'merged'
      : state === 'closed'
        ? 'closed'
        : undefined;
  const line = standingLine(view, queue, sent, ended);
  const landed = useLanded(line?.kind);
  if (!line) return null;
  return (
    <>
      <span className="contents" {...(line.opens ? statusMenu : {})}>
        <MergeStatus
          kind={line.kind}
          verdict={line.verdict}
          detail={line.detail}
          busy={line.busy}
          keys={keyOf('merge.panel')}
          onClick={
            line.opens
              ? // A key pressed on it is no click, and has no place.
                (event) =>
                  openPanel(tab.id, tab.number, event.detail === 0 ? undefined : event.clientX)
              : undefined
          }
          expanded={line.opens ? open : undefined}
          ref={setButton}
          landed={landed}
        />
      </span>
      <MergePanel tab={tab} view={view} queue={queue} line={line} over={button} />
    </>
  );
}
