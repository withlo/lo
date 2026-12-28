// One tooltip for many places: a document's links and its code's hidden characters, a timeline's
// times. Each tells it as the pointer, a key or a press reaches it, since a comment can hold
// hundreds, and a tooltip for each would take longer to draw than the comment. On a link it says where
// the link goes, which its words may not say and nothing else in the window does, and, on one that's
// copied, that it was.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type FocusEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';

import { movedByKey } from './commands/focus.ts';
import { COPIED_MS, type CopySaid } from './CopyButton.tsx';
import { TipAt, tooltipDelay } from './Tooltip.tsx';

/** What the tooltip says, and of which place, on which of the lines it wraps to. */
interface Said {
  readonly place: HTMLElement;
  readonly line: number;
  readonly words: string;
  /** What a press on it, a link, did, where that's what the tooltip says. */
  readonly copy?: CopySaid | undefined;
}

/** A point in the window, as a mouse's event gives it. */
interface Point {
  readonly clientX: number;
  readonly clientY: number;
}

/** What a document's links, and a timeline's times, tell their tooltip. */
export class Tips {
  readonly #say: (said: Said | undefined) => void;
  #now: Said | undefined;
  /** What the pointer rests on, until its tooltip comes. */
  #next: { readonly place: HTMLElement; readonly timer: ReturnType<typeof setTimeout> } | undefined;
  /** When what a press did has been said for long enough. */
  #end: ReturnType<typeof setTimeout> | undefined;

  constructor(say: (said: Said | undefined) => void) {
    this.#say = say;
  }

  /**
   * The pointer came onto `place`, at `at`: its tooltip comes once it has rested there, or at once
   * after another's, so a line of them can be read by running the pointer along it. With no
   * `words`, it has none.
   */
  rest(place: HTMLElement, words: string | undefined, at: Point): void {
    this.#drop();
    if (words === undefined) return;
    const said = { place, line: lineAt(place, at), words };
    const delay = tooltipDelay();
    if (delay === 0) this.#show(said);
    else this.#next = { place, timer: setTimeout(() => this.#show(said), delay) };
  }

  /** A key moved focus to `place`: its tooltip comes at once. */
  focus(place: HTMLElement, words: string | undefined): void {
    if (words !== undefined) this.#show({ place, line: 0, words });
  }

  /** The pointer or focus left `place`. What a press on it did is said for its time all the same. */
  leave(place: HTMLElement): void {
    if (this.#next?.place === place) this.#drop();
    if (this.#now?.place === place && this.#now.copy === undefined) this.close();
  }

  /**
   * `place`, a link, was pressed, by the pointer at `at`, or by a key. As its page opens, its
   * tooltip goes. One that's `copying` says so there once it's done.
   */
  press(place: HTMLElement, copying: void | Promise<CopySaid>, at?: Point): void {
    this.#drop();
    if (!copying) {
      if (this.#now?.place === place) this.close();
      return;
    }
    const line = at === undefined ? 0 : lineAt(place, at);
    void copying.then((copy) => {
      if (!place.isConnected) return;
      const words = copy === 'copied' ? 'Copied link' : 'Couldn’t copy the link';
      this.#show({ place, line, words, copy });
      this.#end = setTimeout(() => this.close(), COPIED_MS);
    });
  }

  /** `place` left the page. */
  gone(place: HTMLElement): void {
    if (this.#next?.place === place) this.#drop();
    if (this.#now?.place === place) this.close();
  }

  close(): void {
    this.stop();
    this.#now = undefined;
    this.#say(undefined);
  }

  /** Waits for nothing more, as the document goes. */
  stop(): void {
    this.#drop();
    clearTimeout(this.#end);
  }

  #show(said: Said): void {
    this.stop();
    this.#now = said;
    this.#say(said);
  }

  #drop(): void {
    clearTimeout(this.#next?.timer);
    this.#next = undefined;
  }
}

/** Which of the lines `place` wraps to `at` is on: the first, where it's on none. */
function lineAt(place: HTMLElement, { clientX: x, clientY: y }: Point): number {
  const lines = [...place.getClientRects()];
  const found = lines.findIndex(
    ({ left, right, top, bottom }) => x >= left && x <= right && y >= top && y <= bottom,
  );
  return Math.max(found, 0);
}

const TipsContext = createContext<Tips | undefined>(undefined);

/** What a link or a time tells the tooltip it shares with those around it. */
export function useTips(): Tips {
  const tips = useContext(TipsContext);
  if (!tips) throw new Error('A tooltip is shared only inside a TipsProvider.');
  return tips;
}

/**
 * What an element takes for the shared tooltip to say `words` while the pointer rests on it, and for
 * a screen reader to hear them as its description. With none, it has no tooltip.
 */
export function useTip(words: string | undefined) {
  const tips = useTips();
  const ref = useCallback(
    (place: HTMLElement | null) => (place ? () => tips.gone(place) : undefined),
    [tips],
  );
  return {
    ref,
    'aria-description': words,
    onMouseEnter: (event: MouseEvent<HTMLElement>) => tips.rest(event.currentTarget, words, event),
    onMouseLeave: (event: MouseEvent<HTMLElement>) => tips.leave(event.currentTarget),
  };
}

/**
 * What a link takes for the shared tooltip to say `words`, where it goes, for focus a key moved to it
 * too (`useTip`); and `press`, which it calls as it's pressed (`Tips.press`).
 */
export function useLinkTip(words: string | undefined) {
  const tips = useTips();
  return {
    ...useTip(words),
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (movedByKey()) tips.focus(event.currentTarget, words);
    },
    onBlur: (event: FocusEvent<HTMLElement>) => tips.leave(event.currentTarget),
    press: (link: HTMLElement, following: void | Promise<CopySaid>, at?: Point) =>
      tips.press(link, following, at),
  };
}

/** Gives what's in `children` a tooltip to share, drawn from the first time one shows it. */
export function TipsProvider({ children }: { children: ReactNode }) {
  const [tip, setTip] = useState<{ readonly said: Said; readonly open: boolean } | undefined>();
  const [tips] = useState(
    () =>
      new Tips((said) =>
        // As it closes, it says what it did until it's gone.
        setTip((was) => (said ? { said, open: true } : was && { ...was, open: false })),
      ),
  );
  useEffect(() => () => tips.stop(), [tips]);
  return (
    <TipsContext value={tips}>
      {children}
      {tip && <Tip said={tip.said} open={tip.open} onClose={() => tips.close()} />}
    </TipsContext>
  );
}

function Tip({
  said: { place, line, words, copy },
  open,
  onClose,
}: {
  said: Said;
  open: boolean;
  onClose: () => void;
}) {
  const anchor = useMemo(
    () => ({
      contextElement: place,
      getBoundingClientRect: () => place.getClientRects()[line] ?? place.getBoundingClientRect(),
    }),
    [place, line],
  );
  return (
    <>
      <TipAt open={open} anchor={anchor} onClose={onClose}>
        <span
          className={
            copy === 'failed' ? 'min-w-0 wrap-anywhere text-danger' : 'min-w-0 wrap-anywhere'
          }
        >
          {words}
        </span>
      </TipAt>
      {/* Where a link goes describes the link. What a press did is only said here. */}
      <span role="status" className="sr-only">
        {open && copy !== undefined ? words : ''}
      </span>
    </>
  );
}
