// Which of the threads the panel lists the cursor is on, once `]t` or `[t` took it there, in the
// status bar: "Unresolved thread 4 of 31". It goes as the cursor leaves the thread, or the panel
// lists it no more, as once it's resolved.

import { StatusItem } from '@lo/ui';

import { useRevisions } from '../../revisions/window/shared.ts';
import { useTabState, type PullTab } from '../../tab/window/shared.ts';
import { useFileOrder } from '../../tree/window/shared.ts';
import { stoppedRows, stopSays, useFilter } from './panel.ts';
import { listed } from './threads.ts';

export function StopStatus({ tab }: { tab: PullTab }) {
  const stopped = useTabState(stoppedRows, tab.id);
  const filter = useFilter(tab.id);
  // What the panel's list reads, so the count is drawn again when any of it changes.
  useTabState(listed, tab.id);
  useFileOrder(tab.id);
  useRevisions(tab.id);
  const says = stopped === undefined ? undefined : stopSays(tab.id, stopped, filter);
  return says === undefined ? null : <StatusItem>{says}</StatusItem>;
}
