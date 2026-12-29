// The page the file header spec drives: a diff of files whose headers say as much as the fixture's
// do, a folder and a name, counts, tags, threads and a rename, in a box the spec sizes, inline or
// side by side, under Lo's own stylesheet. The spec works it through `window.heads`.

import { diffText } from '@lo/diff';

import {
  createDiffView,
  type DiffFile,
  type DiffLayout,
  type DiffView,
} from '../../src/code/index.ts';

const lines = (count: number, word: string): string[] =>
  Array.from({ length: count }, (_, index) => `${word} ${index + 1}`);
const textOf = (each: readonly string[]): string => `${each.join('\n')}\n`;

const unviewed = 'unviewed' as const;

/**
 * The files, as the narrow views showed them cut: each with lines enough to scroll past, one with a
 * folder far longer than its name.
 */
const FILES: DiffFile[] = [
  {
    id: 'usage',
    path: 'docs/usage.md',
    change: 'modified',
    lines: { old: lines(12, 'old'), new: lines(12, 'new') },
    header: {
      additions: 1,
      deletions: 1,
      change: 'modified',
      viewed: unviewed,
      threads: { total: 1, unresolved: 1 },
    },
  },
  {
    id: 'deep',
    path: 'packages/desktop/ui/src/code/widgets/pin.ts',
    change: 'modified',
    lines: { old: lines(12, 'old'), new: lines(12, 'new') },
    header: { additions: 2, deletions: 2, change: 'modified', viewed: unviewed },
  },
  {
    id: 'wrap',
    path: 'packages/desktop/ui/src/code/a-name-long-enough-to-cut.ts',
    change: 'modified',
    lines: { old: lines(12, 'old'), new: lines(12, 'new') },
    header: {
      additions: 15,
      deletions: 0,
      change: 'modified',
      viewed: 'stale',
      threads: { total: 5, unresolved: 2 },
    },
  },
  {
    id: 'mark',
    path: 'assets/mark.png',
    change: 'modified',
    skip: 'binary',
    header: {
      additions: 0,
      deletions: 0,
      counted: false,
      change: 'modified',
      viewed: unviewed,
      tags: ['binary', '69 B → 73 B'],
    },
  },
  {
    id: 'numbers',
    path: 'numbers.txt',
    change: 'added',
    lines: { old: [], new: lines(12, 'number') },
    header: { additions: 5001, deletions: 0, change: 'added', viewed: unviewed },
  },
  {
    id: 'renamed',
    path: 'src/retry/backoff.ts',
    previousPath: 'src/backoff.ts',
    change: 'modified',
    lines: { old: lines(12, 'old'), new: lines(12, 'new') },
    header: { additions: 18, deletions: 3, change: 'renamed', viewed: unviewed },
  },
];

let shown: DiffView | undefined;
const ignore = (): void => {};

function root(): HTMLElement {
  const found = document.getElementById('root');
  if (!found) throw new Error('The page has no root.');
  return found;
}

/** What one header draws, read from the page as laid out. */
interface Drawn {
  readonly path: string;
  /** Which column's it is, `end` side by side or `both` inline, or `pinned`. */
  readonly part: string;
  /** What it gave up. */
  readonly gaveUp: string;
  /** Where its path starts and ends, from the view's start. */
  readonly from: number;
  readonly to: number;
  /** The folder as drawn, and how wide, if it's drawn. */
  readonly folder: { text: string; width: number; whole: boolean } | undefined;
  readonly name: { text: string; width: number; whole: boolean };
  /** Whether the counts, a rename's old path or the tags are drawn. */
  readonly note: boolean;
  /** Whether everything in the end group is drawn whole, within the band, 8 px short of its end. */
  readonly endWhole: boolean;
  /** Whether the start runs past where it's cut, its folder or name cut short with nothing to show. */
  readonly startFits: boolean;
  /** Whether each thing it draws ends before the next begins: nothing drawn over another. */
  readonly apart: boolean;
  /**
   * Whether the last step it gave up was needed: drawn without it, the band or a group in it runs
   * past its end. None given up is needed.
   */
  readonly needed: boolean;
}

