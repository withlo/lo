// Finding text in a view, which its find bar (`FindBar.tsx`) drives: every match counted and marked,
// one of them the one the reader is at, and steps from there to the next and the one before, round
// the ends. `Finder` is the same for every view. A view is searched in parts, a diff's files, say,
// and a long part in pieces, from where the reader is on, for as long as a frame has time for, and
// then a slice at a time: no letter or key holds a frame however much there is. What the reader asks
// for meanwhile is done once what's searched says how. A part that changes is searched again alone.
// What a view has to say is its `FindSource`: each part's text, where the reader is, and how it shows
// a match. The code views have one each (`code/find.ts`), and `code/page.ts` is one for a view drawn
// as text on the page.

/** What a view may have that a search of it can't look in, as it's said, first to last. */
export const UNSEARCHED = [
  /** A diff's files still being read, or compared. */
  'reading',
  /** A diff's files GitHub left out of its list, which the local copy has. */
  'leftOut',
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
  /** An overview's figures: their captions are searched, and the words drawn in them aren't. */
  'figure',
  /** The threads on an overview's code, however they show. */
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

const COMING: ReadonlySet<Unsearched> = new Set(['reading', 'leftOut', 'code', 'olderReading']);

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
  /** What's found now, the same object until it changes: nothing until something's searched for. */
  readonly found: Found | undefined;
  /** Whether the search has taken the reader to a match, and not back since. */
  readonly went: boolean;
  /** What of the view is searched, where that isn't all the reader reads in it: `code` in a diff. */
  readonly within?: 'code' | undefined;
  /** Calls `listener` each time {@link found} changes. Returns a function that stops. */
  subscribe(listener: () => void): () => void;
  /**
   * Finds `text`, whatever its case, and goes to the first match at or after where the reader was as
   * they started typing: as soon as it's found, or as it comes, while some of the view is on its way.
   * With none, or no text, it takes them back to where the search began, as it was on screen. With
   * `stay`, it only marks them, the reader staying where they are.
   */
  find(text: string, options?: { readonly stay?: boolean }): void;
  /**
   * Goes to the next match, or the one before, from where the reader is, round the end: once what's
   * searched says which it is, each press counting.
   */
  step(by: 1 | -1): void;
  /**
   * Opens what the view has collapsed with more matches in it, once all of it is searched, and goes
   * to the next of them all.
   */
  showMore(): void;
  /**
   * The reader did something else: a match still to come takes them nowhere. While the view is being
   * searched, the steps they've asked for are still done, a key in the view being one itself.
   */
  stay(): void;
  /** Ends the search: nothing's highlighted, and the reader stays where it took them. */
  end(): void;
}

/** A part of a view as it's searched, the same object for as long as nothing in it changes. */
export interface Part {
  /**
   * Where each piece of its text starts, first to last: a long text is searched a piece at a time
   * ({@link inPieces}). Each starts a line, and no match runs across lines.
   */
  readonly pieces: readonly number[];
  /** The text of piece `piece`, folded as {@link fold} does. */
  readonly text: (piece: number) => string;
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
  /**
   * Follows `place` as parts come and go around it. What it returns says where that is by now, or
   * nothing once what it was in is gone.
   */
  follow(place: FindPlace): () => FindPlace | undefined;
  /**
   * Keeps where the reader is, and what's on screen, for a search that finds nothing to take them
   * back to. What it returns does.
   */
  keep(): () => void;
  /** Highlights the matches of a search, or none once it's over. */
  draw(marks: Marks | undefined): void;
  /** Takes the reader to the match at `place`, and brings it on screen. */
  go(place: FindPlace): void;
  /** Opens what's collapsed around the matches that start at `starts`, by their part, in order. */
  open(starts: ReadonlyMap<number, readonly number[]>): void;
}

/**
 * How much of the top of a view `width` px wide its find bar is over, in px, with the room it keeps
 * around it, so a match never lands under it. In a narrow view it can be two rows (`find-bar` in
 * `styles.css`).
 */
export function barRoom(width: number): number {
  return width < 680 ? 80 : 52;
}

/** How long is searched at a time, in milliseconds: half a frame. */
const SLICE = 8;

/** How much text is searched before the time is looked at, in characters: less than a millisecond's. */
const LEAST = 100_000;

/** About how long a piece of a long text is, in characters. */
const PIECE = 100_000;

/** What a search that's just started has found. */
const NOTHING: Found = { count: 0, at: 0, more: 0, looking: true, missed: [] };

/** Where each match in a piece of a part starts, of those that show and those that are collapsed. */
interface Matches {
  readonly shown: readonly number[];
  readonly collapsed: readonly number[];
}

/** What a search has of a part: the matches in each of its pieces, once that's searched. */
interface Hits {
  readonly of: Part | undefined;
  readonly pieces: (Matches | undefined)[];
}

