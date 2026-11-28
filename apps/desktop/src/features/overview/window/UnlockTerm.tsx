// Unlock term's question, on a term with suggestions, which unlocking dismisses: how many, and
// that merged pull requests change it again. Unlock term (`⏎`) unlocks it, as the reader saw it:
// suggestions that came since leave it locked, and say so. Cancel (`Esc`) leaves it locked. A held
// key never presses either: while it's open, only a key's first press acts.

import { Dialog } from '@lo/ui';
import { ariaShortcut, keyLabels, parseKeys, systemStrokes } from '@lo/ui/commands';
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useStore } from 'zustand';

import { registry } from '../../../window/commands/registry.ts';
import { cancelUnlock, confirmUnlock, unlockAsking } from './changes.ts';

/** What takes `⏎` for itself: a button, a link or a field. */
const CONTROLS = 'button, a[href], input, textarea, select, [role="button"]';

/** A key written in Lo's notation as this system shows it. */
function labels(keys: string): string[] {
  const { system } = registry();
  return keyLabels(systemStrokes(parseKeys(keys), system), system);
}

/** What unlocking dismisses, and what it lets happen again, as the question says it. */
export function unlockBody(count: number): string {
  const dismissed =
    count === 1 ? 'Its suggestion is dismissed.' : `Its ${count} suggestions are dismissed.`;
  return `${dismissed} Merged pull requests change it again.`;
}

/** The question, open while Unlock term asks on a term with suggestions. */
export function UnlockTermDialog(): ReactNode {
  const asking = useStore(unlockAsking, (state) => state.asking);
  const primary = useRef<HTMLButtonElement>(null);
  const open = asking !== undefined;
  // A held `⏎` repeats: only a key's first press acts while it's open.
  useEffect(() => {
    if (!open) return undefined;
    const held = (event: globalThis.KeyboardEvent) => {
      if (!event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener('keydown', held, true);
    return () => document.removeEventListener('keydown', held, true);
  }, [open]);
  // `⏎` on the dialog itself, where a click leaves focus, presses Unlock term.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' || event.repeat || event.defaultPrevented) return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (event.target instanceof Element && event.target.closest(CONTROLS) !== null) return;
    event.preventDefault();
    primary.current?.click();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) cancelUnlock();
      }}
      title={asking && `Unlock ${asking.term}?`}
      size="sm"
      action={{
        label: 'Unlock term',
        onRun: confirmUnlock,
        keys: labels('enter'),
        shortcut: ariaShortcut(systemStrokes(parseKeys('enter'), registry().system)),
      }}
      leaveKeys={labels('esc')}
      mainRef={primary}
      initialFocus={primary}
      onKeyDown={onKeyDown}
      container={document.getElementById('root')}
      testId="unlock-term"
    >
      {asking && <p className="m-0 text-fg-muted">{unlockBody(asking.dismissing.length)}</p>}
    </Dialog>
  );
}
