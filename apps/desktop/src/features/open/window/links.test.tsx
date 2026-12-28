// @vitest-environment jsdom
// The menu of a link to a web page, in anything the window draws: by a right-click or the menu key on
// the link, ahead of the menu of what it's in.

import type { Tree } from '@lo/markdown';
import { menuSections, NO_TARGET } from '@lo/ui/commands';
import { Markdown } from '@lo/ui/markdown';
import { act, type ReactNode } from 'react';
import { afterEach, beforeAll, expect, onTestFinished, test } from 'vitest';

import {
  closeMenu,
  currentMenu,
  openMenuAtFocus,
  useMenuTarget,
} from '../../../window/commands/menus.tsx';
import { notice } from '../../../window/commands/notices.tsx';
import { createRegistry, registry } from '../../../window/commands/registry.ts';
import { rootIn } from '../../../window/root.tsx';
import { installBridge } from '../../../window/test/bridge.ts';
import feature from './index.ts';

const bridge = installBridge({
  'open.open': () => ({ kind: 'browser' }),
  'tab.openExternal': () => undefined,
  'tab.copy': () => undefined,
});

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  createRegistry(feature.commands, 'mac');
});

afterEach(() => {
  closeMenu();
  bridge.calls.length = 0;
});

/** What a link is in, with a menu of its own. */
function Row({ children }: { children: ReactNode }) {
  return <div {...useMenuTarget(NO_TARGET)}>{children}</div>;
}

/** Draws a line with a link to `url`, and returns the link. */
function linkTo(url: string): HTMLElement {
  const tree: Tree = {
    blocks: [
      {
        kind: 'paragraph',
        children: [
          { kind: 'link', target: { kind: 'web', url }, children: [{ kind: 'text', value: 'it' }] },
        ],
      },
    ],
    notes: [],
    diagnostics: [],
  };
  const host = document.body.appendChild(document.createElement('div'));
  const root = rootIn(host);
  onTestFinished(async () => {
    await act(async () => root.remove());
    host.remove();
  });
  act(() =>
    root.render(
      <Row>
        <Markdown tree={tree} />
      </Row>,
    ),
  );
  return host.querySelector<HTMLElement>('[role="link"]')!;
}

function rightClick(element: Element): MouseEvent {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  act(() => {
    element.dispatchEvent(event);
  });
  return event;
}

/** What the open menu lists. */
function listed(): string[] {
  const target = currentMenu()?.target;
  return target ? menuSections(registry(), target).flatMap((each) => each.map((i) => i.label)) : [];
}

/** Runs what the open menu lists as `label`. */
async function choose(label: string): Promise<void> {
  const { target } = currentMenu()!;
  const item = menuSections(registry(), target)
    .flat()
    .find((each) => each.label === label)!;
  await act(async () => {
    registry().run(item.id, target);
  });
}

test('a link’s right-click opens its page in the browser, a pull request’s too, or copies the address given', async () => {
  const pull = 'https://github.com/rozed-dev/e2e/pull/12';
  expect(rightClick(linkTo(pull)).defaultPrevented).toBe(true);
  expect(listed()).toEqual(['Open on GitHub', 'Copy link']);
  await choose('Open on GitHub');
  await choose('Copy link');
  expect(bridge.calls).toEqual([
    ['tab.openExternal', { url: pull }],
    ['tab.copy', { text: pull }],
  ]);
  expect(notice()).toMatchObject({ title: 'Copied link' });
  closeMenu();
  bridge.calls.length = 0;
  // GitHub writes `http://` before an address with neither: it opens over https, and is copied as given.
  rightClick(linkTo('http://www.example.com/a'));
  expect(listed()).toEqual(['Open in browser', 'Copy link']);
  await choose('Open in browser');
  await choose('Copy link');
  expect(bridge.calls).toEqual([
    ['open.open', { text: 'https://www.example.com/a' }],
    ['tab.copy', { text: 'http://www.example.com/a' }],
  ]);
});

test('an address Lo only copies has only that', () => {
  rightClick(linkTo('http://localhost:3000/'));
  expect(listed()).toEqual(['Copy link']);
});

test('the menu key on a link with focus opens the link’s menu', () => {
  const link = linkTo('https://github.com/rozed-dev/e2e');
  link.focus();
  act(() => {
    openMenuAtFocus();
  });
  expect(currentMenu()).toMatchObject({ target: { kind: 'link' }, keyboard: true });
});

test('a right-click on selected text over a link is the text’s', () => {
  const link = linkTo('https://github.com/rozed-dev/e2e');
  const selected = document.getSelection()!;
  onTestFinished(() => selected.removeAllRanges());
  selected.selectAllChildren(link.parentElement!);
  rightClick(link);
  expect(currentMenu()).toBeUndefined();
  // On macOS, the right-click selected the word it's on.
  selected.selectAllChildren(link);
  rightClick(link);
  expect(currentMenu()?.target.kind).toBe('link');
});