function shownOf(element: Element | null): element is HTMLElement {
  return (
    element instanceof HTMLElement && element.getClientRects().length > 0 && element.offsetWidth > 1
  );
}

/** Whether each of `parts` shown, in order, ends where the next begins or before. */
function apart(parts: readonly Element[]): boolean {
  const boxes = parts.filter(shownOf).map((each) => each.getBoundingClientRect());
  return boxes.every((each, index) => index === 0 || each.left >= boxes[index - 1]!.right - 0.5);
}

/** Whether `row` draws all it has, by its widths and those of each group in it that's whole. */
function fitsNow(row: HTMLElement): boolean {
  return [row, ...row.querySelectorAll<HTMLElement>('[data-fit]')].every(
    (each) => each.scrollWidth <= each.clientWidth,
  );
}

/** Whether the last step `row` gave up was needed: without it, `row` doesn't fit. */
function lastNeeded(row: HTMLElement): boolean {
  const steps = (row.getAttribute('data-gave-up') ?? '').split(' ').filter(Boolean);
  if (steps.length === 0) return true;
  const fewer = steps.slice(0, -1).join(' ');
  if (fewer === '') row.removeAttribute('data-gave-up');
  else row.setAttribute('data-gave-up', fewer);
  const fits = fitsNow(row);
  row.setAttribute('data-gave-up', steps.join(' '));
  return !fits;
}

function read(head: HTMLElement, part: string): Drawn {
  const folder = head.querySelector<HTMLElement>('.lo-path__dir');
  const name = head.querySelector<HTMLElement>('.lo-path b')!;
  const end = head.querySelector<HTMLElement>('.lo-filehead__end')!;
  const start = head.querySelector<HTMLElement>('.lo-diffhead__start')!;
  const path = head.querySelector('.lo-path')!.getBoundingClientRect();
  const { left } = root().getBoundingClientRect();
  const band = head.getBoundingClientRect();
  const notes = [
    ...head.querySelectorAll<HTMLElement>('.lo-stat, .lo-path__was, .lo-diffhead__tags'),
  ];
  return {
    path: head.dataset.path ?? '',
    part,
    gaveUp: head.getAttribute('data-gave-up') ?? '',
    from: path.left - left,
    to: path.right - left,
    folder: shownOf(folder)
      ? {
          text: folder.textContent ?? '',
          width: folder.getBoundingClientRect().width,
          whole: folder.scrollWidth <= folder.clientWidth,
        }
      : undefined,
    name: {
      text: name.textContent ?? '',
      width: name.getBoundingClientRect().width,
      whole: name.scrollWidth <= name.clientWidth,
    },
    note: notes.some(shownOf),
    endWhole:
      end.scrollWidth <= end.clientWidth &&
      [...end.children].every((each) => {
        if (!shownOf(each)) return true;
        const { right } = each.getBoundingClientRect();
        return right <= band.right - 7.5 && right <= end.getBoundingClientRect().right + 0.5;
      }),
    startFits: start.scrollWidth <= start.clientWidth,
    apart: apart([
      ...[...start.children].flatMap((each) =>
        each.classList.contains('lo-path') ? [...each.children] : [each],
      ),
      ...end.children,
    ]),
    needed: lastNeeded(head),
  };
}

