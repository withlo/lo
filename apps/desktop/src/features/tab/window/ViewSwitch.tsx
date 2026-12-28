// The header's view switch: the middle views that have a label, each with its mark, and the key that
// goes to it in its tooltip; the one on screen chosen; and the key that steps through them. With the
// code beside, its thumb covers both views on screen, and a click on either gives that view focus.
// The view a tab opened on isn't chosen until the tab has chosen to stay there. Its thumb slides from
// view to view, but to one the tab went to by itself as it opened, before its wait showed, which it
// goes to at once.

import { SegmentedControl } from '@lo/ui';
import { keyLabels } from '@lo/ui/commands';
import { useLayoutEffect } from 'react';

import { registry, useKeys } from '../../../window/commands/registry.ts';
import { ViewPart, type View } from '../../../window/slots.tsx';
import { focusView, wentAtOnce } from './panels.ts';
import { focusNowhere, showMiddle, type MiddleSwitch, type PullTab } from './shared.ts';

/** A middle view, as the tab lists them. */
type Middle = View<{ tab: PullTab; shown: boolean }> & MiddleSwitch;

/** The first key the command `id` has now, as this system shows it, if it has one. */
function keyOf(id: string): string[] | undefined {
  const [first] = registry().keysOf(id);
  return first && keyLabels(first, registry().system);
}

/**
 * The switch between a pull request's middle views, in the header: each that has a label, with its
 * mark, and the one on screen, `shown`, chosen, the views `onScreen` beside it covered with it. A
 * click on a view on screen gives it focus; on another, it comes into sight in its place, with focus
 * where it was in it. The one that's `choosing` isn't chosen, though it's on screen, and a click on
 * it has the tab stay there. Nothing while fewer than two have one.
 */
export function ViewSwitch({
  tab,
  views,
  shown,
  onScreen,
  choosing,
}: {
  tab: PullTab;
  views: readonly Middle[];
  shown: string | undefined;
  onScreen: readonly string[];
  /** The view the tab opened on, while it's still choosing whether to stay there. */
  choosing?: string | undefined;
}) {
  useKeys();
  const labeled = views.filter((view) => view.label !== undefined);
  const inSwitch = (id: string | undefined) =>
    id !== choosing && labeled.some((view) => view.id === id);
  // A file whole beside a reading view isn't in the switch: the reading view is what it shows. Nor
  // does it show one the tab is still choosing: beside it, the code is.
  const listed = onScreen.filter(inSwitch);
  const chosen = inSwitch(shown) ? shown : listed[0];
  // The view the tab went to by itself as it opened, which the thumb goes to at once, once.
  const jump = chosen !== undefined && wentAtOnce.get(tab.id) === chosen;
  useLayoutEffect(() => {
    if (jump) wentAtOnce.set(tab.id, undefined);
  }, [tab.id, jump]);
  if (labeled.length < 2) return null;
  return (
    <SegmentedControl
      label="View"
      kind="views"
      items={labeled.map((view) => {
        const Mark = view.mark;
        const keys = view.command === undefined ? undefined : keyOf(view.command);
        return {
          value: view.id,
          // Its name again, but for the key it comes with.
          tip: keys === undefined ? null : view.label,
          keys,
          label: (
            <>
              {Mark && (
                <ViewPart id={view.id}>
                  <Mark tab={tab} />
                </ViewPart>
              )}
              {view.label}
            </>
          ),
        };
      })}
      value={chosen}
      current={listed}
      onChange={(id) => {
        // Stayed on, it takes focus as any view on screen does.
        if (id === choosing) {
          showMiddle(tab.id, id);
          focusView(id);
        } else if (!onScreen.includes(id) || !focusView(id)) {
          // Coming alone, it takes the keys as it's drawn, from wherever focus is, as from the tree.
          if (onScreen.length === 1) focusNowhere();
          showMiddle(tab.id, id);
        }
      }}
      keys={keyOf('tab.nextView')}
      jump={jump}
    />
  );
}
