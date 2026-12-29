// Comments on a pull request, as main reads them for the window: each view's review threads and
// your pending review, which main reads for the view on screen and sends each time they change;
// and the HTML GitHub renders for posts, which threads and the timeline show in place of their
// Markdown. The comments you write: the drafts main keeps of each comment box, which lines GitHub
// takes a comment on, and sending one, which only the reader does; and the files attached to them:
// whether the account can upload them, and their bytes, which the window hands over from its own
// `File`s, and main uploads to GitHub with how far each has gone. The window asks for the posts on
// screen or near it, and keeps what comes back in its memory only. It loads the images in posts,
// and avatars, on the image scheme (`ipc/images.ts`), which the feature serves in main, so nothing
// of that goes through a request.

import type { AttachmentRefusal } from '@lo/github';
import { DEFAULT_LIMITS, isImageAddress, MAX_IMAGE_SIZE } from '@lo/markdown';
import { z } from 'zod';

import { cause } from '../../ipc/cause.ts';
import { defineContract, reply } from '../../ipc/contract.ts';
import { login as account } from '../accounts/contract.ts';
import { comparisonKey } from '../diff/contract.ts';
import { oid, pullOpening, type PullOpening, tabId } from '../tab/contract.ts';

/**
 * The most posts one ask names: what one read asks GitHub for (`RenderedBodies`' `nodes(ids:)`
 * takes 100).
 */
export const POSTS_AN_ASK = 100;

/**
 * A post's node ID, as GitHub gives it: a comment's, a review's or a review comment's. They're
 * written in base64's letters, with a prefix such as `IC_` or `PRR_`.
 */
export const postId = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[\w+/=-]+$/);

/** The longest address an image's size is kept by. */
const MAX_SIZED_ADDRESS = 1_000;

/** An image in a post, by its lasting address, and how big it's drawn unless its text says. */
export const measuredImage = z.strictObject({
  address: z.string().max(MAX_SIZED_ADDRESS).refine(isImageAddress),
  width: z.int().min(1).max(MAX_IMAGE_SIZE),
  height: z.int().min(1).max(MAX_IMAGE_SIZE),
});
export type MeasuredImage = z.infer<typeof measuredImage>;

/** A post's HTML, as GitHub renders it, by its node ID. */
export interface RenderedPost {
  id: string;
  html: string;
}

/**
 * The HTML GitHub rendered for the posts asked about: the description's, when asked for and
 * GitHub gave it; each post's GitHub gave; and the posts GitHub gave none for, deleted since or
 * not ones the account can see.
 */
export interface Bodies extends KeptBodies {
  gone: string[];
}

/** The HTML Lo kept of the posts asked about: nothing of one it didn't, or that's changed since. */
export interface KeptBodies {
  description: string | null;
  posts: RenderedPost[];
}

/** How long posts are waited for before they're drawn as they are, in milliseconds. */
export const READY_WITHIN = 100;

/**
 * The most characters of a post's Markdown sent: four times GitHub's limit for a body, which counts
 * characters as code points, and more than `@lo/markdown` reads of it.
 */
export const MARKDOWN_LIMIT = 4 * DEFAULT_LIMITS.length;

/** Posts whose HTML is asked for, each with its Markdown as the window has it. */
const askedPosts = z.strictObject({
  id: tabId,
  posts: z
    .array(z.strictObject({ id: postId, markdown: z.string().max(MARKDOWN_LIMIT) }))
    .max(POSTS_AN_ASK),
  /** The description's Markdown, when its HTML is asked for too. */
  description: z.string().max(MARKDOWN_LIMIT).nullable(),
});
export type AskedPosts = z.output<typeof askedPosts>;

/** A node ID, as GitHub gives one. */
const nodeId = z.string().min(1).max(256);

/** A login, as GitHub gives one. */
const login = z.string().min(1).max(100);

/** A line of a file, from 1. */
const lineNumber = z
  .number()
  .int()
  .positive()
  .max(2 ** 31 - 1);

/** A side of a pull request's diff, by GraphQL's names: the base's (`LEFT`) or the head's. */
const diffSide = z.enum(['LEFT', 'RIGHT']);

/**
 * The most of a comment's text main sends: four times GitHub's own limit on a comment, so a body
 * GitHub takes is never cut.
 */
export const BODY_LIMIT = 262_144;

/**
 * One send of a comment, as the window that sent it names it, or main, for one it found on its way
 * as Lo started: what tells the comment GitHub made of it from any other.
 */
const sendId = z.uuid();

/** What starts the ID a comment is drawn under until GitHub's is known: none of GitHub's has a `:`. */
const SENT = 'sent:';

/** The ID the comment of send `send`, and the thread it starts, are drawn under until GitHub's. */
export function sentId(send: string): string {
  return `${SENT}${send}`;
}

/** Whether `id`, a thread's, a comment's or a pending review's, is one GitHub hasn't given yet. */
export function isGoing(id: string): boolean {
  return id.startsWith(SENT);
}

/**
 * A comment in a review thread, as `@lo/review`'s `ThreadComment` has it, with `null` for what
 * GitHub didn't give, and its author's kind of account (`__typename`), which says whether it has an
 * avatar of its own. One sent from Lo since it started says which send made it, as `sent`.
 */
export const threadComment = z.strictObject({
  id: nodeId,
  author: login.nullable(),
  authorType: z.string().max(64).nullable(),
  body: z.string().max(BODY_LIMIT),
  state: z.enum(['PENDING', 'SUBMITTED']),
  createdAt: z.string().max(64),
  url: z.string().max(2048),
  hidden: z.string().max(64).nullable(),
  viewerCanUpdate: z.boolean(),
  viewerCanDelete: z.boolean(),
  review: nodeId.nullable(),
  sent: sendId.optional(),
});
export type ThreadCommentRow = z.output<typeof threadComment>;

