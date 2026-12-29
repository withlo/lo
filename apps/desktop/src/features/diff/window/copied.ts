// Copies of code, by `yy`, a yank of Vim's or a menu row, and what's said of them: also of one that's
// without some of the lines asked for, since they aren't loaded, as those GitHub's diff leaves out,
// and files too large to show unasked, or still on their way.

import type { Unloaded, Yank } from '@lo/ui/code';

import { announce, fail, refuse } from '../../../window/commands/notices.tsx';
import { tabs } from './main.ts';

/** None of the lines asked for is loaded, so nothing was copied. */
export const NOT_LOADED = 'These lines aren’t loaded';

function counted(count: number, noun: string): string {
  return `${count.toLocaleString('en-US')} ${noun}${count === 1 ? '' : 's'}`;
}

/** What a copy is without: "Copied without 20 lines and 1 file that aren’t loaded". */
export function copiedWithout({ lines, files }: Unloaded): string {
  const what = [lines > 0 && counted(lines, 'line'), files > 0 && counted(files, 'file')]
    .filter(Boolean)
    .join(' and ');
  return `Copied without ${what} that ${lines + files === 1 ? 'isn’t' : 'aren’t'} loaded`;
}

/** What a copy says once it's done, or what failed, in a note: no button in view says it. */
export interface Said {
  readonly done: string;
  readonly failed: string;
}

export const LINES: Said = { done: 'Copied lines', failed: 'Couldn’t copy the lines' };
export const PATH: Said = { done: 'Copied path', failed: 'Couldn’t copy the path' };

/** What a yank of Vim's says, by what it took. */
const YANKS: Record<Yank['kind'], Said> = {
  lines: LINES,
  text: { done: 'Copied text', failed: 'Couldn’t copy the text' },
  path: PATH,
  paths: { done: 'Copied paths', failed: 'Couldn’t copy the paths' },
};

/**
 * Puts `text` on the clipboard, for a key or a menu row, and says how that went in a note:
 * `said.done`, or `said.failed` with what main said behind Details. A blank line by itself is its
 * line break: an empty text would empty the clipboard.
 */
export async function copy(text: string, said: Said): Promise<void> {
  try {
    await tabs().copy({ text: text === '' ? '\n' : text });
  } catch (error) {
    console.error(`${said.failed}:`, error);
    fail(said.failed, error instanceof Error && error.message !== '' ? error.message : undefined);
    return;
  }
  announce(said.done);
}

/** Copies code, `text`, and says what of it isn't loaded, or that `none` is, copying nothing. */
export async function copyLoaded(
  text: string,
  { none, ...without }: Yank['without'],
  said: Said,
): Promise<void> {
  if (none) {
    refuse(NOT_LOADED);
    return;
  }
  const some = without.lines + without.files > 0;
  await copy(text, some ? { ...said, done: copiedWithout(without) } : said);
}

/** Copies what Vim yanked in any code view, as `yy` copies lines. */
export function copyYank({ kind, text, without }: Yank): Promise<void> {
  return copyLoaded(text, without, YANKS[kind]);
}
