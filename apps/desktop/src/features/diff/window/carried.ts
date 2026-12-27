// Where the reader was in the diff, carried to the pull request's newest revision as it takes the
// place of the one on screen: the same file, at the same line. A push may have moved the line, so
// it's found again by its text and that of the lines around it, as near where it was as it comes.
// Pure functions of the lines, tested alone.

import type { Side, Spot } from '@lo/ui/code';

import type { Place } from './drawing.ts';

/** How many lines on each side of a line tell it from others with the same text. */
const AROUND = 3;

/** A line, by its number from 1, with the text of the lines around it and its own. */
export interface Nearby {
  readonly line: number;
  /** The lines from `AROUND` before it to `AROUND` after it, but those past either end. */
  readonly lines: readonly string[];
  /** Where it is among `lines`, from 0. */
  readonly at: number;
}

/** Line `line` of `lines`, from 1, with what's around it. None for a line they don't have. */
export function nearby(lines: readonly string[] | undefined, line: number): Nearby | undefined {
  if (lines?.[line - 1] === undefined) return undefined;
  const from = Math.max(0, line - 1 - AROUND);
  return { line, lines: lines.slice(from, line + AROUND), at: line - 1 - from };
}

/**
 * The number of the line of `lines` that `was` is now: of those with its text, the one with the most
 * of the same lines around it, and of those as alike, the nearest to where it was. Where its text is
 * gone, as when the push rewrote it, the place its nearest neighbour still there gives it, or else
 * its own number, as far as the lines go. None when there are no lines.
 */
export function lineNow(was: Nearby, lines: readonly string[]): number | undefined {
  if (lines.length === 0) return undefined;
  const within = (line: number) => Math.min(Math.max(line, 1), lines.length);
  /** The line `offset` lines from it in what was around it, as `lines` have it now. */
  const find = (offset: number): number | undefined => {
    const text = was.lines[was.at + offset];
    if (text === undefined) return undefined;
    let best: { line: number; alike: number; away: number } | undefined;
    for (const [index, each] of lines.entries()) {
      if (each !== text) continue;
      let alike = 0;
      for (const [place, other] of was.lines.entries()) {
        if (lines[index + place - (was.at + offset)] === other) alike += 1;
      }
      const away = Math.abs(index + 1 - (was.line + offset));
      if (!best || alike > best.alike || (alike === best.alike && away < best.away)) {
        best = { line: index + 1, alike, away };
      }
    }
    // A blank line, or a brace alone, is everywhere: by itself it says nothing of where this was.
    return best && (best.alike > 1 || text.trim().length > 1) ? best.line : undefined;
  };
  const same = find(0);
  if (same !== undefined) return same;
  for (let step = 1; step <= AROUND; step += 1) {
    const before = find(-step);
    if (before !== undefined) return within(before + step);
    const after = find(step);
    if (after !== undefined) return within(after - step);
  }
  return within(was.line);
}

/**
 * `place`, where the reader was in a diff, in the diff of a newer revision, whose files' lines
 * `linesOf` gives, for those it has: the cursor and what was at the top of the screen on the lines
 * they're on now, as far from the screen's top as they were. A file the newer revision shows no lines
 * of has its header in the line's place.
 */
export function carried(
  place: Place,
  linesOf: (file: string, side: Side) => readonly string[] | undefined,
): Place {
  const moved = (spot: Spot, near: Nearby | undefined): Spot => {
    if (spot.kind !== 'line' || !near) return spot;
    const { file, side } = spot.at;
    const line = lineNow(near, linesOf(file, side) ?? []);
    return line === undefined
      ? { kind: 'header', file, side }
      : { kind: 'line', at: { file, side, line } };
  };
  const { cursor, viewport, cursorAt, near } = place;
  const at = near?.cursor && moved(near.cursor.spot, near.cursor.lines);
  return {
    cursor: at ?? cursor,
    viewport: { ...viewport, at: moved(viewport.at, near?.top) },
    cursorAt: cursorAt && { ...cursorAt, at: at ?? cursorAt.at },
  };
}