const heads = {
  /** Draws the diff in `layout`, in a box `width` pixels wide. */
  open(layout: DiffLayout, width: number): void {
    root().style.width = `${width}px`;
    shown?.destroy();
    shown = createDiffView(
      root(),
      { files: FILES, layout, vimKeys: [], nonce: 'heads' },
      { cursor: ignore, mode: ignore, file: ignore, jumped: ignore, load: ignore, menu: ignore },
    );
    for (const file of FILES) {
      if (file.lines) {
        const before = file.lines.old.length === 0 ? undefined : textOf(file.lines.old);
        shown.setDiff(file.id, diffText(before, textOf(file.lines.new)));
      }
    }
  },
  /**
   * Draws the diff as `open` does, `down` pixels down the page, on line `line` of file `file` if it's
   * given, and says of each of its first frames whether a header is pinned, and where the path of
   * the first one drawn and the code start, from the view's start.
   */
  async opening(
    layout: DiffLayout,
    width: number,
    down: number,
    at?: { file: string; line: number },
  ): Promise<{ pinned: string | undefined; path: number; code: number }[]> {
    root().style.marginTop = `${down}px`;
    heads.open(layout, width);
    if (at) shown?.reveal({ kind: 'line', at: { ...at, side: 'new' } });
    const painted = [];
    for (let frame = 0; frame < 4; frame += 1) {
      await window.waits.frames('the diff to be painted');
      // By its next task, a frame's style, layout and measures are done.
      await new Promise((resolve) => setTimeout(resolve));
      const { left } = root().getBoundingClientRect();
      const [first, pinned] = ['.cm-editor:not([hidden])', '.lo-diffpin:not([hidden])'].map(
        (each) => document.querySelector(`${each} .lo-diffhead:not(.lo-diffhead--start)`),
      );
      const path = (pinned ?? first)!.querySelector('.lo-path')!;
      const code = document.querySelector('.lo-diffview .cm-editor:not([hidden]) .cm-content')!;
      painted.push({
        pinned: pinned instanceof HTMLElement ? pinned.dataset.path : undefined,
        path: path.getBoundingClientRect().left - left,
        code: code.getBoundingClientRect().left - left,
      });
    }
    return painted;
  },
  /** Makes the box `width` pixels wide, as a panel opening or closing beside it would. */
  size(width: number): void {
    root().style.width = `${width}px`;
  },
  /** Scrolls the first file's own header up under the top, so its copy is pinned there. */
  pin(): void {
    const box = document.querySelector<HTMLElement>('.lo-diffview')!;
    box.scrollTop += 120;
  },
  /** Scrolls file `path`'s own header a little past the top, so its copy is pinned there. */
  pinAt(path: string): void {
    const box = document.querySelector<HTMLElement>('.lo-diffview')!;
    const head = document.querySelector<HTMLElement>(
      `.lo-diffview .cm-editor:not([hidden]) .lo-diffhead[data-path="${path}"]`,
    )!;
    box.scrollTop += head.getBoundingClientRect().top - box.getBoundingClientRect().top + 40;
  },
  /** Moves the edge between the sides, for the old one to have `share` of the width. */
  share(share: number): void {
    shown?.setSides(share);
  },
  /** Where the old side's code starts, and where the new side does, from the view's start. */
  sides(): { code: number; seam: number } {
    const [old, after] = [...document.querySelectorAll('.lo-diffview .cm-editor:not([hidden])')];
    const { left } = root().getBoundingClientRect();
    return {
      code: old!.querySelector('.cm-content')!.getBoundingClientRect().left - left,
      seam: after!.getBoundingClientRect().left - left,
    };
  },
  /** The layout drawn. */
  layout(): DiffLayout | undefined {
    return shown?.probe.layout;
  },
  /** What every header drawn on screen shows, in the column that draws what it says and pinned. */
  read(): Drawn[] {
    const found: Drawn[] = [];
    for (const head of document.querySelectorAll<HTMLElement>(
      '.lo-diffview .cm-editor:not([hidden]) .lo-diffhead:not(.lo-diffhead--start)',
    )) {
      found.push(read(head, head.classList.contains('lo-diffhead--end') ? 'end' : 'both'));
    }
    const pinned = document.querySelector<HTMLElement>('.lo-diffpin:not([hidden]) > .lo-diffhead');
    if (pinned) found.push(read(pinned, 'pinned'));
    return found;
  },
  /** What every header drawn shows at each of `widths`, the box made that wide in turn. */
  async across(widths: readonly number[]): Promise<{ width: number; drawn: Drawn[] }[]> {
    const found: { width: number; drawn: Drawn[] }[] = [];
    for (const width of widths) {
      heads.size(width);
      await window.waits.frames(`the headers laid out ${width} px wide`, 2);
      found.push({ width, drawn: heads.read() });
    }
    return found;
  },
};

declare global {
  interface Window {
    /** What the file header spec works the page through. */
    heads: typeof heads;
  }
}

window.heads = heads;
