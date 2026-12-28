// Finding text in a view, which its find bar (`FindBar.tsx`) drives: every match highlighted, one of
// them the one the reader is at, and steps from there to the next and the one before, round the
// ends. `Finder` is the same for every view; what a view has to say is its `FindSource`: where its
// matches are, and how it shows one. The code views have one each (`code/find.ts`), and
// `code/page.ts` is one for a view drawn as text on the page.

/** What a search found so far. */
export interface Found {
  /** How many matches the view shows. */
  readonly count: number;
  /** Whether there are more than that, which aren't counted. */
  readonly over: boolean;
  /** Which of them the reader is at, from 1, or 0 for none of them. */
  readonly at: number;
  /** How many more are in what the view has collapsed. */
  readonly more: number;
}

/** What a find bar does in the view it's over. */
export interface ViewFinder {
  /** What's found now: the same object until it changes. */
  readonly found: Found;
  /** Calls `listener` each time {@link found} changes. Returns a function that stops. */
  subscribe(listener: () => void): () => void;
  /**
   * Finds `text`, whatever its case, and goes to the first match at or after where the reader was as
   * they started typing, or, with `stay`, only marks them, the reader staying where they are.
   */
  find(text: string, options?: { readonly stay?: boolean }): void;
  /** Goes to the next match, or the one before, from where the reader is, round the end. */
  step(by: 1 | -1): void;
  /** Opens what the view has collapsed with more matches in it, and goes to the first of all. */
  showMore(): void;
  /** Ends the search: nothing's highlighted, and the reader stays where it took them. */
  end(): void;
}

/** The matches a view found, in the order they're read. */
export interface Matches<Match> {
  readonly shown: readonly Match[];
  readonly over: boolean;
  readonly more: number;
}

/** What a view says of itself to be searched. `Place` is where the reader is in it. */
export interface FindSource<Match, Place> {
  /** Where the reader is: at the match they were last taken to, until they go anywhere else. */
  here(): Place;
  /** Whether `match` comes before `place` (negative), is right there (0), or comes after it. */
  compare(match: Match, place: Place): number;
  /** The matches of `text`, folded as {@link fold} does, {@link FIND_LIMIT} of them at most. */
  matches(text: string): Matches<Match>;
  /** Highlights the matches of `text`, `current` as the one the reader is at. No text, none. */
  draw(text: string, shown: readonly Match[], current: Match | undefined): void;
  /** Takes the reader to `match`, and brings it on screen. */
  go(match: Match): void;
  /** Opens what's collapsed with matches of `text` in it. */
  open(text: string): void;
}

/** How many matches are counted: a search for one letter may have a million. */
export const FIND_LIMIT = 10_000;

/**
 * How much of the top of a view its find bar is over, in px, with the room it keeps around it
 * (`find-bar` in `styles.css`), so a match never lands under it.
 */
export const FIND_ROOM = 52;

/** What a search that hasn't started has found. */
const NOTHING: Found = { count: 0, over: false, at: 0, more: 0 };

/** Finds text in the view that `source` speaks for. */
export class Finder<Match, Place> implements ViewFinder {
  readonly #source: FindSource<Match, Place>;
  readonly #listeners = new Set<() => void>();
  #found = NOTHING;
  /** What's searched for, folded. */
  #text = '';
  #matches: Matches<Match> = { shown: [], over: false, more: 0 };
  #current: Match | undefined;
  /** Where the reader was as they started typing, which each letter searches from again. */
  #from: Place | undefined;
  /** The match the search took them to last. */
  #went: Match | undefined;

  constructor(source: FindSource<Match, Place>) {
    this.#source = source;
  }

  get found(): Found {
    return this.#found;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  find(text: string, { stay = false }: { readonly stay?: boolean } = {}): void {
    const here = this.#source.here();
    // Gone anywhere since but where the search took them, they start again from there.
    const taken = this.#went !== undefined && this.#source.compare(this.#went, here) === 0;
    if (this.#from === undefined || !taken) this.#from = here;
    const from = stay ? here : this.#from;
    this.#text = fold(text);
    this.#look();
    const { shown } = this.#matches;
    const next =
      shown.find((match) => {
        const by = this.#source.compare(match, from);
        return stay ? by === 0 : by >= 0;
      }) ?? (stay ? undefined : shown[0]);
    this.#take(next, !stay);
  }

  step(by: 1 | -1): void {
    const { shown, more } = this.#matches;
    if (shown.length === 0) {
      if (more > 0) this.showMore();
      return;
    }
    const here = this.#source.here();
    const next =
      by === 1
        ? (shown.find((match) => this.#source.compare(match, here) > 0) ?? shown[0])
        : (shown.findLast((match) => this.#source.compare(match, here) < 0) ?? shown.at(-1));
    this.#take(next, true);
    // Typing goes on from here.
    this.#from = undefined;
  }

  showMore(): void {
    if (this.#text === '' || this.#matches.more === 0) return;
    this.#source.open(this.#text);
    this.#look();
    const here = this.#source.here();
    const { shown } = this.#matches;
    this.#take(shown.find((match) => this.#source.compare(match, here) >= 0) ?? shown[0], true);
  }

  end(): void {
    this.#from = undefined;
    this.#went = undefined;
    this.#text = '';
    this.#look();
    this.#take(undefined, false);
  }

  /**
   * The view shows something else now, or draws it anew: its matches are found again, the reader
   * staying where they are. For the view to call; one with nothing searched for does nothing.
   */
  changed(): void {
    if (this.#text === '') return;
    this.#look();
    const here = this.#source.here();
    this.#take(
      this.#matches.shown.find((match) => this.#source.compare(match, here) === 0),
      false,
    );
  }

  #look(): void {
    this.#matches =
      this.#text === '' ? { shown: [], over: false, more: 0 } : this.#source.matches(this.#text);
  }

  /** Makes `match` the one the reader is at, and with `go`, takes them there. */
  #take(match: Match | undefined, go: boolean): void {
    const { shown, over, more } = this.#matches;
    if (match !== undefined && go) {
      this.#source.go(match);
      this.#went = match;
    }
    this.#current = match;
    this.#source.draw(this.#text, shown, this.#current);
    const at = match === undefined ? 0 : shown.indexOf(match) + 1;
    const before = this.#found;
    if (
      before.count === shown.length &&
      before.over === over &&
      before.at === at &&
      before.more === more
    ) {
      return;
    }
    this.#found = { count: shown.length, over, at, more };
    for (const listener of this.#listeners) listener();
  }
}

/**
 * `text` as it's searched: in lower case, and as long as `text`, so a place in one is a place in the
 * other.
 */
export function fold(text: string): string {
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  // A few letters are longer in lower case, `İ` among them: those stay as they are.
  return [...text]
    .map((letter) => {
      const small = letter.toLowerCase();
      return small.length === letter.length ? small : letter;
    })
    .join('');
}

/** Where `sought` starts in `text`, both folded: each time, none over the one before it. */
export function* startsIn(text: string, sought: string): Generator<number> {
  if (sought === '') return;
  for (let at = text.indexOf(sought); at !== -1; at = text.indexOf(sought, at + sought.length)) {
    yield at;
  }
}
