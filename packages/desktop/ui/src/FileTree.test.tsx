// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { buildCss, hasRule } from '../scripts/stylesheet.ts';
import { cleanUp, click, render, rerender } from '../test/dom.ts';
import {
  FileTree,
  FileTreePanel,
  isRowOnScreen,
  ROW_HEIGHT,
  type FileTreePlace,
  type FileTreeRow,
} from './FileTree.tsx';

afterEach(cleanUp);

const rows: FileTreeRow[] = [
  { kind: 'group', key: 'g', label: 'Source and tests' },
  { kind: 'folder', key: 'src/api', names: ['src', 'api'], depth: 0, open: true, changes: 3 },
  { kind: 'folder', key: 'src/api/old', names: ['old'], depth: 1, open: false, changes: 2 },
  { kind: 'folder', key: 'docs', names: ['docs'], depth: 0, open: true, changes: 0, loading: true },
  {
    kind: 'file',
    key: 'src/api/a.ts',
    name: 'a.ts',
    depth: 1,
    entry: 'file',
    change: 'renamed',
    previous: 'b.ts',
    viewed: 'viewed',
  },
  {
    kind: 'file',
    key: 'gone.ts',
    name: 'gone.ts',
    depth: 0,
    entry: 'symlink',
    change: 'deleted',
    viewed: 'dismissed',
  },
  {
    kind: 'file',
    key: 'pnpm-lock.yaml',
    name: 'pnpm-lock.yaml',
    depth: 0,
    entry: 'file',
    change: 'modified',
    generated: true,
    viewed: 'unviewed',
    folder: 'web',
  },
  { kind: 'file', key: 'README.md', name: 'README.md', depth: 0, entry: 'submodule' },
];

/** An unchanged file's row. */
function fileRow(name: string): FileTreeRow & { kind: 'file' } {
  return { kind: 'file', key: name, name, depth: 0, entry: 'file' };
}

/** `f0` to `f39`'s rows, under `first`'s. */
function fortyFiles(...first: readonly string[]): FileTreeRow[] {
  return [...first, ...Array.from({ length: 40 }, (_, at) => `f${at}`)].map(fileRow);
}

/** The classes of the viewed marks on `row`. */
function balls(row: FileTreeRow): string[] | null {
  return renderToStaticMarkup(<FileTree rows={[row]} />).match(/class="[^"]*\bball\b[^"]*"/g);
}

/** How far the tree in `host` is scrolled, in pixels. */
function scrolledTo(host: HTMLElement): number {
  return host.querySelector('[role="tree"]')!.scrollTop;
}

/** A file's row under this many others. */
function filesAbove(count: number, name: string): FileTreeRow[] {
  return [...Array.from({ length: count }, (_, at) => `a${at}.ts`), name].map(fileRow);
}

function markup(): string {
  return renderToStaticMarkup(
    <FileTreePanel
      viewed={{ viewed: 1, total: 3 }}
      mode="tree"
      modeKeys={['t']}
      changedOnly
      changedOnlyKeys={['f']}
      note="Only the changed files show."
    >
      <FileTree rows={rows} focused="src/api/a.ts" current="src/api/a.ts" aria-label="Files" />
    </FileTreePanel>,
  );
}

