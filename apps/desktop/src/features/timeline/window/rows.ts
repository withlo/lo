// The timeline's rows, from what main read: the description card, then each item GitHub lists as
// the row the design draws for its kind, in the reviewer's words. Consecutive commits are one push,
// split where a revision ends, with its revision and its last commit's checks; a force-push says
// which revisions it compares; reviews and comments are cards; the rest are one-line events. What
// one person does at once is one row: the labels they add together, and each force-push after
// another. Plain functions of what main sent, so each kind's words are tested alone.

import type {
  CommentGoing,
  TimelineGlyph,
  TimelineReviewerState,
  TimelineTone,
  TimelineVerdict,
} from '@lo/ui';
import { shallow } from 'zustand/shallow';

import type { ReviewLine } from '../../comments/window/shared.ts';
import type { RevisionRow } from '../../revisions/contract.ts';
import type { Actor, Item, Reviewer, Sidebar, Timeline } from '../contract.ts';

/**
 * Someone, as a row names them: their login, or a team's slug, and the type of account GitHub
 * names it with (`User`, `Bot`, `Organization`…, or `Team`), which says whether it has an avatar on
 * GitHub (`window/images.ts`): a bot, a team, a mannequin or a deleted account keeps its initials.
 */
export interface Person {
  readonly login: string;
  readonly type: string;
}

/** A part of a one-line event's sentence. */
export type Part =
  /** Lo's own words. */
  | { readonly kind: 'text'; readonly text: string }
  /** Someone's login, or a team's slug, and whether it's a bot's. */
  | { readonly kind: 'name'; readonly name: string; readonly bot: boolean }
  /** A label, in its color when GitHub gave one Lo takes. */
  | { readonly kind: 'label'; readonly name: string; readonly color: string | undefined }
  /** A branch or an environment, as code. */
  | { readonly kind: 'code'; readonly text: string }
  /** A commit, or an issue or pull request with its title, by the page it links to. */
  | {
      readonly kind: 'link';
      readonly url: string;
      readonly code: string;
      readonly title: string | undefined;
    }
  /** Text from someone, such as a title or a reason, set apart from Lo's words. */
  | { readonly kind: 'quote'; readonly text: string };

/** A revision, by its number, and its head. */
export interface RevisionMark {
  readonly number: number;
  readonly head: string;
}

/** A force-push: when, the branch's commit before and after it, and what "Compare" compares. */
export interface ForcePush {
  readonly at: string;
  readonly before: string | undefined;
  readonly after: string | undefined;
  /** The revision it made. */
  readonly revision: number | undefined;
  /** The revisions before and after it, when both can be compared. */
  readonly compare: { readonly from: RevisionMark; readonly to: RevisionMark } | undefined;
}

/** Someone's post: when it was written, and when it was last edited, if it was, as ISO times. */
interface Written {
  readonly at: string;
  readonly edited: string | undefined;
}

/** A row that stands for several items: the key of the first is its own. */
interface Gathered {
  /** The keys of the others, which each would have alone: none, for a row of one. */
  readonly also: readonly string[];
}

/**
 * A row of the timeline. Each has a key that stays the same as the timeline is read again: a
 * comment's or a review's is its node ID, since one a write answered with has no cursor of
 * GitHub's yet.
 */
