// Finding text in a view, which its find bar (`FindBar.tsx`) drives: every match counted and marked,
// one of them the one the reader is at, and steps from there to the next and the one before, round
// the ends. `Finder` is the same for every view. A view is searched in parts, a diff's files, say,
// the one the reader is in first and at once, and the rest a slice at a time, so no letter holds a
// frame however much there is; and a part that changes is searched again alone. What a view has to
// say is its `FindSource`: each part's text, where the reader is, and how it shows a match. The code
// views have one each (`code/find.ts`), and `code/page.ts` is one for a view drawn as text on the
// page.

/** What a view may have that a search of it can't look in, as it's said, first to last. */
export const UNSEARCHED = [
  /** A diff's files still being read, or compared. */
  'reading',
  /** An overview's code blocks still being read. */
  'code',
  /** The older events of a timeline still being read. */
  'olderReading',
  /** Files too large to be drawn unasked. */
  'large',
  /** Files that couldn't be read. */
  'failed',
  /** Unchanged lines that aren't here, of files GitHub gave only the changes of. */
  'unchanged',
  /** Older events left out of a timeline. */
  'older',
  /** Comments GitHub hides, until they're shown. */
  'hidden',
  /** An overview's sections, while they're collapsed. */
  'section',
  /** A timeline's rows that hold more, while they're collapsed. */
  'row',
  /** A walkthrough's steps that aren't the one it's at, whose code isn't shown. */
  'step',
  /** Comments drawn between the lines of an overview's code. */
  'comments',
] as const;

export type Unsearched = (typeof UNSEARCHED)[number];

/** The attribute {@link unsearched} gives an element. */
export const UNSEARCHED_ATTRIBUTE = 'data-lo-unsearched';

/**
 * The attribute of an element that stands for `what` on its page, for a search of the page to say
 * it couldn't look in that.
 */
export function unsearched(what: Unsearched): Record<typeof UNSEARCHED_ATTRIBUTE, Unsearched> {
  return { [UNSEARCHED_ATTRIBUTE]: what };
}

/** How many of each a view has, in the order of {@link UNSEARCHED}. */
export type Missed = readonly { readonly what: Unsearched; readonly count: number }[];

const COMING: ReadonlySet<Unsearched> = new Set(['reading', 'code', 'olderReading']);

/** Whether some of what a search can't look in is still on its way, to be searched as it comes. */
export function isComing(missed: Missed): boolean {
  return missed.some(({ what }) => COMING.has(what));
}

/** What a search found so far. */
export interface Found {
  /** How many matches the view shows. */
  readonly count: number;
  /** Which of them the reader is at, from 1, or 0 for none of them. */
  readonly at: number;
  /** How many more are in what the view has collapsed. */
  readonly more: number;
  /** Whether some of the view is still to be searched, which the counts then leave out. */
  readonly looking: boolean;
  /** What the view has that isn't searched. */
  readonly missed: Missed;
}

/** What a find bar does in the view it's over. */
export interface ViewFinder {
  /** What's found now: the same object until it changes. */
  readonly found: Found;
  /** Whether the search has taken the reader to a match since it began. */
  readonly went: boolean;
  /** What of the view is searched, where that isn't all the reader reads in it: `code` in a diff. */
  readonly within?: 'code' | undefined;
  /** Calls `listener` each time {@link found} changes. Returns a function that stops. */
  subscribe(listener: () => void): () => void;
  /**
   * Finds `text`, whatever its case, and goes to the first match at or after where the reader was as
   * they started typing: as soon as it's found, or as it comes, while some of the view is on its way.
   * With `stay`, it only marks them, the reader staying where they are.
   */
  find(text: string, options?: { readonly stay?: boolean }): void;
  /** Goes to the next match, or the one before, from where the reader is, round the end. */
  step(by: 1 | -1): void;
  /** Opens what the view has collapsed with more matches in it, and goes to the next of them all. */
  showMore(): void;
  /** The reader did something else: a match still to come takes them nowhere. */
  stay(): void;
  /** Ends the search: nothing's highlighted, and the reader stays where it took them. */
  end(): void;
}

/** A part of a view as it's searched, the same object for as long as nothing in it changes. */
export interface Part {
  /** Its text, folded as {@link fold} does. */
  readonly text: string;
  /** The stretches of it that are collapsed, first to last, each up to `to`. */
  readonly collapsed: readonly { readonly from: number; readonly to: number }[];
}

/** A place in a view: a part, and how far into its text, or before any of it, as -1. */
export interface FindPlace {
  readonly part: number;
  readonly at: number;
}

