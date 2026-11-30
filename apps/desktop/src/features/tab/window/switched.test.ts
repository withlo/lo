import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { PullView } from '../contract.ts';
import { followLeft, forgetClosed, onSwitch, switching } from './switched.ts';

let stops: (() => void)[] = [];

beforeEach(() => followLeft(({ left }) => void left()));

afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  forgetClosed(new Set());
});

/** What's heard of each view, in order, `taken` as the window takes it. */
function follow(): { heard: string[]; says: (id: string, login: string | undefined) => void } {
  const heard: string[] = [];
  stops.push(
    onSwitch({
      left(view) {
        heard.push(`left ${view}`);
        return { drafts: 1, pending: 0 };
      },
      leave: (view, from, to) => heard.push(`leave ${view} ${from} ${to}`),
      came: (view, to) => heard.push(`came ${view} ${to}`),
    }),
  );
  const says = (id: string, login: string | undefined) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only who it acts as is read.
    const view = {
      id,
      acting: login === undefined ? null : { kind: 'account', login },
    } as PullView;
    switching(view, () => heard.push(`taken ${id}`));
  };
  return { heard, says };
}

it('hears a view’s account change around the window taking it, what’s left counted first', () => {
  const { heard, says } = follow();
  says('a', 'rozed-bot');
  says('a', 'Rozed-Bot');
  expect(heard).toEqual(['taken a', 'taken a']);
  heard.length = 0;
  says('a', 'elle-kzn');
  expect(heard).toEqual(['left a', 'leave a Rozed-Bot elle-kzn', 'taken a', 'came a elle-kzn']);
});

it('asks what’s left only where that’s wanted', () => {
  followLeft(() => undefined);
  const { heard, says } = follow();
  says('a', 'rozed-bot');
  heard.length = 0;
  says('a', 'elle-kzn');
  expect(heard).toEqual(['leave a rozed-bot elle-kzn', 'taken a', 'came a elle-kzn']);
});

it('hears it though the view acted as no one between, and not as it first acts as one', () => {
  const { heard, says } = follow();
  says('a', undefined);
  says('a', 'rozed-bot');
  says('a', undefined);
  expect(heard).toEqual(['taken a', 'taken a', 'taken a']);
  heard.length = 0;
  says('a', 'elle-kzn');
  expect(heard).toContain('leave a rozed-bot elle-kzn');
  // A tab closed, and opened again by its id, starts over.
  forgetClosed(new Set());
  heard.length = 0;
  says('a', 'rozed-bot');
  expect(heard).toEqual(['taken a']);
});

it('takes the account though what follows it fails', () => {
  const logged = vi.spyOn(console, 'error').mockReturnValue();
  stops.push(
    onSwitch({
      left() {
        throw new Error('left');
      },
      leave() {
        throw new Error('leave');
      },
    }),
  );
  const { heard, says } = follow();
  says('a', 'rozed-bot');
  heard.length = 0;
  says('a', 'elle-kzn');
  expect(heard).toEqual(['left a', 'leave a rozed-bot elle-kzn', 'taken a', 'came a elle-kzn']);
  expect(logged).toHaveBeenCalledTimes(2);
  logged.mockRestore();
});
