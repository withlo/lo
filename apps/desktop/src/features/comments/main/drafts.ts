// The drafts of comment boxes, in main: what the reader typed and hasn't posted, by account, pull
// request and place, saved in the database as the window hands it over, so quitting Lo or a crash
// loses none of it. Those saved before Lo started come back marked restored, but for one never
// pressed to go whose text is still what its box started from, which nobody wrote: it goes. So an
// edit's keeps the comment's text as it started, while it's kept at all, and a suggestion's its
// block until it's pressed to go. One written on an overview's code block keeps the block, where its
// box opens again. Besides the boxes' drafts (new threads, replies, edits and the pull request's
// own), a pull request has one summary, the submit dialog's, which the review feature keeps here
// through the `comments.drafts` service. A place of a kind this version of Lo doesn't know, written
// by a later one, stays in the database as it is and is never opened. Nothing here calls Electron.

import { PullRef } from '@lo/github';
import { Drafts, type DraftPlace, sameCommentText, type ThreadDraftPlace } from '@lo/review';

import type { Database } from '../../../main/database.ts';
import {
  draftHome,
  draftPlace,
  type DraftHomeRow,
  type DraftPlaceRow,
  goesIn,
  type GoesIn,
  oldSide,
  type OldSide,
  onOldSide,
  type ThreadPlaceRow,
} from '../contract.ts';
import { sameOldSide } from './landing.ts';

/** The submit dialog's summary: one a pull request, for each account. */
export interface SummaryPlace {
  readonly kind: 'summary';
}

/** The summary's place. */
export const SUMMARY: SummaryPlace = { kind: 'summary' };

/** Any place a draft is kept by: a box's, or the summary. */
export type StoredPlace = DraftPlaceRow | SummaryPlace;

/** A draft as main keeps it, a box's unless it says otherwise. */
export interface Kept<P extends StoredPlace = DraftPlaceRow> {
  readonly place: P;
  readonly text: string;
  /** When it was last saved, in milliseconds since the Unix epoch. */
  readonly savedAt: number;
  /** Whether it was saved before Lo started. */
  readonly restored: boolean;
  /**
   * The text sent, from when Lo sends it until GitHub answers, or, when the answer was lost, until
   * Lo has looked whether it posted: it may be on GitHub.
   */
  readonly sent: string | null;
  /** When it was sent, while it's marked sent. */
  readonly sentAt: number | null;
  /**
   * The text its box started from: for an edit, the comment's on GitHub then, and for a suggestion
   * never pressed to go, its block.
   */
  readonly base: string | null;
  /** The overview's code block its box was written on, if it was. */
  readonly home: DraftHomeRow | null;
  /** What its lines were numbered in as it was written, for a comment on the diff's old side. */
  readonly old: OldSide | null;
  /**
   * What it goes in, once it was pressed to go and its window has it wait for a file in it to
   * upload: nothing for one that doesn't wait.
   */
  readonly waits: GoesIn | null;
  /**
   * What it was last pressed to go in, until GitHub has it, whatever's typed in it since: one that
   * isn't on its way didn't go, or nobody can tell.
   */
  readonly pressed: GoesIn | null;
}

/**
 * What else a draft is saved with, each as {@link Kept} has it: nothing of one left out, but `pressed`,
 * which stays as it is then.
 */
export type SavedWith = {
  readonly [key in 'waits' | 'pressed' | 'base']?: Kept[key] | undefined;
};

/** A new thread's draft that goes from a place to another. */
export interface DraftMove {
  readonly from: ThreadPlaceRow;
  readonly to: ThreadPlaceRow;
}

/** A draft of `account`'s that goes from a place to another. */
export interface AccountMove {
  readonly account: string;
  readonly from: DraftPlaceRow;
  readonly to: DraftPlaceRow;
}

function integer(value: unknown): number {
  return typeof value === 'bigint' ? Number(value) : typeof value === 'number' ? value : 0;
}

