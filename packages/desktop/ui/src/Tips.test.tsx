// @vitest-environment jsdom
// What a document's links say of where they go, and that one was copied.

import type { Inline, Tree } from '@lo/markdown';
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { cleanUp, render, rerender, tipOf } from '../test/dom.ts';
import { catchFocus } from './commands/focus.ts';
import { COPIED_MS, type CopySaid } from './CopyButton.tsx';
import { TOOLTIP_DELAY } from './Tooltip.tsx';
import { Markdown, type Followed } from './markdown/index.ts';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanUp();
  vi.useRealTimers();
});

const PAGE = 'https://example.com/a';
const LOCAL = 'http://localhost:3000';

/** A line of links, each `[url, words]`. */
function linking(...links: readonly (readonly [string, string])[]): Tree {
  return {
    blocks: [
      {
        kind: 'paragraph',
        children: links.map(([url, words]): Inline => ({
          kind: 'link',
          target: { kind: 'web', url },
          children: [{ kind: 'text', value: words }],
        })),
      },
    ],
    notes: [],
    diagnostics: [],
  };
}

/** Draws one link to `url`, whose address is copied as `did` says when it's followed. */
function drawn(url: string, did?: CopySaid) {
  const follow = vi.fn<(target: Followed, from: Element) => void | Promise<CopySaid>>(() =>
    did === undefined ? undefined : Promise.resolve(did),
  );
  const page = render(<Markdown tree={linking([url, 'here'])} onFollow={follow} />);
  return { page, follow, link: page.querySelector('a')! };
}

const tip = () => document.querySelector('.tooltip');

/** What `change` starts, with the time a tooltip takes to come or go. */
async function after(change: () => void): Promise<void> {
  await act(async () => {
    change();
    // What a link that's copied waits for.
    await Promise.resolve();
    await Promise.resolve();
  });
  act(() => {
    vi.advanceTimersByTime(TOOLTIP_DELAY);
  });
}

/** Lets `ms` go by. */
function pass(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

const mouse = (target: Element, type: string) => () => {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
};
const key = (target: Element, name: string) => () => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
};

describe('a link’s tooltip', () => {
  it('says where the link goes, and describes it so, unless its words are the address', () => {
    const tree = linking([PAGE, 'here'], [PAGE, PAGE], [LOCAL, LOCAL]);
    const page = render(<Markdown tree={tree} />);
    const links = [...page.querySelectorAll('a')];
    const said = [PAGE, undefined, `Copies ${LOCAL}`];
    expect(links.map((link) => tipOf(link))).toEqual(said);
    expect(links.map((link) => link.getAttribute('aria-description') ?? undefined)).toEqual(said);
    expect(page.querySelector('[title], [href]')).toBeNull();
  });

  it('comes at once beside one that’s showing or just went, and after a rest otherwise', () => {
    // Long after those of the tests before.
    vi.advanceTimersByTime(60_000);
    const page = render(<Markdown tree={linking([PAGE, 'here'], [LOCAL, 'there'])} />);
    const [here, there] = [...page.querySelectorAll('a')];
    act(mouse(here!, 'mouseover'));
    pass(TOOLTIP_DELAY - 1);
    expect(tip()).toBeNull();
    pass(1);
    expect(tip()?.textContent).toBe(PAGE);
    act(() => {
      mouse(here!, 'mouseout')();
      mouse(there!, 'mouseover')();
    });
    expect(tip()?.textContent).toBe(`Copies ${LOCAL}`);
    act(mouse(there!, 'mouseout'));
    pass(300);
    expect(tip()).toBeNull();
    act(mouse(here!, 'mouseover'));
    expect(tip()?.textContent).toBe(PAGE);
    act(mouse(here!, 'mouseout'));
    pass(TOOLTIP_DELAY);
    act(mouse(there!, 'mouseover'));
    expect(tip()).toBeNull();
  });

  it('comes for focus a key moved to it, and never for focus put on it', async () => {
    onTestFinished(catchFocus(window));
    const { link } = drawn(PAGE);
    await after(() => link.focus());
    expect(tip()).toBeNull();
    link.blur();
    await after(() => {
      key(document.body, 'Tab')();
      link.focus();
    });
    expect(tip()?.textContent).toBe(PAGE);
    await after(() => link.blur());
    expect(tip()).toBeNull();
  });

  it('goes as the page opens, with Esc, and with its link', async () => {
    const { page, link, follow } = drawn(PAGE);
    await after(mouse(link, 'mouseover'));
    expect(tip()?.textContent).toBe(PAGE);
    await after(mouse(link, 'click'));
    expect(follow).toHaveBeenCalledOnce();
    expect(tip()).toBeNull();

    await after(mouse(link, 'mouseout'));
    await after(mouse(link, 'mouseover'));
    expect(tip()).not.toBeNull();
    await after(key(document.body, 'Escape'));
    expect(tip()).toBeNull();

    await after(mouse(link, 'mouseout'));
    await after(mouse(link, 'mouseover'));
    expect(tip()).not.toBeNull();
    await after(() => rerender(page, <Markdown tree={linking()} />));
    expect(tip()).toBeNull();
  });

  it('says on the link that its address was copied, by a click or ⏎, for two seconds', async () => {
    const { page, link, follow } = drawn(LOCAL, 'copied');
    const heard = () => page.querySelector('[role="status"]')?.textContent;
    await after(mouse(link, 'mouseover'));
    expect(tip()?.textContent).toBe(`Copies ${LOCAL}`);
    // Pressed, it stays until there's something else to say.
    act(mouse(link, 'pointerdown'));
    expect(tip()?.textContent).toBe(`Copies ${LOCAL}`);
    for (const press of [mouse(link, 'click'), key(link, 'Enter')]) {
      await after(press);
      expect(follow).toHaveBeenLastCalledWith({ kind: 'web', url: LOCAL }, link);
      expect([tip()?.textContent, heard()]).toEqual(['Copied link', 'Copied link']);
      // The pointer gone, it's still said for its time.
      await after(mouse(link, 'mouseout'));
      expect(tip()?.textContent).toBe('Copied link');
      await after(() => vi.advanceTimersByTime(COPIED_MS));
      expect([tip(), heard()]).toEqual([null, '']);
    }
  });

  it('says there when the address couldn’t be copied', async () => {
    const { link } = drawn(LOCAL, 'failed');
    await after(mouse(link, 'click'));
    expect(tip()?.textContent).toBe('Couldn’t copy the link');
    expect(tip()?.querySelector('.text-danger')).not.toBeNull();
  });

  it('is one for all the links in a document', async () => {
    const tree = linking([PAGE, 'one'], [`${PAGE}/b`, 'two']);
    const page = render(<Markdown tree={tree} />);
    const [one, two] = [...page.querySelectorAll('a')];
    await after(mouse(one!, 'mouseover'));
    await after(() => {
      mouse(one!, 'mouseout')();
      mouse(two!, 'mouseover')();
    });
    expect([...document.querySelectorAll('.tooltip')].map((each) => each.textContent)).toEqual([
      `${PAGE}/b`,
    ]);
  });
});