/**
 * A review thread, as `@lo/review`'s `Thread` has it, with `null` for what GitHub didn't give. One on
 * a removed line, whose base branch changed as Lo sent it (`baseMoved`), may be on another line than
 * it was written on.
 */
export const reviewThread = z.strictObject({
  id: nodeId,
  path: z.string().min(1).max(4096),
  subject: z.enum(['LINE', 'FILE']),
  side: diffSide,
  startSide: diffSide.nullable(),
  line: lineNumber.nullable(),
  startLine: lineNumber.nullable(),
  originalLine: lineNumber.nullable(),
  originalStartLine: lineNumber.nullable(),
  outdated: z.boolean(),
  resolved: z.boolean(),
  currentOn: oid.nullable(),
  writtenOn: oid.nullable(),
  comments: z.array(threadComment),
  viewerCanReply: z.boolean(),
  viewerCanResolve: z.boolean(),
  viewerCanUnresolve: z.boolean(),
  baseMoved: z.boolean().optional(),
});
export type ThreadRow = z.output<typeof reviewThread>;

/**
 * The comparison of two revisions a view shows, as the revisions feature made it: by its key, as
 * the diff names it, from the older revision's head, or none when it's from the base, as a
 * revision's whole diff is, and whether the older side is that revision replayed onto the newer
 * one's base, so its lines are no commit's.
 */
export const compared = z.strictObject({
  key: comparisonKey,
  from: oid.nullable(),
  replayed: z.boolean(),
});
export type Compared = z.output<typeof compared>;

/**
 * A view's review threads, sent each time they change:
 *
 * - `status`: `signIn` for a view that acts as nobody, which reads none; `run` for a run of a
 *   stack's layers, which has none; `loading` until they're read, which they are once the view
 *   has been on screen; `ready`; `failed` when they couldn't be read, with why in `problem`, or
 *   in `stall`, a cause the window words, while the poller can't read: GitHub gives no answer,
 *   the account is signed out, or the rate limit holds every read.
 * - `threads`, in GitHub's order, your pending review's among them.
 * - `missing`: how many threads and comments GitHub left out with an error.
 * - `compared`: the comparison of revisions the view shows, if it shows one.
 */
export const threadsView = z.strictObject({
  id: tabId,
  status: z.enum(['signIn', 'run', 'loading', 'ready', 'failed']),
  threads: z.array(reviewThread),
  missing: z.number().int().nonnegative(),
  compared: compared.nullable(),
  problem: z.string().max(4096).nullable(),
  stall: cause.optional(),
  /**
   * They take the place of the first ones GitHub gave, which were from before something: what they
   * add was there as the reader came, so none of it is new.
   */
  amends: z.boolean().optional(),
});
export type ThreadsView = z.output<typeof threadsView>;

/**
 * What's sent of a view's review threads as they change (`sendings.ts`): the view, with each thread
 * that's as it was in the sending before by its ID alone. `turn` counts the sendings, every view's
 * together, and `after` is the one those IDs go on from: none when it names no thread so.
 */
export const threadsSent = z.strictObject({
  ...threadsView.shape,
  threads: z.array(z.union([nodeId, reviewThread])),
  turn: z.int().positive(),
  after: z.int().positive().nullable(),
});
export type ThreadsSent = z.output<typeof threadsSent>;

/**
 * Your pending review on a view's pull request: `loading` until it's read, `none`, `unknown` when
 * GitHub left it out, so Lo can't tell, or `pending`, with the revision it's on (none once GitHub
 * no longer has it) and how many comments it holds.
 */
export const pendingReview = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('loading') }),
  z.strictObject({ kind: z.literal('none') }),
  z.strictObject({ kind: z.literal('unknown') }),
  z.strictObject({
    kind: z.literal('pending'),
    id: nodeId,
    commit: oid.nullable(),
    comments: z.number().int().nonnegative(),
  }),
]);
export type PendingReviewRow = z.output<typeof pendingReview>;

/**
 * Your pending review on a view's pull request, sent each time it changes, with the sends it was
 * read after, newest last: it counts what they added.
 */
export const reviewView = z.strictObject({
  id: tabId,
  review: pendingReview,
  sent: z.array(sendId).optional(),
});
export type ReviewView = z.output<typeof reviewView>;

/**
 * A line of a pull request's diff as a comment names it: its side, by GraphQL's names, and number.
 */
export const commentLine = z.strictObject({ side: diffSide, number: lineNumber });

/** The lines a new thread is on: one, or a range from `start`, which may be on the other side. */
export const commentLines = z.strictObject({ start: commentLine.nullable(), end: commentLine });
export type CommentLinesRow = z.output<typeof commentLines>;

/** The longest path a comment may be on: none of the diff's is longer. */
const path = z.string().min(1).max(4096);

/**
 * Which comment written at one place this is, from 1, for one started while those before it there
 * were on their way: each has its own box and draft. The first has none.
 */
const nth = z.int().min(1).max(1000).optional();

/**
 * A new thread's comment box: on lines of the revision whose head is `commit`, the newer column's
 * when it was written, or on the file when it has no lines.
 */
export const threadPlace = z.strictObject({
  kind: z.literal('thread'),
  commit: oid,
  path,
  lines: commentLines.nullable(),
  nth,
});
export type ThreadPlaceRow = z.output<typeof threadPlace>;

/** The comment box on the pull request itself, in its conversation: one a pull request. */
export const conversationPlace = z.strictObject({ kind: z.literal('conversation'), nth });
export type ConversationPlaceRow = z.output<typeof conversationPlace>;

