/**
 * The files a pull request changes, as GitHub's REST API lists them
 * (`GET /repos/{owner}/{repo}/pulls/{number}/files`), each with its patch. The PR tab shows these
 * patches until the local copy is ready (`docs/design.md`, "Before the copy is ready").
 */

import type { GithubClient, RestResponse } from './client.ts';
import { GithubError } from './errors.ts';
import { isRecord } from './graphql.ts';
import { parsePatch, type Patch } from './patch.ts';
import { resetTime, type RateLimits } from './rate-limit.ts';
import type { PullRef } from './refs.ts';

/** GitHub lists at most 100 files a page. */
export const FILES_PER_PAGE = 100;

/** GitHub lists at most 3,000 of a pull request's files; the rest only the local copy shows. */
export const MAX_FILES = 3_000;

/** The most pages GitHub lists: {@link MAX_FILES} at {@link FILES_PER_PAGE} a page. */
export const MAX_PAGES = MAX_FILES / FILES_PER_PAGE;

/** The statuses GitHub gives a file, in its words. */
const STATUSES = [
  'added',
  'removed',
  'modified',
  'renamed',
  'copied',
  // The file's type or mode changed.
  'changed',
  'unchanged',
] as const;

/** How the pull request changes a file, in GitHub's words, or `other` for one Lo doesn't know. */
export type FileStatus = (typeof STATUSES)[number] | 'other';

/** One changed file. */
export interface PullFile {
  /** The file's path in the head. For a deleted file, its path in the base. */
  filename: string;
  status: FileStatus;
  additions: number;
  deletions: number;
  /** Additions plus deletions. */
  changes: number;
  /**
   * The file's unified diff: its hunks, without the `diff --git`, `---` and `+++` lines. GitHub
   * leaves it out for binary files, for diffs too large to show, and for changes with no changed
   * lines, such as a pure rename or a change of mode.
   */
  patch?: string | undefined;
  /** The file's path in the base, when the pull request renames or copies it. */
  previous_filename?: string | undefined;
  /**
   * The file on github.com, at the commit GitHub listed it at: the head, or for a removed file the
   * base.
   */
  blob_url?: string | undefined;
  /** The file in the API's contents, with the same commit as its `ref`. */
  contents_url?: string | undefined;
}

/** The file's patch, read; nothing when GitHub left it out. Throws a `PatchError` when it doesn't add up. */
export function parsedPatch(file: PullFile): Patch | undefined {
  return file.patch === undefined ? undefined : parsePatch(file.patch);
}

/**
 * The head commit GitHub listed the file at, from its links. Nothing for a removed file, whose
 * links name the base, or when the links don't say.
 */
export function fileHead(file: PullFile): string | undefined {
  if (file.status === 'removed') return undefined;
  const sha = refIn(file.contents_url) ?? commitIn(file.blob_url);
  return sha === '' ? undefined : sha;
}

/** The `ref` in a contents URL's query. */
function refIn(url: string | undefined): string | undefined {
  const query = url?.indexOf('?') ?? -1;
  if (url === undefined || query < 0) return undefined;
  const pair = url
    .slice(query + 1)
    .split('&')
    .find((part) => part.startsWith('ref='));
  return pair?.slice('ref='.length);
}

/** The commit in a blob URL, `…/blob/<commit>/<path>`. */
function commitIn(url: string | undefined): string | undefined {
  const blob = url?.indexOf('/blob/') ?? -1;
  if (url === undefined || blob < 0) return undefined;
  return url.slice(blob + '/blob/'.length).split('/')[0];
}

/**
 * The head commit `files` were listed at, or nothing when none says. Files that name different
 * heads were read from pages either side of a push, which is an error: reading them again gives
 * one head.
 */
export function filesHead(files: readonly PullFile[]): string | undefined {
  let head: string | undefined;
  for (const file of files) {
    const at = fileHead(file);
    if (at === undefined) continue;
    if (head === undefined) {
      head = at;
    } else if (at !== head) {
      throw new GithubError({
        kind: 'inconsistent',
        message: `the pull request moved from ${head} to ${at} while its files were read`,
      });
    }
  }
  return head;
}

/** GitHub's list of a pull request's files, read. */
export function readDiffEntries(json: unknown): PullFile[] {
  if (!Array.isArray(json)) throw unexpected("the pull request's files aren't a list");
  return json.map(readDiffEntry);
}