export type Row =
  | ({
      readonly kind: 'description';
      readonly key: string;
      readonly author: Person | undefined;
      readonly body: string;
      readonly draft: boolean;
      readonly labels: readonly { readonly name: string; readonly color: string | undefined }[];
      readonly reviewers: readonly {
        readonly person: Person;
        readonly state: TimelineReviewerState;
      }[];
    } & Written)
  /**
   * The older items: left out, past the pages Lo reads, or still being read (`reading`), while the
   * newest page is drawn.
   */
  | {
      readonly kind: 'older';
      readonly key: string;
      readonly count: number;
      readonly reading: boolean;
    }
  | ({
      readonly kind: 'comment';
      readonly key: string;
      readonly id: string;
      readonly author: Person | undefined;
      readonly body: string;
      readonly url: string;
      readonly byAuthor: boolean;
      /** Why GitHub hid it, while it's hidden: `outdated`, or nothing GitHub says. */
      readonly hidden: string | undefined;
      /** Whether GitHub lets the account edit it, and delete it. */
      readonly canUpdate: boolean;
      readonly canDelete: boolean;
      /** How an edit of it on its way stands, in its time's place, until GitHub has it. */
      readonly going?: CommentGoing | undefined;
      /** Its text is the reader's own edit, which the timeline doesn't show yet. */
      readonly ahead?: boolean | undefined;
    } & Written)
  | ({
      readonly kind: 'review';
      readonly key: string;
      /** Its ID, which each comment it left names as its review. */
      readonly id: string;
      readonly author: Person | undefined;
      readonly body: string;
      readonly url: string;
      readonly verdict: TimelineVerdict;
      readonly dismissed: boolean;
      readonly revision: number | undefined;
      readonly hidden: boolean;
      /** How many comments it left in threads. */
      readonly comments: number;
      /**
       * Its threads' lines come after it (`under`), or hold their room until they're read
       * (`reading`), or its card says they couldn't be (`unread`). Without lines, as for one that
       * came since the threads were read, its card says how many comments it left.
       */
      readonly threads?: 'under' | 'reading' | 'unread';
      /**
       * The reader submitted it from here, and the timeline doesn't show it yet: how it stands on its
       * way, in its time's place, until GitHub has it. GitHub's copy takes its place once the timeline
       * has that. `url` is empty until then.
       */
      readonly sent?: { readonly going: CommentGoing | undefined } | undefined;
    } & Written)
  /**
   * A thread a review left a comment in, under the review: no `line` until it's read. Its `url` is
   * the comment's, or until then the review's.
   */
  | ({
      readonly kind: 'thread';
      readonly key: string;
      readonly url: string;
      readonly line: ReviewLine | undefined;
    } & Gathered)
  /**
   * The rest of a review's threads: how many, how many unresolved once they're read, and whether they
   * show, after it. Until they do, it stands for their lines. Its `url` is the review's.
   */
  | ({
      readonly kind: 'moreThreads';
      readonly key: string;
      readonly url: string;
      readonly count: number;
      readonly unresolved: number | undefined;
      readonly open: boolean;
    } & Gathered)
  /** The last line under a review, at `url`, some of whose comments couldn't be read: how many. */
  | {
      readonly kind: 'unread';
      readonly key: string;
      readonly url: string;
      readonly count: number;
    }
  | ({
      readonly kind: 'push';
      readonly key: string;
      readonly actor: Person;
      readonly at: string;
      readonly commits: readonly { readonly oid: string; readonly headline: string }[];
      readonly revision: number | undefined;
    } & Gathered)
  | {
      readonly kind: 'checks';
      readonly key: string;
      readonly state: 'passed' | 'failed' | 'running';
      readonly oid: string;
      readonly revision: number | undefined;
    }
  /** A force-push, or several with nothing between, from the first's `before` to the last's `after`. */
  | ({
      readonly kind: 'forcePush';
      readonly key: string;
      readonly actor: Person;
      readonly branch: 'head' | 'base';
      /** Each of them, oldest first. */
      readonly pushes: readonly ForcePush[];
      /** The commits the last brought, where GitHub lists them right beside it. */
      readonly commits: readonly { readonly oid: string; readonly headline: string }[];
    } & Gathered &
      ForcePush)
  | ({
      readonly kind: 'event';
      readonly key: string;
      readonly glyph: TimelineGlyph;
      readonly tone: TimelineTone;
      readonly parts: readonly Part[];
      readonly at: string;
      /** Where it points on GitHub, when that's somewhere other than the pull request. */
      readonly url: string | undefined;
    } & Gathered)
  /**
   * A comment the reader sent from the box at the timeline's end that the timeline doesn't show
   * yet, drawn as its card will be: on its way (`going`), or taken by GitHub at `at`. GitHub's copy
   * takes its place once the timeline has it.
   */
  | {
      readonly kind: 'sent';
      readonly key: string;
      readonly author: Person;
      readonly body: string;
      readonly byAuthor: boolean;
      /** How it stands on its way, in its time's place, until GitHub has it. */
      readonly going: CommentGoing | undefined;
      /** When GitHub took it, as an ISO time. */
      readonly at: string | undefined;
    };

/** What the rows are made from besides the timeline. */
export interface RowsContext {
  /** What goes beside the description, once read. */
  readonly sidebar: Sidebar | undefined;
  /** The tab's revisions, as last settled, which split its pushes: none before. */
  readonly revisions: readonly RevisionRow[];
  /** The pull request's author, as its header names them. */
  readonly author: string | undefined;
  /** Whether the timeline is its newest page, while the older items are read. */
  readonly reading?: boolean | undefined;
}

/** An account GitHub deleted, as it calls one. */
export const GHOST: Person = { login: 'ghost', type: '' };

/** `actor` as a row names them. */
export function personOf(actor: Actor | undefined): Person | undefined {
  return actor && { login: actor.login, type: actor.type };
}

/** What Git and REST write after a bot's login, which GraphQL leaves out. */
const BOT = '[bot]';

/** Who `login` is, where that's all that's known: what pushed a revision, or a commit's author. */
function accountOf(login: string): Person {
  return login.endsWith(BOT)
    ? { login: login.slice(0, -BOT.length), type: 'Bot' }
    : { login, type: 'User' };
}

/** Whether `person` is a bot, which rows say beside its name. */
export function isBot(person: Person | undefined): boolean {
  return person?.type === 'Bot';
}

/** Who someone a reviewer asked is, as a row names them. */
function reviewerOf(reviewer: Reviewer): Person {
  return reviewer.kind === 'team'
    ? { login: reviewer.slug, type: 'Team' }
    : { login: reviewer.login, type: reviewer.type };
}