/**
 * An edit of your comment `comment`: in the review thread `thread`, or, with no thread, on the pull
 * request itself, in its conversation.
 */
const editPlace = z.strictObject({
  kind: z.literal('edit'),
  thread: nodeId.nullable(),
  comment: nodeId,
});

/**
 * Where a comment box is, which its draft is kept by: a new thread's; a reply in the thread
 * `thread`; the pull request's own, at the end of its timeline; or an edit of your comment. Boxes
 * of other kinds come with the features that open them.
 */
export const draftPlace = z.discriminatedUnion('kind', [
  threadPlace,
  z.strictObject({ kind: z.literal('reply'), thread: nodeId, nth }),
  conversationPlace,
  editPlace,
]);
export type DraftPlaceRow = z.output<typeof draftPlace>;

/**
 * Why a comment written on a code block's lines goes elsewhere: on their file, as GitHub takes line
 * comments only in the diff (`notInDiff`), Lo couldn't read which lines it takes (`noLines`), the
 * lines changed since the overview's commit (`changed`), they're on the older side (`older`), Lo
 * can't tell where they are at the head (`unknown`), or the pull request deletes the file
 * (`deleted`); or on the pull request, as it leaves the file alone (`untouched`), or the file is
 * gone at the head (`gone`).
 */
export const blockWhy = z.enum([
  'notInDiff',
  'noLines',
  'changed',
  'older',
  'unknown',
  'deleted',
  'untouched',
  'gone',
]);

/**
 * Where a draft's box was written, when that's an overview's code block rather than the diff: the
 * block, by the commit the overview describes and the file and lines it points at, and the lines
 * the comment was written under, there, on their side; with why the comment goes elsewhere than
 * those lines, if it does, and the head on screen as that was worked out. Its box opens again under
 * that block, whatever its place, while the tab's overview has the block; otherwise where a draft
 * of its place opens.
 */
export const draftHome = z.strictObject({
  commit: oid,
  path,
  block: z.strictObject({ start: lineNumber, end: lineNumber }),
  at: z.strictObject({ side: z.enum(['old', 'new']), from: lineNumber, to: lineNumber }),
  /** For lines on the older side, the commit they're of, where the block's changes started then. */
  start: oid.optional(),
  why: blockWhy.nullable(),
  head: oid,
});
export type DraftHomeRow = z.output<typeof draftHome>;

/** An edit's place, of those a draft may have. */
export type EditPlaceRow = Extract<DraftPlaceRow, { kind: 'edit' }>;

/** Whether a comment at `place` is on a line of the diff's old side. */
export function onOldSide(place: DraftPlaceRow): place is ThreadPlaceRow {
  if (place.kind !== 'thread') return false;
  return place.lines?.end.side === 'LEFT' || place.lines?.start?.side === 'LEFT';
}

/**
 * What numbers the lines on screen, in a diff or a code block: the revision on the newer side,
 * `commit`; and on the older, where that revision's changes start, `start`, or none where that isn't
 * known, as in GitHub's files. A revision's changes can come to start elsewhere while its tab is
 * open, as when a stack's layer is compared with another commit, `compareFrom`, or when two
 * revisions, `comparison`, are compared: its older side's lines have other numbers then.
 */
export const numbering = z.strictObject({
  commit: oid,
  comparison: comparisonKey.nullable(),
  compareFrom: oid.nullable(),
  start: oid.nullable(),
});
export type Numbering = z.output<typeof numbering>;

/**
 * What the lines of a draft on the old side of its revision are numbered in, as main keeps it: `at`,
 * where the revision's changes start, as the local copy its diff was drawn from says, and `base`,
 * the base branch's commit GitHub had it on, from which GitHub draws its own. Either is null while it
 * isn't known, and `unsure` says neither ever will be: GitHub had it on another by then, and the
 * diff may have been drawn from either. The window gives back what main says, as it says it.
 */
export const oldSide = z.strictObject({
  at: oid.nullable(),
  base: oid.nullable(),
  unsure: z.literal(true).optional(),
});
export type OldSide = z.output<typeof oldSide>;

/**
 * What the window has the old side's lines of a comment numbered in: what it drew them from as they
 * were chosen, or what main last said of its draft.
 */
export const numbered = z.union([numbering, oldSide]);
export type Numbered = z.output<typeof numbered>;

/**
 * Where sending a draft stands, when it's been sent: `waiting` for the answer to the last write to
 * its pull request, since one goes at a time; `sending`; `checking`, after GitHub's answer was
 * lost, whether it posted, by reading your comments once the write's read-back lands; `notPosted`,
 * when it found it didn't; `unknown`, when it couldn't read them. An edit whose answer was lost may
 * also find its comment `changed` on GitHub to another text since, or `gone`.
 */
export const sending = z.enum([
  'waiting',
  'sending',
  'checking',
  'notPosted',
  'unknown',
  'changed',
  'gone',
]);
export type Sending = z.output<typeof sending>;

/**
 * What a comment that was pressed to go goes in: your pending review, or nothing (`alone`), as an
 * edit does, or one posted at once.
 */
export const goesIn = z.enum(['review', 'alone']);
export type GoesIn = z.output<typeof goesIn>;

/**
 * A comment box's draft: where it is, its text, when it was last saved, whether it was saved before
 * Lo started, and how sending it stands, with the text sent while it may be on GitHub, and when, by
 * GitHub's clock, once Lo knows how far it is from this computer's. A comment's on its way, or
 * looked for, has `send`, which names that send. An edit's has `base`, the comment's text on GitHub
 * when the edit started, and a suggestion's never pressed to go, the block it started from. One
 * written on an overview's code block has `home`, the block. One on the diff's old side has `old`,
 * what its lines are numbered in. One pressed to go has `pressed`, what it was to go in, until GitHub
 * has it: if it isn't on its way, it didn't go, or Lo can't tell.
 */