/** What a view highlights: the matches of what's sought, and the one the reader is at. */
export interface Marks {
  readonly sought: Sought;
  readonly current: FindPlace | undefined;
  /** Where the matches that show start in part `part`, first to last: none until it's searched. */
  starts(part: number): readonly number[];
}

/** What a view says of itself to be searched. */
export interface FindSource {
  /** How many parts it has, in the order they're read. */
  parts(): number;
  /** Part `part`: nothing for one with no text to search, as one still on its way. */
  part(part: number): Part | undefined;
  /** What it has that isn't in its parts. */
  missed(): Missed;
  /** Where the reader is: at the match they were last taken to, until they go anywhere else. */
  here(): FindPlace;
  /** Highlights the matches of a search, or none once it's over. */
  draw(marks: Marks | undefined): void;
  /** Takes the reader to the match at `place`, and brings it on screen. */
  go(place: FindPlace): void;
  /** Opens what's collapsed around the matches that start at `starts`, by their part, in order. */
  open(starts: ReadonlyMap<number, readonly number[]>): void;
}

/**
 * How much of the top of a view its find bar is over, in px, with the room it keeps around it
 * (`find-bar` in `styles.css`), so a match never lands under it.
 */
export const FIND_ROOM = 52;

/**
 * How much text is searched at a time, in characters, past the part the reader is in: a few
 * milliseconds' worth.
 */
export const SLICE = 1_000_000;

/** What a search that hasn't started has found. */
const NOTHING: Found = { count: 0, at: 0, more: 0, looking: false, missed: [] };

/** What a search found in a part: where each match that shows starts, and how many are collapsed. */
interface Hits {
  readonly of: Part | undefined;
  readonly starts: readonly number[];
  readonly more: number;
}

const NONE: readonly number[] = [];

/** Finds text in the view that `source` speaks for. */
export class Finder implements ViewFinder {
  readonly within: 'code' | undefined;
  readonly #source: FindSource;
  readonly #listeners = new Set<() => void>();
  #found = NOTHING;
  #sought: Sought | undefined;
  /** What each part searched so far has. */
  #hits: (Hits | undefined)[] = [];
  /** The parts still to be searched, the next first, from place `#next` of the list. */
  #left: readonly number[] = [];
  #next = 0;
  #slicing: ReturnType<typeof setTimeout> | undefined;
  #current: FindPlace | undefined;
  /** Where the reader was as they started typing, which each letter searches from again. */
  #from: FindPlace | undefined;
  /** The match the search took them to last. */
  #went: FindPlace | undefined;
  /** Where the search has yet to take them on from: to the first match at or after it. */
  #goal: FindPlace | undefined;

  constructor(source: FindSource, within?: 'code') {
    this.#source = source;
    this.within = within;
  }

  get found(): Found {
    return this.#found;
  }

