// @vitest-environment jsdom
// A tooltip's own forms, beyond a button's `hint`: a mark's name, and a name cut short.

import { act } from 'react';
import { afterEach, expect, onTestFinished, test, vi } from 'vitest';

import { cleanUp, render, rerender, tipOf } from '../test/dom.ts';
import { catchFocus } from './commands/focus.ts';
import { Glyphs } from './Icon.tsx';
import { Key } from './Key.tsx';
import { StatusItem } from './StatusBar.tsx';
import { Tooltip, TOOLTIP_DELAY } from './Tooltip.tsx';

afterEach(cleanUp);

const PATH = 'src/graphql/cost/estimate.ts';

test('a name cut short shows whole as its tooltip, and only while it’s cut', () => {
  const host = render(
    <Tooltip label={PATH} cut>
      <span className="truncate">{PATH}</span>
    </Tooltip>,
  );
  const name = host.querySelector('span')!;
  // Drawn whole, it has nothing to say again.
  expect(tipOf(name)).toBeUndefined();
  expect(tipOf(name, { cut: true })).toBe(PATH);
});

test('a name with a part cut short, as a path whose folder ellipsizes, shows whole', () => {
  const host = render(
    <Tooltip label={PATH} cut>
      <span>
        <span className="truncate">src/graphql/cost/</span>
        <b>estimate.ts</b>
      </span>
    </Tooltip>,
  );
  const folder = host.querySelector('.truncate')!;
  expect(tipOf(host.querySelector('span')!)).toBeUndefined();
  Object.defineProperty(folder, 'clientWidth', { configurable: true, value: 40 });
  Object.defineProperty(folder, 'scrollWidth', { configurable: true, value: 80 });
  expect(tipOf(host.querySelector('span')!)).toBe(PATH);
});

test('a name with an icon in it, or a key chip, is whole: the character kept for a screen reader is never cut', () => {
  const host = render(
    <>
      <Tooltip label="base → r5 · whole pull request" cut>
        <span id="range">
          <Glyphs text="base → r5 · whole pull request" />
        </span>
      </Tooltip>
      <Tooltip label="Next thread" cut>
        <span id="key">
          Next thread <Key keys={['⇧⏎']} />
        </span>
      </Tooltip>
    </>,
  );
  const hidden = [...host.querySelectorAll('.sr-only')];
  expect(hidden.map((each) => each.textContent)).toEqual(['→', '⇧', '⏎']);
  // A browser draws each in a 1 px box its character always overflows.
  for (const each of hidden) {
    Object.defineProperty(each, 'clientWidth', { configurable: true, value: 1 });
    Object.defineProperty(each, 'scrollWidth', { configurable: true, value: 12 });
  }
  expect(tipOf(host.querySelector('#range')!)).toBeUndefined();
  expect(tipOf(host.querySelector('#key')!)).toBeUndefined();
  // Cut short where it's drawn, it still shows whole.
  expect(tipOf(host.querySelector('#range')!, { cut: true })).toBe(
    'base → r5 · whole pull request',
  );
});

test('a mark shows its name alone, with no key', () => {
  const host = render(
    <Tooltip label="Added">
      <span role="img" aria-label="Added">
        A
      </span>
    </Tooltip>,
  );
  expect(tipOf(host.querySelector('[role="img"]')!)).toBe('Added');
  expect(host.querySelector('[title]')).toBeNull();
});

test('a status item’s label cut short shows whole, and one with a command names it with its key', () => {
  const host = render(
    <>
      <StatusItem>Indexing code · 1,204 / 3,880</StatusItem>
      <StatusItem
        hint="Submit review…"
        hintKeys={['⌘⏎']}
        hintShortcut="Meta+Enter"
        onClick={() => {}}
      >
        2 pending comments
      </StatusItem>
    </>,
  );
  const [text, button] = [...host.querySelectorAll<HTMLElement>('footer *, span, button')].filter(
    (each) => each.parentElement === host,
  );
  expect(text?.tagName).toBe('SPAN');
  expect(tipOf(text!)).toBeUndefined();
  expect(tipOf(text!, { cut: true })).toBe('Indexing code · 1,204 / 3,880');
  expect(button?.tagName).toBe('BUTTON');
  expect(tipOf(button!)).toBe('Submit review…⌘⏎');
  expect(button?.getAttribute('aria-keyshortcuts')).toBe('Meta+Enter');
  expect(host.querySelector('[title]')).toBeNull();
});