export const draftRow = z.strictObject({
  place: draftPlace,
  text: z.string().max(BODY_LIMIT),
  savedAt: z.number().int().nonnegative(),
  restored: z.boolean(),
  pressed: goesIn.optional(),
  sending: sending.nullable(),
  sent: z.string().max(BODY_LIMIT).nullable(),
  sentAt: z.number().int().nonnegative().nullable(),
  send: sendId.optional(),
  base: z.string().max(BODY_LIMIT).nullable(),
  home: draftHome.nullable(),
  old: oldSide.optional(),
});
export type DraftRow = z.output<typeof draftRow>;

/** How many drafts have gone to another place since Lo started, where any have. */
const moves = z.number().int().nonnegative().optional();

/**
 * The drafts of a view's account on its pull request, sent each time they change, with those that
 * just moved, `from` a place `to` another: to a newer push, where their lines are now that the diff
 * starts elsewhere, or after the draft another name of the repository has at `from`. Its box goes
 * with it, open or not, with all it holds.
 * `moves` counts the drafts that had gone to another place by then, since Lo started, for a send, a
 * save or a discard to say what the window had heard of.
 */
export const draftsView = z.strictObject({
  id: tabId,
  login: account.nullable(),
  drafts: z.array(draftRow),
  moved: z.array(z.strictObject({ from: draftPlace, to: draftPlace })).optional(),
  moves,
});
export type DraftsView = z.output<typeof draftsView>;

/**
 * A comment sent to post at once, whose answer was lost, was found in your pending review: GitHub
 * added it to the review, as it does a reply while you have one, and the window says so, as the
 * answer would have. Sent once, when Lo found it.
 */
export const joinedView = z.strictObject({ id: tabId, place: draftPlace });
export type JoinedView = z.output<typeof joinedView>;

/**
 * A hunk of a file's patch, as comments find their lines in it: its first row on each side, from 0,
 * and its lines' kinds in order, `' '` unchanged, `-` deleted and `+` added.
 */
export interface HunkRow {
  old: number;
  new: number;
  kinds: string;
}

/**
 * Which comments GitHub takes on a file at a revision: line comments on the lines of `hunks`, and
 * a comment on the file (`diff`, with no hunks for a file whose patch has none, such as a binary
 * one); none, for a file not in the pull request's diff there (`notInDiff`); or a comment on the
 * file only, when Lo can't tell of its lines (`unknown`).
 */
export type Commentable =
  { kind: 'diff'; hunks: HunkRow[] } | { kind: 'notInDiff' } | { kind: 'unknown' };

/**
 * Why a comment wasn't sent, as the box says it, with what to do:
 *
 * - `notLatest`: a new line comment would join your pending review, whose threads GitHub puts on
 *   the latest head, `head`, while an older revision is on screen;
 * - `headMoved`: someone pushed since, and GitHub put it on the newer push, so Lo took it back;
 * - `baseChanged`: the pull request has another base since it was written, and GitHub numbers its
 *   lines on the old side otherwise, or Lo can't tell; `gone`, where they aren't there any more;
 * - `notInDiff`: GitHub takes no comment on those lines;
 * - `paused`: GitHub asked Lo to hold off writing until `until`;
 * - `pendingUnknown`: Lo couldn't tell whether you have a pending review;
 * - `unconfirmed`: it was sent before, GitHub's answer was lost, and Lo couldn't tell whether it
 *   posted: sending it again could post it twice, so only `check` goes on from there;
 * - `busy`: it's being sent already, or Lo is still looking whether it posted;
 * - `signIn`: the view acts as nobody; `run`: it shows a run of a stack's layers;
 * - `github`: anything else GitHub refused, or that went wrong, in a sentence.
 */
export type SendRefusal =
  | { kind: 'notLatest'; head: string }
  | { kind: 'headMoved'; head: string | null }
  | { kind: 'baseChanged'; gone: boolean }
  | { kind: 'notInDiff' }
  | { kind: 'paused'; until: number }
  | { kind: 'pendingUnknown' }
  | { kind: 'unconfirmed' }
  | { kind: 'busy' }
  | { kind: 'signIn' }
  | { kind: 'run' }
  | { kind: 'github'; message: string };

/**
 * What came of sending a draft: `sent`, with whether it went into your pending review, whether it
 * did so though it was asked to post at once (`joined`: Lo planned it so, or, for a reply, GitHub
 * said so of a pending review Lo hadn't read), the thread it added when GitHub named it,
 * and, for a line thread GitHub put on a newer push that couldn't be taken back from it
 * (`landedOn`), that push's head when GitHub named it, and, for a comment on the pull request
 * itself, the comment GitHub made, by its node ID (`comment`); `refused`, the draft kept; or
 * `lost`, when GitHub's answer was lost, and Lo checks whether it posted, as its draft says, with
 * the `thread` it may have left on a newer push.
 */
export type SendOutcome =
  | {
      kind: 'sent';
      pending: boolean;
      joined: boolean;
      thread: string | null;
      landedOn: { head: string | null } | null;
      comment?: string | undefined;
    }
  | { kind: 'refused'; refusal: SendRefusal }
  | { kind: 'lost'; thread?: string | undefined };

/**
 * The most bytes a file attached to a comment may hold: GitHub's limit for a video, the largest it
 * takes of anything. Each kind's own limit is checked as well.
 */
export const ATTACHMENT_LIMIT = 100 * 1024 * 1024;

/** The window's name for an upload, which it cancels it by and hears how far it has gone under. */
export const uploadId = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);

/** A file's name as GitHub takes an attachment's: one line, with no folder. */
export const fileName = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[^/\\\p{Cc}]+$/u);

