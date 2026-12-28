// The header's merge status, a dot and one line, and the merge panel that hangs from it, which a click
// on it opens where it was clicked, and `m` at its end. Before the first read it says "Checking…". A
// merge Lo sent shows there from the press: "Checking…" while it's held, "Merging…", then "Merged", with
// the way on to the pull request above it, or that it couldn't, and why. A pull request already
// merged or closed as it's shown has no status: its state, first in the header, says so.

import { Button, MergeStatus } from '@lo/ui';
import { keyLabels } from '@lo/ui/commands';
import { useEffect, useLayoutEffect, useState } from 'react';
import { useStore } from 'zustand';

import { useMenuTarget } from '../../../window/commands/menus.tsx';
import { registry, useKeys } from '../../../window/commands/registry.ts';
import { usePull, useTabState, type PullTab } from '../../tab/window/shared.ts';
import { closePanel, openPanel, STATUS_ROW } from './actions.ts';
import { main } from './main.ts';
import { MergePanel } from './MergePanel.tsx';
import { endedWhy, openPull } from './merging.ts';
import { catchUpQueue, queues } from './queued.ts';
import { headerDrawn, sentOf } from './sent.ts';
import { standingLine } from './standing.ts';
import { merging, panels, shipping, statuses, takeStatus } from './store.ts';
import { readTyped } from './typed.ts';
import { nextOf } from './words.ts';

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
 * approve and ship's dialog not open to end on the mark's kiss: then the header's dot fills instead,
 * and the status stays, until the tab is shown again.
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
    // The panel closes as its tab leaves the screen, and what was pressed in it goes on.
    return () => closePanel(tab.id);
  }, [tab.id]);
  const login = pull?.acting?.kind === 'account' ? pull.acting.login : undefined;
  // What was typed for its commit before is in the panel as it opens.
  useEffect(() => {
    if (login !== undefined) readTyped(tab.id, login);
  }, [tab.id, login]);
  const sent = sentOf(tab);
  const state = pull?.header?.state;
  const ended =
    state === 'merged' || sent?.job.state.kind === 'merged'
      ? 'merged'
      : state === 'closed'
        ? 'closed'
        : undefined;
  const why = sent?.needs ? endedWhy(tab.id, sent.job) : '';
  const line = standingLine(view, queue, sent, ended, why);
  // "Checking…", before the first read, says nothing of where it stood.
  const landed = useLanded(view?.kind === 'known' ? line?.kind : undefined);
  const drawn = line !== undefined;
  // How a merge ended is said in a toast while this isn't here to say it.
  useLayoutEffect(() => (drawn ? headerDrawn(tab.id) : undefined), [drawn, tab.id]);
  if (!line) return null;
  const next = line.kind === 'merged' && sent && !sent.job.earlier ? nextOf(sent.job) : undefined;
  // Over, with nothing more to say than its state does.
  const over = (state === 'merged' || state === 'closed') && !line.opens && !landed;
  return (
    <>
      {!over && (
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
      )}
      {next !== undefined && sent && (
        <Button size="sm" onClick={() => openPull(sent.job, next)}>
          Open #{next}
        </Button>
      )}
      <MergePanel tab={tab} view={view} queue={queue} line={line} over={button} />
    </>
  );
}
