// The tooltip of a document's links: where a link goes, which its words may not say and nothing else
// in the window does, and, on one that's copied, that it was. A document has one for all its links,
// which each tells as the pointer, a key or a press reaches it: a comment can hold hundreds, and a
// tooltip for each would take longer to draw than the comment.

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { COPIED_MS, type CopySaid } from '../CopyButton.tsx';
import { TipAt, tooltipDelay } from '../Tooltip.tsx';

/** What the tooltip says, and of which link, on which of the lines it wraps to. */
interface Said {
  readonly link: HTMLElement;
  readonly line: number;
  readonly words: string;
  /** What a press on it did, where that's what the tooltip says. */
  readonly copy?: CopySaid | undefined;
}

/** A place in the window, as a mouse's event gives it. */
interface Point {
  readonly clientX: number;
  readonly clientY: number;
}

/** What a document's links tell its tooltip. */
export class LinkTips {
  readonly #say: (said: Said | undefined) => void;
  #now: Said | undefined;
  /** The link the pointer rests on, until its tooltip comes. */
  #next: { readonly link: HTMLElement; readonly timer: ReturnType<typeof setTimeout> } | undefined;
  /** When what a press did has been said for long enough. */
  #end: ReturnType<typeof setTimeout> | undefined;

  constructor(say: (said: Said | undefined) => void) {
    this.#say = say;
  }

  /**
   * The pointer came onto `link`, at `at`: its tooltip comes once it has rested there, or at once
   * after another's, so a line of links can be read by running the pointer along it.
   */
  rest(link: HTMLElement, words: string, at: Point): void {
    this.#drop();
    const said = { link, line: lineAt(link, at), words };
    const delay = tooltipDelay();
    if (delay === 0) this.#show(said);
    else this.#next = { link, timer: setTimeout(() => this.#show(said), delay) };
  }

  /** A key moved focus to `link`: its tooltip comes at once. */
  focus(link: HTMLElement, words: string): void {
    this.#show({ link, line: 0, words });
  }

  /** The pointer or focus left `link`. What a press on it did is said for its time all the same. */
  leave(link: HTMLElement): void {
    if (this.#next?.link === link) this.#drop();
    if (this.#now?.link === link && this.#now.copy === undefined) this.close();
  }

  /**
   * `link` was pressed, by the pointer `at` a place, or by a key. As its page opens, its tooltip
   * goes. One that's `copying` says so there once it's done.
   */
  press(link: HTMLElement, copying: void | Promise<CopySaid>, at?: Point): void {
    this.#drop();
    if (!copying) {
      if (this.#now?.link === link) this.close();
      return;
    }
    const line = at === undefined ? 0 : lineAt(link, at);
    void copying.then((copy) => {
      if (!link.isConnected) return;
      const words = copy === 'copied' ? 'Copied link' : 'Couldn’t copy the link';
      this.#show({ link, line, words, copy });
      this.#end = setTimeout(() => this.close(), COPIED_MS);
    });
  }

  /** `link` left the page. */
  gone(link: HTMLElement): void {
    if (this.#next?.link === link) this.#drop();
    if (this.#now?.link === link) this.close();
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

/** Which of the lines `link` wraps to `at` is on: the first, where it's on none. */
function lineAt(link: HTMLElement, { clientX: x, clientY: y }: Point): number {
  const lines = [...link.getClientRects()];
  const found = lines.findIndex(
    ({ left, right, top, bottom }) => x >= left && x <= right && y >= top && y <= bottom,
  );
  return Math.max(found, 0);
}

const Tips = createContext<LinkTips | undefined>(undefined);

/** What a link tells the tooltip of the document it's in. */
export function useLinkTips(): LinkTips {
  const tips = useContext(Tips);
  if (!tips) throw new Error('A link is drawn only inside a MarkdownProvider.');
  return tips;
}

/** Gives the links in `children` their tooltip, which is drawn from the first time one shows it. */
export function LinkTipProvider({ children }: { children: ReactNode }) {
  const [tip, setTip] = useState<{ readonly said: Said; readonly open: boolean } | undefined>();
  const [tips] = useState(
    () =>
      new LinkTips((said) =>
        // As it closes, it says what it did until it's gone.
        setTip((was) => (said ? { said, open: true } : was && { ...was, open: false })),
      ),
  );
  useEffect(() => () => tips.stop(), [tips]);
  return (
    <Tips value={tips}>
      {children}
      {tip && <LinkTip said={tip.said} open={tip.open} onClose={() => tips.close()} />}
    </Tips>
  );
}

function LinkTip({
  said: { link, line, words, copy },
  open,
  onClose,
}: {
  said: Said;
  open: boolean;
  onClose: () => void;
}) {
  const anchor = useMemo(
    () => ({
      contextElement: link,
      getBoundingClientRect: () => link.getClientRects()[line] ?? link.getBoundingClientRect(),
    }),
    [link, line],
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
