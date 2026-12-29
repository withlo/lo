// Where the top of the screen is inside something tall that's being read, as a post or a block of an
// overview: under which of its parts, a paragraph, an item or a picture, and how far. A picture is as
// tall as Lo takes it to be until it has been seen, and as it is from then on. So the same distance
// from the top of a post with pictures is at other words the next time it's drawn, as after a
// restart, and the same distance from one of its parts isn't.

import { z } from 'zod';

/** The nearest of the parts with words, or of the pictures, that starts above the screen's top. */
const partSchema = z.object({
  picture: z.boolean(),
  /** Which one it is, of how many, in the order they're written. */
  nth: z.number().int().nonnegative(),
  of: z.number().int().positive(),
  /** How much of its height is above, from 0 to 1, and how many pixels more. */
  share: z.number(),
  down: z.number(),
});
type Part = z.output<typeof partSchema>;

/**
 * Where the top of the screen is inside something, by the part nearest above it, and then by the
 * nearest of the other kind, for when the first can't be told any more: a picture that couldn't be
 * loaded is none, so there are fewer.
 */
export const insideSchema = z.array(partSchema).min(1).max(2);
export type Inside = z.output<typeof insideSchema>;

/** What has words, each as low as the text it starts with. */
const WORDS = 'p, li, dt, dd, pre, blockquote, h1, h2, h3, h4, h5, h6, summary, tr, hr';
const PICTURES = 'img, video';

/** The parts of `whole` that are drawn, pictures or not, with their boxes on screen. */
function partsOf(whole: Element, picture: boolean): (DOMRect | undefined)[] {
  return [...whole.querySelectorAll(picture ? PICTURES : WORDS)].map((part) => {
    const box = part.getBoundingClientRect();
    return box.height > 0 ? box : undefined;
  });
}

/** The nearest part of `whole` that starts above `y`, a height on screen, of the pictures or not. */
function nearestAbove(whole: Element, y: number, picture: boolean): Part | undefined {
  let nearest: Part | undefined;
  const parts = partsOf(whole, picture);
  for (const [nth, box] of parts.entries()) {
    if (!box || box.top > y) continue;
    // Down a picture it's by its share, and past one from its foot. Words are from their top.
    const share = picture ? Math.min((y - box.top) / box.height, 1) : 0;
    const down = y - (box.top + share * box.height);
    if (nearest && down > nearest.down) continue;
    nearest = { picture, nth, of: parts.length, share, down };
  }
  return nearest;
}

/** Where `y`, a height on screen, is inside `whole`: nothing above its first part. */
export function insideAt(whole: Element, y: number): Inside | undefined {
  const found = [false, true]
    .map((picture) => nearestAbove(whole, y, picture))
    .filter((part) => part !== undefined)
    .toSorted((a, b) => a.down - b.down);
  return found.length > 0 ? found : undefined;
}

/**
 * How far down the screen `inside` is now in `whole`: nothing where none of its parts can be told,
 * as once what it's in was edited.
 */
export function insideTop(whole: Element, inside: Inside): number | undefined {
  for (const { picture, nth, of, share, down } of inside) {
    const parts = partsOf(whole, picture);
    const box = parts.length === of ? parts[nth] : undefined;
    if (box) return box.top + share * box.height + down;
  }
  return undefined;
}