/**
 * Why main didn't upload a file, before anything was sent, for the box to word: `file`, a file
 * GitHub doesn't take, and why; `cantWrite`, as the account can't write to the
 * repository `repo`, which GitHub's uploads need; `needsGh`, as GitHub took no upload with Lo's
 * sign-in and gh has none for the account; `paused`, as GitHub asked Lo to hold off writing until
 * `until`; `signIn`, for a view that acts as nobody; `run`, for a run of a stack's layers.
 */
export type UploadRefusal =
  | { kind: 'file'; refusal: AttachmentRefusal }
  | { kind: 'cantWrite'; repo: string }
  | { kind: 'needsGh' }
  | { kind: 'paused'; until: number }
  | { kind: 'signIn' }
  | { kind: 'run' };

/**
 * What came of an upload: `uploaded`, with the Markdown that shows the file, and whether it went
 * with gh's sign-in, after GitHub took none with Lo's (`viaGh`); `refused`, with nothing sent;
 * `cancelled`, as the window asked, when GitHub may have it anyway; or `failed`, with why in a
 * sentence, as when GitHub's answer was lost, and it may have the file anyway. It's never sent again
 * by itself.
 */
export type UploadOutcome =
  | { kind: 'uploaded'; markdown: string; viaGh: boolean }
  | { kind: 'refused'; refusal: UploadRefusal }
  | { kind: 'cancelled' }
  | { kind: 'failed'; message: string };

/**
 * Whether a view's account can upload files to its pull request's repository, as GitHub says, for
 * account `login`: `cantWrite`, where it can't write to the repository `repo`, which uploads need;
 * `open`, where it can, or GitHub didn't say, which leaves it to the upload; `unknown`, where Lo
 * couldn't ask, as for a view acting as nobody, a run of layers, or while GitHub can't be reached.
 */
export type AttachCheck =
  | { kind: 'open'; login: string }
  | { kind: 'cantWrite'; login: string; repo: string }
  | { kind: 'unknown' };

/** How far an upload of a view's has gone: `sent` bytes of `total`. */
export const uploadProgress = z.strictObject({
  id: tabId,
  upload: uploadId,
  sent: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type UploadProgressRow = z.output<typeof uploadProgress>;
/**
 * Why Lo didn't edit, resolve, unresolve or delete, as the window says it, with what to do:
 *
 * - `theirs`: the comment is `author`'s, or a deleted account's, and Lo changes only yours;
 * - `notAllowed`: it's yours, but GitHub doesn't let you change it now, for `reasons`, GitHub's
 *   own, such as `LOCKED`;
 * - `cantResolve`: GitHub doesn't let you resolve the thread, or unresolve it (`resolved` false);
 * - `changed`: the comment was edited on GitHub since the edit started, or since the delete was
 *   asked;
 * - `posted`: the comment was in your pending review as its delete was asked, and has been posted with
 *   it since;
 * - `replied`: it has a reply its delete's question didn't know of, which said the thread goes with it;
 * - `alone`: it's its thread's only comment by now, so that would go with it, which the question didn't
 *   say;
 * - `gone`: the thread or the comment is gone from GitHub;
 * - `busy`: it's being sent, or Lo is still looking whether it went;
 * - `noBase`: the edit's draft lost the text it started from, so it can only be discarded;
 * - `quit`: Lo quit before it could be sent, as one started again says of a resolve, an unresolve or
 *   a delete;
 * - `paused`, `signIn`, `run` and `github`, as for a comment.
 */
const actRefusal = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('theirs'), author: z.string().nullable() }),
  z.strictObject({ kind: z.literal('notAllowed'), reasons: z.array(z.string()) }),
  z.strictObject({ kind: z.literal('cantResolve'), resolved: z.boolean() }),
  z.strictObject({ kind: z.literal('changed') }),
  z.strictObject({ kind: z.literal('posted') }),
  z.strictObject({ kind: z.literal('replied') }),
  z.strictObject({ kind: z.literal('alone') }),
  z.strictObject({ kind: z.literal('gone') }),
  z.strictObject({ kind: z.literal('busy') }),
  z.strictObject({ kind: z.literal('noBase') }),
  z.strictObject({ kind: z.literal('quit') }),
  z.strictObject({ kind: z.literal('paused'), until: z.number() }),
  z.strictObject({ kind: z.literal('signIn') }),
  z.strictObject({ kind: z.literal('run') }),
  z.strictObject({ kind: z.literal('github'), message: z.string() }),
]);
export type ActRefusal = z.output<typeof actRefusal>;

/** Why what was pressed before Lo last quit didn't go: a change to a thread or comment, or a review. */
export const QUIT = 'It wasn’t sent before Lo quit';

/** What the button says that shows the comment that wasn't sent, where it was written. */
export const SHOW_COMMENT = 'Show comment';

/** What of a comment GitHub hasn't answered for: the comment itself, an edit of it, or its delete. */
export type Unsettled = 'comment' | 'edit' | 'delete';

/**
 * Whether main gave `refusal` at once, before it said anything of what was asked on `drafts` or
 * `acts`: as nothing it can send (`signIn`, `run`), one on its way already (`busy`), one nobody
 * knows went (`unconfirmed`), or an edit with nothing it started from (`noBase`). Main answers any
 * other send, edit, resolve or delete only after it said there that it was on its way, then that it
 * no longer was.
 */
