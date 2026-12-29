// Where the reader was in the diff, or in a file shown whole, carried to the pull request's newest
// revision as it takes the place of the one they were in, also while Lo was closed: the same file, at
// the same line. A push may have moved the line, so it's found again by what it and the lines around
// it say, as near where it was as it comes. A short hash stands for what a line says, so a place kept
// across restarts holds none of the code. Pure functions of the lines, tested alone.

import type { Side, Spot } from '@lo/ui/code';
import { z } from 'zod';

import type { Place } from './drawing.ts';
import type { Shown } from './loader.ts';
import { placeNow } from './same.ts';

/** How many lines on each side of a line tell it from others with the same text. */
const AROUND = 3;

/** A line, by its number from 1, with a hash of each of the lines around it and of its own. */
export const nearbyLines = z.object({
  line: z.number().int().positive(),
  /** Of the lines from `AROUND` before it to `AROUND` after it, but those past either end. */
  lines: z.array(z.number().int()).readonly(),
  /** Where it is among `lines`, from 0. */
  at: z.number().int().nonnegative(),
});
export type Nearby = Readonly<z.output<typeof nearbyLines>>;

/** A short hash of a line: few lines of a file share one, and a line can't be read back from it. */
function hashOf(line: string): number {
  let hash = 2166136261;
  for (let at = 0; at < line.length; at += 1) {
    hash = Math.imul(hash ^ line.charCodeAt(at), 16777619);
  }
  return hash >>> 0;
}

/** Line `line` of `lines`, from 1, with what's around it. None for a line they don't have. */
export function nearby(lines: readonly string[] | undefined, line: number): Nearby | undefined {
  if (lines?.[line - 1] === undefined) return undefined;
  const from = Math.max(0, line - 1 - AROUND);
  return { line, lines: lines.slice(from, line + AROUND).map(hashOf), at: line - 1 - from };
}

/**
 * Line `line` on `side` of a file as it's `shown`, with what's around it, as {@link nearby}, short of
 * the lines GitHub's diff leaves out, whose text isn't known. None for one of those.
 */
export function nearbyShown(
  shown: Pick<Shown, 'lines' | 'gaps'> | undefined,
  side: Side,
  line: number,
): Nearby | undefined {
  if (!shown) return undefined;
  const gaps = shown.gaps.filter((gap) => gap.side === side);
  if (gaps.some(({ from, to }) => from <= line && line <= to)) return undefined;
  const from = Math.max(1, ...gaps.filter(({ to }) => to < line).map(({ to }) => to + 1));
  const to = Math.min(
    ...gaps.filter((gap) => gap.from > line).map((gap) => gap.from - 1),
    Infinity,
  );
  const near = nearby(shown.lines[side].slice(from - 1, to), line - from + 1);
  return near && { ...near, line };
}

/** Whether `was` and all that was around it are where they were in `lines`. */
function stayed(was: Nearby, lines: readonly string[]): boolean {
  return was.lines.every((hash, place) => {
    const line = lines[was.line - 1 - was.at + place];
    return line !== undefined && hashOf(line) === hash;
  });
}

/** A line found again among others, and how many of those that were around it still are, it included. */
interface Found {
  readonly line: number;
  readonly alike: number;
}

/**
 * The line `offset` lines from `was`, of those around it, among the lines whose hashes are `hashes`:
 * of those that say the same, the one with the most of the same lines around it, and of those as
 * alike, the nearest to where it was.
 */
function findAmong(was: Nearby, hashes: readonly number[], offset: number): Found | undefined {
  const hash = was.lines[was.at + offset];
  if (hash === undefined) return undefined;
  let best: (Found & { away: number }) | undefined;
  for (const [index, each] of hashes.entries()) {
    if (each !== hash) continue;
    let alike = 0;
    for (const [place, other] of was.lines.entries()) {
      if (hashes[index + place - (was.at + offset)] === other) alike += 1;
    }
    const away = Math.abs(index + 1 - (was.line + offset));
    if (!best || alike > best.alike || (alike === best.alike && away < best.away)) {
      best = { line: index + 1, alike, away };
    }
  }
  return best;
}