function sameLogin(a: string | undefined, b: string | undefined): boolean {
  return a !== undefined && b !== undefined && a.toLowerCase() === b.toLowerCase();
}

/** A review's state as the description card says where its reviewer stands. */
function standing(state: string): TimelineReviewerState | undefined {
  switch (state) {
    case 'APPROVED':
      return 'approved';
    case 'CHANGES_REQUESTED':
      return 'changes';
    case 'COMMENTED':
      return 'commented';
    case 'DISMISSED':
      return 'dismissed';
    // A pending review is its author's alone, and says nothing of where they stand.
    case 'PENDING':
      return undefined;
    // A state GitHub has added since: they reviewed, at least.
    default:
      return 'commented';
  }
}

/** The number of the one of `revisions` whose head is `head`. */
export function numberOf(revisions: readonly RevisionRow[], head: string): number | undefined {
  return revisions.find((each) => each.head === head)?.number ?? undefined;
}

/** A review's state as its card says what it did. */
function verdictOf(state: string): TimelineVerdict {
  switch (state) {
    case 'APPROVED':
      return 'approved';
    case 'CHANGES_REQUESTED':
      return 'changes';
    default:
      return 'commented';
  }
}

/**
 * The reviewers the description card lists: each reviewer's latest review, then those asked who
 * haven't reviewed since, a reviewer asked again showing as asked. A latest review that only comments
 * leaves their verdict before it, among `items`, as it was, as GitHub's own page shows it. The
 * author's own reviews aren't a reviewer's, and a team the account can't see can't be named.
 */
export function reviewersOf(
  sidebar: Sidebar | undefined,
  author: string | undefined,
  items: Timeline['items'],
): { person: Person; state: TimelineReviewerState }[] {
  if (!sidebar) return [];
  const verdicts = new Map<string | undefined, TimelineReviewerState>();
  for (const { item } of items) {
    if (item.kind !== 'review') continue;
    const by = item.review.author?.login.toLowerCase();
    const state = standing(item.review.state);
    if (state === 'approved' || state === 'changes') verdicts.set(by, state);
    else if (state === 'dismissed') verdicts.delete(by);
  }
  const listed = new Map<string, { person: Person; state: TimelineReviewerState }>();
  for (const review of sidebar.reviews) {
    const person = personOf(review.author);
    const latest = standing(review.state);
    if (!person || !latest || sameLogin(person.login, author)) continue;
    const by = person.login.toLowerCase();
    const state = latest === 'commented' ? (verdicts.get(by) ?? latest) : latest;
    listed.set(by, { person, state });
  }
  for (const requested of sidebar.requested) {
    if (requested.kind === 'hiddenTeam') continue;
    const person = reviewerOf(requested);
    listed.set(person.login.toLowerCase(), { person, state: 'requested' });
  }
  return [...listed.values()];
}

/** Each revision with a number, by its head. */
function revisionsByHead(revisions: readonly RevisionRow[]): Map<string, RevisionMark> {
  const byHead = new Map<string, RevisionMark>();
  for (const revision of revisions) {
    if (revision.number !== null)
      byHead.set(revision.head, { number: revision.number, head: revision.head });
  }
  return byHead;
}

/** A commit's checks, as their row says them, or nothing for a state GitHub has added since. */
function checksOf(state: string | undefined): 'passed' | 'failed' | 'running' | undefined {
  switch (state) {
    case 'SUCCESS':
      return 'passed';
    case 'FAILURE':
    case 'ERROR':
      return 'failed';
    case 'PENDING':
    case 'EXPECTED':
      return 'running';
    case undefined:
      return undefined;
    default:
      return undefined;
  }
}

/** A deployment's state, as its tag says it, and its marker's tone. */
export function deploymentOf(state: string | undefined): {
  words: string | undefined;
  tone: TimelineTone;
} {
  switch (state) {
    case 'SUCCESS':
      return { words: 'Active', tone: 'ok' };
    case 'FAILURE':
      return { words: 'Failed', tone: 'fail' };
    case 'ERROR':
      return { words: 'Error', tone: 'fail' };
    case 'IN_PROGRESS':
      return { words: 'In progress', tone: 'warn' };
    case 'PENDING':
      return { words: 'Pending', tone: 'warn' };
    case 'QUEUED':
      return { words: 'Queued', tone: 'warn' };
    case 'WAITING':
      return { words: 'Waiting', tone: 'warn' };
    case 'INACTIVE':
      return { words: 'Inactive', tone: 'neutral' };
    case undefined:
      return { words: undefined, tone: 'neutral' };
    default:
      return { words: undefined, tone: 'neutral' };
  }
}

const text = (said: string): Part => ({ kind: 'text', text: said });
const name = (person: Person = GHOST): Part => ({
  kind: 'name',
  name: person.login,
  bot: isBot(person),
});
const code = (said: string): Part => ({ kind: 'code', text: said });

