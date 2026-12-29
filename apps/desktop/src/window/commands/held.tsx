// The keys held for a command still to come, at the end of a tab's status bar.

import { StatusKeys } from '@lo/ui';
import { useSyncExternalStore } from 'react';

import { registry } from './registry.ts';

const onHeldKeys = (listener: () => void) => registry().onHeldKeys(listener);
const heldKeys = () => registry().heldKeys();

/** The keys held for a command still to come, as `g` before `g x`, or `d` before `d d`. */
export function HeldKeys() {
  const held = useSyncExternalStore(onHeldKeys, heldKeys);
  return held === '' ? null : <StatusKeys keys={held} />;
}
