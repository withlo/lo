// What the diff says of a copy that's without some of the lines asked for, since they aren't loaded:
// those GitHub's diff leaves out, and files too large to show unasked, or still on their way.

import type { Unloaded } from '@lo/ui/code';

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