/** `each`, as a list in a sentence: "a, b and c". */
function inList(each: readonly (readonly Part[])[]): Part[] {
  return each.flatMap((parts, at) => {
    if (at === 0) return parts;
    return [text(at === each.length - 1 ? ' and ' : ', '), ...parts];
  });
}

/** The page of commit `oid` of `repository`, `owner/name`, on GitHub. */
export function commitPage(repository: string, oid: string): string {
  return `https://github.com/${repository}/commit/${oid}`;
}

/** A commit's ID as rows show it. */
export function shortOid(oid: string): string {
  return oid.slice(0, 7);
}

/** A one-line event's row. */
function eventRow(
  key: string,
  glyph: TimelineGlyph,
  at: string,
  parts: Part[],
  { tone = 'neutral', url }: { tone?: TimelineTone; url?: string | undefined } = {},
): Extract<Row, { kind: 'event' }> {
  return { kind: 'event', key, also: [], glyph, tone, parts, at, url };
}

/** What one person does several of at once, and its glyph. */
const AT_ONCE_GLYPHS = {
  label: 'tag',
  assignment: 'person',
  reviewRequest: 'eye',
} as const satisfies Partial<Record<Item['kind'], TimelineGlyph>>;

/** An item that's gathered with those like it. */
type Gatherable = Extract<Item, { kind: keyof typeof AT_ONCE_GLYPHS }>;

function isGatherable(item: Item): item is Gatherable {
  return item.kind in AT_ONCE_GLYPHS;
}

/** How far apart, in ms, two things one person did can be, and be done at once. */
const AT_ONCE = 10 * 60_000;

/** Whether whoever did `first` did `next` with it, when nothing came between. */
function isWith(first: Gatherable, next: Gatherable): boolean {
  if (first.kind !== next.kind) return false;
  if (!sameLogin(first.event.actor?.login, next.event.actor?.login)) return false;
  return Date.parse(next.event.at) - Date.parse(first.event.at) <= AT_ONCE;
}

/** What someone did to one thing: "asked ", a name, " for a review". */
interface Act {
  readonly does: string;
  readonly what?: Part;
  readonly ends?: string;
}

/** What GitHub hides from the account, as a team it can't see. */
const A_TEAM = text('a team');

function actOf(item: Gatherable): Act {
  switch (item.kind) {
    case 'label':
      return {
        does: item.added ? 'added ' : 'removed ',
        what: { kind: 'label', name: item.name, color: item.color },
      };
    case 'assignment':
      if (sameLogin(item.assignee?.login, item.event.actor?.login)) {
        return { does: item.added ? 'self-assigned this' : 'removed their assignment' };
      }
      return { does: item.added ? 'assigned ' : 'unassigned ', what: name(item.assignee) };
    case 'reviewRequest': {
      const { reviewer } = item;
      const what = reviewer === undefined ? A_TEAM : name(reviewerOf(reviewer));
      return item.added
        ? { does: 'asked ', what, ends: ' for a review' }
        : { does: 'removed the review request for ', what };
    }
    default:
      item satisfies never;
      return { does: '' };
  }
}

/** The things one act was done to: labels side by side, or names as a list, hidden teams last. */
function thingsOf(whats: readonly Part[]): Part[] {
  if (whats[0]?.kind === 'label')
    return whats.flatMap((what, at) => (at ? [text(' '), what] : what));
  const seen = whats.filter((what) => what !== A_TEAM);
  const hidden = whats.length - seen.length;
  const teams = hidden === 0 ? [] : [hidden === 1 ? A_TEAM : text(`${hidden} teams`)];
  return inList([...seen, ...teams].map((what) => [what]));
}

/** What one person did, in the order they did it, saying each act once for all it was done to. */
function sentenceOf(acts: readonly Act[]): Part[] {
  const said: { does: string; ends: string; whats: Part[] }[] = [];
  for (const { does, what, ends = '' } of acts) {
    const whats = what ? [what] : [];
    const last = said.at(-1);
    if (last?.does === does) last.whats.push(...whats);
    else said.push({ does, ends, whats });
  }
  return inList(
    said.map(({ does, ends, whats }) => [text(does), ...thingsOf(whats), text(ends)]),
  ).filter((part) => part.kind !== 'text' || part.text !== '');
}

/** What one person did at once: the first thing, all they did, and the row that says it. */
interface AtOnce {
  readonly first: Gatherable;
  readonly acts: readonly Act[];
  readonly row: Extract<Row, { kind: 'event' }>;
}

/** `item`, by its `cursor`, as a row that says it with what was done `before` it, if anything was. */
function atOnce(cursor: string, item: Gatherable, before: AtOnce | undefined): AtOnce {
  const { event } = item;
  const acts = [...(before?.acts ?? []), actOf(item)];
  const parts = [name(event.actor), text(' '), ...sentenceOf(acts)];
  const row = eventRow(before?.row.key ?? cursor, AT_ONCE_GLYPHS[item.kind], event.at, parts);
  return {
    first: before?.first ?? item,
    acts,
    row: { ...row, also: before ? [...before.row.also, cursor] : [] },
  };
}