/** `text` with its ASCII letters lowercased, as GitHub's logins, owners and repositories are. */
function lower(text: string): string {
  return text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/** Whether `place` is a box's: a new thread's, a reply's, the pull request's own or an edit's. */
function isBox(place: StoredPlace): place is DraftPlaceRow {
  return place.kind !== SUMMARY.kind;
}

/** A place as the database keeps it: JSON, the same for the same place. */
export function placeJson(place: StoredPlace): string {
  switch (place.kind) {
    case 'thread': {
      const { lines } = place;
      return JSON.stringify({
        kind: place.kind,
        commit: lower(place.commit),
        path: place.path,
        lines: lines && {
          start: lines.start && { side: lines.start.side, number: lines.start.number },
          end: { side: lines.end.side, number: lines.end.number },
        },
        nth: place.nth,
      });
    }
    case 'reply':
      return JSON.stringify({ kind: place.kind, thread: place.thread, nth: place.nth });
    case 'edit':
      return JSON.stringify({ kind: place.kind, thread: place.thread, comment: place.comment });
    case 'conversation':
      return JSON.stringify({ kind: place.kind, nth: place.nth });
    case 'summary':
      return JSON.stringify({ kind: place.kind });
    default:
      throw new Error(`a draft’s place Lo doesn’t know: ${JSON.stringify(place satisfies never)}`);
  }
}

/** A draft's code block, as the database keeps it: none for text this version can't read. */
function readHome(json: unknown): DraftHomeRow | null {
  if (typeof json !== 'string') return null;
  try {
    const read = draftHome.safeParse(JSON.parse(json));
    return read.success ? read.data : null;
  } catch {
    return null;
  }
}

/**
 * `home`, of a draft now at `on`, on its revision's old side as `old` numbers it: the same lines of
 * its block, where the block shows that revision.
 */
export function homeOn(
  home: DraftHomeRow | null,
  on: ThreadPlaceRow,
  old: OldSide,
): DraftHomeRow | null {
  const { lines } = on;
  if (home?.at.side !== 'old' || home.commit !== lower(on.commit)) return home;
  if (lines?.end.side !== 'LEFT' || lines.start?.side === 'RIGHT') return home;
  const { why, head, start, ...rest } = home;
  const from = old.at ?? start;
  const at = {
    side: 'old',
    from: (lines.start ?? lines.end).number,
    to: lines.end.number,
  } as const;
  return { ...rest, at, ...(from === undefined ? {} : { start: from }), why, head };
}

/** What a draft's old side was numbered in, as the database keeps it, or none it can read. */
function readOldSide(json: unknown): OldSide | null {
  if (typeof json !== 'string') return null;
  try {
    return oldSide.safeParse(JSON.parse(json)).data ?? null;
  } catch {
    return null;
  }
}

/** A place the database kept, if this version of Lo knows its kind. */
export function readPlace(json: string): StoredPlace | undefined {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (json === placeJson(SUMMARY)) return SUMMARY;
  const read = draftPlace.safeParse(value);
  return read.success ? read.data : undefined;
}

/** A new thread's place as `@lo/review` takes it. */
export function corePlace(place: ThreadPlaceRow): ThreadDraftPlace {
  const { lines } = place;
  return {
    kind: 'thread',
    commit: place.commit,
    path: place.path,
    lines: lines ? { start: lines.start ?? undefined, end: lines.end } : undefined,
  };
}

/**
 * A new thread's place from `@lo/review`, if it's of a kind the contract carries: `nth` there, of
 * several comments at one place, which `@lo/review` knows nothing of.
 */
export function rowPlace(place: DraftPlace, nth: number | undefined): ThreadPlaceRow | undefined {
  if (place.kind !== 'thread') return undefined;
  const { lines } = place;
  return {
    kind: 'thread',
    commit: place.commit,
    path: place.path,
    lines: lines ? { start: lines.start ?? null, end: lines.end } : null,
    nth,
  };
}

/** Whether `each` is a place of `place`'s kind. */
function sameKindOf<P extends StoredPlace>(each: StoredPlace, place: P): each is P {
  return each.kind === place.kind;
}

/** Whether `kept` is kept by a place of `place`'s kind, as one kept by its JSON is. */
function sameKind<P extends StoredPlace>(kept: Kept<StoredPlace>, place: P): kept is Kept<P> {
  return sameKindOf(kept.place, place);
}

/** Whether `a` and `b` are kept as the same JSON. */
function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Whether `kept` is a box's draft. */
function isBoxDraft(kept: Kept<StoredPlace>): kept is Kept {
  return isBox(kept.place);
}

/** What a pull request's drafts are kept by, for one account. */
function keyOf(account: string, pull: PullRef): string {
  return `${lower(account)}|${pull.key}`;
}

export class DraftStore {
  readonly #database: Database;
  readonly #now: () => number;
  /** Each account's drafts on each pull request, by {@link keyOf}, then by {@link placeJson}. */
  readonly #kept = new Map<string, Map<string, Kept<StoredPlace>>>();
  /** The account and pull request each {@link keyOf} names. */
  readonly #named = new Map<string, { account: string; pull: PullRef }>();
  /**
   * The view each draft was last written from, by {@link keyOf} and {@link placeJson}, and which of
   * the writes since Lo started it was: it outlasts the draft, so none sent or discarded comes back.
   */
  readonly #writers = new Map<string, { view: string; at: number }>();
  /** How many writes had been made as each view that has closed did. */
  readonly #closed = new Map<string, number>();
  #writes = 0;
  /** Where each place's drafts went, as {@link #writers} has them, and at which of the moves. */
  readonly #left = new Map<string, { readonly nth: number; readonly to: StoredPlace }[]>();
  #moves = 0;
  /**
   * Where the draft at each place, as {@link #writers} has them, last went as its lines got other
   * numbers, with what numbered them there and what does now.
   */
  readonly #renumbered = new Map<
    string,
    { readonly was: OldSide | null; readonly to: ThreadPlaceRow; readonly now: OldSide }
  >();

  /**
   * The drafts in `database`, each marked restored, but those still as they started that were never
   * pressed to go, which go.
   */
  constructor(database: Database, now: () => number = Date.now) {
    this.#database = database;
    this.#now = now;
    const rows = database
      .prepare(
        'SELECT account, owner, repo, number, place, body, sent, sent_at, saved_at, base, home, old_side, waits, pressed FROM comments_drafts',
      )
      .all();
    for (const row of rows) {
      const place = readPlace(String(row.place));
      if (!place) continue;
      const pull = new PullRef(String(row.owner), String(row.repo), integer(row.number));
      const base = row.base === null ? null : String(row.base);
      const pressed = row.sent !== null || row.pressed !== null || row.waits !== null;
      if (!pressed && base !== null && sameCommentText(String(row.body), base)) {
        this.#delete(String(row.account), pull, String(row.place));
        continue;
      }
      this.#own(String(row.account), pull).set(placeJson(place), {
        place,
        text: String(row.body),
        savedAt: integer(row.saved_at),
        restored: true,
        sent: row.sent === null ? null : String(row.sent),
        sentAt: row.sent === null || row.sent_at === null ? null : integer(row.sent_at),
        base,
        home: readHome(row.home),
        old: readOldSide(row.old_side),
        waits: goesIn.safeParse(row.waits).data ?? null,
        pressed: goesIn.safeParse(row.pressed).data ?? null,
      });
    }
  }

  /** `account`'s boxes' drafts on `pull`, ordered by place. */
  of(account: string, pull: PullRef): Kept[] {
    const own = this.#kept.get(keyOf(account, pull));
    if (!own) return [];
    return [...own.entries()]
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .flatMap(([, kept]) => (isBoxDraft(kept) ? [kept] : []));
  }

  /** Every box's draft marked sent, with its account and pull request. */
  marked(): { account: string; pull: PullRef; kept: Kept }[] {
    return this.#marked(isBoxDraft);
  }

  /** Every summary marked sent, with its account and pull request. */
  markedSummaries(): { account: string; pull: PullRef; kept: Kept<SummaryPlace> }[] {
    return this.#marked((kept): kept is Kept<SummaryPlace> => kept.place.kind === SUMMARY.kind);
  }

  #marked<P extends StoredPlace>(
    is: (kept: Kept<StoredPlace>) => kept is Kept<P>,
  ): { account: string; pull: PullRef; kept: Kept<P> }[] {
    const found: { account: string; pull: PullRef; kept: Kept<P> }[] = [];
    for (const [key, own] of this.#kept) {
      const named = this.#named.get(key);
      if (!named) continue;
      for (const kept of own.values())
        if (kept.sent !== null && is(kept)) found.push({ ...named, kept });
    }
    return found;
  }

  /**
   * The boxes' drafts whose comments wait for a file to upload, each with its account and pull
   * request: from here on they didn't go.
   */
  takeWaiting(): { account: string; pull: PullRef; place: DraftPlaceRow }[] {
    const waiting = [...this.#kept].flatMap(([key, own]) => {
      const named = this.#named.get(key);
      const kept = [...own.values()].filter(isBoxDraft).filter(({ waits }) => waits !== null);
      return named ? kept.map((each) => ({ ...named, kept: each })) : [];
    });
    return waiting.map(({ account, pull, kept }) => {
      this.#put(account, pull, placeJson(kept.place), {
        ...kept,
        waits: null,
        pressed: kept.waits,
      });
      return { account, pull, place: kept.place };
    });
  }

  /** Whether one of `account`'s comments that goes in their pending review of `pull` waits so. */
  reviewWaits(account: string, pull: PullRef): boolean {
    return this.of(account, pull).some(({ waits }) => waits === 'review');
  }

  /** The draft at `place`, if there is one. */
  get<P extends StoredPlace>(account: string, pull: PullRef, place: P): Kept<P> | undefined {
    const kept = this.#kept.get(keyOf(account, pull))?.get(placeJson(place));
    return kept && sameKind(kept, place) ? kept : undefined;
  }

  /** View `view` is open, or has closed: what it writes from then on may be older than what's kept. */
  follow(view: string, open: boolean): void {
    if (open) this.#closed.delete(view);
    else if (!this.#closed.has(view)) this.#closed.set(view, this.#writes);
  }

  /** How many drafts have gone to another place since Lo started. */
  get moves(): number {
    return this.#moves;
  }

  /** Where the draft at `place` after the first `heard` of the {@link moves} is by now. */
  followed<P extends StoredPlace>(account: string, pull: PullRef, place: P, heard: number): P {
    let at: P = place;
    let since = heard;
    for (;;) {
      const left = this.#left.get(`${keyOf(account, pull)}|${placeJson(at)}`);
      const went = left?.find(({ nth }) => nth > since);
      if (!went || !sameKindOf(went.to, at)) return at;
      at = went.to;
      since = went.nth;
    }
  }

  /** Notes that a draft went from `from` to `to`. */
  #wentTo(account: string, pull: PullRef, from: StoredPlace, to: StoredPlace): void {
    this.#moves += 1;
    const key = `${keyOf(account, pull)}|${placeJson(from)}`;
    const left = this.#left.get(key) ?? [];
    left.push({ nth: this.#moves, to });
    this.#left.set(key, left);
  }

  /**
   * Where the draft written at `place`, its old side numbered in `old`, is by now: elsewhere where
   * its lines have got other numbers since, which its window may have yet to hear.
   */
  whereNow(
    account: string,
    pull: PullRef,
    place: DraftPlaceRow,
    old: OldSide | null,
  ): DraftPlaceRow {
    const here = this.get(account, pull, place);
    if (here && sameOldSide(here.old, old)) return place;
    let [at, numbered] = [place, old];
    for (;;) {
      const went = this.#renumbered.get(`${keyOf(account, pull)}|${placeJson(at)}`);
      if (!went || !sameOldSide(went.was, numbered)) break;
      [at, numbered] = [went.to, went.now];
    }
    return this.get(account, pull, at) ? at : place;
  }

  /** View `view` moves `kept`, whose old side is numbered in `old` there, to `to`. */
  #move(
    account: string,
    pull: PullRef,
    kept: Kept<StoredPlace>,
    to: ThreadPlaceRow,
    old: OldSide | null,
    view: string,
  ): void {
    const { place: from } = kept;
    this.writes(account, pull, from, view);
    this.writes(account, pull, to, view);
    this.take(account, pull, from);
    this.#put(account, pull, placeJson(to), { ...kept, place: to, old });
    this.#wentTo(account, pull, from, to);
  }

  /**
   * View `view` is to save the draft at `place`, send it or discard it: says whether it may. One that
   * has closed may only while no other view has since, whose text is newer.
   */
  writes(account: string, pull: PullRef, place: StoredPlace, view: string): boolean {
    const key = `${keyOf(account, pull)}|${placeJson(place)}`;
    const last = this.#writers.get(key);
    const closed = this.#closed.get(view);
    if (closed !== undefined && last && last.view !== view && last.at > closed) return false;
    this.#writes += 1;
    this.#writers.set(key, { view, at: this.#writes });
    return true;
  }

  /**
   * Keeps `text` as the draft at `place`, as typed: blank text removes it, unless it was sent with
   * its answer lost, which keeps it until that's settled, or it's an edit's, which keeps the text it
   * started from until it's sent or discarded. `home`, when it's given, is the code block its box
   * was written on, or none; otherwise it keeps the one it has. `old` is what the old side's lines
   * are numbered in where it's written, for a comment there: a draft keeps what it had where that
   * says nothing. `waits` says what it goes in, for one pressed to go that waits for a file in it
   * to upload. `pressed` says what it was just pressed to go in, or, taken back, nothing (`null`): a
   * save of what's typed says nothing of it, since its window may not have heard yet what GitHub has.
   * `base` is the text its box started from, if anything: an edit keeps the one it has. Says whether
   * anything changed.
   */
  save(
    account: string,
    pull: PullRef,
    place: StoredPlace,
    text: string,
    home?: DraftHomeRow | null,
    old: OldSide | null = null,
    { waits = null, pressed, base = null }: SavedWith = {},
  ): boolean {
    const json = placeJson(place);
    const was = this.#kept.get(keyOf(account, pull))?.get(json);
    const started = place.kind === 'edit' ? (was?.base ?? base) : base;
    if (text.trim() === '' && was?.sent == null && (place.kind !== 'edit' || was?.base == null))
      return this.take(account, pull, place) !== undefined;
    const kept = home === undefined ? (was?.home ?? null) : home;
    const numbered = was && (old === null || old.unsure) ? was.old : old;
    const goes = pressed === undefined ? (was?.pressed ?? null) : pressed;
    const same =
      was?.text === text && was.waits === waits && was.pressed === goes && was.base === started;
    if (same && sameJson(was.home, kept) && sameJson(was.old, numbered)) return false;
    this.#put(account, pull, json, {
      place,
      text,
      savedAt: this.#now(),
      restored: false,
      sent: was?.sent ?? null,
      sentAt: was?.sentAt ?? null,
      base: started,
      home: kept,
      old: numbered,
      waits,
      pressed: goes,
    });
    return true;
  }

  /**
   * The drafts at `moves`' places are on the same lines at the places those say, as `old` numbers
   * them, and on their code block's, where view `view` shows them now. Where there's another, or was
   * one before these moved, which the window may be yet to hear of, it's another comment there. One
   * sent with its answer lost stays as it was. Returns where each is now, though it may be where it
   * was.
   */
  renumber(
    account: string,
    pull: PullRef,
    moves: readonly DraftMove[],
    old: OldSide,
    view: string,
  ): DraftMove[] {
    const moved: DraftMove[] = [];
    const taken = new Set(this.of(account, pull).map(({ place }) => placeJson(place)));
    for (const { from, to: lines } of moves) {
      const kept = this.get(account, pull, from);
      if (!kept || kept.sent !== null) continue;
      const home = homeOn(kept.home, lines, old);
      if (placeJson(from) === placeJson(lines)) {
        this.#put(account, pull, placeJson(from), { ...kept, home, old });
        moved.push({ from, to: from });
        continue;
      }
      let to = lines;
      for (let nth = 1; taken.has(placeJson(to)); nth++) to = { ...lines, nth };
      taken.add(placeJson(to));
      this.#move(account, pull, { ...kept, home }, to, old, view);
      moved.push({ from, to });
      const key = keyOf(account, pull);
      this.#renumbered.delete(`${key}|${placeJson(to)}`);
      this.#renumbered.set(`${key}|${placeJson(from)}`, { was: kept.old, to, now: old });
    }
    return moved;
  }

  /**
   * GitHub names the repository of pull request `from` anew, `to` its pull request by that: every
   * account's drafts on it, the summary's too, are kept by the new name, but those `stays` says are
   * on their way, and any where the new name has one at the same place, which goes after it where a
   * place takes several. View `view`, which showed them, writes them from here on. Returns those that
   * went after another, for what's typed on to go with them.
   */
  renamed(
    from: PullRef,
    to: PullRef,
    view: string,
    stays: (account: string, kept: Kept<StoredPlace>) => boolean,
  ): AccountMove[] {
    const moved: AccountMove[] = [];
    for (const { account, pull } of this.#named.values()) {
      if (pull.key !== from.key) continue;
      for (const kept of this.#kept.get(keyOf(account, from))?.values() ?? []) {
        if (stays(account, kept)) continue;
        const taken = (place: StoredPlace) => this.get(account, to, place);
        let { place } = kept;
        // The same text there is this draft, kept by both names.
        if (taken(place)?.text !== kept.text) {
          if (place.kind !== 'summary' && place.kind !== 'edit') {
            const was = place;
            let now = place;
            for (let nth = 1; taken(now); nth++) now = { ...was, nth };
            if (now !== was) {
              moved.push({ account, from: was, to: now });
              this.#wentTo(account, to, was, now);
            }
            place = now;
          }
          if (taken(place)) continue;
          this.#put(account, to, placeJson(place), { ...kept, place });
          this.writes(account, to, place, view);
        }
        this.take(account, from, kept.place);
      }
    }
    return moved;
  }

  /**
   * Starts the draft of an edit at `place`, its text `base`, the comment's on GitHub now, which it
   * keeps as what the edit started from. A draft there already stays as it is, but one `written` in
   * the edit itself, before this started it, which gets what it's from. Says whether it started one.
   */
  startEdit(
    account: string,
    pull: PullRef,
    place: DraftPlaceRow,
    base: string,
    written = false,
  ): boolean {
    if (place.kind !== 'edit') return false;
    const json = placeJson(place);
    const was = this.#kept.get(keyOf(account, pull))?.get(json);
    if (was) {
      if (!written) return false;
      this.#put(account, pull, json, { ...was, base });
      return true;
    }
    this.#put(account, pull, json, {
      place,
      text: base,
      savedAt: this.#now(),
      restored: false,
      sent: null,
      sentAt: null,
      base,
      home: null,
      old: null,
      waits: null,
      pressed: null,
    });
    return true;
  }

  /**
   * Marks the draft at `place` sent, `sent` the text sent, now or at `at`: it may be on GitHub
   * until Lo knows. `null` settles it. With `keep`, a place with no draft gets one with that text,
   * as a review sent with no summary does, so the mark outlasts a restart.
   */
  markSent(
    account: string,
    pull: PullRef,
    place: StoredPlace,
    sent: string | null,
    at: number = this.#now(),
    keep = false,
  ): void {
    const json = placeJson(place);
    const was =
      this.#kept.get(keyOf(account, pull))?.get(json) ??
      (keep && sent !== null
        ? {
            place,
            text: sent,
            savedAt: at,
            restored: false,
            sent: null,
            sentAt: null,
            base: null,
            home: null,
            old: null,
            waits: null,
            pressed: null,
          }
        : undefined);
    if (!was || (was.sent === null && sent === null)) return;
    this.#put(account, pull, json, { ...was, sent, sentAt: sent === null ? null : at });
  }

  /** Removes the draft at `place` and returns it, as once it's discarded. */
  take<P extends StoredPlace>(account: string, pull: PullRef, place: P): Kept<P> | undefined {
    const was = this.get(account, pull, place);
    if (!was) return undefined;
    this.#letGo(account, pull, placeJson(place));
    this.#delete(account, pull, placeJson(place));
    return was;
  }

  /**
   * GitHub has `sent`, sent from the draft at `place`: the draft goes, but text typed there since
   * stays, as one that was never sent. That holds until Lo quits though it can't be saved, which it
   * throws: a Lo started again finds the draft marked sent, and looks for it on GitHub. `also` is
   * saved with it, both or neither.
   */
  took(account: string, pull: PullRef, place: StoredPlace, sent: string, also?: () => void): void {
    const json = placeJson(place);
    const was = this.get(account, pull, place);
    const isBlank = was?.text.trim() === '' && was.base === null;
    const typed = was && !isBlank && !sameCommentText(was.text, sent) ? was : undefined;
    const rest = typed && { ...typed, sent: null, sentAt: null, pressed: null };
    if (rest) this.#own(account, pull).set(json, rest);
    else this.#letGo(account, pull, json);
    this.#database.transaction(() => {
      if (rest) this.#save(account, pull, json, rest);
      else this.#delete(account, pull, json);
      also?.();
    });
  }

  /**
   * Moves `account`'s new threads' drafts on `pull` written on revisions other than `latest`, the
   * head now on screen, to where `@lo/review`'s `onOlderRevisions` says they go there, as
   * `moved` maps their places: a draft whose lines changed, or whose place there has one already,
   * stays where it was written. They move for view `view`, which writes them from here on, and its
   * old side is numbered in `old` there. Returns where each that moved is now.
   */
  moveToLatest(
    account: string,
    pull: PullRef,
    latest: string,
    view: string,
    moved: (place: ThreadDraftPlace, nth: number | undefined) => DraftPlace | undefined,
    old: OldSide | null = null,
  ): DraftMove[] {
    // Only a new thread's draft is on a revision: a reply or an edit is wherever its thread is.
    const own = this.of(account, pull).flatMap(({ place, text }) =>
      place.kind === 'thread' ? [{ place, text }] : [],
    );
    const { owner, name } = pull.repo;
    const pullRequest = { owner, repo: name, number: pull.number };
    const moves: DraftMove[] = [];
    // Those that share a place, each on its own.
    for (const nth of new Set(own.map((kept) => kept.place.nth))) {
      const drafts = Drafts.from(
        own
          .filter((kept) => kept.place.nth === nth)
          .map((kept) => ({
            key: { account, pullRequest, place: corePlace(kept.place) },
            text: kept.text,
          })),
      );
      const older = drafts.onOlderRevisions(account, pullRequest, latest, (place) =>
        moved(place, nth),
      );
      for (const { key, onLatest } of older) {
        const from = rowPlace(key.place, nth);
        const to = onLatest && rowPlace(onLatest, nth);
        if (!from || !to) continue;
        const kept = this.get(account, pull, from);
        // One sent with its answer lost stays where it was sent from until that's settled.
        if (!kept || kept.sent !== null) continue;
        this.#move(account, pull, kept, to, onOldSide(to) ? old : null, view);
        moves.push({ from, to });
      }
    }
    return moves;
  }

  /** Forgets every draft of `account`, as it's removed. */
  forget(account: string): void {
    for (const key of this.#kept.keys()) {
      if (!key.startsWith(`${lower(account)}|`)) continue;
      this.#kept.delete(key);
      this.#named.delete(key);
    }
    this.#database.prepare('DELETE FROM comments_drafts WHERE account = ?').run(account);
  }

  #own(account: string, pull: PullRef): Map<string, Kept<StoredPlace>> {
    const key = keyOf(account, pull);
    let own = this.#kept.get(key);
    if (!own) {
      own = new Map();
      this.#kept.set(key, own);
      this.#named.set(key, { account, pull });
    }
    return own;
  }

  #put(account: string, pull: PullRef, json: string, kept: Kept<StoredPlace>): void {
    this.#own(account, pull).set(json, kept);
    this.#save(account, pull, json, kept);
  }

  /** Keeps the draft at `json` no more, but in the database. */
  #letGo(account: string, pull: PullRef, json: string): void {
    const key = keyOf(account, pull);
    const own = this.#kept.get(key);
    if (!own?.delete(json) || own.size > 0) return;
    this.#kept.delete(key);
    this.#named.delete(key);
  }

  #delete(account: string, pull: PullRef, json: string): void {
    this.#database
      .prepare(
        'DELETE FROM comments_drafts WHERE account = ? AND owner = ? AND repo = ? AND number = ? AND place = ?',
      )
      .run(account, pull.repo.owner, pull.repo.name, pull.number, json);
  }

  #save(account: string, pull: PullRef, json: string, kept: Kept<StoredPlace>): void {
    this.#database
      .prepare(
        `INSERT INTO comments_drafts
           (account, owner, repo, number, place, body, sent, sent_at, saved_at, base, home, old_side,
            waits, pressed)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (account, owner, repo, number, place) DO UPDATE SET
           body = excluded.body, sent = excluded.sent, sent_at = excluded.sent_at,
           saved_at = excluded.saved_at, base = excluded.base, home = excluded.home,
           old_side = excluded.old_side, waits = excluded.waits, pressed = excluded.pressed`,
      )
      .run(
        account,
        pull.repo.owner,
        pull.repo.name,
        pull.number,
        json,
        kept.text,
        kept.sent,
        kept.sentAt === null ? null : Math.round(kept.sentAt),
        Math.round(kept.savedAt),
        kept.base,
        kept.home === null ? null : JSON.stringify(kept.home),
        kept.old === null ? null : JSON.stringify(kept.old),
        kept.waits,
        kept.pressed,
      );
  }
}
