// The field the reader was writing in as the window's page went, for the page that takes its place,
// after a crash or a reload: it opens that field again, with focus, and they go on typing. Letters are
// commands anywhere else, so what's typed from the page's first moment until then runs none, and goes
// in the field. Each page notes the field in its session storage, which the next page in the same
// window has too, and a window Lo opens as it starts doesn't: there, a comment box comes back with its
// tab, whose feature has what's typed go in it the same way ({@link takeMeanwhile}). It holds where
// the field is, never what's in it, which main keeps.

import type { Composer } from '@lo/ui/code';
import { isEditable, isModifier, takeKeys, takeTyping } from '@lo/ui/commands';
import { z } from 'zod';

/** What the session storage has it by. */
const KEY = 'lo.writing';

/** How long the field may take to be there again before it counts as gone, in ms. */
export const COMES_BACK = 5_000;

/** How long the reader stops typing, where the field is gone, before letters are commands again, in ms. */
export const PAUSE = 1_000;

/**
 * The fields one page tells the next of, by their kinds: where each is, as its kind says it, and whether
 * it's `over` the tab, as a dialog's is, and so the one that's written in.
 */
const noted = z.record(z.string(), z.strictObject({ at: z.unknown(), over: z.boolean() }));
type Noted = z.output<typeof noted>;

/** The field, as its feature draws it: the part of its editor that's written in here. */
export type Written = Pick<Composer, 'text' | 'replace' | 'focus'>;

/** What the reader types while the field they were writing in is on its way back. */
export interface TypedMeanwhile {
  /** Whether it still goes in the field: they haven't pressed the mouse, say, or gone to another field. */
  readonly on: boolean;
  /** The field is there, as `composer`: it takes focus, with what's been typed meanwhile at its end. */
  goesIn(composer: Written): void;
  /** The field can't come back. */
  lost(): void;
}

/** The field that was written in as the last page went. */
let before:
  { readonly kind: string; readonly at: unknown; readonly typed: TypedMeanwhile } | undefined;

/**
 * Whether `event` is a chord, which does what it does whatever is being written: not one that sends
 * that, as `⌘⏎` does, which would act on something else.
 */
function isChord({ key, metaKey, ctrlKey }: KeyboardEvent): boolean {
  return (metaKey || ctrlKey) && key !== 'Enter';
}

const graphemes = new Intl.Segmenter();

/** `text` as `event` leaves it, typed at its end. */
export function typedAt(
  text: string,
  { key, altKey }: Pick<KeyboardEvent, 'key' | 'altKey'>,
): string {
  if (key === 'Enter') return `${text}\n`;
  if (key === 'Backspace') {
    if (altKey) return text.replace(/\S*\s*$/u, '');
    return text.slice(0, [...graphemes.segment(text)].at(-1)?.index ?? 0);
  }
  return [...graphemes.segment(key)].length === 1 ? text + key : text;
}

/**
 * Takes the keys the reader types from now on, for the field that's on its way back. After a restart
 * they weren't halfway through a word, and may have come back for something else: with `restarted`, a
 * chord or the wheel has the field come back without focus too.
 */
export function takeMeanwhile(restarted = false): TypedMeanwhile {
  const typed: KeyboardEvent[] = [];
  let on = true;
  const stop = () => {
    on = false;
    stopKeys();
    clearTimeout(waiting);
    window.removeEventListener('mousedown', stop, true);
    window.removeEventListener('wheel', stop, true);
    window.removeEventListener('focusin', arrived, true);
  };
  const arrived = ({ target }: Event) => {
    // The field itself may take focus as it's drawn, just before it's said to be there.
    if (target instanceof Element && isEditable(target)) queueMicrotask(stop);
  };
  const lost = () => {
    if (!on) return;
    stop();
    takeTyping({ pause: PAUSE, typed: (event) => !isChord(event) });
  };
  const stopKeys = takeKeys((event) => {
    if (isModifier(event.key) || (isChord(event) && !restarted)) return false;
    if (isChord(event) || isEditable(document.activeElement)) {
      stop();
      return false;
    }
    if (!event.metaKey && !event.ctrlKey) typed.push(event);
    return true;
  });
  const waiting = setTimeout(lost, COMES_BACK);
  window.addEventListener('mousedown', stop, true);
  if (restarted) window.addEventListener('wheel', stop, { capture: true, passive: true });
  window.addEventListener('focusin', arrived, true);
  return {
    get on() {
      return on;
    },
    goesIn(composer) {
      if (!on) return;
      stop();
      const { text } = composer;
      const all = typed.reduce(typedAt, text);
      if (all !== text) composer.replace(0, text.length, all);
      composer.focus();
    },
    lost,
  };
}

/** What's noted now, and as the storage has it. */
let now: Noted = {};
let stored = '{}';

/**
 * Reads what the last page noted, and takes what's typed for it from now on, until the feature that
 * knows the field ({@link writingBefore}) has it open again. Once, as the page starts, after it listens
 * for keys and before any feature starts.
 */
export function goOnWriting(): void {
  before = undefined;
  stored = sessionStorage.getItem(KEY) ?? '{}';
  now = noted.safeParse(JSON.parse(stored)).data ?? {};
  const fields = Object.entries(now);
  const found = fields.find(([, { over }]) => over) ?? fields[0];
  if (found) before = { kind: found[0], at: found[1].at, typed: takeMeanwhile() };
}

/**
 * The field of `kind` the reader was writing in as the last page went, its place read as `where`, with
 * what they type meanwhile: the feature opens it, and says once it's there or can't be. Nothing where
 * there was none, or they were in one of another kind.
 */
export function writingBefore<T>(
  kind: string,
  where: z.ZodType<T>,
): { readonly at: T; readonly typed: TypedMeanwhile } | undefined {
  if (before?.kind !== kind) return undefined;
  const { at, typed } = before;
  const read = where.safeParse(at);
  if (read.success) return { at: read.data, typed };
  typed.lost();
  return undefined;
}

/**
 * Notes that the field of `kind` the reader is writing in is at `at`, which JSON holds, `over` the tab or
 * in it, or that there's none. While the last page's is on its way back, it stays noted until there's
 * another.
 */
export function noteWriting(kind: string, at: object | undefined, over = false): void {
  if (at === undefined && before?.kind === kind && before.typed.on) return;
  const { [kind]: _was, ...others } = now;
  now = at === undefined ? others : { ...others, [kind]: { at, over } };
  const next = JSON.stringify(now);
  if (next === stored) return;
  stored = next;
  sessionStorage.setItem(KEY, next);
}