/** The row an item with one of its own makes, or none. */
function eventOf(key: string, item: Item, repository: string): Row | undefined {
  switch (item.kind) {
    case 'crossReference': {
      const { source } = item;
      if (!source) {
        return eventRow(key, 'link', item.event.at, [
          name(item.event.actor),
          text(' mentioned this elsewhere'),
        ]);
      }
      const where = source.repository === repository ? '' : source.repository;
      return eventRow(
        key,
        'link',
        item.event.at,
        [
          name(item.event.actor),
          text(' mentioned this in '),
          { kind: 'link', url: source.url, code: `${where}#${source.number}`, title: source.title },
        ],
        { url: source.url },
      );
    }
    case 'merged':
      return eventRow(
        key,
        'merged',
        item.event.at,
        item.commit === undefined
          ? [name(item.event.actor), text(' merged this into '), code(item.into)]
          : [
              name(item.event.actor),
              text(' merged '),
              {
                kind: 'link',
                url: commitPage(repository, item.commit),
                code: shortOid(item.commit),
                title: undefined,
              },
              text(' into '),
              code(item.into),
            ],
        { tone: 'merged' },
      );
    case 'mergeQueue':
      return item.added
        ? eventRow(key, 'queue', item.event.at, [
            name(item.event.actor),
            text(' added this to the merge queue'),
          ])
        : eventRow(
            key,
            'queue',
            item.event.at,
            [
              name(item.event.actor),
              text(' removed this from the merge queue'),
              ...(item.reason === undefined || item.reason === ''
                ? []
                : [text(': '), { kind: 'quote' as const, text: item.reason }]),
            ],
            { tone: 'warn' },
          );
    case 'deployed': {
      const { words, tone } = deploymentOf(item.state);
      return eventRow(
        key,
        'deploy',
        item.event.at,
        [
          name(item.event.actor),
          text(' deployed to '),
          code(item.environment ?? 'an environment'),
          ...(words === undefined ? [] : [text(' · '), text(words)]),
        ],
        { tone },
      );
    }
    case 'deploymentChanged': {
      const { words, tone } = deploymentOf(item.state);
      return eventRow(
        key,
        'deploy',
        item.event.at,
        [
          text('The deployment to '),
          code(item.environment ?? 'an environment'),
          text(words === undefined ? ' changed' : ` is now ${words.toLowerCase()}`),
        ],
        { tone },
      );
    }
    case 'draft':
      return item.draft
        ? eventRow(key, 'draft', item.event.at, [
            name(item.event.actor),
            text(' marked this as a draft'),
          ])
        : eventRow(key, 'eye', item.event.at, [
            name(item.event.actor),
            text(' marked this as ready for review'),
          ]);
    case 'closed':
      return eventRow(
        key,
        'closed',
        item.event.at,
        [name(item.event.actor), text(' closed this')],
        {
          tone: 'fail',
        },
      );
    case 'reopened':
      return eventRow(
        key,
        'reopened',
        item.event.at,
        [name(item.event.actor), text(' reopened this')],
        { tone: 'ok' },
      );
    case 'baseChanged': {
      const fromTo = [code(item.from), text(' to '), code(item.to)];
      switch (item.how) {
        case 'changed':
          return eventRow(key, 'branch', item.event.at, [
            name(item.event.actor),
            text(' changed the base branch from '),
            ...fromTo,
          ]);
        case 'automatic':
          return eventRow(key, 'branch', item.event.at, [
            text('GitHub changed the base branch from '),
            ...fromTo,
          ]);
        case 'automaticFailed':
          return eventRow(
            key,
            'branch',
            item.event.at,
            [text('GitHub couldn’t change the base branch from '), ...fromTo],
            { tone: 'warn' },
          );
        default:
          item.how satisfies never;
          return undefined;
      }
    }
    case 'reviewDismissed':
      return eventRow(key, 'dismissed', item.event.at, [
        name(item.event.actor),
        ...(item.reviewer === undefined
          ? [text(' dismissed a review')]
          : [text(' dismissed '), name(item.reviewer), text('’s review')]),
        ...(item.message === undefined || item.message === ''
          ? []
          : [text(': '), { kind: 'quote' as const, text: item.message }]),
      ]);
    case 'autoMerge': {
      const { change } = item;
      let said: Part[];
      switch (change.kind) {
        case 'enabledMerge':
          said = [text(' turned on auto-merge, with a merge commit')];
          break;
        case 'enabledRebase':
          said = [text(' turned on auto-merge, rebasing')];
          break;
        case 'enabledSquash':
          said = [text(' turned on auto-merge, squashing')];
          break;
        case 'disabled':
          said = [
            text(' turned off auto-merge'),
            ...(change.reason === undefined || change.reason === ''
              ? []
              : [text(': '), { kind: 'quote' as const, text: change.reason }]),
          ];
          break;
        default:
          change satisfies never;
          return undefined;
      }
      return eventRow(key, 'auto', item.event.at, [name(item.event.actor), ...said]);
    }
    case 'stack': {
      const stack = item.number === undefined ? 'a GitHub stack' : `GitHub stack #${item.number}`;
      return eventRow(key, 'stack', item.event.at, [
        name(item.event.actor),
        text(item.added ? ` added this to ${stack}` : ` removed this from ${stack}`),
      ]);
    }
    case 'comment':
    case 'review':
    case 'commit':
    case 'forcePushed':
    case 'label':
    case 'assignment':
    case 'reviewRequest':
    case 'other':
      return undefined;
    default:
      item satisfies never;
      return undefined;
  }
}

