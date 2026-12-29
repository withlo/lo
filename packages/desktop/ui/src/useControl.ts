import {
  createContext,
  type RefObject,
  useCallback,
  useContext,
  useSyncExternalStore,
} from 'react';

import { controlOf, onCommandsChanged, type CommandControl } from './commands/control.ts';
import type { Target } from './commands/targets.ts';

/** The controls drawn, each as what has it ask again. */
const drawn = new Set<() => void>();
let asking = false;

/**
 * Has every control on screen ask again what to show, before the next paint: once, for however much
 * changes till then, as another view coming on screen changes several things.
 */
export function askControls(): void {
  if (asking) return;
  asking = true;
  // After what React draws for the same change, in a microtask of its own, where the views on
  // screen say which they are.
  queueMicrotask(() =>
    queueMicrotask(() => {
      asking = false;
      for (const ask of drawn) ask();
    }),
  );
}
onCommandsChanged(askControls);

/** Whether the view a control is in is on screen, which `ControlsIn` says. */
export const InView = createContext<Readonly<RefObject<boolean>>>({ current: true });

/** What a control shows, as text that changes only when it does. */
function shownOf(control: CommandControl | undefined): string {
  return control === undefined
    ? ''
    : JSON.stringify([control.label, control.keys, control.shortcut, control.off]);
}

/**
 * What a control for command `id` on `target` shows now, drawn again whenever that changes: as the
 * keymap changes, so it never shows a key the keymap file has moved; as the tab's history does, so
 * Back and Forward dim as soon as there's nowhere to go; and as whether its command can run does.
 * One in a view that's hidden (`ControlsIn`) asks as the view comes back. A change that leaves what
 * it shows as it was draws nothing again, so a bar of tabs that reads one control isn't drawn again
 * at each jump. Nothing for a command that isn't there.
 */
export function useControl(id: string, target?: Target): CommandControl | undefined {
  const inView = useContext(InView);
  const subscribe = useCallback(
    (listener: () => void) => {
      const ask = () => {
        if (inView.current) listener();
      };
      drawn.add(ask);
      return () => {
        drawn.delete(ask);
      };
    },
    [inView],
  );
  useSyncExternalStore(
    subscribe,
    () => shownOf(controlOf(id, target)),
    () => '',
  );
  return controlOf(id, target);
}