  get went(): boolean {
    return this.#went !== undefined;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  find(text: string, { stay = false }: { readonly stay?: boolean } = {}): void {
    if (text === '') {
      this.#stop();
      return;
    }
    const sought = new Sought(text);
    // Asked for again, as the bar's field is: it's found, and the reader may have moved since.
    if (stay && this.#sought?.text === sought.text) {
      this.#settle();
      return;
    }
    const here = this.#source.here();
    // Gone anywhere since but where the search took them, they start again from there.
    const taken = this.#went !== undefined && isSame(this.#went, here);
    if (this.#from === undefined || !taken) this.#from = here;
    this.#sought = sought;
    this.#hits = [];
    this.#current = undefined;
    this.#goal = stay ? undefined : this.#from;
    // What's on screen is marked before anything moves, the bar's room counting from then on.
    this.#draw();
    this.#search((stay ? here : this.#from).part);
  }

  step(by: 1 | -1): void {
    if (this.#sought === undefined) return;
    this.#goal = undefined;
    const here = this.#source.here();
    // The parts on the way there are searched now, those not searched yet.
    const next = this.#nearest(here, by, (part) => this.#hits[part] ?? this.#read(part));
    if (next) {
      this.#take(next);
      // Typing goes on from here.
      this.#from = undefined;
    } else if (this.#more() > 0) {
      this.showMore();
      return;
    } else if (isComing(this.#source.missed())) this.#goal = here;
    this.#say();
  }

  showMore(): void {
    if (this.#sought === undefined) return;
    while (this.#next < this.#left.length) this.#readNext();
    if (this.#more() === 0) return;
    const starts = new Map<number, readonly number[]>();
    for (const [part, hits] of this.#hits.entries()) {
      if (hits?.of && hits.more > 0) starts.set(part, collapsedIn(hits.of, this.#sought));
    }
    this.#goal = this.#source.here();
    this.#source.open(starts);
    this.changed();
  }

  stay(): void {
    this.#goal = undefined;
  }

  end(): void {
    this.#from = undefined;
    this.#went = undefined;
    this.#stop();
  }

  /**
   * The view shows something else now, or draws it anew: the parts that changed are searched again,
   * the reader staying where they are. For the view to call; one with nothing searched for does
   * nothing.
   */
  changed(): void {
    if (this.#sought === undefined) return;
    const here = this.#source.here();
    // What it has yet to go on from is where the reader still is, whatever has come above it.
    if (this.#goal !== undefined && this.#went === undefined) this.#goal = here;
    this.#search(here.part);
  }

  /** Forgets what's searched for. Nothing's highlighted. */
  #stop(): void {
    clearTimeout(this.#slicing);
    this.#sought = undefined;
    this.#hits = [];
    this.#left = [];
    this.#next = 0;
    this.#current = undefined;
    this.#goal = undefined;
    this.#source.draw(undefined);
    this.#tell(NOTHING);
  }

  /** Searches the parts that aren't yet as they are now: part `first` at once, then those after it. */
  #search(first: number): void {
    clearTimeout(this.#slicing);
    // What a part had is known by the part, wherever it is by now.
    const known = new Map(this.#hits.map((hits) => [hits?.of, hits]));
    const count = this.#source.parts();
    this.#hits = Array.from<Hits | undefined>({ length: count });
    const left: number[] = [];
    for (let away = 0; away < count; away++) {
      const part = (first + away) % count;
      const of = known.size === 0 ? undefined : this.#source.part(part);
      this.#hits[part] = of && known.get(of);
      if (this.#hits[part] === undefined) left.push(part);
    }
    this.#left = left;
    this.#next = 0;
    this.#slice();
  }

  /** Searches as many of the parts left as a frame has time for, and the rest after it. */
  #slice(): void {
    for (let read = 0; read < SLICE && this.#next < this.#left.length;) read += this.#readNext();
    this.#settle();
    if (this.#next < this.#left.length) this.#slicing = setTimeout(() => this.#slice(), 0);
  }

  /** Searches the next part left, unless a step did, and says how much text that was. */
  #readNext(): number {
    const part = this.#left[this.#next++]!;
    return this.#hits[part] === undefined ? (this.#read(part).of?.text.length ?? 0) : 0;
  }

  /** Searches part `part`. */
  #read(part: number): Hits {
    const of = this.#source.part(part);
    const hits = of === undefined ? { of, starts: NONE, more: 0 } : hitsIn(of, this.#sought!);
    this.#hits[part] = hits;
    return hits;
  }

  /**
   * With what's searched by now, takes the reader to where the search is to, once that's known. With
   * nowhere to take them, the match they're at is the one right where they are.
   */
  #settle(): void {
    if (this.#goal !== undefined) {
      const next = this.#nearest(this.#goal, 0, (part) => this.#hits[part]);
      if (next) {
        this.#goal = undefined;
        this.#take(next);
      } else if (this.#next === this.#left.length && !isComing(this.#source.missed())) {
        this.#goal = undefined;
      }
    } else {
      const here = this.#source.here();
      const found = this.#hits[here.part]?.starts[this.#firstFrom(here)] === here.at;
      this.#current = found ? here : undefined;
    }
    this.#draw();
    this.#say();
  }

  /** The first match in part `place.part` at `place` or after it, by its place among them. */
  #firstFrom({ part, at }: FindPlace): number {
    return firstAtLeast(this.#hits[part]?.starts ?? NONE, at);
  }

  /**
   * The match nearest `from` that shows, round the ends: the one after it, or before it, or with 0
   * the one there or after. `hitsOf` says what each part has: nothing for one not searched yet, past
   * which there's no saying which it is.
   */
  #nearest(
    from: FindPlace,
    by: 1 | -1 | 0,
    hitsOf: (part: number) => Hits | undefined,
  ): FindPlace | undefined {
    const count = this.#source.parts();
    if (count === 0) return undefined;
    const way = by === -1 ? -1 : 1;
    // Round to the part it starts in, whose matches on the other side of `from` come last.
    for (let away = 0; away <= count; away++) {
      const part = (((from.part + way * away) % count) + count) % count;
      const starts = hitsOf(part)?.starts;
      if (starts === undefined) return undefined;
      const first = way === 1 ? 0 : starts.length - 1;
      const own =
        by === -1 ? firstAtLeast(starts, from.at) - 1 : firstAtLeast(starts, from.at + by);
      const at = starts[away === 0 ? own : first];
      if (at !== undefined) return { part, at };
    }
    return undefined;
  }

  /** Makes the match at `place` the one the reader is at, and takes them there. */
  #take(place: FindPlace): void {
    this.#source.go(place);
    this.#went = place;
    this.#current = place;
    this.#draw();
  }

  #draw(): void {
    const sought = this.#sought;
    if (sought === undefined) return;
    this.#source.draw({
      sought,
      current: this.#current,
      starts: (part) => this.#hits[part]?.starts ?? NONE,
    });
  }

  /** How many matches found so far are in what's collapsed. */
  #more(): number {
    return this.#hits.reduce((sum, hits) => sum + (hits?.more ?? 0), 0);
  }

  /** Says what's found now, if that's changed. */
  #say(): void {
    const looking = this.#next < this.#left.length;
    // While it looks, what was said last stays, but for that.
    if (looking) {
      this.#tell({ ...this.#found, looking });
      return;
    }
    let count = 0;
    let at = 0;
    for (const [part, hits] of this.#hits.entries()) {
      if (part === this.#current?.part) at = count + this.#firstFrom(this.#current) + 1;
      count += hits?.starts.length ?? 0;
    }
    this.#tell({ count, at, more: this.#more(), looking, missed: this.#source.missed() });
  }

  #tell(found: Found): void {
    const before = this.#found;
    if (
      before.count === found.count &&
      before.at === found.at &&
      before.more === found.more &&
      before.looking === found.looking &&
      before.missed.length === found.missed.length &&
      before.missed.every(({ what, count }, at) => {
        const now = found.missed[at];
        return now?.what === what && now.count === count;
      })
    ) {
      return;
    }
    this.#found = found;
    for (const listener of this.#listeners) listener();
  }
}

function isSame(one: FindPlace, other: FindPlace): boolean {
  return one.part === other.part && one.at === other.at;
}

/** The place of the first of `sorted` that's `least` or more: past the last, for none. */
function firstAtLeast(sorted: ArrayLike<number>, least: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (sorted[middle]! < least) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Has `each` hear where each match of `sought` in `part` starts, and whether that's collapsed. */
function eachIn(part: Part, sought: Sought, each: (start: number, collapsed: boolean) => void) {
  const { text, collapsed } = part;
  let run = 0;
  for (let at = sought.next(text, 0); at !== -1; at = sought.next(text, sought.end(text, at))) {
    while (run < collapsed.length && collapsed[run]!.to <= at) run++;
    each(at, (collapsed[run]?.from ?? Infinity) <= at);
  }
}

function hitsIn(part: Part, sought: Sought): Hits {
  const starts: number[] = [];
  let more = 0;
  eachIn(part, sought, (start, collapsed) => {
    if (collapsed) more++;
    else starts.push(start);
  });
  return { of: part, starts, more };
}

/** Where each match of `sought` that's collapsed in `part` starts, first to last. */
function collapsedIn(part: Part, sought: Sought): number[] {
  const starts: number[] = [];
  eachIn(part, sought, (start, collapsed) => {
    if (collapsed) starts.push(start);
  });
  return starts;
}

/**
 * `text` as it's searched: in lower case, and as long as `text`, so a place in one is a place in the
 * other.
 */
export function fold(text: string): string {
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  // A few letters are longer in lower case, `İ` among them: those stay as they are.
  return Array.from(text, (letter) => {
    const small = letter.toLowerCase();
    return small.length === letter.length ? small : letter;
  }).join('');
}

/** What means something in a pattern. */
const SPECIAL = /[$()*+.?[\\\]^{|}]/g;

/**
 * Text to look for in text that's folded. An accented letter is found however it's written, as one
 * character or as a letter and the accent on it.
 */
export class Sought {
  /** What it looks for, folded, each letter with its accents one character where there's one. */
  readonly text: string;
  readonly #pattern: RegExp | undefined;

  constructor(text: string) {
    this.text = fold(text.normalize('NFC'));
    let split = false;
    const pattern = Array.from(this.text, (letter) => {
      const apart = letter.normalize('NFD');
      if (apart === letter) return letter.replaceAll(SPECIAL, String.raw`\$&`);
      split = true;
      return `(?:${letter}|${apart})`;
    });
    if (split) this.#pattern = new RegExp(pattern.join(''), 'gu');
  }

  /** Where it's next in `text`, from `from` on, or -1. */
  next(text: string, from: number): number {
    if (this.#pattern === undefined) return text.indexOf(this.text, from);
    this.#pattern.lastIndex = from;
    return this.#pattern.exec(text)?.index ?? -1;
  }

  /** Where the match that starts at `start` of `text` ends. */
  end(text: string, start: number): number {
    if (this.#pattern === undefined) return start + this.text.length;
    this.#pattern.lastIndex = start;
    return start + (this.#pattern.exec(text)?.[0].length ?? 1);
  }
}