type ForcePushed = Extract<Item, { kind: 'forcePushed' }>;

/** How far apart, in ms, a merge and the close GitHub records with it can be, and be one act. */
const MERGE_MOMENT = 60_000;

/**
 * The cursors of the closes GitHub recorded with a merge. GitHub records a close with every merge,
 * a moment after it, which its page doesn't draw: the merge says it. A merged pull request can't be
 * reopened, so each close after its merge is the merge's own. A closed one can't be merged until
 * it's reopened, so a close since the last reopen, at the merge's moment, is the merge's own too,
 * whichever of the pair GitHub lists first. A close a reopen follows is someone closing it.
 */
function closedByMerge(items: Timeline['items']): ReadonlySet<string> {
  const found = new Set<string>();
  /** The close since the last reopen, before any merge. */
  let closed: { cursor: string; at: string } | undefined;
  let merged = false;
  for (const { cursor, item } of items) {
    if (item.kind === 'reopened') {
      closed = undefined;
      merged = false;
    } else if (item.kind === 'closed') {
      if (merged) found.add(cursor);
      else closed = { cursor, at: item.event.at };
    } else if (item.kind === 'merged') {
      merged = true;
      // A time that doesn't parse is no moment: the close shows.
      if (closed && Math.abs(Date.parse(item.event.at) - Date.parse(closed.at)) <= MERGE_MOMENT) {
        found.add(closed.cursor);
      }
      closed = undefined;
    }
  }
  return found;
}

/**
 * The cursors of what GitHub's merge queue did as it merged: it takes a pull request out of the
 * queue then, with "merged" as why, which the merge says.
 */
function dequeuedByMerge(items: Timeline['items']): ReadonlySet<string> {
  if (!items.some(({ item }) => item.kind === 'merged')) return new Set();
  return new Set(
    items.flatMap(({ cursor, item }) =>
      item.kind === 'mergeQueue' && !item.added && item.reason?.toLowerCase() === 'merged'
        ? [cursor]
        : [],
    ),
  );
}

/**
 * When each head the timeline names came, or a time it can't have come before, in milliseconds: a
 * commit's own time, or its force-push's. The first item to name one says, since a branch can be
 * pushed back to a head it had, and one only named as what a force-push replaced was there before.
 */
function whenHeadsCame(items: Timeline['items']): ReadonlyMap<string, number> {
  const came = new Map<string, number>();
  const first = (oid: string | undefined, at: number) => {
    if (oid !== undefined && !came.has(oid)) came.set(oid, at);
  };
  for (const { item } of items) {
    if (item.kind === 'commit') first(item.commit.oid, Date.parse(item.commit.committedAt));
    if (item.kind === 'forcePushed' && item.branch === 'head') {
      first(item.before, 0);
      first(item.after, Date.parse(item.event.at));
    }
  }
  return came;
}

/**
 * Takes off the end of `rows` the push that `item`, a force-push, brought the commits of, and that
 * push's checks: GitHub lists commits by when they were made, so they're right before it.
 */
function takeBrought(rows: Row[], { branch, after }: ForcePushed) {
  const at = rows.at(-1)?.kind === 'checks' ? -2 : -1;
  const brought = rows.at(at);
  if (branch !== 'head' || brought?.kind !== 'push' || brought.commits.at(-1)?.oid !== after) {
    return { brought: undefined, checks: [] };
  }
  const [, ...checks] = rows.splice(at);
  return { brought, checks };
}

/** Takes off the end of `rows` what the person who did `item`, a force-push, force-pushed before. */
function takeEarlier(rows: Row[], { branch, event }: ForcePushed) {
  const last = rows.at(-1);
  if (last?.kind !== 'forcePush' || last.branch !== branch || last.commits.length > 0)
    return undefined;
  if (!sameLogin(last.actor.login, event.actor?.login)) return undefined;
  rows.pop();
  return last;
}

/**
 * The rows of `timeline`, oldest first: the description card, a note of the older items Lo didn't
 * read, or is still reading, then a row for each item, commits grouped into pushes and what one
 * person did at once into one row, and nothing for what GitHub records with a merge
 * (`closedByMerge`, `dequeuedByMerge`). `repository` is `owner/name`, which a mention from the same
 * repository leaves out.
 */