function readDiffEntry(json: unknown): PullFile {
  if (!isRecord(json)) throw unexpected("a file isn't an object");
  const { filename, status, additions, deletions, changes } = json;
  if (typeof filename !== 'string') throw unexpected("a file's filename isn't a string");
  if (typeof status !== 'string') throw unexpected(`${filename}'s status isn't a string`);
  if (!isCount(additions) || !isCount(deletions) || !isCount(changes)) {
    throw unexpected(`${filename}'s counts of changed lines aren't counts`);
  }
  const text = (key: string): string | undefined => {
    const value = json[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string') throw unexpected(`${filename}'s ${key} isn't a string`);
    return value;
  };
  return {
    filename,
    status: STATUSES.find((known) => known === status) ?? 'other',
    additions,
    deletions,
    changes,
    patch: text('patch'),
    previous_filename: text('previous_filename'),
    blob_url: text('blob_url'),
    contents_url: text('contents_url'),
  };
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function unexpected(message: string): GithubError {
  return new GithubError({ kind: 'decode', message });
}

/** One page of a pull request's files, and where the others are. */
export interface FilesPage {
  readonly files: PullFile[];
  /** The next page's URL, from the `Link` header, or nothing on the last page. */
  readonly next: string | undefined;
  /** The last page's URL, or nothing on the last page. */
  readonly last: string | undefined;
  /** What GitHub is asked by whether it's still as it was ({@link earlyFilesPage}). */
  readonly etag: string | undefined;
}

/** The REST path of page `page` of the pull request's files, 100 a page. */
function filesPath(pull: PullRef, page: number): string {
  const first = `${pull.restPath()}/files?per_page=${FILES_PER_PAGE}`;
  return page === 1 ? first : `${first}&page=${page}`;
}

/** A pull request's files, as far as they were read. */
export interface PullFiles {
  files: PullFile[];
  /**
   * The head commit GitHub listed them at, when their links say ({@link filesHead}): not where every
   * one was deleted, or there's none.
   */
  head: string | undefined;
  /**
   * Whether each page says so. One whose files were all deleted doesn't, nor one past the last, so
   * GitHub may have listed it at another head than the rest.
   */
  named: boolean;
  /**
   * Why reading stopped with pages left, if it did. GitHub's own limit of {@link MAX_FILES} can
   * also end the pages without a link to more; the pull request's `changed_files` tells.
   */
  cutShort: CutShort | undefined;
  /** The ETag GitHub gave each page read, in order ({@link earlyFilesPage}). */
  etags: (string | undefined)[];
}

/**
 * Why reading a pull request's files stopped with pages left: `pages`, when
 * {@link ReadFiles.maxPages} were read, or `rateLimit`, when no more than
 * {@link ReadFiles.keepRequests} of the rate limit's requests were left.
 */
export type CutShort = 'pages' | 'rateLimit';

/** How much of a pull request's file list to read. */
export interface ReadFiles {
  /** Read no more pages than this. */
  maxPages: number;
  /**
   * Read no page while no more than this many of the REST API's requests are left, as far as the
   * client last heard.
   */
  keepRequests: number;
}

/** Every page GitHub lists. */
export const ALL_PAGES: ReadFiles = { maxPages: MAX_PAGES, keepRequests: 0 };

/** The page of a pull request's files at `path`. */
async function filesPage(client: GithubClient, path: string): Promise<FilesPage> {
  return pageOf(await client.send('GET', path));
}

/** The page of a pull request's files `response` holds. */
function pageOf(response: RestResponse): FilesPage {
  // A response may carry several `Link` headers; `Headers` joins them into the one list they are.
  const link = response.header('link') ?? '';
  return {
    files: response.json(readDiffEntries),
    next: linkTo(link, 'next'),
    last: linkTo(link, 'last'),
    etag: response.etag,
  };
}

/**
 * Page `page` of the pull request's files, read before Lo knows the head it's at, for
 * {@link readPullFiles} to begin with: nothing where `limits` leave no request for it. With `etag`,
 * the one GitHub gave it last, nothing either where it's as it was then, which counts as no request.
 */
export async function earlyFilesPage(
  client: GithubClient,
  pull: PullRef,
  limits: ReadFiles,
  page: number,
  etag: string | undefined,
): Promise<FilesPage | undefined> {
  if (requestsLeft(client.rateLimits(), limits.keepRequests, new Date()) <= 0) return undefined;
  const condition = etag === undefined ? undefined : { ifNoneMatch: etag };
  const response = await client.send('GET', filesPath(pull, page), { condition });
  return response.status === 304 ? undefined : pageOf(response);
}

/** Every file of the pull request GitHub lists, up to its 3,000. */
export async function pullFiles(client: GithubClient, pull: PullRef): Promise<PullFile[]> {
  return (await readPullFiles(client, pull, ALL_PAGES)).files;
}

/**
 * The pull request's files, as far as `limits` allow. With `count`, how many it changes as GitHub
 * last said, every page those take is asked for at once; without, the first page is, and then all the
 * others it says there are. Where the last of them says there are more, as after a push, those are
 * read too. `begun` are the first pages, in order, read already, or on their way: one is asked for here
 * only where that comes to nothing, and no other waits for it. To read each page in its turn in a
 * request queue, pass a client gated by the queue ({@link GithubClient.gated}).
 */
export async function readPullFiles(
  client: GithubClient,
  pull: PullRef,
  limits: ReadFiles,
  count = 0,
  begun: readonly Promise<FilesPage | undefined>[] = [],
): Promise<PullFiles> {
  // GitHub lists no more than its 30 pages, whatever a link says.
  const most = Math.min(limits.maxPages, MAX_PAGES);
  const mayRead = () => requestsLeft(client.rateLimits(), limits.keepRequests, new Date());
  // What's been asked for takes no request of what's left, unless it came to nothing.
  const left = Math.max(mayRead(), 0) + begun.length;
  const listed = Math.ceil(count / FILES_PER_PAGE) || Math.max(begun.length, 1);
  const said = Math.min(listed, most, left);
  if (said <= 0) {
    return { files: [], head: undefined, named: false, cutShort: 'rateLimit', etags: [] };
  }
  const known = Array.from({ length: said }, (_, at) => filesPath(pull, at + 1));
  /** How many may be asked for again, beside those asked for now. */
  let again = left - Math.max(said, begun.length);
  const answers = await Promise.all(
    known.map(async (path, at) => {
      const early = await begun[at];
      if (early) return early;
      return at < begun.length && again-- <= 0 ? undefined : filesPage(client, path);
    }),
  );
  const pages: FilesPage[] = [];
  for (const page of answers) {
    if (!page) break;
    pages.push(page);
  }
  let cutShort: CutShort | undefined = pages.length === 0 ? 'rateLimit' : undefined;
  for (let page = pages.at(-1); page?.next !== undefined; page = pages.at(-1)) {
    const next = client.url(page.next);
    const wanted = Math.min(Math.max(pageIn(page.last) ?? 0, pages.length + 1), most);
    const more = Math.min(wanted - pages.length, mayRead());
    if (more <= 0) {
      if (wanted > pages.length) cutShort = 'rateLimit';
      else if (most < MAX_PAGES) cutShort = 'pages';
      break;
    }
    const from = pages.length + 1;
    const rest = Array.from({ length: more }, (_, at) => pageAt(next, from + at));
    pages.push(...(await Promise.all(rest.map((path) => filesPage(client, path)))));
  }
  const files = pages.flatMap((page) => page.files);
  return {
    files,
    head: filesHead(files),
    named: pages.length > 0 && pages.every((page) => filesHead(page.files) !== undefined),
    cutShort,
    etags: pages.map(({ etag }) => etag),
  };
}

/** Which page of a list `url` is. */
function pageIn(url: string | undefined): number | undefined {
  if (url === undefined || !URL.canParse(url)) return undefined;
  const page = Number(new URL(url).searchParams.get('page'));
  return Number.isSafeInteger(page) ? page : undefined;
}

/** Where page `page` is of the list `url` is another page of. */
function pageAt(url: string, page: number): string {
  const at = new URL(url);
  at.searchParams.set('page', String(page));
  return at.href;
}

/**
 * How many of the REST API's requests may go before no more than `keep` are left, as `limits` last
 * heard: any number once the window has reset since.
 */
export function requestsLeft(limits: RateLimits, keep: number, now: Date): number {
  const core = limits.core();
  if (core === undefined || resetTime(core).getTime() <= now.getTime()) return Infinity;
  return core.remaining - keep;
}

/**
 * The `rel="next"` URL in a `Link` header, such as
 * `<https://api.github.com/repositories/1/pulls/2/files?page=2>; rel="next", <…>; rel="last"`.
 */
export function nextLink(header: string): string | undefined {
  return linkTo(header, 'next');
}

/** The URL `header`, a `Link` header, gives for the page that's `rel` to this one. */
function linkTo(header: string, rel: 'next' | 'last'): string | undefined {
  for (const link of header.split(',')) {
    const [target = '', ...params] = link.trim().split(';');
    if (params.length === 0) continue;
    const url = target.trim();
    if (url.length < 2 || !url.startsWith('<') || !url.endsWith('>')) continue;
    const names = params.some((param) => {
      const equals = param.indexOf('=');
      if (equals < 0) return false;
      const [name, value] = [param.slice(0, equals).trim(), param.slice(equals + 1).trim()];
      return (
        name === 'rel' &&
        value
          .replace(/^"+|"+$/g, '')
          .split(' ')
          .includes(rel)
      );
    });
    if (names) return url.slice(1, -1);
  }
  return undefined;
}