/** A piece of a view, in its part. */
interface Spot {
  readonly part: number;
  readonly piece: number;
  readonly hits: Hits;
  /** Whether it's the one a walk from a place starts in, as it starts. */
  readonly first: boolean;
}

/**
 * What the reader asks of a search: the first match at or after where they are (0), the next one or
 * the one before, or what's collapsed shown.
 */
type Ask = 0 | 1 | -1 | 'more';

/** A place the search keeps, wherever that is by now. */
type Followed = ReturnType<FindSource['follow']>;

const NONE: readonly number[] = [];

/** Finds text in the view that `source` speaks for. */
export class Finder implements ViewFinder {
  readonly within: 'code' | undefined;
  readonly #source: FindSource;
  readonly #listeners = new Set<() => void>();
  #found: Found | undefined;
  #sought: Sought | undefined;
  /** What it has of each part, once it has come to it. */
  #hits: (Hits | undefined)[] = [];
  /** Where the search goes from, and which way, while some of it's left: from a place, all round. */
  #left: { readonly from: FindPlace; readonly way: 1 | -1 } | undefined;
  #slicing: ReturnType<typeof setTimeout> | undefined;
  #current: FindPlace | undefined;
  /** Where the reader was as they started typing, which each letter searches from again. */
  #from: Followed | undefined;
  /** Where they were before the search took them anywhere, and what takes them back there. */
  #began: { readonly at: Followed; readonly back: () => void } | undefined;
  /** Where the search took them last: to a match, or back to where it began. */
  #put: Followed | undefined;
  #went = false;
  /** What they've asked for that's still to do, first to last. */
  #asked: readonly Ask[] = [];
  /** Where the first of those goes on from, where that isn't where they are. */
  #origin: Followed | undefined;

  constructor(source: FindSource, within?: 'code') {
    this.#source = source;
    this.within = within;
  }

  get found(): Found | undefined {
    return this.#found;
  }