export function rowsOf(timeline: Timeline, repository: string, context: RowsContext): Row[] {
  const { revisions } = context;
  const byHead = revisionsByHead(revisions);
  const revisionOf = (head: string | undefined) =>
    head === undefined ? undefined : byHead.get(head);
  const pushers = new Map<string, string>();
  for (const revision of revisions) {
    if (revision.pusher !== null) pushers.set(revision.head, revision.pusher);
  }
  const { description } = timeline;
  const rows: Row[] = [
    {
      kind: 'description',
      key: 'description',
      author: personOf(description.author),
      at: description.createdAt,
      edited: description.lastEditedAt,
      body: description.body,
      draft: context.sidebar?.isDraft ?? false,
      labels: (context.sidebar?.labels ?? []).map((label) => ({
        name: label.name,
        color: label.color,
      })),
      reviewers: reviewersOf(
        context.sidebar,
        context.author ?? description.author?.login,
        timeline.items,
      ),
    },
  ];
  if (timeline.leftOut > 0) {
    const reading = context.reading ?? false;
    rows.push({ kind: 'older', key: 'older', count: timeline.leftOut, reading });
  }

  /** The commits of the push being gathered, with their cursors. */
  let push:
    { cursors: string[]; commits: Extract<Item, { kind: 'commit' }>['commit'][] } | undefined;
  const endPush = () => {
    const gathered = push;
    push = undefined;
    const last = gathered?.commits.at(-1);
    const [key, ...also] = gathered?.cursors ?? [];
    if (!gathered || !last || key === undefined) return;
    const revision = byHead.get(last.oid);
    const author = pushers.get(last.oid) ?? last.authorLogin ?? last.authorName;
    rows.push({
      kind: 'push',
      key,
      also,
      actor: author === undefined ? GHOST : accountOf(author),
      at: last.committedAt,
      commits: gathered.commits.map(({ oid, headline }) => ({ oid, headline })),
      revision: revision?.number,
    });
    const checks = checksOf(last.checks);
    if (checks !== undefined) {
      rows.push({
        kind: 'checks',
        // Its commit's, which stays the same as commits before it are read.
        key: `checks:${last.oid}`,
        state: checks,
        oid: last.oid,
        revision: revision?.number,
      });
    }
  };

  const positions = new Map(revisions.map((revision, at) => [revision.head, at]));
  const available = new Set(
    revisions.flatMap((revision) => (revision.available ? [revision.head] : [])),
  );

  /** What "Compare" compares for a push from `before` to `after`, when both can be compared. */
  const compared = (before: string | undefined, after: string | undefined) => {
    const from = revisionOf(before);
    const to = revisionOf(after);
    if (!from || !to || !available.has(from.head) || !available.has(to.head)) return undefined;
    return (positions.get(from.head) ?? 0) < (positions.get(to.head) ?? 0)
      ? { from, to }
      : undefined;
  };

  const came = whenHeadsCame(timeline.items);
  /**
   * The revision a review of `commit` was on: that commit's, or, when it came after the review, the
   * newest there was. GitHub moves an approval to the commit that brings the branch up to date. A
   * commit's own time is its author's clock, which can be fast, so the push's counts too.
   */
  const reviewed = (commit: string | undefined, submittedAt: string) => {
    const isLater = (head: string) => {
      const pushed = revisions[positions.get(head) ?? -1]?.pushedAt;
      const at = pushed?.kind === 'exact' ? pushed.at : Infinity;
      return Math.min(came.get(head) ?? 0, at) > Date.parse(submittedAt);
    };
    if (commit === undefined || !isLater(commit)) return revisionOf(commit)?.number;
    const before = revisions.slice(0, positions.get(commit) ?? 0);
    return (
      before.findLast(({ head, number }) => number !== null && !isLater(head))?.number ?? undefined
    );
  };
  /** What each review dismissed said before it was, by its ID. */
  const dismissed = new Map(
    timeline.items.flatMap(({ item }) =>
      item.kind === 'reviewDismissed' && item.review !== undefined
        ? [[item.review, item.previousState] as const]
        : [],
    ),
  );

  const saidByMerge = new Set([
    ...closedByMerge(timeline.items),
    ...dequeuedByMerge(timeline.items),
  ]);
  /** What the last row says one person did at once, so far. */
  let done: AtOnce | undefined;
  for (const { cursor, item } of timeline.items) {
    if (item.kind === 'commit') {
      push ??= { cursors: [], commits: [] };
      push.cursors.push(cursor);
      push.commits.push(item.commit);
      // A revision ends here: what comes after it is another push.
      if (byHead.has(item.commit.oid)) endPush();
      continue;
    }
    if (item.kind === 'other' || saidByMerge.has(cursor)) continue;
    endPush();
    if (item.kind === 'comment') {
      const { comment } = item;
      rows.push({
        kind: 'comment',
        key: comment.id,
        id: comment.id,
        author: personOf(comment.author),
        at: comment.createdAt,
        edited: comment.lastEditedAt,
        body: comment.body,
        url: comment.url,
        byAuthor: sameLogin(comment.author?.login, context.author ?? description.author?.login),
        hidden: comment.hidden,
        canUpdate: comment.viewerCanUpdate,
        canDelete: comment.viewerCanDelete,
      });
    } else if (item.kind === 'review') {
      const { review } = item;
      // Pending, it's its author's alone: their pending review says so where it's kept.
      if (review.submittedAt === undefined || review.state === 'PENDING') continue;
      rows.push({
        kind: 'review',
        key: review.id,
        id: review.id,
        author: personOf(review.author),
        at: review.submittedAt,
        edited: review.lastEditedAt,
        body: review.body,
        url: review.url,
        verdict: verdictOf(dismissed.get(review.id) ?? review.state),
        dismissed: review.state === 'DISMISSED',
        revision: reviewed(review.commit, review.submittedAt),
        hidden: review.hidden,
        comments: review.comments,
      });
    } else if (item.kind === 'forcePushed') {
      const { branch, after, event } = item;
      /** A force-push from `before` to where this one left the branch: Lo's revisions are the head's. */
      const from = (before: string | undefined): ForcePush => ({
        at: event.at,
        before,
        after,
        revision: branch === 'head' ? revisionOf(after)?.number : undefined,
        compare: branch === 'head' ? compared(before, after) : undefined,
      });
      const { brought, checks } = takeBrought(rows, item);
      const earlier = takeEarlier(rows, item);
      rows.push(
        {
          kind: 'forcePush',
          key: earlier?.key ?? cursor,
          also: [
            ...(earlier ? [...earlier.also, cursor] : []),
            ...(brought ? [brought.key, ...brought.also] : []),
          ],
          actor: personOf(event.actor) ?? GHOST,
          branch,
          ...from(earlier ? earlier.before : item.before),
          pushes: [...(earlier?.pushes ?? []), from(item.before)],
          commits: brought?.commits ?? [],
        },
        ...checks,
      );
    } else if (isGatherable(item)) {
      const before =
        done && rows.at(-1) === done.row && isWith(done.first, item) ? done : undefined;
      if (before) rows.pop();
      done = atOnce(cursor, item, before);
      rows.push(done.row);
    } else {
      const row = eventOf(cursor, item, repository);
      if (row) rows.push(row);
    }
  }
  endPush();
  return rows;
}