export function refusedAtOnce(refusal: SendRefusal | ActRefusal): boolean {
  switch (refusal.kind) {
    case 'signIn':
    case 'run':
    case 'busy':
    case 'unconfirmed':
    case 'noBase':
      return true;
    case 'notLatest':
    case 'headMoved':
    case 'baseChanged':
    case 'notInDiff':
    case 'paused':
    case 'pendingUnknown':
    case 'theirs':
    case 'notAllowed':
    case 'cantResolve':
    case 'changed':
    case 'posted':
    case 'replied':
    case 'alone':
    case 'gone':
    case 'quit':
    case 'github':
      return false;
    default:
      refusal satisfies never;
      throw new Error(`A refusal Lo doesn’t know: ${JSON.stringify(refusal)}.`);
  }
}

/**
 * What came of an edit, a resolve or a delete: `done`, with, for an edit GitHub answered, when it
 * did, by GitHub's clock, in milliseconds since the Unix epoch (`editedAt`); `refused`; or `lost`,
 * when GitHub's answer was lost, and Lo looks whether it went.
 */
export type ActOutcome =
  | { kind: 'done'; editedAt?: number | undefined }
  | { kind: 'refused'; refusal: ActRefusal }
  | { kind: 'lost' };

/** What's done to a thread, or to your comment in it, besides writing one. */
export const change = z.enum(['resolve', 'unresolve', 'delete']);
export type Change = z.output<typeof change>;

/**
 * How resolving or unresolving a thread, or deleting your comment `comment` in it, or on the pull
 * request itself when there's no `thread`, stands, from when it's asked until Lo knows it's done:
 * `waiting` for the answer to the last write to its pull request; `sending`; `checking`, after
 * GitHub's answer was lost, whether it went; `notDone`, when Lo found it didn't; `unknown`, when Lo
 * couldn't read whether it did. One refused, whoever asked hears of from the answer, and it goes;
 * where they had gone by then, as Lo quit or its window closed, it's `notDone` too, with why
 * (`refusal`). One sent before Lo last quit, which ended the wait for its answer (`earlier`), may
 * have gone and been taken back since: where its thread doesn't show it now, it's `notShown`. A
 * comment to delete that GitHub still had as Lo looked, or couldn't say it hadn't, is `back` on its
 * card while it's `checking`.
 */
export const actRow = z.strictObject({
  thread: nodeId.nullable(),
  comment: nodeId.nullable(),
  change,
  stands: z.enum(['waiting', 'sending', 'checking', 'notDone', 'notShown', 'unknown']),
  refusal: actRefusal.optional(),
  earlier: z.boolean().optional(),
  back: z.boolean().optional(),
});
export type ActRow = z.output<typeof actRow>;

/** What a change is known by: its thread, or the comment on the pull request itself it's to. */
export function actKey({ thread, comment }: Pick<ActRow, 'thread' | 'comment'>): string {
  return thread ?? comment ?? '';
}

/**
 * How the changes a view's account asked of its pull request stand, sent each time they change:
 * `login`, none (`null`) where it acts as nobody.
 */
export const actsView = z.strictObject({
  id: tabId,
  login: account.nullable(),
  acts: z.array(actRow),
});
export type ActsView = z.output<typeof actsView>;

/**
 * A bot whose picture changed from the one drawn: it moved, or GitHub has none for it now. Its
 * avatars load it again (`redrawPictures`). `login` is its app's slug, in lowercase.
 */
export const botPicture = z.strictObject({ login: z.string().regex(/^[a-z0-9-]{1,39}$/) });
export type BotPicture = z.output<typeof botPicture>;

/**
 * What a question to delete a comment said of it, from what Lo last read: its text, whether it's
 * in your pending review, and whether it's its thread's only comment, so the thread goes too. A
 * comment on the pull request itself is neither. GitHub's comment is read again as it's answered,
 * and isn't deleted when that says otherwise.
 */
export const deleteAsked = z.strictObject({
  body: z.string().max(BODY_LIMIT),
  pending: z.boolean(),
  onlyComment: z.boolean(),
});
export type DeleteAsked = z.output<typeof deleteAsked>;

/**
 * A comment, or an edit, that didn't go, as its window went while it waited for a file in it to
 * upload: whose draft it is (`as`), on which pull request, and where.
 */
export interface UnsaidComment {
  pull: PullOpening;
  as: string;
  place: DraftPlaceRow;
}

/**
 * A resolve, an unresolve or a delete that didn't go, or that Lo can't tell of, and that no window
 * heard the end of: whose it is (`as`), on which pull request, and how it stands, `act`, with the
 * `view` that shows its pull request as that account, if one's open.
 */
export interface UnsaidAct {
  pull: PullOpening;
  as: string;
  view: string | null;
  act: ActRow;
}