/** Three buttons, the second in a row with a tooltip of its own, with the pointer on none. */
function three() {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const host = render(
    <>
      <Tooltip label="One">
        <button id="one">1</button>
      </Tooltip>
      <Tooltip label="Row">
        <div id="row">
          <Tooltip label="Two">
            <button id="two">
              <i>2</i>
            </button>
          </Tooltip>
          <Tooltip label={null}>
            <button id="none">3</button>
          </Tooltip>
        </div>
      </Tooltip>
      <p>Nothing</p>
    </>,
  );
  const at = (where: string): Element => host.querySelector(where)!;
  const send = (where: string, ...types: string[]) => {
    act(() => {
      for (const type of types) {
        // By more than the pixel a hand at rest moves it.
        at(where).dispatchEvent(new MouseEvent(type, { bubbles: true, movementX: 5 }));
      }
    });
  };
  return {
    host,
    at,
    /** Moves the pointer onto something, and rests it there for `time`. */
    onto: (where: string, time = 0) => {
      send(where, 'mouseover', 'mousemove');
      act(() => void vi.advanceTimersByTime(time));
    },
    move: (where: string) => send(where, 'mousemove'),
    press: (where: string) => send(where, 'pointerdown', 'click'),
    rest: (time: number) => act(() => void vi.advanceTimersByTime(time)),
    said: () => [...document.querySelectorAll('.tooltip')].map((each) => each.textContent),
  };
}

test('a tooltip comes once the pointer rests, and the next control’s at once', () => {
  const { onto, move, rest, said } = three();
  onto('#one', TOOLTIP_DELAY - 1);
  expect(said()).toEqual([]);
  // Moving on it starts the wait again.
  move('#one');
  rest(TOOLTIP_DELAY - 1);
  expect(said()).toEqual([]);
  rest(1);
  expect(said()).toEqual(['One']);
  onto('#two i');
  expect(said()).toContain('Two');
  // Soon after one has gone the next still comes at once, and later it waits.
  onto('p', 300);
  onto('#one');
  expect(said()).toContain('One');
  onto('p', 1000);
  onto('#one', TOOLTIP_DELAY - 1);
  expect(said()).toEqual([]);
});

test('a control in another shows its own tooltip, or the one around it where it has none', () => {
  const { onto, rest, said } = three();
  onto('#two i', TOOLTIP_DELAY);
  expect(said()).toEqual(['Two']);
  onto('p', 1000);
  onto('#none', TOOLTIP_DELAY);
  expect(said()).toEqual(['Row']);
  // Onto the row's own ground is the same control still.
  onto('#row');
  rest(TOOLTIP_DELAY);
  expect(said()).toEqual(['Row']);
});

test('a control pressed, or whose tooltip Esc sent away, shows none until the pointer comes back', () => {
  const { onto, move, press, rest, said } = three();
  const stays = (gone: () => void) => {
    onto('p', 1000);
    onto('#one', TOOLTIP_DELAY);
    expect(said()).toEqual(['One']);
    gone();
    rest(1000);
    move('#one');
    rest(TOOLTIP_DELAY);
    expect(said()).toEqual([]);
    onto('p', 1000);
    onto('#one', TOOLTIP_DELAY);
    expect(said()).toEqual(['One']);
  };
  stays(() => press('#one'));
  stays(() => {
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    act(() => void document.body.dispatchEvent(escape));
  });
  // Pressed before it came, it doesn't come.
  onto('p', 1000);
  onto('#one', TOOLTIP_DELAY - 1);
  press('#one');
  rest(TOOLTIP_DELAY);
  expect(said()).toEqual([]);
});

test('a tooltip comes with focus a key moved, and goes with it, but never with focus Lo put there', () => {
  onTestFinished(catchFocus(window));
  const { at, rest, said } = three();
  const focus = (where: string, byKey: boolean) =>
    act(() => {
      const control = at(where);
      if (byKey) {
        control.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      }
      if (control instanceof HTMLElement) control.focus();
    });
  focus('#one', false);
  expect(said()).toEqual([]);
  focus('#two', true);
  expect(said()).toEqual(['Two']);
  // Once what the key did is done.
  rest(1);
  focus('#none', false);
  rest(1000);
  expect(said()).toEqual([]);
});

test('a control that goes while its tooltip shows takes it along, and leaves the next to show', () => {
  const { host, onto, rest, said } = three();
  onto('#one', TOOLTIP_DELAY);
  expect(said()).toEqual(['One']);
  rerender(host, null);
  rest(1000);
  const next = render(
    <Tooltip label="Later">
      <button id="later">4</button>
    </Tooltip>,
  );
  expect(tipOf(next.querySelector('#later')!)).toBe('Later');
});
