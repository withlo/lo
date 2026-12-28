// The keys the overview's views show on their controls, as this system shows them.

import { keyLabels } from '@lo/ui/commands';

import { registry } from '../../../window/commands/registry.ts';
import type { Without } from './opening.ts';

/** The first key the command `id` has now, the keymap's included, if it has one. */
export function keyOf(id: string): string[] | undefined {
  const [first] = registry().keysOf(id);
  return first && keyLabels(first, registry().system);
}

/** The overview's middle view, among the tab's. */
export const OVERVIEW_VIEW = 'overview.view';

/** The middle views a tab opens on without an overview to show, among the tab's. */
export const WITHOUT_VIEW: Readonly<Record<Without, string>> = {
  timeline: 'timeline.view',
  diff: 'diff.view',
};
