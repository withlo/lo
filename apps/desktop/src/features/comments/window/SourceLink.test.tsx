// @vitest-environment jsdom
// The name over code a post shows in place of a permalink to it: to its lines in the diff where the
// diff on screen has them, and to GitHub's page everywhere else.

import type { Plain, Tree } from '@lo/markdown';
import { LinkMenu, type LinkPage } from '@lo/ui';
import { Markdown, type MarkdownExtension } from '@lo/ui/markdown';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, describe, expect, it, onTestFinished, test, vi } from 'vitest';

import type { DiffState, FileVersions } from '../../diff/contract.ts';
import type * as Diff from '../../diff/window/shared.ts';
import { linesIn } from './linked.ts';
import { SourceLink } from './SourceLink.tsx';

const diff = vi.hoisted(() => ({
  state: undefined as DiffState | undefined,
  showPlace: vi.fn<typeof Diff.showPlace>(),
}));
vi.mock('../../diff/window/shared.ts', () => ({
  useDiffState: () => diff.state,
  showPlace: diff.showPlace,
}));

const HEAD = 'a'.repeat(40);
const PAGE = 'https://github.com/rozed-dev/e2e/blob';

function changed(path: string): FileVersions {
  return {
    path: { text: path },
    previous: null,
    change: 'modified',
    additions: 1,
    deletions: 1,
    old: null,
    new: null,
    start: 'shown',
    generated: null,
    large: null,
    submodule: null,
    reach: 0,
    conflicted: false,
    since: null,
  };
}

/** The diff at `HEAD`, of the files `paths`. */
function at(...paths: string[]): DiffState {
  return {
    id: 't1',
    at: HEAD,
    comparison: null,
    compareFrom: null,
    since: null,
    waiting: null,
    from: 'github',
    files: paths.map(changed),
    start: null,
    partial: false,
    uncompared: false,
    problem: null,
  };
}

describe('linesIn', () => {
  it('finds a permalink’s lines in the diff at its commit, in a file the diff has', () => {
    const shown = at('src/a b.ts');
    const lines = { commit: HEAD, path: 'src/a b.ts', from: 7, to: 9 };
    expect(linesIn(shown, `${PAGE}/${HEAD}/src/a%20b.ts#L7-L9`)).toEqual(lines);
    expect(linesIn(shown, `${PAGE}/${HEAD}/src/a%20b.ts?plain=1#L9C2-L7C1`)).toEqual(lines);
    expect(linesIn(shown, `${PAGE}/${HEAD}/src/a%20b.ts#L7`)).toEqual({ ...lines, to: 7 });
  });

  it('finds none at another commit, in another file, with no lines, or before there’s a diff', () => {
    const shown = at('a.ts');
    const elsewhere = [
      `${PAGE}/${'b'.repeat(40)}/a.ts#L7`,
      `${PAGE}/main/a.ts#L7`,
      `${PAGE}/${HEAD}/b.ts#L7`,
      `${PAGE}/${HEAD}/a.ts`,
      `${PAGE}/${HEAD}/%zz#L7`,
      `https://github.example/rozed-dev/e2e/blob/${HEAD}/a.ts#L7`,
    ];
    expect(elsewhere.filter((url) => linesIn(shown, url) !== undefined)).toEqual([]);
    expect(linesIn(undefined, `${PAGE}/${HEAD}/a.ts#L7`)).toBeUndefined();
    expect(linesIn({ ...shown, files: null }, `${PAGE}/${HEAD}/a.ts#L7`)).toBeUndefined();
  });
});

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

/** Opens a link's menu, for the page it's to. */
const menu = vi.fn<(page: LinkPage) => boolean>(() => true);

/** Draws a post of view `t1` that shows the code at `url`, and returns the link over it. */
function linkOver(url: string): HTMLElement {
  const tree: Tree = {
    blocks: [{ kind: 'code', text: 'x', from: { url, file: 'e2e/a.ts', line: 7 } }],
    notes: [],
    diagnostics: [],
  };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  act(() =>
    root.render(
      <LinkMenu open={menu}>
        <Markdown tree={tree} extension={EXTENSION} />
      </LinkMenu>,
    ),
  );
  return host.querySelector<HTMLElement>('[role="link"]')!;
}

const EXTENSION: MarkdownExtension<Plain> = {
  source: (from, link) => (
    <SourceLink view="t1" from={from}>
      {link}
    </SourceLink>
  ),
};

test('it goes to the lines in the diff, or to their page on GitHub, and says which', () => {
  diff.state = at('a.ts');
  const link = linkOver(`${PAGE}/${HEAD}/a.ts#L7-L9`);
  expect(link.textContent).toBe('e2e/a.ts');
  expect(link.getAttribute('aria-description')).toBe('Shows lines 7–9 of a.ts in the diff');
  act(() => link.click());
  expect(diff.showPlace.mock.calls).toEqual([['t1', 'a.ts', 7, { from: 7, to: 9 }]]);
  // Its menu has the page on GitHub too, and the way to the lines as the link's own.
  act(() => {
    link.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  });
  const page = menu.mock.lastCall?.[0];
  expect(page).toMatchObject({ url: `${PAGE}/${HEAD}/a.ts#L7-L9` });
  page?.show?.();
  expect(diff.showPlace).toHaveBeenCalledTimes(2);
  const older = linkOver(`${PAGE}/${'b'.repeat(40)}/a.ts#L7-L9`);
  expect(older.textContent).toBe('e2e/a.ts');
  expect(older.getAttribute('aria-description')).toContain('https://github.com/rozed-dev/');
  act(() => older.click());
  expect(diff.showPlace).toHaveBeenCalledTimes(2);
});