  get went(): boolean {
    return this.#went;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  find(text: string, { stay = false }: { readonly stay?: boolean } = {}): void {
    if (text === '') {
      this.#goBack();
      this.#from = undefined;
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
    const at = this.#source.follow(here);
    // Gone anywhere since but where the search took them, they start again from there.
    const put = this.#put?.();
    const taken = put !== undefined && isSame(put, here);
    if (!taken) {
      this.#began = { at, back: this.#source.keep() };
      this.#went = false;
    }
    if (this.#from === undefined || !taken) this.#from = at;
    this.#sought = sought;
    this.#hits = [];
    this.#current = undefined;
    this.#asked = stay ? [] : [0];
    this.#origin = taken && !stay ? this.#from : undefined;
    // What's on screen is marked before anything moves, the bar's room counting from then on.
    this.#draw();
    this.#search(this.#origin?.() ?? here);
  }

  step(by: 1 | -1): void {
    if (this.#sought === undefined) return;
    // With all that's here searched, and nothing to go to, the first match still to come is next.
    const waits = this.#left === undefined && this.#asked.length > 0;
    this.#asked = waits ? [by === -1 ? -1 : 0] : [...this.#asked, by];
    if (waits) this.#origin = undefined;
    // Those before the reader are searched first now.
    if (by === -1 && this.#left) this.#left = { from: this.#source.here(), way: -1 };
    this.#settle();
  }

  showMore(): void {
    if (this.#sought === undefined) return;
    this.#asked = [...this.#asked, 'more'];
    this.#settle();
  }

  stay(): void {
    this.#asked = this.#left ? this.#asked.filter((ask) => ask !== 0) : [];
    this.#origin = undefined;
  }

  end(): void {
    this.#from = undefined;
    this.#began = undefined;
    this.#put = undefined;
    this.#went = false;
    this.#stop();
  }

  /**
   * The view shows something else now, or draws it anew: the parts that changed are searched again,
   * the reader staying where they are. For the view to call; one with nothing searched for does
   * nothing.
   */
  changed(): void {
    if (this.#sought !== undefined) this.#search(this.#source.here());
  }

  /** Forgets what's searched for. Nothing's highlighted. */
  #stop(): void {
    clearTimeout(this.#slicing);
    this.#sought = undefined;
    this.#hits = [];
    this.#left = undefined;
    this.#current = undefined;
    this.stay();
    this.#source.draw(undefined);
    this.#tell(undefined);
  }

  /** Searches what hasn't been as it is now, from the piece `from` is in on. */
  #search(from: FindPlace): void {
    // What a part had is known by the part, wherever it is by now.
    const known = new Map(this.#hits.map((hits) => [hits?.of, hits]));
    this.#hits = Array.from({ length: this.#source.parts() }, (_none, part) => {
      const of = known.size === 0 ? undefined : this.#source.part(part);
      return of && known.get(of);
    });
    this.#left = { from, way: this.#asked[0] === -1 ? -1 : 1 };
    this.#slice();
  }

  /** Searches as many of the pieces left as a slice has time for, and the rest after it. */
  #slice(): void {
    const { from, way } = this.#left!;
    const until = performance.now() + SLICE;
    let read = 0;
    for (const { hits, piece } of this.#round(from, way)) {
      if (!hits.of || hits.pieces[piece]) continue;
      const text = hits.of.text(piece);
      hits.pieces[piece] = matchesIn(text, hits.of, piece, this.#sought!);
      read += text.length;
      if (read >= LEAST && performance.now() >= until) break;
    }
    if (this.#hits.every((hits) => hits?.pieces.every(Boolean))) this.#left = undefined;
    this.#settle();
    clearTimeout(this.#slicing);
    if (this.#left) this.#slicing = setTimeout(() => this.#slice(), 0);
  }

  /** What it has of part `part`: none of its pieces searched, as it comes to it. */
  #hitsOf(part: number): Hits {
    const has = this.#hits[part];
    if (has) return has;
    const of = this.#source.part(part);
    const hits: Hits = { of, pieces: Array.from({ length: of?.pieces.length ?? 0 }) };
    this.#hits[part] = hits;
    return hits;
  }

  /**
   * Every piece of the view, from the one `place` is in on, or back, round to that one again, whose
   * matches on the other side of `place` come last.
   */
  *#round({ part: from, at }: FindPlace, way: 1 | -1): Generator<Spot, undefined> {
    const count = this.#source.parts();
    if (count === 0) return undefined;
    for (let away = 0; away <= count; away++) {
      const part = (((from + way * away) % count) + count) % count;
      const hits = this.#hitsOf(part);
      if (!hits.of) continue;
      const last = hits.pieces.length - 1;
      const own = pieceAt(hits.of, at);
      const start = away === 0 ? own : way === 1 ? 0 : last;
      const end = away === count ? own : way === 1 ? last : 0;
      for (let piece = start; (end - piece) * way >= 0; piece += way) {
        yield { part, piece, hits, first: away === 0 && piece === own };
      }
    }
    return undefined;
  }

  /**
   * With what's searched by now, does what the reader asked for, as far as that says how: the rest
   * waits for more. Taken nowhere, they're at the match right where they are, if there's one.
   */
  #settle(): void {
    let gone = false;
    while (this.#asked.length > 0) {
      const [ask, ...rest] = this.#asked;
      const next =
        ask === 'more' ? undefined : this.#nearest(this.#origin?.() ?? this.#source.here(), ask!);
      if (next) {
        this.#take(next);
        gone = true;
        // Typing goes on from where a step went.
        if (ask !== 0) this.#from = undefined;
      } else if (this.#left) {
        break;
      } else if (ask !== 0 && this.#more() > 0) {
        this.#open(rest);
        return;
      } else {
        if (ask === 0) this.#goBack();
        if (ask !== 'more' && isComing(this.#source.missed())) break;
      }
      this.#asked = rest;
      this.#origin = undefined;
    }
    if (!gone) {
      this.#current = this.#matchHere();
      this.#draw();
    }
    this.#say();
  }

  /** Opens what's collapsed with matches in it, and goes to the next of them all, and then `rest`. */
  #open(rest: readonly Ask[]): void {
    const starts = new Map<number, readonly number[]>();
    for (const [part, hits] of this.#hits.entries()) {
      const collapsed = hits?.pieces.flatMap((matches) => matches?.collapsed ?? []) ?? [];
      if (collapsed.length > 0) starts.set(part, collapsed);
    }
    this.#asked = [0, ...rest];
    this.#origin = undefined;
    this.#source.open(starts);
    this.changed();
  }

  /**
   * The match nearest `from` that shows, round the ends: the one after it, or before it, or with 0
   * the one there or after. Nothing where there's none, or a piece on the way there is still to be
   * searched.
   */
  #nearest(from: FindPlace, by: 0 | 1 | -1): FindPlace | undefined {
    for (const { part, piece, hits, first } of this.#round(from, by === -1 ? -1 : 1)) {
      const shown = hits.pieces[piece]?.shown;
      if (shown === undefined) return undefined;
      const own = by === -1 ? firstAtLeast(shown, from.at) - 1 : firstAtLeast(shown, from.at + by);
      const at = shown[first ? own : by === -1 ? shown.length - 1 : 0];
      if (at !== undefined) return { part, at };
    }
    return undefined;
  }

  /** The match right where the reader is, if there's one. */
  #matchHere(): FindPlace | undefined {
    const here = this.#source.here();
    const hits = this.#hits[here.part];
    const shown = hits?.of && hits.pieces[pieceAt(hits.of, here.at)]?.shown;
    return shown?.[firstAtLeast(shown, here.at)] === here.at ? here : undefined;
  }

  /** Makes the match at `place` the one the reader is at, and takes them there. */
  #take(place: FindPlace): void {
    this.#source.go(place);
    this.#put = this.#source.follow(place);
    this.#went = true;
    this.#current = place;
    this.#draw();
  }

  /**
   * Takes the reader back to where the search began, if it took them away. The next letter still
   * searches from where the last did, so taking back a wrong one finds the same match again.
   */
  #goBack(): void {
    if (!this.#went || this.#began === undefined) return;
    this.#began.back();
    this.#put = this.#began.at;
    this.#went = false;
  }

  #draw(): void {
    const sought = this.#sought;
    if (sought === undefined) return;
    this.#source.draw({
      sought,
      current: this.#current,
      starts: (part) => {
        const pieces = this.#hits[part]?.pieces ?? [];
        if (pieces.length === 1) return pieces[0]?.shown ?? NONE;
        return pieces.flatMap((matches) => matches?.shown ?? []);
      },
    });
  }

  /** How many matches found so far are in what's collapsed. */
  #more(): number {
    let count = 0;
    for (const hits of this.#hits) {
      for (const matches of hits?.pieces ?? []) count += matches?.collapsed.length ?? 0;
    }
    return count;
  }

  /** Says what's found now, if that's changed. */
  #say(): void {
    // While it looks, what was said last stays, but for that.
    if (this.#left) {
      this.#tell({ ...(this.#found ?? NOTHING), looking: true });
      return;
    }
    const on = this.#current;
    let count = 0;
    let at = 0;
    for (const [part, hits] of this.#hits.entries()) {
      if (!hits?.of) continue;
      const own = part === on?.part ? pieceAt(hits.of, on.at) : -1;
      for (const [piece, matches] of hits.pieces.entries()) {
        const shown = matches?.shown ?? NONE;
        if (on && piece === own) at = count + firstAtLeast(shown, on.at) + 1;
        count += shown.length;
      }
    }
    this.#tell({ count, at, more: this.#more(), looking: false, missed: this.#source.missed() });
  }

  #tell(found: Found | undefined): void {
    if (isAsFound(this.#found, found)) return;
    this.#found = found;
    for (const listener of this.#listeners) listener();
  }
}

/** Whether a search has found the same as `before` by `now`. */
function isAsFound(before: Found | undefined, now: Found | undefined): boolean {
  if (before === undefined || now === undefined) return before === now;
  return (
    before.count === now.count &&
    before.at === now.at &&
    before.more === now.more &&
    before.looking === now.looking &&
    before.missed.length === now.missed.length &&
    before.missed.every(({ what, count }, index) => {
      const other = now.missed[index]!;
      return other.what === what && other.count === count;
    })
  );
}

/** Which piece of `part` place `at` in its text is in. */
function pieceAt({ pieces }: Part, at: number): number {
  return Math.max(0, firstAtLeast(pieces, at + 1) - 1);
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

/** The matches of `sought` in `text`, piece `piece` of `part`. */
function matchesIn(text: string, part: Part, piece: number, sought: Sought): Matches {
  const from = part.pieces[piece]!;
  const shown: number[] = [];
  const collapsed: number[] = [];
  let run = 0;
  for (let at = sought.next(text, 0); at !== -1; at = sought.next(text, sought.end(text, at))) {
    const start = from + at;
    while (run < part.collapsed.length && part.collapsed[run]!.to <= start) run++;
    if ((part.collapsed[run]?.from ?? Infinity) <= start) collapsed.push(start);
    else shown.push(start);
  }
  return { shown, collapsed };
}

/** `text`, as a part's in one piece. */
export function inOne(text: string): Pick<Part, 'pieces' | 'text'> {
  const folded = fold(text);
  return { pieces: [0], text: () => folded };
}

/**
 * A text `length` characters long in pieces, each put together once it's searched: `slice` gives the
 * lines from one place in it to the end of another, and `lineFrom` says where the first line at a
 * place or after it starts, or `length` or more for none.
 */
export function inPieces(
  length: number,
  lineFrom: (at: number) => number,
  slice: (from: number, to: number) => string,
): Pick<Part, 'pieces' | 'text'> {
  const pieces = [0];
  for (let at = PIECE; at < length; at += PIECE) {
    at = lineFrom(at);
    if (at < length) pieces.push(at);
  }
  const folded: string[] = [];
  return {
    pieces,
    // Its last line's end isn't in a piece, nothing going past it.
    text: (piece) =>
      (folded[piece] ??= fold(slice(pieces[piece]!, (pieces[piece + 1] ?? length + 1) - 1))),
  };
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