/** The keys `row` goes by: its own, and those of the others it stands for. */
export function keysIn(row: Row): string[] {
  return [row.key, ...('also' in row ? row.also : [])];
}

/** The key of the review whose line `key` names, which starts it: empty for no line. */
export function reviewOf(key: string): string {
  return key.slice(0, Math.max(0, key.lastIndexOf('/')));
}

/**
 * The row of `rows` that stands for the item `key` names, by itself or with others: what was a row
 * of its own can be in one with others since, as older events are read.
 */
export function rowNamed(rows: readonly Row[], key: string | undefined): Row | undefined {
  if (key === undefined) return undefined;
  return (
    rows.find((row) => row.key === key) ??
    rows.find((row) => 'also' in row && row.also.includes(key))
  );
}

/**
 * The row of `rows` the reader was on, by its key: a thread's line that isn't there, as after a
 * restart until its review's threads are read, is the review's.
 */
export function rowFor(rows: readonly Row[], key: string | undefined): Row | undefined {
  return rowNamed(rows, key) ?? rowNamed(rows, key && reviewOf(key));
}

/** Whether `row` says what `was`, the row in its place before, did. */
function saysSame(was: Row, row: Row): boolean {
  if (was === row) return true;
  const had = new Map<string, unknown>(Object.entries(was));
  const fields: [string, unknown][] = Object.entries(row);
  return (
    had.size === fields.length && fields.every(([field, value]) => shallow(had.get(field), value))
  );
}

/**
 * `next`, with each row that says what it did in `drawn` as it was there, so only the rows that
 * changed are drawn again: `drawn` itself when none did.
 */
export function keepSame(drawn: readonly Row[], next: readonly Row[]): readonly Row[] {
  const before = new Map(drawn.map((row) => [row.key, row]));
  const rows = next.map((row) => {
    const was = before.get(row.key);
    return was && saysSame(was, row) ? was : row;
  });
  const isSame = rows.length === drawn.length && rows.every((row, at) => row === drawn[at]);
  return isSame ? drawn : rows;
}

/** The words of a one-line event, as plain text. */
export function sentence(parts: readonly Part[]): string {
  return parts
    .map((part) => {
      switch (part.kind) {
        case 'name':
        case 'label':
          return part.name;
        case 'link':
          return [part.code, part.title].filter((each) => each !== undefined).join(' ');
        case 'text':
        case 'code':
        case 'quote':
          return part.text;
        default:
          part satisfies never;
          return '';
      }
    })
    .join('');
}
