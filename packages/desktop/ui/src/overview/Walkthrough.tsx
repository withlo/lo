import { useLayoutEffect, useRef, type ReactNode } from 'react';

import type { Overview, Walkthrough as WalkthroughNode } from '@lo/artifact';

import { Button } from '../Button.tsx';
import { unsearched } from '../find.ts';
import { MarkdownBlocks } from '../markdown/index.ts';
import { useControl } from '../useControl.ts';
import { PathName } from './CodeBlock.tsx';
import { setStepper } from './moving.ts';
import { lineRange } from './placeholders.tsx';

/** The commands that step a walkthrough back and on, whose keys its buttons' tooltips show. */
const STEP_BACK = 'overview.previousStep';
const STEP_ON = 'overview.nextStep';

/**
 * A walkthrough: its numbered steps beside a code view that follows the current one, `code`, which
 * whoever has the code draws. Its height comes from its title's and its steps' words alone, since the
 * code view's box is the same height whatever it holds, and its head is at every step, so neither the
 * code coming nor another step moves anything. A step clicked, Previous and Next, or the block keys
 * through `stepIn`, ask for another with `step`.
 */
export function Walkthrough({
  node,
  current,
  step,
  code,
}: {
  node: WalkthroughNode;
  current: number;
  step: (index: number) => void;
  code: ReactNode;
}) {
  const count = node.steps.length;
  const shown = node.steps[current];
  // Their keys as the keymap has them now.
  const back = useControl(STEP_BACK)?.keys;
  const on = useControl(STEP_ON)?.keys;
  const first = current === 0;
  const last = current >= count - 1;
  const own = useRef<HTMLDivElement>(null);
  const latest = useRef({ current, count, step });
  latest.current = { current, count, step };
  useLayoutEffect(() => {
    const element = own.current;
    if (!element) return undefined;
    return setStepper(element, (by) => {
      const now = latest.current;
      const next = now.current + by;
      if (next < 0 || next >= now.count) return false;
      now.step(next);
      return true;
    });
  }, []);
  return (
    <div ref={own} className="lo-walk">
      <div className="lo-walk__head">
        <span className="lo-walk__title">{node.title}</span>
        <span className="lo-walk__nav">
          <span
            className="lo-walk__count lo-num"
            // The digits the last step's has and this one's doesn't, for their room.
            data-pad={'0'.repeat(String(count).length - String(current + 1).length)}
          >
            Step {current + 1} of {count}
          </span>
          {/* Dimmed at either end, each says why as its tooltip. */}
          <Button
            variant="ghost"
            size="sm"
            disabled={first}
            hint={first ? 'First step' : 'Previous step'}
            hintKeys={first ? undefined : back}
            onClick={() => step(current - 1)}
          >
            Previous
          </Button>
          <Button
            size="sm"
            disabled={last}
            hint={last ? 'Last step' : 'Next step'}
            hintKeys={last ? undefined : on}
            onClick={() => step(current + 1)}
          >
            Next
          </Button>
        </span>
      </div>
      <div className="lo-walk__body">
        <ol className="lo-walk__steps">
          {node.steps.map((each, index) => (
            <li
              key={index}
              className={index < current ? 'lo-walk__step is-done' : 'lo-walk__step'}
              aria-current={index === current ? 'step' : undefined}
              {...(index === current ? {} : unsearched('step'))}
              onClick={(event) => {
                // A link in the step follows itself.
                if (event.target instanceof Element && event.target.closest('a, button')) return;
                if (index !== current) step(index);
              }}
            >
              <div className="min-w-0 space-y-6">
                <MarkdownBlocks<Overview> blocks={each.children} />
              </div>
            </li>
          ))}
        </ol>
        <div className="lo-walk__code">
          {shown && (
            <div className="lo-walk__codehead">
              <span className="flex min-w-0">
                <span className="min-w-0 truncate">
                  <PathName path={shown.target.path} />
                </span>
                <span className="flex-none">{lineRange(shown.target.lines)}</span>
              </span>
            </div>
          )}
          <div className="lo-walk__view">{code}</div>
        </div>
      </div>
    </div>
  );
}