/**
 * The number of the line of `lines` that is `was`, where they have the same code: the line itself,
 * with one of those around it at least, if it had any.
 */
export function lineStill(was: Nearby, lines: readonly string[]): number | undefined {
  if (stayed(was, lines)) return was.line;
  const found = findAmong(was, lines.map(hashOf), 0);
  return found && found.alike > 1 ? found.line : undefined;
}

/**
 * The number of the line of `lines` that `was` is now: of those that say the same, the one with the
 * most of the same lines around it, and of those as alike, the nearest to where it was. Where it's
 * gone, as when the push rewrote it, the place its nearest neighbour still there gives it, or else
 * its own number, as far as the lines go. None when there are no lines.
 */
export function lineNow(was: Nearby, lines: readonly string[]): number | undefined {
  if (lines.length === 0) return undefined;
  // Left alone, as most files are, it's where it was, and the others needn't be read.
  if (stayed(was, lines)) return Math.min(was.line, lines.length);
  const hashes = lines.map(hashOf);
  const within = (line: number) => Math.min(Math.max(line, 1), lines.length);
  /** The line `offset` lines from it in what was around it, as `lines` have it now. */
  const find = (offset: number): number | undefined => {
    const best = findAmong(was, hashes, offset);
    if (!best) return undefined;
    // A blank line, or a brace alone, is everywhere: by itself it says nothing of where this was.
    return best.alike > 1 || lines[best.line - 1]!.trim().length > 1 ? best.line : undefined;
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

/** Lines of a file as a revision has them, from line `from`. */
export interface Excerpt {
  readonly from: number;
  readonly lines: readonly string[];
}

/** Line `line` with what's around it, of the lines of its file that `excerpt` has. */
export function nearbyIn(excerpt: Excerpt | undefined, line: number): Nearby | undefined {
  const near = excerpt && nearby(excerpt.lines, line - excerpt.from + 1);
  return near && { ...near, line };
}

/** `place`, with the cursor on what was at the top of the screen. */
export function onTopOf(place: Place): Place {
  const { viewport, near } = place;
  const cursor = { spot: viewport.at, lines: near?.top };
  return { ...place, cursor: viewport.at, cursorAt: undefined, near: near && { ...near, cursor } };
}

/** The lines of a diff's files, by file and side, for those it has. */
type LinesOf = (file: string, side: Side) => readonly string[] | undefined;

/**
 * `place`, where the reader was in a diff, in the diff of a newer revision, whose files' lines
 * `linesOf` gives, for those it has: the cursor, the comment box being written in and what was at the
 * top of the screen on the lines they're on now, as far from the screen's top as they were, and the
 * cursor at its column. A file the newer revision shows no lines of has its header in the line's
 * place. `linesWere` gives the lines of the one they were in, while that's known.
 */
export function carried(place: Place, linesOf: LinesOf, linesWere?: LinesOf): Place {
  const moved = (spot: Spot, near: Nearby | undefined): Spot => {
    if (spot.kind !== 'line') return spot;
    const { file, side } = spot.at;
    const [was, now] = [linesWere?.(file, side), linesOf(file, side) ?? []];
    if (!was && !near) return spot;
    const line = was ? placeNow(was, now, spot.at.line) : lineNow(near!, now);
    return line === undefined
      ? { kind: 'header', file, side }
      : { kind: 'line', at: { ...spot.at, line } };
  };
  const { cursor, viewport, cursorAt, written, empty, near } = place;
  const at = near?.cursor && moved(near.cursor.spot, near.cursor.lines);
  return {
    cursor: at ?? cursor,
    viewport: { ...viewport, at: moved(viewport.at, near?.top) },
    cursorAt: cursorAt && { ...cursorAt, at: at ?? cursorAt.at },
    written: written && { ...written, at: moved(written.at, near?.written) },
    empty,
  };
}