describe('FileTree', () => {
  it('says which rows are on its screen, whether or not they’re drawn', () => {
    const tree = document.createElement('div');
    // Not laid out, it can't say one isn't.
    expect(isRowOnScreen(tree, 300)).toBe(true);
    Object.defineProperty(tree, 'clientHeight', { value: ROW_HEIGHT * 10 });
    tree.scrollTop = ROW_HEIGHT * 100.75;
    const on = [100, 101, 109, 110, 111].filter((at) => isRowOnScreen(tree, at));
    expect(on).toEqual([101, 109, 110]);
  });

  it('draws folders, chains, counts and the marks of each change', () => {
    const html = markup();
    expect(html).toContain('role="tree"');
    // A chain on one row, its names split by slashes.
    expect(html).toMatch(/src<\/span><span><span class="[^"]*">\/<\/span>api/);
    // A closed folder's count; an open one has none.
    expect(html).toContain('aria-label="2 changed files"');
    expect(html).not.toContain('aria-label="3 changed files"');
    // A rename's arrow is its icon, with the character beside it for its text.
    expect(html).toContain('<span class="sr-only">←</span> b.ts');
    // Each mark is named, in its tooltip and to a screen reader, and none by a native title.
    expect(html).toContain('aria-label="Changed since viewed"');
    expect(html).toContain('aria-label="Modified"');
    expect(html).not.toContain('title=');
    expect(html).toContain('>gen<');
    expect(html).toContain('aria-current="true"');
    expect(html).toContain('1 / 3');
    expect(html).toContain('Only the changed files show.');
  });

  it('keeps the viewed mark’s place on a changed file until GitHub has said it, so its other marks don’t move', () => {
    const changed = { ...fileRow('a.ts'), change: 'modified' } as const;
    expect(balls(changed)).toEqual(['class="invisible ball"']);
    expect(balls({ ...changed, viewed: 'unviewed' })).toEqual(['class="ball"']);
    expect(balls(fileRow('a.ts'))).toBeNull();
  });

  it('marks the files that changed between two revisions compared, and steps the others back', () => {
    const html = renderToStaticMarkup(
      <FileTree
        comparing
        rows={[
          { ...fileRow('a.ts'), change: 'modified', hit: true },
          { ...fileRow('b.ts'), change: 'modified' },
          fileRow('c.ts'),
        ]}
      />,
    );
    const [a, b, c] = html.split('role="treeitem"').slice(1);
    expect(a).toContain('data-hit=""');
    expect(a).toContain('bg-accent');
    expect(b).not.toContain('data-hit');
    expect(b).toContain('text-fg-dim');
    expect(b).toContain('opacity-45');
    expect(c).not.toContain('data-hit');
    // Not comparing, nothing's marked.
    expect(
      renderToStaticMarkup(
        <FileTree rows={[{ ...fileRow('a.ts'), change: 'modified', hit: true }]} />,
      ),
    ).not.toContain('data-hit');
  });

  it('shows a file’s threads on its row, standing out while any is unresolved', () => {
    const html = renderToStaticMarkup(
      <FileTree
        rows={[
          { ...fileRow('a.ts'), change: 'modified', threads: { total: 3, unresolved: 2 } },
          { ...fileRow('b.ts'), change: 'modified', threads: { total: 1, unresolved: 0 } },
          { ...fileRow('c.ts'), change: 'modified' },
        ]}
      />,
    );
    const [a, b, c] = html.split('role="treeitem"').slice(1);
    expect(a).toContain('aria-label="2 / 3 threads unresolved"');
    expect(a).toContain('data-open=""');
    expect(b).toContain('aria-label="1 resolved thread"');
    expect(b).not.toContain('data-open');
    expect(c).not.toContain('thread');
  });

  it('keeps the row it was asked to bring into view there as rows come above it, until the reader moves in it', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get');
    height.mockReturnValue(ROW_HEIGHT * 10);
    onTestFinished(() => height.mockRestore());
    const reveal = { key: 'z.ts', count: 1 };
    const tree = (above: number) => <FileTree rows={filesAbove(above, 'z.ts')} reveal={reveal} />;
    const host = render(tree(20));
    const scroller = host.querySelector('[role="tree"]')!;
    // At the foot of the ten rows there's room for.
    expect(scroller.scrollTop).toBe(ROW_HEIGHT * 11);
    rerender(host, tree(35));
    expect(scroller.scrollTop).toBe(ROW_HEIGHT * 26);
    scroller.dispatchEvent(new Event('wheel', { bubbles: true }));
    rerender(host, tree(50));
    expect(scroller.scrollTop).toBe(ROW_HEIGHT * 26);
  });

  it('opens where it was left, and otherwise with the file it marks in view, and says where it is as rows come above', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get');
    height.mockReturnValue(ROW_HEIGHT * 10);
    onTestFinished(() => height.mockRestore());
    const at = vi.fn<(place: FileTreePlace) => void>();
    const tree = (
      first: string[],
      place?: FileTreePlace,
      reveal?: { key: string; count: number },
    ) => (
      <FileTree
        rows={fortyFiles(...first)}
        current="f30"
        place={place}
        reveal={reveal}
        onPlace={at}
      />
    );
    const reveal = { key: 'f3', count: 2 };
    const left = render(tree([], { row: 'f12', past: 5, reveals: 2 }, reveal));
    expect(scrolledTo(left)).toBe(ROW_HEIGHT * 12 + 5);
    rerender(left, tree(['a', 'b'], undefined, reveal));
    expect(scrolledTo(left)).toBe(ROW_HEIGHT * 14 + 5);
    expect(at).toHaveBeenLastCalledWith({ row: 'f12', past: 5, reveals: 2 });
    // Asked for a row since, it opens with that in view.
    const asked = render(tree([], { row: 'f12', past: 5, reveals: 1 }, reveal));
    expect(scrolledTo(asked)).toBe(ROW_HEIGHT * 3);
    // The row at the top is gone, or it was never left: the file it marks is.
    const gone = render(tree([], { row: 'gone', past: 5 }));
    expect(scrolledTo(gone)).toBe(ROW_HEIGHT * 21);
    expect(scrolledTo(render(tree([])))).toBe(ROW_HEIGHT * 21);
    // Left at its very top, it's there again, and what comes there shows.
    const top = render(tree([], { past: 0 }));
    expect(scrolledTo(top)).toBe(0);
    expect(at).toHaveBeenLastCalledWith({ row: undefined, past: 0, reveals: undefined });
    rerender(top, tree(['a']));
    expect(scrolledTo(top)).toBe(0);
    expect(scrolledTo(render(tree([], { past: 0, reveals: 1 }, reveal)))).toBe(0);
    expect(scrolledTo(render(tree([], { past: 0 }, { key: 'f30', count: 1 })))).toBe(
      ROW_HEIGHT * 21,
    );
    // Drawn before its rows come, it's been left nowhere yet.
    at.mockClear();
    const none = render(<FileTree rows={[]} current="f30" onPlace={at} />);
    expect(at).not.toHaveBeenCalled();
    rerender(none, tree([]));
    expect(scrolledTo(none)).toBe(ROW_HEIGHT * 21);
  });

  it('draws again only the rows that changed, each with what it says now', () => {
    const drawn: string[] = [];
    /** A file's row, noting each time its name is drawn. */
    const noted = (name: string): FileTreeRow => ({
      ...fileRow(name),
      change: 'modified',
      viewed: 'unviewed',
      get name() {
        drawn.push(name);
        return name;
      },
    });
    const names = ['a.ts', 'b.ts', 'c.ts', 'd.ts'];
    const files = names.map(noted);
    const clicked: string[] = [];
    const tree = (current: string, given = files, by = 'first') => (
      <FileTree rows={given} current={current} onRowClick={(key) => clicked.push(`${by} ${key}`)} />
    );
    const host = render(tree('a.ts'));
    const said = (name: string) => host.querySelector(`[data-key="${name}"]`)!;
    expect(new Set(drawn)).toEqual(new Set(names));
    drawn.length = 0;
    // The file on screen changed: it's the row it was, and the row it is.
    rerender(host, tree('b.ts', files, 'second'));
    expect(new Set(drawn)).toEqual(new Set(['a.ts', 'b.ts']));
    expect(names.map((name) => said(name).getAttribute('aria-current'))).toEqual([
      null,
      'true',
      null,
      null,
    ]);
    // A row drawn before asks what the tree was given last.
    click(said('d.ts'));
    expect(clicked).toEqual(['second d.ts']);
    // Marked viewed, with every row made anew.
    const marked = names.map((name) => ({
      ...fileRow(name),
      change: 'modified' as const,
      viewed: name === 'c.ts' ? ('viewed' as const) : ('unviewed' as const),
      threads: name === 'd.ts' ? { total: 1, unresolved: 1 } : undefined,
    }));
    rerender(host, tree('b.ts', marked));
    expect(names.map((name) => said(name).querySelector('[aria-label="Viewed"]') !== null)).toEqual(
      [false, false, true, false],
    );
    expect(said('d.ts').querySelector('[data-open]')).not.toBeNull();
  });

  it('switches between the tree and review order with the one segmented control, its key after it', () => {
    const html = markup();
    expect(html).toContain('role="tablist" aria-label="File list"');
    const [tree, review] = html.split('role="tab"').slice(1);
    expect(tree).toContain('aria-selected="true"');
    expect(review).toContain('aria-selected="false"');
    expect(html).toMatch(/Review order<\/button><\/div><kbd[^>]*>t<\/kbd>/);
  });

  it('has its count’s line in its head before the count, so the files stay where they are', () => {
    const [before, after] = [undefined, { viewed: 0, total: 1 }].map((viewed) =>
      /<h2[^>]*>Files<\/h2><span class="([^"]*)">(.*?)<\/span><\/div>/.exec(
        renderToStaticMarkup(
          <FileTreePanel viewed={viewed} mode="tree" changedOnly={false}>
            {null}
          </FileTreePanel>,
        ),
      ),
    );
    expect(before?.[1]).toContain('min-h-1lh');
    expect(before?.[1]).toBe(after?.[1]);
    expect(before?.[2]).toBe('');
    expect(after?.[2]).toContain('0 / 1');
  });

  it('dims the toolbar while the files are read, saying why, and keeps it reachable', () => {
    const html = renderToStaticMarkup(
      <FileTreePanel mode="tree" changedOnly={false} waiting>
        {null}
      </FileTreePanel>,
    );
    const [tree, review, changedOnly, ...more] = html.split('<button').slice(1);
    expect(more).toHaveLength(0);
    for (const button of [tree, review, changedOnly]) {
      expect(button).toContain('aria-disabled="true"');
      expect(button).toContain('aria-description="Reading files…"');
      expect(button).not.toMatch(/\sdisabled=""/);
    }
    // The chosen segment is the switch's one stop in the tab order, as any segmented control's is.
    expect(tree).toContain('tabindex="0"');
    expect(changedOnly).not.toContain('tabindex="-1"');
  });

  it("only uses utilities that Lo's stylesheet has, so no spacing is silently dropped", async () => {
    const classes = [
      ...new Set(
        [...markup().matchAll(/class="([^"]*)"/g)].flatMap(([, value]) =>
          (value ?? '').split(/\s+/),
        ),
      ),
    ].filter((name) => name !== '' && !name.startsWith('lo-') && !name.startsWith('group/'));
    // And those the marks of a comparison add, and the row's ring, which only the group marked by
    // the tree's own `group/tree` can switch on.
    classes.push('group-focus-visible/tree:shadow-ring-inset');
    classes.push('opacity-45', '-end-4', 'top-6', 'bottom-6', 'w-2', 'rounded-xs', 'bg-accent');
    expect(classes.length).toBeGreaterThan(30);
    const css = await buildCss(classes);
    expect(classes.filter((name) => !hasRule(css, name))).toEqual([]);
  });
});
