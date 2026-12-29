// @vitest-environment jsdom
// When the controls in a view ask whether their commands can run: once for all that changes at a
// time, and not while the view is hidden.

import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, onTestFinished, test } from 'vitest';

import { commandsChanged, holdRegistry } from './commands/control.ts';
import { defineCommands, handlers } from './commands/declare.ts';
import { Registry } from './commands/registry.ts';
import { ControlsIn } from './ControlsIn.tsx';
import { HintButton } from './HintButton.tsx';

/** The view on screen, which the command goes by, and how often it was asked. */
let view = 'timeline';
let asked = 0;

const declarations = defineCommands('view', {
  open: { label: 'Open', group: 'App', keys: ['o'] },
});

let release = (): void => {};
afterEach(() => {
  release();
  view = 'timeline';
});

/** The timeline, on screen, with a control in it, and what draws `control` in it, `shown` or not. */
function drawView() {
  release = holdRegistry(
    new Registry({
      system: 'mac',
      commands: handlers(declarations, {
        open: {
          run() {},
          enabled() {
            asked += 1;
            return view === 'timeline' || 'Go to the timeline first';
          },
        },
      }),
    }),
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const draw = (shown: boolean, control: ReactNode) =>
    flushSync(() => root.render(<ControlsIn shown={shown}>{control}</ControlsIn>));
  onTestFinished(() => {
    root.unmount();
    host.remove();
  });
  draw(true, FIRST);
  const isOff = () => host.querySelector('button')!.getAttribute('aria-disabled') === 'true';
  return { draw, isOff };
}

/** The control as it's drawn at first, and drawn anew: the same one is only drawn as it asks. */
const FIRST = <HintButton command="view.open" />;
const ANEW = <HintButton command="view.open" />;

/** Runs what's queued for the end of this task, as the window does before it paints, and no more. */
async function endOfTask(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
}

test('a control asks once for all that changes at a time, and shows what that leaves', async () => {
  const { isOff } = drawView();
  await endOfTask();
  asked = 0;
  for (let change = 0; change < 3; change += 1) commandsChanged();
  await endOfTask();
  expect(asked).toBe(1);
  commandsChanged();
  view = 'diff';
  commandsChanged();
  await endOfTask();
  expect(isOff()).toBe(true);
});

test('a control asks nothing as its view goes or while it’s hidden, and is right by the first paint as it’s back', async () => {
  const { draw, isOff } = drawView();
  await endOfTask();
  asked = 0;
  view = 'diff';
  draw(false, FIRST);
  commandsChanged();
  await endOfTask();
  expect(asked).toBe(0);
  expect(isOff()).toBe(false);
  // Drawn while the diff is on screen, it goes by that.
  draw(false, ANEW);
  expect(isOff()).toBe(true);
  view = 'timeline';
  draw(true, ANEW);
  await endOfTask();
  expect(isOff()).toBe(false);
});