export const contract = defineContract('comments', {
  requests: {
    /**
     * The HTML GitHub renders for `posts` on view `id`'s pull request, and for its description when
     * that's given, read as the view's account at the front of its queue, with each attachment at
     * its lasting address, and kept for {@link kept}. Fails as `missing` for no such view, as
     * `refused` for one that acts as nobody or shows a run of a stack's layers, and as `failed`,
     * with why, when GitHub couldn't be read.
     */
    bodies: { input: askedPosts, reply: reply<Bodies>() },
    /** What Lo kept of the same as view `id`'s account last read it, in this run or an earlier one. */
    kept: { input: askedPosts, reply: reply<KeptBodies>() },
    /** How big each image main measured is, in this run or an earlier one: `measured` adds to it. */
    sizes: { input: z.undefined(), reply: reply<MeasuredImage[]>() },
    /**
     * What main has of a view's review threads and your pending review now, which `threads` and
     * `review` then keep up to date: nothing for a view main doesn't follow. `turn` is the sending of
     * `threads` that said the same.
     */
    current: {
      input: z.strictObject({ id: tabId }),
      reply: reply<{
        threads: ThreadsView | undefined;
        turn: number | undefined;
        review: ReviewView | undefined;
      }>(),
    },
    /**
     * Your pending review alone, as `current` has it, for what draws none of the threads: a large
     * pull request's are half a megabyte.
     */
    currentReview: {
      input: z.strictObject({ id: tabId }),
      reply: reply<ReviewView | undefined>(),
    },
    /** What main has of your drafts on a view now, which `drafts` then keeps up to date. */
    currentDrafts: {
      input: z.strictObject({ id: tabId }),
      reply: reply<DraftsView | undefined>(),
    },
    /**
     * Reads view `id`'s review threads again now: with your pending review, after a read that failed,
     * which `threads` then says as it goes; or, after one that left some comments out, keeping what
     * it gave, and answering once that's read or can't be. It reads nothing for a view whose last
     * read gave everything.
     */
    reread: { input: z.strictObject({ id: tabId }), reply: reply<void>() },
    /**
     * Keeps `text` as the draft of the comment box at `place` on view `id`'s pull request, for the
     * account that wrote it, `as`, which the view acts as, or did: blank text removes it. `home`,
     * when it's given, is the code block the box was written on, or none; otherwise the draft keeps
     * the one it has. A comment on the diff's old side says `on`, what numbers its lines: the view
     * may start elsewhere by now, and its draft goes to its lines there. `waits` says the comment was
     * pressed to go, and waits for a file in it to upload (`unsaid`): the review it goes in waits for
     * it too. `pressed` says what it was just pressed to go in, or, taken back, nothing (`null`);
     * otherwise the draft keeps what main has of that. `lost` says what one just discarded and brought
     * back went in, where nobody could tell whether it was sent: Lo looks for it again.
     * `moves` is what the view's drafts last said, as the window heard them: a draft that has gone to
     * another place since is kept there. `base` is the text the box started from, a suggestion's block
     * or the comment an edit is of: a draft that's still that as Lo starts goes, since nobody wrote
     * it, unless it was pressed. A view whose tab has closed keeps it too: what was typed last can come
     * as the tab goes, unless another view has written it since. Fails as `missing` for no such view,
     * and as `refused` for that, or for an account it never acted as.
     */
    draft: {
      input: z.strictObject({
        id: tabId,
        as: account,
        place: draftPlace,
        text: z.string().max(BODY_LIMIT),
        home: draftHome.nullable().optional(),
        on: numbered.optional(),
        waits: goesIn.optional(),
        pressed: goesIn.nullable().optional(),
        lost: goesIn.optional(),
        moves,
        base: z.string().max(BODY_LIMIT).optional(),
      }),
      reply: reply<void>(),
    },
    /**
     * Removes the draft at `place` on view `id`'s pull request, as "Discard" does: the one of the
     * account that wrote it, `as`. `moves` is what the view's drafts last said, as the window heard
     * them: one that has gone to another place since goes from there.
     */
    discard: {
      input: z.strictObject({ id: tabId, as: account, place: draftPlace, moves }),
      reply: reply<void>(),
    },
    /**
     * Opens the pull request of view `id`, whose tab has closed, or `pull`, as one of `unsaid` names
     * it, in a tab again, as `as`, who wrote a draft there, unless the repository's other tabs act as
     * another account by now. Replies with the view that shows it.
     */
    openAgain: {
      input: z.union([
        z.strictObject({ id: tabId, as: account }),
        z.strictObject({ pull: pullOpening, as: account }),
      ]),
      reply: reply<string>(),
    },
    /**
     * The comments that waited for a file to upload as the window they were pressed in went, so they
     * didn't go: a window asks as it opens, and says each in a toast. Each is said once, and is a
     * draft like any other from then on.
     */
    unsaid: { input: z.undefined(), reply: reply<UnsaidComment[]>() },
    /**
     * The changes to threads and comments that didn't go, or that Lo can't tell of, and that no
     * window has said: a window asks as it opens, as `undone` says there's one, and after each toast,
     * which says those alike. `acts` says first how each view's changes stand, for a window that has
     * just opened.
     */
    unsaidActs: { input: z.undefined(), reply: reply<UnsaidAct[]>() },
    /**
     * A toast, or its card, says each of `acts` now, `node` being its thread, or the comment on the
     * pull request itself: `unsaidActs` has it no more.
     */
    saidActs: {
      input: z.strictObject({
        acts: z.array(z.strictObject({ pull: pullOpening, as: account, node: nodeId })),
      }),
      reply: reply<void>(),
    },
    /**
     * Which comments GitHub takes on the file at `path` (at `previous` in the base, when the pull
     * request renames it), as view `id` shows it, its lines numbered as `on` says, from the local
     * copy's diff of it: `unknown` before the copy is in, and where the view starts elsewhere by now.
     * Until the copy is in, the diff is GitHub's files, and only the patches it's drawn from say.
     */
    commentable: {
      input: z.strictObject({ id: tabId, on: numbering, path, previous: path.nullable() }),
      reply: reply<Commentable>(),
    },
    /**
     * Where the lines of `place`, a comment's on the diff's old side as `on` numbers them, are now
     * that view `id`'s diff starts elsewhere, and what they're numbered in there: `null` where
     * they're no longer there, and `place` itself where Lo can't tell. A draft goes there by itself
     * (`moved`): this is for a box with nothing in it yet.
     */
    numbered: {
      input: z.strictObject({ id: tabId, place: threadPlace, on: numbered }),
      reply: reply<{ place: ThreadPlaceRow; old: OldSide } | null>(),
    },
    /**
     * Sends `text` as the comment at `place` on view `id`'s pull request, as its account, `as`:
     * added to your pending review (`review`), or posted at once (`now`); a comment on the pull
     * request itself (`conversation`) is posted at once either way, as it joins no review. It's kept
     * as the draft until GitHub takes it. One write to a pull request goes at a time: this one waits
     * for the last one's answer. Never sent again by itself. `moves` is what the view's drafts last
     * said: one whose draft has gone from `place` since is sent from where it is. `on` is what numbers
     * its lines on the old side, as `draft` has it. `goes` is what it goes in, as the window has it at
     * the press. `send` names this send, for the comment GitHub makes of it to be told by. This and
     * the other writes below are refused as `account`, and nothing is sent, once the view acts as
     * another account than `as`.
     */
    send: {
      input: z.strictObject({
        id: tabId,
        as: account,
        place: draftPlace,
        text: z.string().min(1).max(BODY_LIMIT),
        how: z.enum(['review', 'now']),
        moves,
        on: numbered.optional(),
        goes: goesIn,
        send: sendId,
      }),
      reply: reply<SendOutcome>(),
    },
    /**
     * Looks again whether the draft at `place` on view `id` posted, for one sent whose answer was
     * lost and that Lo couldn't tell of (`unknown`): its `sending` says how the look stands, and
     * what it found. Nothing is sent, and nothing happens for a draft that isn't `unknown`.
     */
    check: { input: z.strictObject({ id: tabId, place: draftPlace }), reply: reply<void>() },
    /**
     * Whether view `id`'s account can upload files to its pull request's repository, read once for
     * each account and repository, so a box where it can't takes none, and says so, before anything
     * is sent.
     */
    attachable: { input: z.strictObject({ id: tabId }), reply: reply<AttachCheck>() },
    /**
     * Uploads `bytes`, the file `name` attached to a comment on view `id`'s pull request, to its
     * repository as its account, once main has checked its kind, size and first bytes again; the
     * window prepared it from its own `File`. One goes at a time for each account, and `uploads`
     * says how far it has gone, as `upload`. A view whose tab has closed uploads too: its draft
     * stays. Never sent again by itself.
     */
    upload: {
      input: z.strictObject({
        id: tabId,
        as: account,
        upload: uploadId,
        name: fileName,
        bytes: z
          .instanceof(Uint8Array)
          .refine((bytes) => bytes.byteLength <= ATTACHMENT_LIMIT, 'The file is too large.'),
      }),
      reply: reply<UploadOutcome>(),
    },
    /**
     * Gives up upload `upload` of view `id`: one waiting for its turn is never sent, and one being
     * sent is cancelled, though GitHub may have it anyway.
     */
    cancelUpload: { input: z.strictObject({ id: tabId, upload: uploadId }), reply: reply<void>() },
    /**
     * Starts an edit of your comment at `place` on view `id`'s pull request, keeping its draft with
     * `base`, GitHub's text as the window shows it, which the edit then goes over only while GitHub
     * still has it. A draft there already stays as it is. Refused for a comment that isn't yours, or
     * that GitHub doesn't let you edit.
     */
    editing: {
      input: z.strictObject({
        id: tabId,
        as: account,
        place: editPlace,
        base: z.string().max(BODY_LIMIT),
      }),
      reply: reply<ActOutcome>(),
    },
    /**
     * Sends `text` as the new text of the comment the edit at `place` on view `id`'s pull request
     * is of, once the last write to its pull request has its answer, and only if a read of the
     * comment, made then, finds GitHub's text still the one the edit started from. It's kept as the
     * draft until GitHub takes it. Never sent again by itself.
     */
    edit: {
      input: z.strictObject({
        id: tabId,
        as: account,
        place: editPlace,
        text: z.string().min(1).max(BODY_LIMIT),
      }),
      reply: reply<ActOutcome>(),
    },
    /**
     * Resolves the thread `thread` on view `id`'s pull request, or with `resolved` false unresolves
     * it, once the last write to the pull request has its answer. Never sent again by itself.
     */
    resolve: {
      input: z.strictObject({ id: tabId, as: account, thread: nodeId, resolved: z.boolean() }),
      reply: reply<ActOutcome>(),
    },
    /**
     * Looks again whether the change to the thread, or the comment on the pull request itself,
     * `node` on view `id` went, for one whose answer was lost and that Lo couldn't tell of
     * (`unknown`): its row in `acts` says how the look stands, and what it found. Nothing is sent,
     * and nothing happens for a change that isn't `unknown`.
     */
    checkAct: { input: z.strictObject({ id: tabId, node: nodeId }), reply: reply<void>() },
    /**
     * Deletes your comment `comment` in the thread `thread` on view `id`'s pull request, or, with no
     * thread, on the pull request itself, once the last write to the pull request has its answer,
     * and only if a read of it, made then, finds it as the question showed it (`asked`). Never sent
     * again by itself.
     */
    remove: {
      input: z.strictObject({
        id: tabId,
        as: account,
        thread: nodeId.nullable(),
        comment: nodeId,
        asked: deleteAsked,
      }),
      reply: reply<ActOutcome>(),
    },
  },
  topics: {
    /** A view's review threads, each time they change: whole, but for those that didn't. */
    threads: threadsSent,
    /** Your pending review on a view's pull request, each time it changes. */
    review: reviewView,
    /** The drafts of a view's account on its pull request, each time they change. */
    drafts: draftsView,
    /** A comment sent to post at once, whose answer was lost, was found in your pending review. */
    joined: joinedView,
    /** How far an upload has gone, as main's `fetch` tells, every so often while it's sent. */
    uploads: uploadProgress,
    /** How the changes asked of a view's pull request stand, each time they change. */
    acts: actsView,
    /** A change to a thread or a comment ended with nobody there to hear how: see `unsaidActs`. */
    undone: z.strictObject({}),
    /** A bot's picture changed from the one drawn, once GitHub was asked about it. */
    bots: botPicture,
    /** How big an image in a post is, as main measured it, each time main reads or fetches one. */
    measured: measuredImage,
  },
});
