// Where the reader is in a tab's diff, kept as they rest anywhere in it and as it goes from the
// screen: the tab comes back there, after a restart too. In the window a place names files by the
// tab's ids for them, which are made anew each time Lo starts, so what's kept names them by their
// keys, the tree's. Of a line it keeps the number, and hashes of it and of the lines around it, to
// find it by in a newer push's diff (`carried.ts`), and none of the code.

import type { Spot } from '@lo/ui/code';
import { z } from 'zod';

import { tabState } from '../../tab/window/shared.ts';
import { nearbyLines } from './carried.ts';
import { type Place, spotOf } from './drawing.ts';
import { loaderOf } from './tabs.ts';

/** Where the reader was in a tab's diff, and which diff that was. */
export interface DiffPlace {
  readonly place: Place;
  /**
   * What the diff compared: two revisions by their comparison's key, or the whole pull request at a
   * head, from where it starts. Another comparison is the reader's own doing, and draws with the
   * cursor's file at the top, but a newer push of the same draws where they were.
   */
  readonly compares: string;
}

const keptSpot = z.object({
  /** The file's key. */
  file: z.string(),
  side: z.enum(['old', 'new']),
  /** The line, or none for the file's header. */
  line: z.number().int().positive().optional(),
});

const keptPlace = z.object({
  compares: z.string(),
  cursor: keptSpot,
  /** How far above the top of the screen the cursor's line was, in pixels, while it was on screen. */
  cursorAt: z.number().optional(),
  top: keptSpot,
  /** How far above the top of the screen `top` started, in pixels. */
  offset: z.number(),
  /** How much of the screen was empty under the last file, in pixels. */
  empty: z.number().optional(),
  /** What's around the cursor's line, and around `top`'s. */
  near: z.object({ cursor: nearbyLines.optional(), top: nearbyLines.optional() }).optional(),
});
type KeptPlace = z.output<typeof keptPlace>;

/** `spot` in tab `tab`'s diff, as it's kept. */
function writeSpot(tab: string, spot: Spot): z.output<typeof keptSpot> | undefined {
  const { file, side } = spot.kind === 'line' ? spot.at : spot;
  const key = loaderOf(tab).ids.keyOf(file);
  if (key === undefined) return undefined;
  return { file: key, side, line: spot.kind === 'line' ? spot.at.line : undefined };
}

/** The spot in tab `tab`'s diff that `kept` names. */
function readSpot(tab: string, { file: key, side, line }: z.output<typeof keptSpot>): Spot {
  const file = loaderOf(tab).ids.of(key);
  return line === undefined
    ? { kind: 'header', file, side }
    : { kind: 'line', at: { file, side, line } };
}

/** What's kept of `at` in tab `tab`. */
export function writePlace(at: DiffPlace, tab: string): KeptPlace | undefined {
  const { cursor, viewport, cursorAt, empty, near } = at.place;
  const top = writeSpot(tab, viewport.at);
  const spot = spotOf(cursor);
  const on = spot ? writeSpot(tab, spot) : top;
  if (!top || !on) return undefined;
  return {
    compares: at.compares,
    cursor: on,
    cursorAt: cursorAt?.offset,
    top,
    offset: viewport.offset,
    empty,
    near: near && { cursor: spot ? near.cursor?.lines : near.top, top: near.top },
  };
}

/** The place `kept` was in tab `tab`. */
function readPlace(kept: KeptPlace, tab: string): DiffPlace {
  const cursor = readSpot(tab, kept.cursor);
  return {
    compares: kept.compares,
    place: {
      cursor,
      viewport: { at: readSpot(tab, kept.top), offset: kept.offset },
      cursorAt: kept.cursorAt === undefined ? undefined : { at: cursor, offset: kept.cursorAt },
      empty: kept.empty,
      near: kept.near && {
        cursor: { spot: cursor, lines: kept.near.cursor },
        top: kept.near.top,
      },
    },
  };
}

/** Where the reader was in each tab's diff, to come back to. */
export const places = tabState<DiffPlace | undefined, KeptPlace>(() => undefined, {
  part: 'diff',
  schema: keptPlace,
  write: (at, tab) => at && writePlace(at, tab),
  read: readPlace,
});
