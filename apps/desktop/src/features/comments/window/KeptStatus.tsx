// What the comments say in a pull request's tab's status bar: how many kept drafts it has, those the
// diff on screen has no place for, "2 kept drafts". A click opens their list over it, a row each,
// where each draft is: "retry.ts · line 41 · r2". A row opens its draft there, on the revision it was
// written on. "Show kept drafts" opens the same list from the palette and the app menu.

import { ContextMenu, pressedByKey, StatusItem, useControl } from '@lo/ui';
import { useEffect, useRef } from 'react';

import { useTabState, type PullTab } from '../../tab/window/shared.ts';
import {
  closeKeptDrafts,
  keptAway,
  keptCount,
  keptList,
  openKeptDraft,
  showKeptDrafts,
} from './boxes.ts';

export function KeptStatus({ tab }: { tab: PullTab }) {
  const { id } = tab;
  const kept = useTabState(keptAway, id);
  const list = useTabState(keptList, id);
  const control = useControl('comments.keptDrafts');
  const item = useRef<HTMLButtonElement>(null);
  // As it was, for as long as it fades.
  const held = useRef(list);
  if (list) held.current = list;
  // One left open as its tab goes off screen doesn't come back with it.
  useEffect(() => () => closeKeptDrafts(id), [id]);
  const count = keptCount(kept);
  if (count === undefined) return null;
  const box = list && item.current?.getBoundingClientRect();
  return (
    <>
      <StatusItem
        ref={item}
        hint={control?.label ?? 'Show kept drafts'}
        hintKeys={control?.keys}
        hintShortcut={control?.shortcut}
        aria-haspopup="menu"
        onClick={(event) => showKeptDrafts(id, pressedByKey(event))}
      >
        {count}
      </StatusItem>
      <ContextMenu
        open={list !== undefined}
        onOpenChange={(next) => {
          if (!next) closeKeptDrafts(id);
        }}
        label="Kept drafts"
        anchor={box && { x: box.left, y: box.top, width: box.width, height: box.height }}
        sections={[kept.map((each) => ({ id: each.box, label: each.where }))]}
        opener={item.current ?? undefined}
        finalFocus={held.current?.from}
        highlightFirst={held.current?.keyed}
        onClosed={(chosen) => {
          if (chosen !== undefined) openKeptDraft(id, chosen);
        }}
        long
      />
    </>
  );
}
