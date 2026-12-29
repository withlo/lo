// Reading a pull request's overview in the app: Lo, started on the replay server as rozed-bot,
// opens rozed-dev/e2e#80 on its overview when it shows within the bound, on the timeline when it
// doesn't or there's none, offering one that comes later, and on the diff when Settings says so;
// takes it out of the tab, its menus and the palette while Settings turns overviews off, and puts
// it back as they're turned on; says why one can't be shown; offers a newer one pushed while it's
// read; opens its links to web pages in the browser; fills in its code blocks and walkthrough from
// the local copy; and never moves what's on screen without the reader: not as banners come and
// go, as it's checked again, as its code fills in, as a newer one is offered at any width, or as
// what's above the line being read changes size; shows its terms with the repo's definitions, or
// says why it can't; edits one of them; and adds one, by the text selected or from the glossary's
// own tab. A server in front of the replay server answers for the
// overview's ref as each test says: with the overview `testing/fixtures/app.sh` wrote, none, one
// made here, or a failure; and for the repo's definitions with none, or with those made here,
// which it writes as GitHub would, moving their ref only from the commit it holds. It fails the
// timeline's reads itself, which the cassette doesn't hold: these tests need only that a tab is on
// the timeline, not what it shows. The local copy comes from a folder, or from a git server that
// holds it until the test lets it come.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { buffer } from 'node:stream/consumers';
import { crc32, deflateSync } from 'node:zlib';

import { APP_PULL, GitHttpServer, writeAppRemote } from '@lo/testing/git';
import { serveReplay, type ReplayServer } from '@lo/testing/server';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { z as zod } from 'zod';

import { promptOf } from '../src/features/overview/window/prompts.ts';
import { OWN_DEFINITIONS, WAITING_HIDDEN } from '../src/features/overview/window/says.ts';
import { HOLD_LIMIT } from '../src/features/revisions/contract.ts';
import {
  appFolder,
  barItem,
  browsed,
  dataFolder,
  DIFF_FIRST,
  expect,
  KEYCHAIN,
  keepMenus,
  rowOver,
  sendAgain,
  settingsPath,
  sizeWindow,
  test as base,
} from './app.ts';

declare global {
  interface Window {
    /** What moved on the overview while a test watched it, on a frame the reader gave no input. */
    loOverviewMoved?: string[];
    /** Stops watching. */
    loOverviewStill?: boolean;
    /** Which watch is the latest: an earlier one stops. */
    loOverviewWatch?: number;
    /** Each code block's height in the first frame it laid out room for its code, by its head. */
    loCodeRooms?: Record<string, number>;
    /** How each code block on screen was in the first frame the overview was seen, by its head. */
    loCodeSeen?: Record<string, string>;
    /** How the tab's overview opened, as {@link watchOpening} saw it. */
    loOpening?: Opening;
    /** What of the overview was on screen before the tab went to its timeline, frame by frame. */
    loHandedOver?: string[];
  }
}

/**
 * How a tab's overview opened, on the page's clock: when its view first drew, as the tab opened;
 * when its article was first seen; what of the overview was seen before its article; and how many
 * frames between showed neither it nor the tab's placeholder.
 */
interface Opening {
  drawn?: number;
  seen?: number;
  early: string[];
  bare: number;
}

/** A stand-in token, never a real one: the cassette was recorded with the same. */
const TOKEN = 'gho_FAKE_E2E_ACCOUNT';

/** Where #80's overview's ref is read, past GitHub's origin. */
const REFS = `/repos/rozed-dev/e2e/git/matching-refs/lo/pr/${APP_PULL.number}`;

/** Where the repo's definitions' ref is read, past GitHub's origin. */
const TERMS = '/repos/rozed-dev/e2e/git/matching-refs/lo/terms';

/** The repo's node ID, which moving the definitions' ref names it by. */
const REPO_ID = 'R_kgDOe2e';

/** What `updateRefs` takes for a ref that isn't there. */
const NONE = '0'.repeat(40);

/** The timeline's reads, its description's HTML among them, which the cassettes here don't hold. */
const TIMELINE = /\bquery (Timeline|PullRequestSidebar|RenderedBodies)\b/;

/** The pictures of the people the tests make up, whom the cassettes here don't hold. */
const PICTURES = /^\/images\/avatars\.githubusercontent\.com\/(?!rozed-bot$)/;

/** A file of an overview made here: its text, its bytes, or a size Lo never reads past. */
type Made = string | Uint8Array | { size: number };

/**
 * Who a commit made here says wrote it: the name it gives, and the login GitHub matches it to, or
 * none when GitHub can't.
 */
interface Writer {
  name: string;
  login: string | null;
}

/** An overview's commit made here, as GitHub would list it. */
interface Overview {
  sha: string;
  tree: string;
  writer: Writer;
  entries: { path: string; type: 'blob' | 'tree'; sha: string; size?: number }[];
  blobs: Map<string, Uint8Array>;
}

/** The overview's text. */
const ARTIFACT = 'artifact.md';

/** rozed-bot, as GitHub matches the commits it writes. */
const BOT: Writer = { name: 'rozed-bot', login: 'rozed-bot' };

/**
 * A name a commit gives its author that reads like the rest of Lo's byline, which GitHub matches
 * to no account.
 */
const SPOOF: Writer = {
  name: `rozed-bot wrote this overview just now · written for r2 · from fork ${'x'.repeat(160)}`,
  login: null,
};

/**
 * What the ref holds as the test goes: the overview the cassette recorded, none, one made here, or
 * a failure GitHub answers; how long it takes to answer; and how long the recorded overview's own
 * commit takes, once the ref names it, `reading`. And the repo's definitions, `terms`: a commit made
 * here that holds `terms.json`, else none, as the cassette recorded; each move Lo made of their ref,
 * `moves`; and what a move waits for, `moving`, as GitHub takes its time.
 */
interface Ref {
  holds:
    | { kind: 'cassette' }
    | { kind: 'none' }
    | { kind: 'failing' }
    | { kind: 'made'; overview: Overview };
  delay: number;
  reading?: number | undefined;
  terms?: Overview | undefined;
  moves?: Move[];
  moving?: Promise<void> | undefined;
}

/** A move of the definitions' ref Lo made: to a commit it wrote, from the one the ref held. */
interface Move {
  from: string | undefined;
  to: Overview;
  message: string;
}

/** A blob's ID: what git names its bytes by. */
function blobId(bytes: Uint8Array): string {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

let made = 0;

/** An overview's commit, made of `files`, by their paths, which `writer` wrote. */
function overviewOf(files: Readonly<Record<string, Made>>, writer = BOT): Overview {
  made += 1;
  const blobs = new Map<string, Uint8Array>();
  const entries: Overview['entries'] = [];
  const folders = new Set<string>();
  for (const [path, file] of Object.entries(files)) {
    const parts = path.split('/');
    for (let depth = 1; depth < parts.length; depth++) {
      const folder = parts.slice(0, depth).join('/');
      if (folders.has(folder)) continue;
      folders.add(folder);
      const sha = createHash('sha1').update(`tree ${made} ${folder}`).digest('hex');
      entries.push({ path: folder, type: 'tree', sha });
    }
    if (typeof file === 'string' || file instanceof Uint8Array) {
      const bytes = typeof file === 'string' ? new TextEncoder().encode(file) : file;
      const sha = blobId(bytes);
      blobs.set(sha, bytes);
      entries.push({ path, type: 'blob', sha, size: bytes.length });
    } else {
      const sha = createHash('sha1').update(`never read ${made} ${path}`).digest('hex');
      entries.push({ path, type: 'blob', sha, size: file.size });
    }
  }
  const sha = createHash('sha1').update(`commit ${made}`).digest('hex');
  const tree = createHash('sha1').update(`tree ${made}`).digest('hex');
  return { sha, tree, writer, entries, blobs };
}

/** An overview of #80 for its head, in format `format`, its body `body`. */
function textOf(body: string, format = 1): string {
  return `---\nformat: ${format}\npr: ${APP_PULL.number}\ncommit: ${APP_PULL.head}\n---\n\n${body}`;
}

/** An overview long enough to scroll, which says `lead` first. */
function longText(lead: string): string {
  const paragraphs = Array.from(
    { length: 30 },
    (_, index) => `Paragraph ${index + 1} says what one part of the change does, at some length.`,
  );
  return textOf(
    [
      `## tl;dr\n\n${lead}\n`,
      `## How it works\n\n${paragraphs.join('\n\n')}\n`,
      ':::fold Why it moves\nNothing imports it.\n:::\n',
      `## After\n\n${paragraphs.join('\n\n')}\n`,
    ].join('\n'),
  );
}

/** A PNG's chunk of `type`, holding `data`. */
function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, check]);
}

/** A PNG `width` by `height` of one colour, as an overview's figure. */
function pngOf(width: number, height: number): Uint8Array {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  // 8 bits a channel, RGB, no interlacing.
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x5a)]);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', pixels),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A figure drawn as an SVG, with nothing it links. */
const SVG = [
  '<svg viewBox="0 0 600 64" xmlns="http://www.w3.org/2000/svg">',
  '  <rect x="0" y="8" width="600" height="48" rx="10" fill="var(--fig-blue-soft)" stroke="var(--fig-blue)"/>',
  '</svg>',
  '',
].join('\n');

/** Answers `outgoing` with `body`, as JSON. */
function json(outgoing: ServerResponse, status: number, body: unknown): void {
  outgoing.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  outgoing.end(JSON.stringify(body));
}

/**
 * Answers what GitHub would for `overview`'s commit, tree or blob at `path`, or for its text by its
 * path in the commit, which the query names; false for the rest.
 */
function answerFor(
  overview: Overview,
  { pathname: path, searchParams: query }: URL,
  outgoing: ServerResponse,
): boolean {
  const repo = '/repos/rozed-dev/e2e';
  const { name, login } = overview.writer;
  const who = { name, email: 'writer@example.com', date: '2026-11-11T09:30:00Z' };
  if (path === `${repo}/commits/${overview.sha}`) {
    json(outgoing, 200, {
      sha: overview.sha,
      commit: { author: who, committer: who, message: 'Overview', tree: { sha: overview.tree } },
      author: login === null ? null : { login, type: 'User' },
    });
    return true;
  }
  // Lo asks for the tree by the commit's ID, and GitHub names the answer by what was asked for.
  if (path === `${repo}/git/trees/${overview.sha}`) {
    json(outgoing, 200, {
      sha: overview.sha,
      tree: overview.entries.map((entry) => ({
        ...entry,
        mode: entry.type === 'tree' ? '040000' : '100644',
      })),
      truncated: false,
    });
    return true;
  }
  if (path === `${repo}/contents/${ARTIFACT}` && query.get('ref') === overview.sha) {
    const sha = overview.entries.find((entry) => entry.path === ARTIFACT)?.sha ?? '';
    const bytes = overview.blobs.get(sha);
    if (!bytes) json(outgoing, 404, { message: 'Not Found' });
    else {
      const content = Buffer.from(bytes).toString('base64');
      json(outgoing, 200, { type: 'file', path: ARTIFACT, sha, encoding: 'base64', content });
    }
    return true;
  }
  const blob = overview.blobs.get(path.slice(`${repo}/git/blobs/`.length));
  if (path.startsWith(`${repo}/git/blobs/`) && blob) {
    outgoing.writeHead(200, { 'content-type': 'application/octet-stream' });
    outgoing.end(Buffer.from(blob));
    return true;
  }
  return false;
}

/** A tree or a commit of the definitions Lo wrote here, by its ID. */
interface Written {
  trees: Map<string, { blob: string; bytes: Uint8Array }>;
  commits: Map<string, { parent: string | undefined; message: string; overview: Overview }>;
}

/**
 * Answers a write of the repo's definitions as GitHub would, as `ref` holds them: a tree of
 * `terms.json`, a commit of one, whether the account may write, whether the pull request a term
 * waits for is open, or a move of their ref, only from the commit it holds and only forward; false
 * for the rest.
 */
async function wroteTerms(
  ref: Ref,
  written: Written,
  incoming: { method: string; path: string; body: Buffer },
  outgoing: ServerResponse,
): Promise<boolean> {
  const repo = '/repos/rozed-dev/e2e';
  const { method, path, body } = incoming;
  if (method === 'POST' && path === `${repo}/git/trees`) {
    const { tree } = zod
      .object({
        tree: zod.tuple([zod.object({ path: zod.literal('terms.json'), content: zod.string() })]),
      })
      .parse(JSON.parse(body.toString()));
    const bytes = new TextEncoder().encode(tree[0].content);
    const blob = blobId(bytes);
    const sha = createHash('sha1').update(`tree ${blob}`).digest('hex');
    written.trees.set(sha, { blob, bytes });
    json(outgoing, 201, {
      sha,
      tree: [{ path: 'terms.json', mode: '100644', type: 'blob', sha: blob, size: bytes.length }],
      truncated: false,
    });
    return true;
  }
  if (method === 'POST' && path === `${repo}/git/commits`) {
    const asked = zod
      .object({
        message: zod.string(),
        tree: zod.string(),
        parents: zod.array(zod.string()).max(1),
      })
      .parse(JSON.parse(body.toString()));
    const tree = written.trees.get(asked.tree);
    if (!tree) return false;
    const sha = createHash('sha1').update(`commit ${body.toString()}`).digest('hex');
    const overview: Overview = {
      sha,
      tree: asked.tree,
      writer: BOT,
      entries: [{ path: 'terms.json', type: 'blob', sha: tree.blob, size: tree.bytes.length }],
      blobs: new Map([[tree.blob, tree.bytes]]),
    };
    written.commits.set(sha, { parent: asked.parents[0], message: asked.message, overview });
    json(outgoing, 201, { sha, tree: { sha: asked.tree }, message: asked.message });
    return true;
  }
  if (path !== '/graphql') return false;
  const asked = zod
    .object({ query: zod.string(), variables: zod.unknown() })
    .parse(JSON.parse(body.toString()));
  if (/\bquery TermsAccess\b/.test(asked.query)) {
    json(outgoing, 200, { data: { repository: { id: REPO_ID, viewerPermission: 'ADMIN' } } });
    return true;
  }
  if (/\bquery TermsPull\b/.test(asked.query)) {
    json(outgoing, 200, { data: { repository: { pullRequest: { state: 'OPEN' } } } });
    return true;
  }
  if (!/\bmutation MoveTerms\b/.test(asked.query)) return false;
  const { before, after } = zod
    .object({ repositoryId: zod.literal(REPO_ID), before: zod.string(), after: zod.string() })
    .parse(asked.variables);
  await ref.moving;
  const commit = written.commits.get(after);
  if (before !== (ref.terms?.sha ?? NONE) || !commit) {
    json(outgoing, 200, {
      data: { updateRefs: null },
      errors: [{ message: 'Something went wrong while executing your query.' }],
    });
    return true;
  }
  if (commit.parent !== ref.terms?.sha) {
    json(outgoing, 200, {
      data: { updateRefs: null },
      errors: [
        {
          type: 'UNPROCESSABLE',
          path: ['updateRefs'],
          message: 'refs/lo/terms: rejecting non-fast forward update',
        },
      ],
    });
    return true;
  }
  (ref.moves ??= []).push({ from: commit.parent, to: commit.overview, message: commit.message });
  ref.terms = commit.overview;
  json(outgoing, 200, { data: { updateRefs: { clientMutationId: null } } });
  return true;
}

/**
 * A server in front of `github` that answers for the overview's ref as `ref` says, fails the
 * timeline's reads, and passes the rest on: where Lo finds GitHub, and what closes it.
 */
async function frontOf(
  github: ReplayServer,
  ref: Ref,
): Promise<{ origin: string; close(): Promise<void> }> {
  const origin = new URL(github.urls.api).origin;
  // Every overview made here this test, so a commit once named is still read after the ref moves.
  const overviews: Overview[] = [];
  const written: Written = { trees: new Map(), commits: new Map() };
  const front = createServer((incoming, outgoing) => {
    void (async () => {
      const body = await buffer(incoming);
      // The replay server serves GitHub's REST API under /api.
      const asked = new URL(incoming.url ?? '/', origin);
      asked.pathname = asked.pathname.replace(/^\/api\//, '/');
      const path = asked.pathname;
      const { holds, terms } = ref;
      if (holds.kind === 'made' && !overviews.includes(holds.overview)) {
        overviews.push(holds.overview);
      }
      if (terms && !overviews.includes(terms)) overviews.push(terms);
      if (path === TERMS && terms) {
        return json(outgoing, 200, [
          { ref: 'refs/lo/terms', object: { sha: terms.sha, type: 'commit' } },
        ]);
      }
      if (path === REFS) {
        if (ref.delay > 0) await new Promise((resolve) => setTimeout(resolve, ref.delay));
        if (holds.kind === 'none') return json(outgoing, 200, []);
        if (holds.kind === 'failing') return json(outgoing, 502, { message: 'Server Error' });
        if (holds.kind === 'made') {
          return json(outgoing, 200, [
            {
              ref: `refs/lo/pr/${APP_PULL.number}`,
              object: { sha: holds.overview.sha, type: 'commit' },
            },
          ]);
        }
      }
      if (ref.reading !== undefined && path.includes(APP_PULL.overview)) {
        await new Promise((resolve) => setTimeout(resolve, ref.reading));
      }
      if (overviews.some((overview) => answerFor(overview, asked, outgoing))) return;
      const method = incoming.method ?? 'GET';
      if (await wroteTerms(ref, written, { method, path, body }, outgoing)) return;
      if (path === '/graphql' && TIMELINE.test(body.toString())) {
        return json(outgoing, 502, { message: 'Server Error' });
      }
      if (PICTURES.test(path)) return json(outgoing, 404, { message: 'Not Found' });
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (typeof value === 'string' && name !== 'host') headers.set(name, value);
      }
      // The cassette has only the ref's read made again with its ETag: anything else read again,
      // such as the open pull requests as a tab opens a second time, it answers whole.
      if (path !== REFS) headers.delete('if-none-match');
      const response = await fetch(`${origin}${incoming.url ?? '/'}`, {
        method,
        headers,
        body: method === 'GET' || method === 'HEAD' ? undefined : new Uint8Array(body),
        redirect: 'manual',
      });
      const out: Record<string, string> = {};
      response.headers.forEach((value, name) => {
        if (!['content-length', 'content-encoding', 'transfer-encoding'].includes(name)) {
          out[name] = value;
        }
      });
      outgoing.writeHead(response.status, out);
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    })().catch(() => {
      // The test has ended, and the replay server with it: the request goes unanswered.
      outgoing.destroy();
    });
  });
  await new Promise<void>((resolve) => front.listen(0, '127.0.0.1', resolve));
  const address = front.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    async close() {
      front.closeAllConnections();
      await new Promise((resolve) => front.close(resolve));
    },
  };
}

const test = base.extend<{
  github: ReplayServer;
  /**
   * Where Lo fetches the local copy from, and what lets it come when the test holds it
   * (`heldCopy`); else it comes as soon as Lo asks.
   */
  copy: { remote: string; come: () => void };
  tokenFile: string;
  /** The cassette GitHub answers from. */
  cassette: string;
  /** Whether the remote is written only once the test says, so the local copy comes late. */
  lateRemote: boolean;
  /**
   * Whether the remote is served over HTTP, which holds every request until the test lets the
   * copy come: it's still coming, however fast the machine.
   */
  heldCopy: boolean;
  /** What the overview's ref holds, which the test changes as it goes. */
  ref: Ref;
  /** Where Lo finds GitHub: a server in front of the replay server. */
  githubOrigin: string;
}>({
  cassette: ['app_e2e', { option: true }],
  lateRemote: [false, { option: true }],
  heldCopy: [false, { option: true }],
  github: async ({ cassette }, use) => {
    const server = await serveReplay(cassette);
    await use(server);
    await server.close();
  },
  // oxlint-disable-next-line no-empty-pattern
  ref: async ({}, use) => {
    await use({ holds: { kind: 'cassette' }, delay: 0 });
  },
  githubOrigin: async ({ github, ref }, use) => {
    const front = await frontOf(github, ref);
    await use(front.origin);
    await front.close();
  },
  copy: async ({ lateRemote, heldCopy }, use) => {
    const folder = test.info().outputPath('remote');
    if (!heldCopy) {
      await use({ remote: lateRemote ? `file://${folder}` : writeAppRemote(folder), come() {} });
      return;
    }
    writeAppRemote(folder);
    const server = await GitHttpServer.start(folder, TOKEN);
    const come = server.hold();
    await use({ remote: server.url, come });
    come();
    await server.close();
  },
  // oxlint-disable-next-line no-empty-pattern
  tokenFile: async ({}, use) => {
    const file = test.info().outputPath('token');
    writeFileSync(file, `${TOKEN}\n`);
    await use(file);
  },
  launch: async ({ githubOrigin, copy, tokenFile }, use) => {
    await use({
      args: [appFolder, ...KEYCHAIN],
      env: {
        LO_GITHUB: githubOrigin,
        LO_TEST_TOKEN_FILE: tokenFile,
        LO_GIT_REMOTE: copy.remote,
      },
    });
  },
});

/** Waits for Lo to add the account from the token file, as it does as it starts. */
async function accountAdded(page: Page): Promise<void> {
  await expect
    .poll(async () => JSON.stringify(await page.evaluate(() => window.lo.invoke('accounts.list'))))
    .toContain('rozed-bot');
}

/** Waits for the account from the token file, then opens #80's tab, and returns its id. */
async function open(page: Page): Promise<string> {
  await accountAdded(page);
  const reply = await page.evaluate(
    (number) =>
      window.lo.invoke('tab.open', { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number }),
    APP_PULL.number,
  );
  if (!reply.ok || typeof reply.value !== 'string') throw new Error(JSON.stringify(reply));
  return reply.value;
}

/**
 * Waits for the account from the token file, then opens #80's tab by its link as rozed-bot, as a
 * reader who chose the account does, and returns its id. The tab knows its account from the start,
 * and the window can read an overview kept from an earlier read at once. A tab {@link open} opens
 * works that out itself once it's open, by asking GitHub in the account's queue, behind its polls;
 * until it has, main hands the window none of the kept overview's files, which a busy machine can
 * take longer than the bound over.
 */
async function openAsRecent(page: Page): Promise<string> {
  await accountAdded(page);
  const reply = await page.evaluate(
    (text) =>
      window.lo.invoke('open.open', { text, chose: { login: 'rozed-bot', remember: 'repo' } }),
    `https://github.com/rozed-dev/e2e/pull/${APP_PULL.number}`,
  );
  const opened: unknown = reply.ok ? reply.value : undefined;
  if (
    typeof opened !== 'object' ||
    opened === null ||
    !('kind' in opened) ||
    opened.kind !== 'tab' ||
    !('id' in opened) ||
    typeof opened.id !== 'string'
  ) {
    throw new Error(JSON.stringify(reply));
  }
  return opened.id;
}

/** What main has of a tab's overview, as the window asks it. */
async function current(page: Page, id: string): Promise<unknown> {
  const reply = await page.evaluate((tab) => window.lo.invoke('overview.current', { id: tab }), id);
  return reply.ok ? reply.value : reply;
}

/** Has main read the ref again now, as `Try now` does. */
async function readAgain(page: Page, id: string): Promise<void> {
  await page.evaluate((tab) => window.lo.invoke('overview.retry', { id: tab }), id);
}

/** A middle view of the tab on screen, by its id: drawn, whether or not it's the one shown. */
const middleView = (page: Page, id: 'overview.view' | 'diff.view' | 'timeline.view') =>
  page.locator(`[data-lo-middle-view="${id}"]`);

/** The header's view switch. */
const views = (page: Page) => page.getByRole('tablist', { name: 'View' });

/** The view switch's tab for the overview, with its mark. */
const overviewTab = (page: Page) => views(page).getByRole('tab').filter({ hasText: 'Overview' });

/** The overview's view, in what it shows. */
const overview = (page: Page, kind: string) =>
  middleView(page, 'overview.view').locator(`[data-lo-overview="${kind}"]`);

/** What the clipboard holds. */
const clipboard = (app: ElectronApplication) =>
  app.evaluate(({ clipboard: board }) => board.readText());

/**
 * Watches, every frame from now until the test stops it, where each of the overview's blocks on
 * screen is on the page, and says each time one has moved, or was drawn again, on a frame the
 * reader gave no input: from the first frame the overview is seen, as its figures fill in. A
 * block across the screen's top edge is watched by its bottom: it's above the place being read,
 * where what changes size moves only what's off screen. A frame within half a second of the
 * reader's wheel, keys, pointer or a change in the window's size, as the scroll it asked for runs
 * its course, or with another overview put on screen, takes where each block is then as its place:
 * where it was two frames running, unless the overview is new. Each counts as moved once it's been
 * away from its place for two frames running. A frame reads where blocks are before a change is
 * made up for, which is done before it's painted, so a place it's away from only for that frame
 * isn't taken, and a move it's back from by the next frame doesn't count.
 */
async function watchStill(page: Page): Promise<void> {
  await page.evaluate(() => {
    const moved: string[] = [];
    const watch = (window.loOverviewWatch ?? 0) + 1;
    window.loOverviewWatch = watch;
    window.loOverviewMoved = moved;
    window.loOverviewStill = false;
    let input = Number.NEGATIVE_INFINITY;
    for (const type of ['wheel', 'keydown', 'pointerdown', 'resize']) {
      window.addEventListener(type, () => (input = performance.now()), { capture: true });
    }
    let article: Element | null = null;
    type Edge = 'top' | 'bottom';
    let watched: { block: Element; edge: Edge; y: number; away: number }[] = [];
    /** Where the blocks on screen were the frame before, while places are being taken. */
    let before: { block: Element; y: number }[] = [];
    /** Where `block`'s `edge` is on the page. */
    const edgeOf = (block: Element, edge: Edge) => block.getBoundingClientRect()[edge];
    /**
     * The article's blocks on screen now, where they are: by their top, or by their bottom for one
     * across the screen's top edge, which is above the place being read.
     */
    const onScreen = () => {
      const scroller = article?.closest('.lo-ov');
      if (!article || !scroller) return [];
      const box = scroller.getBoundingClientRect();
      // Its blocks, a section's read through its body, as the article holds them.
      const blocks = [...article.children].flatMap((child) =>
        child.classList.contains('lo-section')
          ? [...(child.querySelector(':scope > * > .lo-section__body')?.children ?? [])]
          : [child],
      );
      return blocks.flatMap((block) => {
        const { top, bottom } = block.getBoundingClientRect();
        if (bottom <= box.top || top >= box.bottom) return [];
        const edge: Edge = top < box.top - 0.5 ? 'bottom' : 'top';
        return [{ block, edge, y: edgeOf(block, edge), away: 0 }];
      });
    };
    const tick = () => {
      // An article laid out but not yet seen, as its code blocks draw, isn't drawn yet.
      const found = document.querySelector('[data-lo-overview="shown"] .lo-ov__article');
      const now = found?.checkVisibility({ visibilityProperty: true }) ? found : null;
      if (now !== article || performance.now() - input < 500) {
        const fresh = now !== article;
        article = now;
        const seen = onScreen();
        const held =
          seen.length === before.length &&
          seen.every(
            (each, at) =>
              each.block === before[at]?.block && Math.abs(each.y - before[at].y) <= 0.5,
          );
        if (fresh || held) watched = seen;
        before = seen;
      } else {
        before = [];
        for (const each of watched) {
          const y = each.block.isConnected ? edgeOf(each.block, each.edge) : undefined;
          const off = y === undefined || Math.abs(y - each.y) > 0.5;
          each.away = off ? each.away + 1 : 0;
          if (each.away === 2) {
            moved.push(`${each.block.textContent?.slice(0, 40)} from ${each.y} to ${y}`);
          }
        }
      }
      if (!window.loOverviewStill && window.loOverviewWatch === watch) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/** Stops watching, and says what moved. */
async function stillMoved(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    window.loOverviewStill = true;
    return window.loOverviewMoved ?? [];
  });
}

/** Wheels the overview's scroll to `part` of the way down, as the reader would. */
async function wheelTo(page: Page, part: number): Promise<void> {
  const scroller = overview(page, 'shown').locator('.lo-ov');
  const box = await scroller.boundingBox();
  await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) * 0.6, (box?.y ?? 0) + 100);
  const goal = await scroller.evaluate(
    (element, at) => Math.round((element.scrollHeight - element.clientHeight) * Math.min(1, at)),
    part,
  );
  await expect
    .poll(
      async () => {
        const at = await scroller.evaluate((element) => element.scrollTop);
        if (at > goal) await page.mouse.wheel(0, Math.max(-400, goal - at));
        else if (at < goal) await page.mouse.wheel(0, Math.min(400, goal - at));
        return Math.abs(at - goal) <= 1;
      },
      { timeout: 10_000, intervals: [100] },
    )
    .toBe(true);
}

// What a tab opens on, by the suite's bound, which Lo knows within; the tests of what comes past the
// bound ask for the real one.
test.describe('as a pull request opens', () => {
  test('opens on its overview when Lo knows in time that it shows, with who wrote it and its mark', async ({
    page,
  }) => {
    const refused: string[] = [];
    page.on('console', (message) => {
      if (/Content Security Policy|Refused to/i.test(message.text())) refused.push(message.text());
    });
    // Read and checked once, so it's kept, and opened again from Recent with nothing left to fetch.
    const first = await open(page);
    await expect(overviewTab(page).getByRole('img')).toBeVisible({ timeout: 20_000 });
    await page.evaluate((tab) => window.lo.invoke('tab.close', { ids: [tab] }), first);
    await expect(views(page)).toHaveCount(0);

    await openAsRecent(page);
    await expect(overview(page, 'shown')).toBeVisible({ timeout: 10_000 });
    // It opened on the overview: the timeline was never drawn.
    await expect(middleView(page, 'timeline.view')).toHaveCount(0);
    await expect(overviewTab(page)).toHaveAttribute('aria-selected', 'true');
    // Written for the first push, which the second force-pushed over.
    await expect(overviewTab(page).getByRole('img')).toHaveAccessibleName('Overview · out of date');
    const byline = page.locator('[data-lo-byline]');
    await expect(byline).toContainText('rozed-bot · ');
    await expect(byline.locator('.lo-ov-byline__said')).toHaveText('written for r1');
    await expect(
      middleView(page, 'overview.view').locator('figure.lo-figure:not(.lo-figure--broken)'),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'How it works' })).toBeVisible();
    expect(refused).toEqual([]);
  });

  test.describe('with Settings saying the diff', () => {
    test.use({ settings: DIFF_FIRST });

    test('opens on the diff, and the overview is one switch away', async ({ page }) => {
      const id = await open(page);
      await expect(middleView(page, 'diff.view')).toBeVisible({ timeout: 10_000 });
      await expect
        .poll(() => current(page, id), { timeout: 20_000 })
        .toMatchObject({ found: 'commit' });
      const mark = overviewTab(page).getByRole('img');
      await expect(mark).toBeVisible();
      await expect(mark).not.toHaveAccessibleName(/ready/);
      await expect(middleView(page, 'overview.view')).toBeHidden();
      await overviewTab(page).click();
      await expect(overview(page, 'shown')).toBeVisible();
      await expect(middleView(page, 'diff.view')).toBeHidden();
    });
  });

  test('opens on the timeline when there’s no overview, which offers the prompt to write one, and copies the prompts, by their buttons and ya, with nothing an overview says', async ({
    app,
    page,
    ref,
  }) => {
    ref.holds = { kind: 'none' };
    await watchHandOver(page);
    const id = await open(page);
    const none = overview(page, 'none');

    await test.step('opens on the timeline, which offers the prompt to write one', async () => {
      await expect(middleView(page, 'timeline.view')).toBeVisible({ timeout: 10_000 });
      // Nothing of the overview was on screen on the way: no frame drew that there's none.
      await expect.poll(() => page.evaluate(() => window.loHandedOver)).toEqual([]);
      await expect(overviewTab(page).getByRole('img')).toHaveAccessibleName('No overview yet');
      await overviewTab(page).click();
      await expect(overview(page, 'none')).toBeVisible();
      await expect(page.getByText('No overview yet', { exact: true })).toBeVisible();
      await expect(overview(page, 'none').locator('pre')).toHaveText(WRITE);
      expect(await current(page, id)).toMatchObject({ found: 'none', watching: true });
    });

    // Writing the clipboard only where it's the test's own: not on a Mac someone works on.
    if (process.platform !== 'darwin') {
      await test.step('copies the prompts, by their buttons and ya, with nothing an overview says', async () => {
        await none.getByRole('button', { name: /^Copy prompt/ }).click();
        // The button says so itself, and no toast says it again.
        await expect(none.getByRole('status').filter({ hasText: 'Copied' })).toHaveCount(1);
        await expect(page.getByRole('status').filter({ hasText: 'Copied prompt' })).toHaveCount(0);
        expect(await clipboard(app)).toBe(WRITE);
        await app.evaluate(({ clipboard: board }) => board.writeText(''));
        await page.keyboard.press('y');
        await page.keyboard.press('a');
        await expect.poll(() => clipboard(app)).toBe(WRITE);

        // One that can't be read: its prompt holds none of what its findings quote.
        ref.holds = {
          kind: 'made',
          overview: overviewOf({
            'artifact.md': textOf('## tl;dr\n\nIt reads.\n\n:::chart Lines\n:::\n'),
          }),
        };
        await readAgain(page, id);
        const invalid = overview(page, 'invalid');
        await invalid.getByRole('button', { name: /^Copy prompt/ }).click({ timeout: 20_000 });
        await expect
          .poll(() => clipboard(app))
          .toMatch(/^Fix the Lo overview for this pull request:/);
        expect(await clipboard(app)).not.toContain('chart');
      });
    }
  });

  test.describe('past the real bound', () => {
    // How long Lo waits to know is what this is about, so it asks for the real bound.
    test.use({ holdLimit: HOLD_LIMIT });

    test('opens on the overview once GitHub says there’s one, however long it takes to read', async ({
      page,
      ref,
    }) => {
      ref.reading = 2500;
      await open(page);
      await expect(overview(page, 'shown')).toBeVisible({ timeout: 20_000 });
      // The timeline was never drawn on the way.
      await expect(middleView(page, 'timeline.view')).toHaveCount(0);
    });

    test('opens on the timeline when GitHub is slow to say there’s an overview, and offers it on its segment', async ({
      page,
      ref,
    }) => {
      ref.delay = 2500;
      await open(page);
      await expect(middleView(page, 'timeline.view')).toBeVisible({ timeout: 10_000 });
      const mark = overviewTab(page).getByRole('img');
      await expect(mark).toHaveAccessibleName('Overview ready · out of date', { timeout: 20_000 });
      await expect(middleView(page, 'timeline.view')).toBeVisible();
    });

    test('offers an overview that comes while the timeline is on screen, on its segment, until it’s seen', async ({
      page,
      ref,
    }) => {
      const { holds } = ref;
      ref.holds = { kind: 'none' };
      const id = await open(page);
      const mark = overviewTab(page).getByRole('img');
      await expect(middleView(page, 'timeline.view')).toBeVisible({ timeout: 10_000 });
      await expect(mark).toHaveAccessibleName('No overview yet');
      ref.holds = holds;
      await readAgain(page, id);
      await expect(mark).toHaveAccessibleName('Overview ready · out of date', { timeout: 20_000 });
      // Offered, and the timeline stays.
      await expect(middleView(page, 'timeline.view')).toBeVisible();
      await expect(middleView(page, 'overview.view')).toBeHidden();
      await overviewTab(page).click();
      await expect(overview(page, 'shown')).toBeVisible();
      // Seen, it's no longer offered.
      await views(page).getByRole('tab', { name: 'Timeline' }).click();
      await expect(middleView(page, 'timeline.view')).toBeVisible();
      await expect(mark).toHaveAccessibleName('Overview · out of date');
    });
  });
});

/** The prompt that writes #80's overview, as its words module makes it. */
const WRITE =
  promptOf({ kind: 'write', pull: { owner: 'rozed-dev', repo: 'e2e', number: APP_PULL.number } }) ??
  'no prompt for #80';

/** The settings file as an object, or nothing while there's no file. */
function saved(): unknown {
  try {
    return JSON.parse(readFileSync(settingsPath(dataFolder()), 'utf8'));
  } catch {
    return undefined;
  }
}

test('goes from the tab, its menus and the palette while Settings turns overviews off, and comes back as they’re turned on, with no restart', async ({
  app,
  page,
}) => {
  if (process.platform !== 'darwin') await keepMenus(app);
  const id = await open(page);
  await expect(overview(page, 'shown')).toBeVisible({ timeout: 20_000 });
  const shows = page.getByRole('switch', { name: 'Show overviews' });
  const openOn = page.getByRole('radiogroup', { name: 'Open pull requests on' });
  const skill = page.locator('[data-settings-row="overview.skillRow"]');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const input = palette.getByRole('combobox', { name: 'Command palette' });
  /** Settings › Pull requests, which turns overviews off or on by its switch. */
  const turn = async () => {
    await page.evaluate(() => window.lo.invoke('tab.open', { kind: 'settings' }));
    await page
      .getByRole('navigation', { name: 'Settings' })
      .getByRole('button', { name: 'Pull requests' })
      .click();
    await shows.click();
  };
  /** Back to #80's tab, by its tab in the strip, with the keys in its middle. */
  const back = async () => {
    await page
      .getByRole('tablist', { name: 'Tabs' })
      .getByRole('tab', { name: new RegExp(`e2e #${APP_PULL.number}\\b`) })
      .click();
    await page.locator('main[data-lo-middle]').focus();
  };
  /** The palette open, with `typed` in it. */
  const typed = async (text: string) => {
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+P' : 'Control+Shift+P');
    await expect(input).toBeFocused();
    await input.fill(text);
  };
  // Anything that names the overview, Code beside's description among them, or offers its prompt.
  const overviews = palette.getByRole('option', { name: /overview|^Copy prompt/i });
  const beside = palette.getByRole('option', { name: /^Code beside/ });

  await test.step('Settings turns them off: the choice of first view has no Overview', async () => {
    await turn();
    await expect.poll(saved).toEqual({ 'overview.on': false });
    await expect(shows).not.toBeChecked();
    await expect(openOn.getByRole('radio')).toHaveText(['Timeline', 'Diff']);
    // Settings still says the overview: neither is chosen, so either can be, and the line says
    // where a tab opens meanwhile.
    await expect(openOn.getByRole('radio', { checked: true })).toHaveCount(0);
    await expect(page.locator('[data-settings-row="tab.open"]')).toContainText(
      'Overviews are off, so pull requests open on the timeline.',
    );
    await expect(skill).toHaveCount(0);
  });

  await test.step('the tab is on the timeline, with no overview in its switch, menus or palette', async () => {
    await back();
    await expect(views(page).getByRole('tab')).toHaveText([/^Diff/, /^Timeline/]);
    await expect(middleView(page, 'timeline.view')).toBeVisible();
    await expect(middleView(page, 'overview.view')).toHaveCount(0);
    await expect.poll(() => barItem(app, page, 'overview.show')).toBeNull();
    expect(await barItem(app, page, 'timeline.show')).toBe(true);
    await typed('Timeline');
    await expect(palette.getByRole('option', { name: /^Timeline/ })).toBeVisible();
    await input.fill('overview');
    await expect(overviews).toHaveCount(0);
    await input.fill('copy prompt');
    await expect(overviews).toHaveCount(0);
    // Code beside goes beside the timeline alone.
    await input.fill('code beside');
    await expect(beside).toContainText(/\btimeline\b/);
    await expect(beside).not.toContainText(/\boverview\b/i);
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
    // Main reads no overview for the tab.
    expect(await current(page, id)).toBeUndefined();
  });

  await test.step('turned on again, it all comes back, and the tab to its overview', async () => {
    await turn();
    await expect(shows).toBeChecked();
    await expect(openOn.getByRole('radio')).toHaveText(['Overview', 'Timeline', 'Diff']);
    await expect(skill).toHaveCount(1);
    await back();
    await expect(views(page).getByRole('tab')).toHaveText([/^Overview/, /^Diff/, /^Timeline/]);
    await expect(overview(page, 'shown')).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => barItem(app, page, 'overview.show')).toBe(true);
    await typed('overview');
    await expect(palette.getByRole('option', { name: /^Overview/ })).toBeVisible();
    await expect(beside).toContainText(/\boverview\b/);
    await page.keyboard.press('Escape');
  });
});

test.describe('with a section’s heading in every repo’s list of those that start collapsed', () => {
  test.use({ settings: JSON.stringify({ 'overview.collapsed': { '*': ['where  to LOOK'] } }) });

  test('folds its sections: the setting’s starts collapsed, the outline, z a, ⏎ and the chevron fold one, z M and z R every one, and a heading’s menu writes the setting Settings lists', async ({
    page,
  }) => {
    await open(page);
    const shown = overview(page, 'shown');
    await expect(shown).toBeVisible({ timeout: 20_000 });
    /** The heading of the section called `name`, with its chevron and menu. */
    const head = (name: string) =>
      shown
        .locator('.lo-section-head')
        .filter({ has: page.getByRole('heading', { name, exact: true }) });
    const heading = (name: string) => shown.getByRole('heading', { name, exact: true });
    const row = (name: string) => shown.locator('.lo-toc__item', { hasText: name });
    const collapsed = shown.locator('.lo-section-head[data-collapsed]');
    const z = async (key: string) => {
      await page.keyboard.press('z');
      await page.keyboard.press(key);
    };

    await test.step('starts with the section the setting names collapsed, its outline row quieter', async () => {
      await expect(head('Where to look')).toHaveAttribute('data-collapsed', '');
      await expect(collapsed).toHaveCount(1);
      await expect(shown.getByText('The README, which this pull request')).toHaveCount(0);
      await expect(row('Where to look')).toHaveAttribute('data-collapsed', '');
      // The tl;dr's heading has no chevron and no menu.
      await expect(head('tl;dr').getByRole('button')).toHaveCount(0);
    });

    await test.step('its outline row expands it, going there', async () => {
      await row('Where to look').click();
      await expect(shown.getByText('The README, which this pull request')).toBeVisible();
      await expect(collapsed).toHaveCount(0);
    });

    await test.step('z a folds the section whose heading has focus, which ⏎ then expands', async () => {
      await heading('How it works').click();
      await z('a');
      await expect(head('How it works')).toHaveAttribute('data-collapsed', '');
      await expect(shown.locator('.lo-walk')).toHaveCount(0);
      // Collapsed, its heading is the block the keys are at, with its ring and chip.
      await expect(head('How it works')).toHaveClass(/\bis-focused\b/);
      await expect(head('How it works').locator('.lo-block__hints')).toContainText('Expand');
      await page.keyboard.press('Enter');
      await expect(collapsed).toHaveCount(0);
      await expect(shown.locator('.lo-walk')).toBeVisible();
    });

    await test.step('its chevron folds it, and a collapsed heading’s words open it', async () => {
      await head('How it was checked').getByRole('button', { name: 'Collapse section' }).click();
      await expect(head('How it was checked')).toHaveAttribute('data-collapsed', '');
      await expect(
        head('How it was checked').getByRole('button', { name: 'Expand section' }),
      ).toBeVisible();
      await heading('How it was checked').click();
      await expect(collapsed).toHaveCount(0);
    });

    await test.step('z M collapses every section but the tl;dr, and z R expands every one', async () => {
      await z('Shift+M');
      await expect(collapsed).toHaveCount(4);
      await expect(head('tl;dr')).not.toHaveAttribute('data-collapsed', '');
      await z('Shift+R');
      await expect(collapsed).toHaveCount(0);
    });

    await test.step('a heading’s menu has the setting’s switches, which write it and fold the section', async () => {
      await heading('Glossary').click({ button: 'right' });
      const menu = page.getByRole('menu');
      const here = menu.getByRole('menuitemcheckbox', { name: /^Collapse in this repo/ });
      await expect(here).toHaveAttribute('aria-checked', 'false');
      await expect(
        menu.getByRole('menuitemcheckbox', { name: /^Collapse in every repo/ }),
      ).toHaveAttribute('aria-checked', 'false');
      await expect(menu.getByRole('menuitem')).toHaveText([
        /^Collapse section/,
        /^Expand all sections/,
        /^Collapse all sections/,
      ]);
      await expect(menu.getByRole('separator')).toHaveCount(1);
      await here.click();
      await expect(head('Glossary')).toHaveAttribute('data-collapsed', '');
      await expect.poll(saved).toEqual({
        'overview.collapsed': {
          '*': ['where  to LOOK'],
          'rozed-dev/e2e': ['where  to LOOK', 'Glossary'],
        },
      });
      // Its menu says so now, and names the fold by what it would do.
      await heading('Glossary').click({ button: 'right' });
      await expect(here).toHaveAttribute('aria-checked', 'true');
      await expect(menu.getByRole('menuitem').first()).toHaveText(/^Expand section/);
      await page.keyboard.press('Escape');
    });

    await test.step('Settings lists them by repo, with whether agents write overviews', async () => {
      await page.evaluate(() => window.lo.invoke('tab.open', { kind: 'settings' }));
      await page
        .getByRole('navigation', { name: 'Settings' })
        .getByRole('button', { name: 'Pull requests' })
        .click();
      await expect(
        page.getByRole('switch', { name: 'Write overviews automatically' }),
      ).toBeChecked();
      const list = page.getByRole('group', { name: 'Collapsed sections' }).last();
      await expect(list.locator('[data-scope]')).toHaveText([
        /^Every repowhere\s+to LOOKRemove$/,
        /^rozed-dev\/e2e · replaces every repo’s listResetwhere\s+to LOOKRemoveGlossaryCollapse in every repoRemove$/,
      ]);
    });
  });
});

test('offers a newer overview pushed while one is read, and loads it only when asked; a block’s menu reads the overview again after a read failed, and loads a newer one', async ({
  page,
  ref,
}) => {
  ref.holds = { kind: 'made', overview: overviewOf({ 'artifact.md': longText('The first one.') }) };
  const id = await open(page);
  await expect(overviewTab(page).getByRole('img')).toHaveAccessibleName('Overview', {
    timeout: 20_000,
  });
  await overviewTab(page).click();
  const shown = overview(page, 'shown');
  await expect(shown).toContainText('The first one.');

  await test.step('offers a newer overview pushed while one is read, and loads it only when asked', async () => {
    // The reader opens the fold and wheels down.
    const fold = shown.locator('details');
    await fold.locator('summary').click();
    await expect(fold).toHaveAttribute('open', '');
    await wheelTo(page, 0.3);
    await shown.locator('.lo-ov__article').evaluate((article) => {
      article.dataset.seen = 'yes';
    });
    await page.waitForTimeout(500);
    await watchStill(page);

    ref.holds = {
      kind: 'made',
      overview: overviewOf({ 'artifact.md': longText('The second one.') }),
    };
    await readAgain(page, id);
    const byline = page.locator('[data-lo-byline]');
    await expect(byline).toContainText('Overview updated', { timeout: 20_000 });
    // The one on screen stays as the reader left it.
    await expect(shown.locator('.lo-ov__article[data-seen="yes"]')).toContainText('The first one.');
    await expect(fold).toHaveAttribute('open', '');
    expect(await stillMoved(page)).toEqual([]);

    // From the overview itself, as Esc leaves it, ⇧Tab reaches the offer, and ⏎ takes it.
    await fold.locator('summary').focus();
    await page.keyboard.press('Escape');
    await expect(shown.locator('.lo-ov')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(byline.getByRole('button', { name: 'Show latest' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(shown).toContainText('The second one.');
    await expect(byline).not.toContainText('Overview updated');
    // Its blocks took the place of those that had focus: the overview itself has it, for ]b.
    await expect(shown.locator('.lo-ov')).toBeFocused();
    await page.keyboard.press(']');
    await page.keyboard.press('b');
    await expect(shown.locator('details > summary')).toBeFocused();
  });

  await test.step('a block’s menu reads the overview again after a read failed, and loads a newer one', async () => {
    const fold = shown.locator('details');
    const menu = page.getByRole('menu', { name: 'Block actions' });
    const item = (name: RegExp) => menu.getByRole('menuitem', { name });

    // Nothing newer and nothing failed: neither is on it.
    await fold.click({ button: 'right' });
    await expect(item(/^Copy prompt/)).toBeVisible();
    await expect(item(/^Show latest overview/)).toHaveCount(0);
    await expect(item(/^Try again/)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    // A read that failed: Try again reads the ref again, which finds a newer one, offered.
    ref.holds = { kind: 'failing' };
    await readAgain(page, id);
    await expect
      .poll(() => current(page, id), { timeout: 20_000 })
      .toMatchObject({ problem: { kind: 'failed' } });
    ref.holds = {
      kind: 'made',
      overview: overviewOf({ 'artifact.md': longText('The third one.') }),
    };
    await fold.click({ button: 'right' });
    await item(/^Try again/).click();
    const byline = page.locator('[data-lo-byline]');
    await expect(byline).toContainText('Overview updated', { timeout: 20_000 });
    await expect(shown).toContainText('The second one.');

    await fold.click({ button: 'right' });
    await expect(item(/^Try again/)).toHaveCount(0);
    await item(/^Show latest overview/).click();
    await expect(shown).toContainText('The third one.');
    await expect(byline).not.toContainText('Overview updated');
    // Its blocks took the place of the block that had focus: the overview itself has it, for ]b.
    await expect(shown.locator('.lo-ov')).toBeFocused();
    await page.keyboard.press(']');
    await page.keyboard.press('b');
    await expect(shown.locator('details > summary')).toBeFocused();
  });
});

/** Paragraphs enough to scroll. */
const FILLER = Array.from(
  { length: 30 },
  (_, index) => `Paragraph ${index + 1} says what one part of the change does, at some length.`,
).join('\n\n');

/**
 * An overview of #80 whose glossary, between two long sections, marks Credit, which the repo's
 * definitions ({@link DEFINED}) hold otherwise, defines Bucket and Lease, which they don't hold,
 * Lease waiting for #80 to merge, and Tenant, which they hold as it does.
 */
const DEFINING = textOf(
  [
    '## tl;dr',
    '',
    'A request takes a [credit](term:credit) from its [bucket](term:bucket), which a [lease](term:lease) holds for the [tenant](term:tenant).',
    '',
    '## How it works',
    '',
    FILLER,
    '',
    '## Glossary',
    '',
    '- **Tenant**: the accounts a quota is counted for.',
    '- **Credit** (changed): what a request spends to go through, one each.',
    '- **Lease**: how long a bucket is held.',
    '- **Bucket**: the credits a tenant has to spend.',
    '',
    '## After',
    '',
    FILLER,
    '',
  ].join('\n'),
);

/**
 * The repo's definitions as `terms.json` holds them: Credit, as it was, and Tenant; and Lease,
 * which waits for #80 to merge.
 */
const DEFINED = JSON.stringify({
  format: 1,
  terms: {
    credit: {
      term: 'Credit',
      definition: 'what a request spends.',
      written: 'agent',
      by: { login: 'octocat' },
      from: '#64',
      at: '2026-11-20T09:00:00Z',
    },
    tenant: {
      term: 'Tenant',
      definition: 'the accounts a quota is counted for.',
      written: 'human',
      by: { login: 'mona' },
      from: 'lo',
      at: '2026-11-20T09:00:00Z',
    },
  },
  waiting: {
    '#80': {
      lease: {
        term: 'Lease',
        definition: 'how long a tenant holds a bucket.',
        written: 'human',
        by: { login: 'elle-kzn' },
        at: '2026-11-21T09:00:00Z',
      },
    },
  },
});

test('says what the overview suggests and what waits for its pull request at the top, those terms first, a suggestion over the repo’s; underlines the repo’s terms in its text; and says why they can’t be used when they can’t', async ({
  page,
  ref,
}) => {
  const mentioning = DEFINING.replace(
    '\n## Glossary',
    'A credit comes back as its lease ends, and no credit is lost.\n\n## Glossary',
  );
  ref.holds = { kind: 'made', overview: overviewOf({ 'artifact.md': mentioning }) };
  ref.terms = overviewOf({ 'terms.json': DEFINED });
  const id = await open(page);
  await expect(overviewTab(page).getByRole('img')).toBeVisible({ timeout: 20_000 });
  await overviewTab(page).click();
  const shown = overview(page, 'shown');
  const glossary = shown.locator('[data-lo-glossary]');
  const rows = glossary.locator('[data-lo-term-row]');
  const row = (name: string) =>
    rows.filter({ has: page.locator('.lo-term-row__term', { hasText: name }) });
  const line = shown.getByRole('note').filter({ hasText: 'definition' });

  await test.step('says what it suggests and what waits, and lists those terms first', async () => {
    await expect(line).toContainText('Suggests 1 definition · 1 term joins at merge', {
      timeout: 20_000,
    });
    await expect(rows.locator('.lo-term-row__term')).toHaveText([
      'Credit',
      'Lease',
      'Bucket',
      'Tenant',
    ]);
    await expect(glossary.locator('[data-lo-marked]')).toHaveCount(2);
    await expect(row('Credit').locator('.lo-term-row__head')).toContainText('Suggestion');
    await expect(row('Credit').locator('[data-lo-stored]')).toHaveText(
      'In the glossary what a request spends.',
    );
    await expect(row('Lease').locator('.lo-term-row__head')).toContainText('Joins at merge');
    await expect(row('Lease')).toContainText('how long a tenant holds a bucket.');
    for (const name of ['Bucket', 'Tenant']) {
      await expect(row(name).locator('.lo-term-row__head')).toHaveText(name);
    }

    // Go to glossary brings its heading to the top and lands on its first term.
    await line.getByRole('button', { name: 'Go to glossary' }).click();
    await expect(row('Credit').locator('.lo-term-row__term')).toBeFocused();
    const heading = shown.getByRole('heading', { name: 'Glossary', exact: true });
    const view = await middleView(page, 'overview.view').boundingBox();
    await expect
      .poll(async () => ((await heading.boundingBox())?.y ?? 0) - (view?.y ?? 0))
      .toBeLessThan(120);
    await expect
      .poll(async () => ((await heading.boundingBox())?.y ?? -1) - (view?.y ?? 0))
      .toBeGreaterThanOrEqual(0);

    // Collapsed by hand, the Glossary expands as Go to glossary goes there.
    await shown
      .locator('.lo-section-head')
      .filter({ has: page.getByRole('heading', { name: 'Glossary', exact: true }) })
      .getByRole('button', { name: 'Collapse section' })
      .click();
    await expect(rows).toHaveCount(0);
    await line.getByRole('button', { name: 'Go to glossary' }).click();
    await expect(row('Credit').locator('.lo-term-row__term')).toBeFocused();
  });

  await test.step('what waits says when it joins the glossary, and who added it, in its row', async () => {
    await row('Lease').locator('.lo-term-row__term').click();
    const definition = row('Lease').locator('.lo-term-row__definition');
    await expect(definition).toContainText('Joins the glossary when #80 merges');
    await expect(definition).toContainText('elle-kzn · ');
    await expect(definition).not.toContainText('human-written');
    await row('Bucket').locator('.lo-term-row__term').click();
    await expect(row('Bucket').locator('.lo-term-row__definition')).toContainText(
      'Defined in this overview',
    );
  });

  await test.step('underlines the repo’s terms and what waits in its text, the first in a section, as it does the writer’s', async () => {
    const found = shown.locator('p', { hasText: 'A credit comes back' }).locator('.lo-term');
    await expect(found).toHaveText(['credit', 'lease']);
    // Tab steps through them, and ⏎ on one goes to its row.
    await found.first().focus();
    await page.keyboard.press('Tab');
    await expect(found.last()).toBeFocused();
    await expect(page.locator('.lo-hovercard[data-open]')).toContainText(
      'how long a tenant holds a bucket.',
    );
    await page.keyboard.press('Enter');
    await expect(row('Lease').locator('.lo-term-row__term')).toBeFocused();
  });

  await test.step('shows who wrote the repo’s definition in a term’s card', async () => {
    await shown.locator('.lo-term', { hasText: 'tenant' }).first().hover();
    const card = page.locator('.lo-hovercard');
    await expect(card).toContainText('the accounts a quota is counted for.');
    await expect(card).toContainText('mona · human-written ·');
    await page.mouse.move(0, 0);
    await expect(card).toHaveCount(0);
  });

  await test.step('says why they can’t be used, and shows the overview’s own', async () => {
    ref.terms = overviewOf({ 'terms.json': { size: 3 * 1024 * 1024 } });
    await page.evaluate((tab) => window.lo.invoke('overview.retryStore', { id: tab }), id);
    const note = glossary.locator('.lo-glossary__note');
    await expect(note).toContainText('Can’t read the repo’s glossary', { timeout: 20_000 });
    await expect(note).toContainText(`It’s larger than 2 MB. ${OWN_DEFINITIONS} ${WAITING_HIDDEN}`);
    await expect(note.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await expect(line).toHaveCount(0);
    await expect(glossary.locator('[data-lo-marked]')).toHaveCount(0);
    await expect(row('Credit')).toContainText('what a request spends to go through, one each.');
    await expect(row('Lease')).toContainText('how long a bucket is held.');
    // Read again, they show.
    ref.terms = overviewOf({ 'terms.json': DEFINED });
    await page.evaluate((tab) => window.lo.invoke('overview.retryStore', { id: tab }), id);
    await expect(row('Lease')).toContainText('how long a tenant holds a bucket.', {
      timeout: 20_000,
    });
    await expect(note).toHaveCount(0);
    await expect(row('Tenant')).toContainText('the accounts a quota is counted for.');
  });
});

test('ignores a term from its menu, in this repo or every repo: plain text at once, a toast whose Undo shows it again, and its row in the Ignored group, which Settings lists', async ({
  page,
  ref,
}) => {
  ref.holds = { kind: 'made', overview: overviewOf({ 'artifact.md': DEFINING }) };
  ref.terms = overviewOf({ 'terms.json': DEFINED });
  await open(page);
  await expect(overviewTab(page).getByRole('img')).toBeVisible({ timeout: 20_000 });
  await overviewTab(page).click();
  const shown = overview(page, 'shown');
  const line = shown.getByRole('note').filter({ hasText: 'definition' });
  await expect(line).toContainText('1 term joins at merge', { timeout: 20_000 });
  const glossary = shown.locator('[data-lo-glossary]');
  const listed = glossary.locator('[data-lo-term-row]:not([data-lo-ignored] *)');
  const fold = glossary.locator('[data-lo-ignored-fold]');
  const group = glossary.locator('[data-lo-ignored] [data-lo-term-row]');
  const menu = page.getByRole('menu');
  const here = menu.getByRole('menuitemcheckbox', { name: /^Ignore in this repo/ });
  const every = menu.getByRole('menuitemcheckbox', { name: /^Ignore in every repo/ });
  const credit = shown.locator('.lo-ov__article p .lo-term', { hasText: 'credit' });
  /** The row of the term `name` in `rows`. */
  const rowIn = (rows: Locator, name: string) =>
    rows.filter({ has: page.locator('.lo-term-row__term', { hasText: name }) });
  const palette = page.getByRole('dialog', { name: 'Command palette' });

  await test.step('a term’s menu has the two switches, off', async () => {
    await credit.click({ button: 'right' });
    await expect(menu.getByRole('menuitemcheckbox')).toHaveText([
      /^Ignore in this repo/,
      /^Ignore in every repo/,
    ]);
    await expect(here).toHaveAttribute('aria-checked', 'false');
    await expect(every).toHaveAttribute('aria-checked', 'false');
  });

  await test.step('Ignore in this repo makes it plain text, says so with Undo, and moves its row to the Ignored group', async () => {
    await here.click();
    await expect(credit).toHaveClass(/\bis-plain\b/);
    await expect(credit).not.toHaveAttribute('role', 'link');
    // Chosen by the pointer, from a right-click, focus goes to the overview, as a click in it does:
    // no block's ring.
    await expect(shown.locator('.lo-ov')).toBeFocused();
    await expect(shown.locator('.lo-block.is-focused')).toHaveCount(0);
    await expect.poll(saved).toEqual({ 'overview.ignored': { 'rozed-dev/e2e': ['Credit'] } });
    const toast = page.getByRole('status').filter({ hasText: 'Ignored Credit in rozed-dev/e2e' });
    await expect(toast.getByRole('button', { name: 'Undo' })).toBeVisible();
    await expect(credit).not.toHaveAttribute('tabindex');

    await expect(listed.locator('.lo-term-row__term')).toHaveText(['Lease', 'Bucket', 'Tenant']);
    await expect(fold).toHaveText('Ignored1');
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await fold.click();
    await expect(group.locator('.lo-term-row__term')).toHaveText(['Credit']);
    // It keeps its tag, and still counts.
    await expect(group).toContainText('Suggestion');
    await expect(line).toContainText('Suggests 1 definition · 1 term joins at merge');

    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect(credit).toHaveAttribute('role', 'link');
    await expect.poll(saved).toEqual({ 'overview.ignored': {} });
    await expect(fold).toHaveCount(0);

    // Chosen by key, its block takes focus, with its ring.
    await credit.focus();
    await page.keyboard.press('Shift+F10');
    await expect(here).toBeVisible();
    // The last two of its rows.
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowUp');
    await expect(here).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(credit).toHaveClass(/\bis-plain\b/);
    const block = shown
      .locator('[data-lo-block]')
      .filter({ has: page.locator('.lo-term', { hasText: 'credit' }) });
    await expect(block).toBeFocused();
    await expect(block).toHaveClass(/\bis-focused\b/);
    await page
      .getByRole('status')
      .filter({ hasText: 'Ignored Credit' })
      .getByRole('button', { name: 'Undo' })
      .click();
    await expect(credit).toHaveAttribute('role', 'link');
    await expect.poll(saved).toEqual({ 'overview.ignored': {} });
  });

  await test.step('from ⇧F10 and the palette, on the term with focus, which goes on to the next row; Stop ignoring shows it again', async () => {
    await line.getByRole('button', { name: 'Go to glossary' }).click();
    await expect(rowIn(listed, 'Credit').locator('.lo-term-row__term')).toBeFocused();
    // ⇧F10 opens its menu too.
    await page.keyboard.press('Shift+F10');
    await expect(here).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');
    await expect(rowIn(listed, 'Credit').locator('.lo-term-row__term')).toBeFocused();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+P' : 'Control+Shift+P');
    await palette.getByRole('combobox', { name: 'Command palette' }).fill('Ignore in this repo');
    await expect(palette.getByRole('option').first()).toHaveText(/^Ignore in this repo/);
    await page.keyboard.press('Enter');
    await expect.poll(saved).toEqual({ 'overview.ignored': { 'rozed-dev/e2e': ['Credit'] } });
    await expect(rowIn(listed, 'Lease').locator('.lo-term-row__term')).toBeFocused();
    await fold.click();
    // Pressed with focus on its row's term, focus follows the term back to the list.
    await rowIn(group, 'Credit').locator('.lo-term-row__term').focus();
    await rowIn(group, 'Credit').hover();
    await rowIn(group, 'Credit').getByRole('button', { name: 'Stop ignoring' }).click();
    await expect.poll(saved).toEqual({ 'overview.ignored': { '*': [] } });
    await expect(fold).toHaveCount(0);
    await expect(rowIn(listed, 'Credit').locator('.lo-term-row__term')).toBeFocused();
  });

  await test.step('Ignore in every repo, from a row’s menu, ticks both switches', async () => {
    await rowIn(listed, 'Lease').click({ button: 'right' });
    await every.click();
    await expect.poll(saved).toEqual({ 'overview.ignored': { '*': ['Lease'] } });
    await expect(
      page.getByRole('status').filter({ hasText: 'Ignored Lease in every repo' }),
    ).toBeVisible();
    await expect(shown.locator('.lo-ov__article p .lo-term', { hasText: 'lease' })).toHaveClass(
      /\bis-plain\b/,
    );
    await fold.click();
    await rowIn(group, 'Lease').click({ button: 'right' });
    await expect(here).toHaveAttribute('aria-checked', 'true');
    await expect(every).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
  });

  await test.step('Settings lists it under every repo', async () => {
    await page.evaluate(() => window.lo.invoke('tab.open', { kind: 'settings' }));
    await page
      .getByRole('navigation', { name: 'Settings' })
      .getByRole('button', { name: 'Pull requests' })
      .click();
    const list = page.getByRole('group', { name: 'Ignored terms' }).last();
    await expect(list.locator('[data-scope]')).toHaveText([/^Every repoLeaseStop ignoring$/]);
  });
});

/**
 * The repo's definitions with Credit as it was, and Tenant with another name, a suggestion waiting
 * on it and seven earlier definitions.
 */
const HISTORY = JSON.stringify({
  format: 1,
  terms: {
    credit: JSON.parse(DEFINED).terms.credit,
    tenant: {
      term: 'Tenant',
      definition: 'the accounts a quota is counted for.',
      aliases: ['tenants'],
      written: 'human',
      by: { login: 'mona' },
      from: 'lo',
      at: '2026-11-20T09:00:00Z',
      suggestions: [
        {
          definition: 'who a quota is counted for.',
          by: { login: 'octocat' },
          from: '#70',
          at: '2026-11-22T09:00:00Z',
        },
      ],
      changes: Array.from({ length: 7 }, (_, at) => ({
        definition: `the accounts, as change ${7 - at} wrote them.`,
        written: 'agent',
        by: { login: 'octocat' },
        from: `#${60 - at}`,
        at: `2026-11-1${8 - at}T09:00:00Z`,
      })),
    },
  },
});

test('expands a term’s row by its chevron, its term and ⏎, and goes to it from the text’s menu and the card, with who it’s by, its other names, its suggestion and its earlier definitions', async ({
  page,
  ref,
}) => {
  ref.holds = { kind: 'made', overview: overviewOf({ 'artifact.md': DEFINING }) };
  ref.terms = overviewOf({ 'terms.json': HISTORY });
  await open(page);
  await expect(overviewTab(page).getByRole('img')).toBeVisible({ timeout: 20_000 });
  await overviewTab(page).click();
  const shown = overview(page, 'shown');
  await expect(shown.locator('.lo-glossary__foot')).toContainText('terms in rozed-dev/e2e', {
    timeout: 20_000,
  });
  const rows = shown.locator('[data-lo-glossary] [data-lo-term-row]');
  const row = (name: string) =>
    rows.filter({ has: page.locator('.lo-term-row__term', { hasText: name }) });
  const tenant = row('Tenant');
  const term = tenant.locator('.lo-term-row__term');
  const chevron = tenant.locator('.lo-term-row__end button[aria-expanded]');
  const parts = tenant.locator('.lo-term-row__definition [role="group"]');
  const menu = page.getByRole('menu');
  const tldr = shown.locator('[data-lo-block]', { hasText: 'A request takes a' });
  /** Gives the tl;dr's paragraph focus, by a click on its first word, not on a term in it. */
  const intoTldr = async () => {
    await tldr.click({ position: { x: 2, y: 6 } });
    await expect(tldr).toBeFocused();
  };

  await test.step('its chevron expands it, with all the glossary holds of it', async () => {
    await tenant.hover();
    await chevron.click();
    await expect(term).toHaveAttribute('aria-expanded', 'true');
    const definition = tenant.locator('.lo-term-row__definition');
    await expect(definition).toContainText('mona · human-written ·');
    await expect(definition).toContainText('Also written as tenants');
    await expect(parts.first()).toContainText('Suggestionswho a quota is counted for.');
    await expect(parts.first()).toContainText('octocat · agent-written · #70 ·');
    const history = parts.last();
    await expect(history).toContainText('Historythe accounts, as change 7 wrote them.');
    await expect(history).toContainText('as change 3 wrote them.');
    await expect(history).not.toContainText('as change 2 wrote them.');
    // `⏎` on a control in the row presses it, as in any block, and leaves the row expanded.
    await history.getByRole('button', { name: 'Show 2 more' }).focus();
    await page.keyboard.press('Enter');
    await expect(history).toContainText('as change 1 wrote them.');
    await expect(history).not.toContainText('Earlier changes aren’t listed.');
    await expect(term).toHaveAttribute('aria-expanded', 'true');
    // The menu key there opens the row's menu, as a right-click does.
    await page.keyboard.press('Shift+F10');
    await expect(menu.getByRole('menuitem', { name: /^Collapse term/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /^Show history/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
  });

  await test.step('a click on its term and ⏎ on it collapse and expand it, and its menu names which', async () => {
    await term.click();
    await expect(term).toHaveAttribute('aria-expanded', 'false');
    await expect(parts).toHaveCount(0);
    await expect(term).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(term).toHaveAttribute('aria-expanded', 'true');
    await term.click({ button: 'right' });
    await expect(menu.getByRole('menuitem', { name: /^Collapse term/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /^Show history/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Enter');
    await expect(term).toHaveAttribute('aria-expanded', 'false');
  });

  await test.step('a term of the overview’s own says so expanded, and its menu adds it to the glossary, with nothing else of it', async () => {
    const bucket = row('Bucket');
    await bucket.locator('.lo-term-row__term').click();
    await expect(bucket.locator('.lo-term-row__definition')).toContainText(
      'Defined in this overview',
    );
    await expect(bucket.locator('[role="group"]')).toHaveCount(0);
    await bucket.locator('.lo-term-row__term').click();
    await tldr.locator('.lo-term', { hasText: 'bucket' }).click({ button: 'right' });
    await expect(menu.getByRole('menuitem')).toHaveText([/^Add to glossary…/]);
    await page.keyboard.press('Escape');
  });

  await test.step('Show history from a term’s menu in the text goes to its row, expanded, and ⌃o comes back', async () => {
    await intoTldr();
    await tldr.locator('.lo-term', { hasText: 'tenant' }).click({ button: 'right' });
    await expect(menu.getByRole('menuitem', { name: /^Expand term/ })).toHaveCount(0);
    await menu.getByRole('menuitem', { name: /^Show history/ }).click();
    await expect(term).toBeFocused();
    await expect(term).toHaveAttribute('aria-expanded', 'true');
    await expect(parts).toHaveCount(2);
    await page.keyboard.press('Control+o');
    await expect(tldr).toBeFocused();
  });

  await test.step('the card’s History and its suggestion’s link go there too; a term not in the glossary has only what adds it', async () => {
    await term.click();
    await expect(term).toHaveAttribute('aria-expanded', 'false');
    await intoTldr();
    // The card takes no focus and a screen reader never hears it: its buttons are found by text.
    const card = page.locator('.lo-hovercard');
    const button = (name: string) => card.locator('button', { hasText: new RegExp(`^${name}$`) });
    await tldr.locator('.lo-term', { hasText: 'bucket' }).hover();
    await expect(card).toContainText('the credits a tenant has to spend.');
    await expect(card).toContainText('Defined in this overview');
    await expect(card.locator('.lo-hovercard__foot')).toHaveText('Add to glossary…');
    await page.mouse.move(0, 0);
    await expect(card).toHaveCount(0);
    await tldr.locator('.lo-term', { hasText: 'tenant' }).hover();
    await expect(button('1 suggestion')).toBeVisible();
    await button('History').click();
    await expect(card).toHaveCount(0);
    await expect(term).toBeFocused();
    await expect(term).toHaveAttribute('aria-expanded', 'true');
    await term.click();
    await tldr.locator('.lo-term', { hasText: 'tenant' }).hover();
    await button('1 suggestion').click();
    await expect(term).toBeFocused();
    await expect(term).toHaveAttribute('aria-expanded', 'true');
  });
});

/** What a term of the repo's definitions says, in the `terms.json` the ref holds now. */
function storedOf(ref: Ref, key: string): unknown {
  const [bytes] = ref.terms?.blobs.values() ?? [];
  if (!bytes) return undefined;
  const store = zod
    .object({ terms: zod.record(zod.string(), zod.unknown()) })
    .parse(JSON.parse(new TextDecoder().decode(bytes)));
  return store.terms[key];
}

test('edits a term of the repo’s definitions from its menu, its card and i, keeping a draft; an edit of it made meanwhile comes back over the field, theirs as it reads, and Save mine writes over it', async ({
  page,
  ref,
}) => {
  ref.holds = { kind: 'made', overview: overviewOf({ 'artifact.md': DEFINING }) };
  ref.terms = overviewOf({ 'terms.json': DEFINED });
  await open(page);
  await expect(overviewTab(page).getByRole('img')).toBeVisible({ timeout: 20_000 });
  await overviewTab(page).click();
  const shown = overview(page, 'shown');
  const line = shown.getByRole('note').filter({ hasText: 'definition' });
  await expect(line).toContainText('1 term joins at merge', { timeout: 20_000 });
  const tenant = shown.locator('.lo-ov__article p .lo-term', { hasText: 'tenant' });
  const row = shown
    .locator('[data-lo-glossary] [data-lo-term-row]')
    .filter({ has: page.locator('.lo-term-row__term', { hasText: 'Tenant' }) });
  const dialog = page.getByRole('dialog', { name: 'Edit term' });
  const field = dialog.getByRole('textbox', { name: 'Definition' });
  // Busy, it's named for what it does meanwhile.
  const save = dialog.getByRole('button', { name: /^(Save|Saving…)/ });
  const card = page.locator('.lo-hovercard');
  const ours = 'the accounts whose requests a quota counts.';
  const theirs = 'the accounts one quota covers.';

  await test.step('opens from the term’s menu on the repo’s definition, Save dimmed until it changes; Esc keeps a draft', async () => {
    await tenant.click({ button: 'right' });
    await page
      .getByRole('menu')
      .getByRole('menuitem', { name: /^Edit term…/ })
      .click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Tenant' })).toBeVisible();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('the accounts a quota is counted for.');
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    await expect(save).toHaveAttribute('aria-description', 'Nothing changed');
    await field.fill(ours);
    // Typed in the middle, each key goes where the caret is, as the dialog draws again.
    await field.evaluate((element) => {
      if (element instanceof HTMLTextAreaElement) element.setSelectionRange(4, 4);
    });
    await page.keyboard.type('very ');
    await expect(field).toHaveValue(`the very ${ours.slice(4)}`);
    await field.fill(ours);
    await expect(save).not.toHaveAttribute('aria-disabled');
    await expect(dialog.getByRole('region', { name: 'Preview' })).toContainText(ours);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    // Focus goes back to the term, which shows its card.
    await expect(tenant).toBeFocused();
  });

  await test.step('opens again from its card’s Edit… with the draft, and by i on its row', async () => {
    // The card is hidden from a screen reader, which has the menu.
    await tenant.hover();
    await card.locator('button', { hasText: 'Edit…' }).click();
    await expect(field).toHaveValue(ours);
    await expect(dialog).toContainText(/Draft from /);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await line.getByRole('button', { name: 'Go to glossary' }).click();
    await row.locator('.lo-term-row__term').focus();
    await page.keyboard.press('i');
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(ours);
  });

  await test.step('an edit of it made meanwhile comes back over the field, with Save mine, and nothing written', async () => {
    ref.terms = overviewOf(
      { 'terms.json': DEFINED.replace('the accounts a quota is counted for.', theirs) },
      { name: 'mona', login: 'mona' },
    );
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter');
    const conflict = dialog.getByRole('status').filter({ hasText: 'Changed by mona' });
    await expect(conflict).toContainText(theirs, { timeout: 20_000 });
    await expect(field).toHaveValue(ours);
    await expect(save).toHaveText(/^Save mine/);
    expect(ref.moves).toBeUndefined();
  });

  await test.step('Save mine says Saving… while it’s written, with nothing leaving, then closes, and the row reads it', async () => {
    const answer = Promise.withResolvers<void>();
    ref.moving = answer.promise;
    const before = ref.terms?.sha;
    await save.click();
    await expect(save).toHaveAttribute('aria-busy', 'true');
    await expect(save).toContainText('Saving…');
    await expect(field).toHaveAttribute('readonly');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    answer.resolve();
    await expect(dialog).toHaveCount(0);
    expect(ref.moves?.map(({ from, message }) => ({ from, message }))).toEqual([
      { from: before, message: 'Edit "Tenant"' },
    ]);
    expect(storedOf(ref, 'tenant')).toMatchObject({
      term: 'Tenant',
      definition: ours,
      written: 'human',
      by: { login: 'rozed-bot' },
      from: 'lo',
    });
    expect(storedOf(ref, 'credit')).toMatchObject({ definition: 'what a request spends.' });
    await expect(row).toContainText(ours);
  });
});

/** {@link DEFINING}, whose text has a name nothing defines, as a sentence starts and in one. */
const NAMING = DEFINING.replace(
  '\n## Glossary',
  '*Token bucket* is another name for it: a token bucket never overflows.\n\n## Glossary',
);

test('adds terms to a repo with no glossary: the text selected, by D and its menu, to join as the pull request merges, which its row edits and deletes; one only the overview defines, now; and by I in the glossary’s tab', async ({
  page,
  ref,
}) => {
  ref.holds = { kind: 'made', overview: overviewOf({ 'artifact.md': NAMING }) };
  await open(page);
  await expect(overviewTab(page).getByRole('img')).toBeVisible({ timeout: 20_000 });
  await overviewTab(page).click();
  const shown = overview(page, 'shown');
  const rows = shown.locator('[data-lo-glossary] [data-lo-term-row]');
  const row = (name: string) =>
    rows.filter({ has: page.locator('.lo-term-row__term', { hasText: new RegExp(`^${name}$`) }) });
  const add = page.getByRole('dialog', { name: 'Add to glossary' });
  const save = add.getByRole('button', { name: /^Add/ });
  const words = shown.locator('.lo-ov__article em', { hasText: 'Token bucket' });
  const saveKey = process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter';
  const sent = () => ref.moves?.map(({ message }) => message);

  await test.step('D on the text selected opens on it, as the overview writes it elsewhere, and adds it to wait for #80', async () => {
    await expect(words).toBeVisible();
    await words.click();
    await page.keyboard.press('Shift+D');
    await expect(page.getByRole('status').filter({ hasText: 'Select the text' })).toBeVisible();
    await words.selectText();
    await page.keyboard.press('Shift+D');
    await expect(add).toBeVisible();
    await expect(add.getByRole('textbox', { name: 'Term' })).toHaveValue('token bucket');
    const field = add.getByRole('textbox', { name: 'Definition' });
    await expect(field).toBeFocused();
    await expect(add.getByRole('radio', { name: 'When #80 merges' })).toBeChecked();
    await page.keyboard.press(saveKey);
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await field.fill('what holds the credits a tenant may spend.');
    await sendAgain(page);
    await expect(add).toHaveCount(0, { timeout: 20_000 });
    expect(sent()).toEqual(['Add "token bucket", which waits for #80']);
    // The first definitions made their ref.
    expect(ref.moves?.[0]?.from).toBeUndefined();
    await expect(row('token bucket')).toContainText('Joins at merge');
    await expect(shown.getByRole('note').filter({ hasText: '1 term joins' })).toBeVisible();
    await expect(shown.locator('.lo-ov__article em .lo-term')).toBeVisible();
  });

  await test.step('its selection’s menu offers Define… first, which edits it by now', async () => {
    const box = await words.boundingBox();
    const [x, y] = [(box?.x ?? 0) + 4, (box?.y ?? 0) + (box?.height ?? 0) / 2];
    const line = words.locator('xpath=..');
    await line.selectText();
    await page.mouse.click(x + (box?.width ?? 0) + 40, y, { button: 'right' });
    const items = page.getByRole('menu', { name: 'Selection actions' }).getByRole('menuitem');
    await expect(items.first()).toHaveText(/^Define…/);
    await page.keyboard.press('Escape');
    await words.selectText();
    await page.keyboard.press('Shift+D');
    await expect(page.getByRole('dialog', { name: 'Edit term' })).toBeVisible();
    await page.keyboard.press('Escape');
  });

  await test.step('i on a term only the overview defines adds it, now, as chosen', async () => {
    await row('Bucket').locator('.lo-term-row__term').focus();
    await page.keyboard.press('i');
    await expect(add.getByRole('textbox', { name: 'Term' })).toHaveValue('Bucket');
    await expect(add.getByRole('textbox', { name: 'Definition' })).toHaveValue(
      'the credits a tenant has to spend.',
    );
    await add.getByRole('radio', { name: 'Now' }).click();
    await expect(add).toContainText('Everyone reading rozed-dev/e2e sees it at once.');
    await save.click();
    await expect(add).toHaveCount(0, { timeout: 20_000 });
    expect(sent()?.at(-1)).toBe('Add "Bucket"');
    expect(storedOf(ref, 'bucket')).toMatchObject({ written: 'human', from: 'lo' });
  });

  await test.step('d d on the row of one that waits deletes it, once confirmed', async () => {
    await row('token bucket').locator('.lo-term-row__term').focus();
    await page.keyboard.press('d');
    await page.keyboard.press('d');
    const dialog = page.getByRole('dialog', { name: 'Delete token bucket?' });
    await expect(dialog).toContainText('It won’t join the glossary when #80 merges.');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(dialog).toHaveCount(0, { timeout: 20_000 });
    await expect(row('token bucket')).toHaveCount(0);
    await expect(row('Bucket').locator('.lo-term-row__term')).toBeFocused();
    expect(sent()?.at(-1)).toBe('Delete "token bucket", which waited for #80');
  });

  await test.step('I in the glossary’s tab adds one there, which joins now, and its row is the keyboard’s', async () => {
    await shown.locator('.lo-glossary__foot').getByRole('button', { name: 'Glossary' }).click();
    const list = page.getByRole('listbox', { name: 'Terms' });
    await expect(list).toBeFocused({ timeout: 20_000 });
    await page.keyboard.press('Shift+I');
    const term = add.getByRole('textbox', { name: 'Term' });
    await expect(term).toBeFocused();
    await expect(add.getByRole('radio')).toHaveCount(0);
    await term.fill('bucket');
    await expect(add).toContainText('“bucket” is already in the glossary.');
    await expect(save).toHaveAttribute('aria-description', 'Already in the glossary');
    await term.fill('quota');
    await add.getByRole('textbox', { name: 'Definition' }).fill('how much a tenant may spend.');
    await page.keyboard.press(saveKey);
    await expect(add).toHaveCount(0, { timeout: 20_000 });
    await expect(list.getByRole('option', { selected: true })).toContainText('quota');
    await expect(list).toBeFocused();
    expect(sent()?.at(-1)).toBe('Add "quota"');
  });
});

/**
 * {@link HISTORY}, Tenant with a second suggestion, the newer, from #72; and Quota with a
 * suggestion, which no overview here uses.
 */
const OFFERED = JSON.stringify({
  format: 1,
  terms: {
    ...JSON.parse(HISTORY).terms,
    tenant: {
      ...JSON.parse(HISTORY).terms.tenant,
      suggestions: [
        {
          definition: 'the accounts that share a quota.',
          by: { login: 'mona' },
          from: '#72',
          at: '2026-11-23T09:00:00Z',
        },
        ...JSON.parse(HISTORY).terms.tenant.suggestions,
      ],
    },
    quota: {
      term: 'Quota',
      definition: 'how many credits a tenant may spend in a minute.',
      written: 'agent',
      by: { login: 'octocat' },
      from: '#66',
      at: '2026-11-19T09:00:00Z',
      suggestions: [
        {
          definition: 'how many credits a tenant may spend in an hour.',
          by: { login: 'octocat' },
          from: '#73',
          at: '2026-11-24T09:00:00Z',
        },
      ],
    },
  },
});

test('accepts or dismisses a suggestion in its term’s row, by its own button and by a, and in the glossary’s tab by x, its row at work while it’s written', async ({
  page,
  ref,
}) => {
  ref.holds = { kind: 'made', overview: overviewOf({ 'artifact.md': DEFINING }) };
  ref.terms = overviewOf({ 'terms.json': OFFERED });
  await open(page);
  await expect(overviewTab(page).getByRole('img')).toBeVisible({ timeout: 20_000 });
  await overviewTab(page).click();
  const shown = overview(page, 'shown');
  await expect(shown.locator('.lo-glossary__foot')).toContainText('terms in rozed-dev/e2e', {
    timeout: 20_000,
  });
  const rows = shown.locator('[data-lo-glossary] [data-lo-term-row]');
  const row = (name: string) =>
    rows.filter({ has: page.locator('.lo-term-row__term', { hasText: name }) });
  const messages = () => ref.moves?.map(({ message }) => message) ?? [];

  await test.step('Accept over a definition edited elsewhere says so under the definition, brought into view though only the row’s end was on screen, and Cancel leaves theirs', async () => {
    const tenant = row('Tenant').locator('.lo-term-row__term');
    await tenant.focus();
    await page.keyboard.press('Enter');
    const accept = row('Tenant').getByRole('button', { name: /^Accept/ });
    await expect(accept).toHaveCount(2);
    const edited = JSON.parse(OFFERED);
    edited.terms.tenant.definition = 'the accounts one quota covers.';
    edited.terms.tenant.by = { login: 'elle-kzn' };
    ref.terms = overviewOf({ 'terms.json': JSON.stringify(edited) });
    // The row's definition above the top of the screen, and its last suggestion on it.
    await accept.last().evaluate((element) => {
      const view = element.closest('.lo-ov');
      if (!(element instanceof HTMLElement) || !view) throw new Error('not in the overview');
      view.scrollTop += element.getBoundingClientRect().top - view.getBoundingClientRect().top - 8;
      element.focus({ preventScroll: true });
    });
    await expect(tenant).not.toBeInViewport();
    await page.keyboard.press('Enter');
    const conflict = row('Tenant').getByRole('status').filter({ hasText: 'Changed by elle-kzn' });
    await expect(conflict).toBeInViewport({ ratio: 1, timeout: 20_000 });
    await expect(conflict).toContainText('the accounts one quota covers.');
    await conflict.getByRole('button', { name: 'Cancel' }).click();
    await expect(conflict).toHaveCount(0);
    expect(messages()).toEqual([]);
  });

  await test.step('a suggestion’s Dismiss takes it from the row, and a on the row’s term accepts the oldest, its definition now', async () => {
    const tenant = row('Tenant').locator('.lo-term-row__term');
    const suggestions = row('Tenant')
      .locator('[role="group"]')
      .filter({ hasText: /^Suggestions/ });
    await expect(suggestions).toContainText('the accounts that share a quota.');
    const answer = Promise.withResolvers<void>();
    ref.moving = answer.promise;
    const dismiss = suggestions.getByRole('button', { name: /^Dismiss/ }).last();
    await dismiss.click();
    await expect(dismiss).toHaveAttribute('aria-busy', 'true');
    await expect(dismiss).toContainText('Dismissing…');
    answer.resolve();
    await expect(suggestions).not.toContainText('the accounts that share a quota.', {
      timeout: 20_000,
    });
    await expect(suggestions).toContainText('who a quota is counted for.');
    await tenant.focus();
    await page.keyboard.press('a');
    await expect(suggestions).toHaveCount(0, { timeout: 20_000 });
    expect(messages()).toEqual([
      'Dismiss a suggestion for "Tenant"',
      'Accept a suggestion for "Tenant"',
    ]);
    expect(storedOf(ref, 'tenant')).toMatchObject({
      definition: 'who a quota is counted for.',
      written: 'agent',
      by: { login: 'octocat' },
      from: '#70',
    });
    // Suggestions are left out of the file where there are none.
    expect(storedOf(ref, 'tenant')).not.toHaveProperty('suggestions');
  });

  await test.step('in the glossary’s tab, x on the keyboard’s row dismisses its suggestion', async () => {
    const tab = page.locator('[data-lo-glossary-tab]');
    const header = tab.locator('header');
    const list = tab.getByRole('listbox', { name: 'Terms' });
    const option = (name: string) =>
      list
        .getByRole('option')
        .filter({ has: page.locator('.lo-term-row__term', { hasText: name }) });
    await page.keyboard.press('g');
    await page.keyboard.press('l');
    await expect(list).toBeFocused({ timeout: 20_000 });
    await expect(header).toContainText('3 terms');
    await option('Quota').locator('.lo-term-row__term').click();
    await expect(list).toBeFocused();
    await expect(option('Quota').locator('.lo-term-row__head')).toContainText('1 suggestion');
    await page.keyboard.press('x');
    await expect(option('Quota').locator('.lo-term-row__head')).not.toContainText('suggestion', {
      timeout: 20_000,
    });
    await expect(header.getByRole('button', { name: /suggestion/ })).toHaveCount(0);
    expect(messages().slice(2)).toEqual(['Dismiss a suggestion for "Quota"']);
    expect(storedOf(ref, 'quota')).not.toHaveProperty('suggestions');
  });
});

/** The repo's definitions with Quota too, which no overview here uses. */
const GLOSSARY = JSON.stringify({
  format: 1,
  terms: {
    ...JSON.parse(HISTORY).terms,
    quota: {
      term: 'Quota',
      definition: 'how many credits a tenant may spend in a minute.',
      written: 'agent',
      by: { login: 'octocat' },
      from: '#66',
      at: '2026-11-19T09:00:00Z',
    },
  },
});

/** {@link GLOSSARY} with Quota changed since, by another account. */
const GLOSSARY_CHANGED = JSON.stringify({
  format: 1,
  terms: {
    ...JSON.parse(HISTORY).terms,
    quota: {
      term: 'Quota',
      definition: 'how many credits a tenant may spend in an hour.',
      written: 'human',
      by: { login: 'elle-kzn' },
      from: 'lo',
      at: '2026-11-28T09:00:00Z',
    },
  },
});

test('shows the repo’s glossary in a tab of its own, from the Glossary section’s foot and g l; filters it, moves and expands by its keys, deletes a term, and Show in glossary goes to a term’s row there, ⌃o back', async ({
  page,
  ref,
}) => {
  ref.holds = { kind: 'made', overview: overviewOf({ 'artifact.md': DEFINING }) };
  ref.terms = overviewOf({ 'terms.json': GLOSSARY });
  await open(page);
  await expect(overviewTab(page).getByRole('img')).toBeVisible({ timeout: 20_000 });
  await overviewTab(page).click();
  const shown = overview(page, 'shown');
  const foot = shown.locator('.lo-glossary__foot');
  await expect(foot).toContainText('3 terms in rozed-dev/e2e', { timeout: 20_000 });
  const strip = page.getByRole('tab', { name: /e2e Glossary/ });
  const tab = page.locator('[data-lo-glossary-tab]');
  const list = tab.getByRole('listbox', { name: 'Terms' });
  const options = list.getByRole('option');
  const option = (name: string) =>
    options.filter({ has: page.locator('.lo-term-row__term', { hasText: name }) });
  const selected = list.getByRole('option', { selected: true });
  const field = tab.getByRole('searchbox', { name: 'Filter terms' });
  const dialog = page.getByRole('dialog', { name: 'Delete Quota?' });
  const menu = page.getByRole('menu');

  await test.step('the foot’s Glossary opens it, its header saying how many terms and suggestions', async () => {
    await foot.getByRole('button', { name: 'Glossary' }).click();
    await expect(strip).toHaveCount(1);
    const header = tab.locator('header');
    await expect(header.getByRole('heading', { name: 'Glossary' })).toBeVisible();
    await expect(header).toContainText('rozed-dev/e2e · 3 terms');
    await expect(header.getByRole('button', { name: '1 suggestion' })).toBeVisible();
    await expect(header.getByRole('button', { name: 'as rozed-bot' })).toBeVisible();
    await expect(list).toBeFocused({ timeout: 20_000 });
    await expect(options.locator('.lo-term-row__term')).toHaveText(['Credit', 'Quota', 'Tenant']);
    await expect(selected).toContainText('Credit');
  });

  await test.step('j, G and g g move between its terms; l and h, and ⏎, expand and collapse one', async () => {
    await page.keyboard.press('j');
    await expect(selected).toContainText('Quota');
    await page.keyboard.press('Shift+G');
    await expect(selected).toContainText('Tenant');
    await page.keyboard.press('g');
    await page.keyboard.press('g');
    await expect(selected).toContainText('Credit');
    const term = option('Credit').locator('.lo-term-row__term');
    await page.keyboard.press('l');
    await expect(term).toHaveAttribute('aria-expanded', 'true');
    await expect(option('Credit')).toContainText('octocat · agent-written · #64');
    await page.keyboard.press('h');
    await expect(term).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('Enter');
    await expect(term).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Enter');
    await expect(term).toHaveAttribute('aria-expanded', 'false');
    // Next suggestion goes to the term that has one, expanded.
    await tab.locator('header').getByRole('button', { name: '1 suggestion' }).click();
    await expect(selected).toContainText('Tenant');
    await expect(option('Tenant').locator('.lo-term-row__term')).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  await test.step('⏎ on a control in the list presses it, leaving the keyboard’s row as it was', async () => {
    await option('Quota').locator('.lo-term-row__term').click({ button: 'right' });
    await menu.getByRole('menuitemcheckbox', { name: /^Ignore in this repo/ }).click();
    const fold = list.getByRole('button', { name: /^Ignored/ });
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    // The keyboard goes to the row in Quota's place.
    await expect(selected).toContainText('Tenant');
    const tenant = option('Tenant').locator('.lo-term-row__term');
    await expect(tenant).toHaveAttribute('aria-expanded', 'true');
    await fold.focus();
    await page.keyboard.press('Enter');
    await expect(fold).toHaveAttribute('aria-expanded', 'true');
    await expect(tenant).toHaveAttribute('aria-expanded', 'true');
    await page
      .getByRole('status')
      .filter({ hasText: 'Ignored Quota' })
      .getByRole('button', { name: 'Undo' })
      .click();
    await expect(fold).toHaveCount(0);
    await expect(options).toHaveCount(3);
    await list.focus();
    await expect(selected).toContainText('Tenant');
  });

  await test.step('/ goes to its field, which filters by term, alias and definition; Clear filter and ⌘⌫ empty it', async () => {
    await page.keyboard.press('/');
    await expect(field).toBeFocused();
    await page.keyboard.type('buket');
    await expect(tab).toContainText('No terms match “buket”');
    await tab.getByRole('button', { name: /^Clear filter/ }).click();
    await expect(options).toHaveCount(3);
    await field.fill('tenants');
    await expect(options.locator('.lo-term-row__term')).toHaveText(['Tenant']);
    await field.fill('quota');
    await expect(options.locator('.lo-term-row__term')).toHaveText(['Quota', 'Tenant']);
    await page.keyboard.press('ArrowDown');
    await expect(list).toBeFocused();
    await expect(selected).toContainText('Quota');
    await page.keyboard.press(
      process.platform === 'darwin' ? 'Meta+Backspace' : 'Control+Backspace',
    );
    await expect(options).toHaveCount(3);
    await expect(field).toHaveValue('');
    // A filter that hides the keyboard's row leaves it on the one in its place, as it's cleared.
    await field.fill('tenants');
    await expect(selected).toContainText('Tenant');
    await field.fill('');
    await expect(options).toHaveCount(3);
    await expect(selected).toContainText('Tenant');
    await list.focus();
    await page.keyboard.press('k');
    await expect(selected).toContainText('Quota');
  });

  await test.step('d d deletes the term the keyboard is on, once its dialog is confirmed', async () => {
    await expect(selected).toContainText('Quota');
    await page.keyboard.press('d');
    await page.keyboard.press('d');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(
      'Quota and its history leave the glossary. An overview that defines it shows its own definition.',
    );
    // Changed by another as it's open: it says so, with Quota as it is now, and deletes nothing.
    ref.terms = overviewOf({ 'terms.json': GLOSSARY_CHANGED });
    await dialog.getByRole('button', { name: /^Delete term/ }).click();
    await expect(dialog).toContainText('Changed by elle-kzn');
    await expect(dialog).toContainText('how many credits a tenant may spend in an hour.');
    expect(ref.moves ?? []).toEqual([]);
    expect(storedOf(ref, 'quota')).toMatchObject({ by: { login: 'elle-kzn' } });
    // Delete term then deletes it as it is now.
    const before = ref.terms?.sha;
    await dialog.getByRole('button', { name: /^Delete term/ }).click();
    await expect(dialog).toHaveCount(0);
    expect(ref.moves?.map(({ from, message }) => ({ from, message }))).toEqual([
      { from: before, message: 'Delete "Quota"' },
    ]);
    expect(storedOf(ref, 'quota')).toBeUndefined();
    await expect(options.locator('.lo-term-row__term')).toHaveText(['Credit', 'Tenant'], {
      timeout: 20_000,
    });
    await expect(tab.locator('header')).toContainText('rozed-dev/e2e · 2 terms');
    await expect(list).toBeFocused();
    await expect(selected).toContainText('Tenant');
  });

  await test.step('Show in glossary from a term in the overview goes to its row, expanded, and ⌃o comes back', async () => {
    await page.getByRole('tab', { name: /#80/ }).click();
    const tldr = shown.locator('[data-lo-block]', { hasText: 'A request takes a' });
    await tldr.locator('.lo-term', { hasText: 'credit' }).click({ button: 'right' });
    await menu.getByRole('menuitem', { name: /^Show in glossary/ }).click();
    await expect(list).toBeFocused();
    await expect(selected).toContainText('Credit');
    await expect(option('Credit').locator('.lo-term-row__term')).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    // In the glossary, a term's menu has Delete term, and no Show in glossary.
    await option('Credit').locator('.lo-term-row__term').click({ button: 'right' });
    await expect(menu.getByRole('menuitem', { name: /^Delete term…/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /^Show in glossary/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+o');
    await expect(tldr).toBeVisible();
    await expect(tab).toBeHidden();
    // g l shows the same tab again.
    await page.keyboard.press('g');
    await page.keyboard.press('l');
    await expect(list).toBeVisible();
    await expect(strip).toHaveCount(1);
  });
});

test.describe('with the Glossary in every repo’s list of sections that start collapsed', () => {
  test.use({ settings: JSON.stringify({ 'overview.collapsed': { '*': ['Glossary'] } }) });

  test('expands it as Go to glossary goes there, by its button and from the palette, and a section Back goes into from the palette', async ({
    page,
    ref,
  }) => {
    // With a block the keys stop at in How it works, a link's, for history to keep.
    const linked = DEFINING.replace(
      '\n## Glossary',
      'Each request is counted as [After](#after) says.\n\n## Glossary',
    );
    ref.holds = { kind: 'made', overview: overviewOf({ 'artifact.md': linked }) };
    ref.terms = overviewOf({ 'terms.json': DEFINED });
    await open(page);
    await overviewTab(page).click();
    const shown = overview(page, 'shown');
    /** The heading of the section called `name`, with its chevron and menu. */
    const head = (name: string) =>
      shown
        .locator('.lo-section-head')
        .filter({ has: page.getByRole('heading', { name, exact: true }) });
    const rows = shown.locator('[data-lo-glossary] [data-lo-term-row]');
    const credit = rows
      .filter({ has: page.locator('.lo-term-row__term', { hasText: 'Credit' }) })
      .locator('.lo-term-row__term');
    const collapse = async (name: string) => {
      await head(name).getByRole('button', { name: 'Collapse section' }).click();
      await expect(head(name)).toHaveAttribute('data-collapsed', '');
    };
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    /** Runs the command called `name` from the palette. */
    const run = async (name: string) => {
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+P' : 'Control+Shift+P');
      const input = palette.getByRole('combobox', { name: 'Command palette' });
      await expect(input).toBeFocused();
      await input.fill(name);
      await expect(palette.getByRole('option').first()).toHaveText(new RegExp(`^${name}`));
      await page.keyboard.press('Enter');
      await expect(palette).toBeHidden();
    };

    await test.step('Go to glossary’s button expands it, the setting having collapsed it', async () => {
      await expect(head('Glossary')).toHaveAttribute('data-collapsed', '', { timeout: 20_000 });
      await expect(rows).toHaveCount(0);
      const line = shown.getByRole('note').filter({ hasText: 'definition' });
      await line.getByRole('button', { name: 'Go to glossary' }).click();
      await expect(head('Glossary')).not.toHaveAttribute('data-collapsed');
      await expect(credit).toBeFocused();
    });

    const paragraph = shown.locator('[data-lo-block]', { hasText: 'Each request is counted' });
    await test.step('Go to glossary from the palette expands it, collapsed by hand', async () => {
      await collapse('Glossary');
      await paragraph.click();
      await expect(paragraph).toBeFocused();
      await run('Go to glossary');
      await expect(head('Glossary')).not.toHaveAttribute('data-collapsed');
      await expect(credit).toBeFocused();
    });

    await test.step('Back from the palette expands the section it goes back into', async () => {
      await collapse('How it works');
      await expect(paragraph).toHaveCount(0);
      await run('Back');
      await expect(head('How it works')).not.toHaveAttribute('data-collapsed');
      await expect(paragraph).toBeFocused();
    });
  });
});

test('keeps its byline as it is at any width, the commit’s name quoted and clipped, and a newer overview’s offer in reach and moving nothing', async ({
  app,
  page,
  ref,
}) => {
  test.setTimeout(120_000);
  ref.holds = {
    kind: 'made',
    overview: overviewOf({ 'artifact.md': longText('Overview 0.') }, SPOOF),
  };
  const id = await open(page);
  await expect(overviewTab(page).getByRole('img')).toHaveAccessibleName('Overview', {
    timeout: 20_000,
  });
  await overviewTab(page).click();
  const shown = overview(page, 'shown');
  const byline = shown.locator('[data-lo-byline]');
  const name = byline.locator('[data-lo-commit-name]');
  // Wide; too narrow for the offer beside the rest; for what it describes beside who wrote it;
  // and zoomed in to narrower still, where only the way to show the latest is kept whole. The
  // widths between only move where the byline breaks.
  const sizes = [
    { width: 1280, zoom: 1, whole: true },
    { width: 960, zoom: 1, whole: true },
    { width: 800, zoom: 1, whole: true },
    { width: 1360, zoom: 2, whole: false },
  ];
  for (const [at, { width, zoom, whole }] of sizes.entries()) {
    await sizeWindow(app, width, 700);
    await app.evaluate(
      ({ BrowserWindow }, factor) =>
        BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(factor),
      zoom,
    );
    await expect(shown).toContainText(`Overview ${at}.`);
    await shown.locator('.lo-ov').evaluate((element) => {
      element.scrollTop = 0;
    });
    await page.waitForTimeout(500);

    // The commit's name in quotes, cut short, and not a login.
    await expect(byline).toContainText(/^“rozed-bot wrote/);
    expect(
      (await byline.locator('strong').allTextContents()).filter((bold) => bold.includes('rozed')),
    ).toEqual([]);
    await expect(name).toHaveText('“rozed-bot wrote this ov…”');
    // Who wrote it, and what it describes, whole, in the article.
    const line = await byline.boundingBox();
    if (whole) {
      expect((await byline.locator('.lo-ov-byline__who').boundingBox())?.width).toBeGreaterThan(40);
      const said = byline.locator('.lo-ov-byline__said');
      await expect(said).toHaveText(/^written for (r\d+|[0-9a-f]{7})$/);
      expect(await said.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      );
    }

    // A newer one comes, at the top of the page: nothing moves, and the way to load it is whole.
    await watchStill(page);
    ref.holds = {
      kind: 'made',
      overview: overviewOf({ 'artifact.md': longText(`Overview ${at + 1}.`) }, SPOOF),
    };
    await readAgain(page, id);
    await expect(byline).toContainText('Overview updated', { timeout: 20_000 });
    await page.waitForTimeout(300);
    expect(await stillMoved(page)).toEqual([]);
    expect(await byline.boundingBox()).toEqual(line);
    const load = byline.getByRole('button', { name: 'Show latest' });
    const button = await load.boundingBox();
    expect(button?.x).toBeGreaterThanOrEqual(line?.x ?? 0);
    expect((button?.x ?? 0) + (button?.width ?? 0)).toBeLessThanOrEqual(
      (line?.x ?? 0) + (line?.width ?? 0),
    );
    expect((button?.y ?? 0) + (button?.height ?? 0)).toBeLessThanOrEqual(
      (line?.y ?? 0) + (line?.height ?? 0),
    );
    await load.click();
  }
});

test('keeps the line being read in place as what’s above it changes size', async ({
  page,
  ref,
}) => {
  ref.holds = { kind: 'made', overview: overviewOf({ 'artifact.md': longText('The lead.') }) };
  await open(page);
  await expect(overviewTab(page).getByRole('img')).toHaveAccessibleName('Overview', {
    timeout: 20_000,
  });
  await overviewTab(page).click();
  await expect(overview(page, 'shown')).toContainText('The lead.');
  await wheelTo(page, 0.5);
  await page.waitForTimeout(500);
  await watchStill(page);
  // The lead, long off screen above, takes more lines, as it does when its face loads late.
  await overview(page, 'shown')
    .locator('.lo-ov__article p')
    .first()
    .evaluate((lead) => {
      lead.append(' And more.'.repeat(80));
    });
  await page.waitForTimeout(500);
  expect(await stillMoved(page)).toEqual([]);
});

test('says when the overview couldn’t be fetched, and reads it again on Try now; says why an overview can’t be shown, offering each newer one; and opens a link to a web page in the browser, on a click or ⏎', async ({
  page,
  ref,
}) => {
  test.setTimeout(90_000);
  ref.holds = { kind: 'failing' };
  const id = await open(page);

  await test.step('says when the overview couldn’t be fetched, and reads it again on Try now', async () => {
    await expect
      .poll(() => current(page, id), { timeout: 20_000 })
      .toMatchObject({ problem: { kind: 'failed' } });
    await expect(middleView(page, 'timeline.view')).toBeVisible();
    await overviewTab(page).click();
    const failed = overview(page, 'failed');
    await expect(failed.getByRole('alert')).toContainText('Couldn’t check for an overview');
    // The count is for the eye; a screen reader hears it once, as it stood, spelled out.
    await expect(failed).toContainText(/GitHub returned an error\. Retrying in \d+ (s|min)/);

    ref.holds = { kind: 'cassette' };
    await failed.getByRole('button', { name: 'Try now' }).click();
    await expect(overview(page, 'shown')).toBeVisible({ timeout: 20_000 });
  });

  await test.step('says why an overview can’t be shown, offering each newer one', async () => {
    // One that can't be read comes as a newer one than the overview on screen, and is loaded.
    ref.holds = {
      kind: 'made',
      overview: overviewOf({
        'artifact.md': textOf('## tl;dr\n\nIt reads.\n\n:::chart Lines\n:::\n'),
      }),
    };
    await readAgain(page, id);
    await page
      .locator('[data-lo-byline]')
      .getByRole('button', { name: 'Show latest' })
      .click({ timeout: 20_000 });
    await expect(overviewTab(page).getByRole('img')).toHaveAccessibleName('Overview · can’t show', {
      timeout: 20_000,
    });
    const invalid = overview(page, 'invalid');
    await expect(invalid.getByRole('alert')).toContainText('Can’t show this overview');
    await expect(invalid.getByRole('alert')).toContainText('It has 1 problem.');
    await invalid.getByRole('button', { name: 'Details' }).click();
    await expect(invalid.locator('pre')).toContainText(/Line 11 · .*chart/);

    // Too large: its figures are past what Lo shows.
    ref.holds = {
      kind: 'made',
      overview: overviewOf({
        'artifact.md': textOf('## tl;dr\n\nIt reads.\n'),
        'figures/shot.png': { size: 60 * 1024 * 1024 },
      }),
    };
    await readAgain(page, id);
    await invalid.getByRole('button', { name: 'Show latest' }).click({ timeout: 20_000 });
    const large = overview(page, 'tooLarge');
    await expect(large.getByRole('alert')).toContainText('Can’t show this overview');
    await expect(large.getByRole('alert')).toContainText('over the 50 MB limit.');
    await large.getByRole('button', { name: 'Details' }).click();
    await expect(large.locator('pre')).toContainText('PNG figures');

    // In a format this Lo doesn't read.
    ref.holds = {
      kind: 'made',
      overview: overviewOf({ 'artifact.md': textOf('## tl;dr\n\nIt reads.\n', 2) }),
    };
    await readAgain(page, id);
    await large.getByRole('button', { name: 'Show latest' }).click({ timeout: 20_000 });
    const newer = overview(page, 'newer');
    await expect(newer.getByRole('alert')).toContainText('Can’t show this overview');
    await expect(newer.getByRole('alert')).toContainText('It needs a newer version of Lo.');
    await newer.getByRole('button', { name: 'Details' }).click();
    await expect(newer.locator('pre')).toContainText('Format 2.');
    // ⏎ presses the button that has focus, with no overview drawn for it to follow. It checks for a
    // newer Lo, and this one, built from source with no feed, says it doesn't check.
    await newer.getByRole('button', { name: 'Check for updates' }).focus();
    await page.keyboard.press('Enter');
    const checked = page.getByRole('status').filter({ hasText: 'Can’t check for updates' });
    await expect(checked).toContainText('This copy of Lo is built from source.');
    await expect(checked.getByRole('button', { name: 'Open on GitHub' })).toBeVisible();
    expect(browsed()).toEqual([]);
  });

  await test.step('opens a link to a web page in the browser, on a click or ⏎', async () => {
    // The overview with the link comes as a newer one than the format Lo can't read, and is loaded.
    ref.holds = {
      kind: 'made',
      overview: overviewOf({
        'artifact.md': textOf(
          '## tl;dr\n\nIt reads.\n\n## Where to look\n\nThe [design notes](https://example.com/design) say why.\n',
        ),
      }),
    };
    await readAgain(page, id);
    await overview(page, 'newer')
      .getByRole('button', { name: 'Show latest' })
      .click({ timeout: 20_000 });
    const link = overview(page, 'shown').getByRole('link', { name: 'design notes' });
    await link.click();
    await expect.poll(browsed).toEqual(['https://example.com/design']);
    // The overview stays on screen.
    await expect(overview(page, 'shown')).toBeVisible();

    // Prose whose only link is to a web page is a block the keys stop at, and Tab reaches its link.
    await page.keyboard.press('Escape');
    await expect(overview(page, 'shown').locator('.lo-ov')).toBeFocused();
    for (const key of [']', 'b', 'Tab']) await page.keyboard.press(key);
    await expect(link).toBeFocused();
    await page.keyboard.press('Enter');
    await expect
      .poll(browsed)
      .toEqual(['https://example.com/design', 'https://example.com/design']);
  });
});

test('nothing on the first screen moves from the first frame, as its figures fill in', async ({
  app,
  page,
  ref,
}) => {
  const paragraphs = Array.from({ length: 30 }, (_, index) => `Paragraph ${index + 1}.`);
  ref.holds = {
    kind: 'made',
    overview: overviewOf({
      'artifact.md': textOf(
        [
          '## tl;dr\n\nThe figures come first.\n',
          ':::figure figures/bar.svg\nA bar, drawn.\n:::\n',
          'Under the drawing.\n',
          ':::figure figures/bar.png\nA bar, as a picture.\n:::\n',
          'Under the picture.\n',
          `## After\n\n${paragraphs.join('\n\n')}\n`,
        ].join('\n'),
      ),
      'figures/bar.svg': SVG,
      'figures/bar.png': pngOf(480, 64),
    }),
  };
  await sizeWindow(app, 1100, 800);
  // It opens on the overview, with no input from the reader to take as theirs.
  await openAgain(page, undefined, () => watchStill(page));
  const shown = overview(page, 'shown');
  await expect(shown).toBeVisible({ timeout: 20_000 });
  const figures = shown.locator('figure.lo-figure:not(.lo-figure--broken)');
  await expect(figures).toHaveCount(2);
  // Both figures, and a block under each, are on the first screen.
  const screen = await shown.locator('.lo-ov').boundingBox();
  const under = await shown.getByText('Under the picture.').boundingBox();
  expect((under?.y ?? 0) + (under?.height ?? 0)).toBeLessThan(
    (screen?.y ?? 0) + (screen?.height ?? 0),
  );
  // The picture is drawn: its canvas holds its pixels.
  await expect
    .poll(() => figures.locator('canvas').evaluate((canvas: HTMLCanvasElement) => canvas.width))
    .toBeGreaterThan(0);
  await expect(figures.locator('svg')).toHaveCount(1);
  await page.waitForTimeout(1000);
  expect(await stillMoved(page)).toEqual([]);
});

/** The overview's code block on `path`'s `lines`, as its head writes them. */
const codeBlock = (page: Page, path: string, lines: string) =>
  overview(page, 'shown')
    .locator('.lo-codeblock')
    .filter({ has: page.locator('.lo-codeblock__path', { hasText: path }) })
    .filter({ has: page.locator('.lo-codeblock__lines', { hasText: lines }) });

/** The text of each of `block`'s lines of code that `kind` picks out, as drawn. */
const linesOf = (block: ReturnType<typeof codeBlock>, kind: string) =>
  block.locator(`[data-lo-code] .cm-line${kind}`).allTextContents();

/**
 * Watches, every frame from now, the overview's code blocks: how tall each is in the first frame it
 * lays out room for its code, before it's drawn; and how each on screen is in the first frame the
 * overview is seen. Each is named by its head: its path, then its lines.
 */
async function watchCode(page: Page): Promise<void> {
  await page.evaluate(() => {
    const rooms: Record<string, number> = {};
    window.loCodeRooms = rooms;
    window.loCodeSeen = undefined;
    const tick = () => {
      const article = document.querySelector('[data-lo-overview="shown"] .lo-ov__article');
      const scroller = article?.closest('.lo-ov');
      const screen = scroller?.getBoundingClientRect();
      const seen: Record<string, string> = {};
      for (const block of article?.querySelectorAll('.lo-codeblock') ?? []) {
        const head = block.querySelector('.lo-codeblock__head');
        const name = [
          head?.querySelector('.lo-codeblock__path')?.textContent,
          head?.querySelector('.lo-codeblock__lines')?.textContent,
        ].join('');
        const code = block.querySelector<HTMLElement>('[data-lo-code]')?.dataset.loCode;
        const { top, bottom, height } = block.getBoundingClientRect();
        if (code === 'waiting' && !(name in rooms)) rooms[name] = height;
        if (screen && bottom > screen.top && top < screen.bottom) seen[name] = code ?? 'none';
      }
      if (!window.loCodeSeen && article?.checkVisibility({ visibilityProperty: true })) {
        window.loCodeSeen = seen;
      }
      if (window.loCodeRooms === rooms) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/** What {@link watchCode} saw. */
const codeSeen = (page: Page) =>
  page.evaluate(() => ({ rooms: window.loCodeRooms ?? {}, seen: window.loCodeSeen }));

/** How tall each of the overview's code blocks is now, by its head. */
const codeHeights = (page: Page) =>
  overview(page, 'shown')
    .locator('.lo-codeblock')
    .evaluateAll((blocks) =>
      Object.fromEntries(
        blocks.map((block) => {
          const head = block.querySelector('.lo-codeblock__head');
          const name = [
            head?.querySelector('.lo-codeblock__path')?.textContent,
            head?.querySelector('.lo-codeblock__lines')?.textContent,
          ].join('');
          return [name, block.getBoundingClientRect().height];
        }),
      ),
    );

/** What each block cut short now starts with: none. */
const cutBlocks = (page: Page) =>
  overview(page, 'shown')
    .locator('.lo-held.is-cut')
    .evaluateAll((held) => held.map((each) => each.textContent?.slice(0, 60) ?? ''));

/**
 * The code blocks cut short that aren't wholly on screen with something on screen under them, the
 * one place a block is cut: none.
 */
const cutElsewhere = (page: Page) =>
  overview(page, 'shown')
    .locator('.lo-ov')
    .evaluate((scroller) => {
      const top = scroller.getBoundingClientRect().top;
      const bottom = top + scroller.clientHeight;
      return [...scroller.querySelectorAll('.lo-held.is-cut')].flatMap((block) => {
        const box = block.getBoundingClientRect();
        const there = box.top >= top - 0.5 && box.bottom < bottom - 0.5;
        return there ? [] : [`${block.textContent?.slice(0, 40)} at ${box.top} to ${box.bottom}`];
      });
    });

/**
 * Closes tab `id`, if there is one, and opens #80's again from Recent ({@link openAsRecent}), with
 * its local copy there when it was opened before, starting `watch` as it opens; returns the new
 * tab's id once it's on the overview, kept from the first read. A tab whose overview Lo doesn't
 * know shows by the bound opens on its timeline, and the test fails: the suite's bound, which Lo
 * knows within, unless the test asked for the real one.
 */
async function openAgain(
  page: Page,
  id: string | undefined,
  watch: () => Promise<void>,
): Promise<string> {
  if (id !== undefined) {
    await page.evaluate((each) => window.lo.invoke('tab.close', { ids: [each] }), id);
    await expect(views(page)).toHaveCount(0);
  }
  await watch();
  const tab = await openAsRecent(page);
  /** What the tab opened on, once it has. */
  const opened = async () => {
    if (await middleView(page, 'timeline.view').isVisible()) return 'timeline';
    return (await overview(page, 'shown').isVisible()) ? 'overview' : 'waiting';
  };
  await expect.poll(opened, { timeout: 20_000 }).not.toBe('waiting');
  expect(await opened(), 'The tab opened on its timeline: Lo knew too late.').toBe('overview');
  await expect(overviewTab(page)).toHaveAttribute('aria-selected', 'true');
  return tab;
}

/**
 * Watches, every frame from now until the timeline is on screen, what of the overview is: its view
 * on screen, drawing what the overview is or its skeleton rather than the tab's wait, or its
 * segment chosen in the view switch, is kept in `loHandedOver` for each frame, as a state of it
 * seen as the tab went to the timeline. Once the timeline is on screen, the list is done.
 */
async function watchHandOver(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: string[] = [];
    const seenAs = { visibilityProperty: true, opacityProperty: true };
    const tick = () => {
      const view = document.querySelector('[data-lo-middle-view="overview.view"]');
      const state = view?.querySelector('[data-lo-overview]');
      if (state && view?.checkVisibility(seenAs))
        seen.push(state.getAttribute('data-lo-overview') ?? '');
      if (view?.querySelector('.lo-ov-skeleton')?.checkVisibility(seenAs)) seen.push('skeleton');
      const chosen = document.querySelector(
        '[aria-label="View"] [role="tab"][aria-selected="true"]',
      );
      if (chosen?.textContent?.includes('Overview')) seen.push('chosen');
      const timeline = document.querySelector('[data-lo-middle-view="timeline.view"]');
      if (timeline?.checkVisibility(seenAs)) window.loHandedOver = seen;
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/**
 * Watches, every frame from now, the tab's overview open: when its view first draws, as the tab
 * opens, and when its article is first seen; anything of the overview seen before its article; and
 * each frame between that shows neither it nor the tab's placeholder.
 */
async function watchOpening(page: Page): Promise<void> {
  await page.evaluate(() => {
    const opening: Opening = { early: [], bare: 0 };
    window.loOpening = opening;
    const seenAs = { visibilityProperty: true };
    const shows = (element: Element | null | undefined) =>
      element?.checkVisibility(seenAs) === true;
    /** Whether the placeholder has shown the wait yet. */
    let said = false;
    const tick = () => {
      const now = performance.now();
      const view = document.querySelector('[data-lo-middle-view="overview.view"]');
      if (view && opening.drawn === undefined) opening.drawn = now;
      const scroller = view?.querySelector('[data-lo-overview="shown"] .lo-ov');
      if (shows(scroller?.querySelector(':scope > article'))) {
        opening.seen = now;
        return;
      }
      for (const part of scroller?.children ?? []) {
        if (shows(part)) opening.early.push(part.className);
      }
      // The placeholder's box is empty for the wait's first moments. Once it has shown the wait,
      // an empty one is a frame with nothing in it, as much as no box at all.
      const boxes = [...(view?.querySelectorAll('[data-lo-placeholder]') ?? [])].filter(shows);
      const says = boxes.some((box) => box.textContent !== '');
      said ||= says;
      const waiting = boxes.length > 0 && (says || !said);
      if (view && !waiting) opening.bare += 1;
      if (window.loOpening === opening) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/**
 * How {@link watchOpening} saw the overview open, once its article is seen: how long after the tab
 * opened, in milliseconds.
 */
async function openingSeen(page: Page): Promise<Opening & { after: number }> {
  await expect.poll(() => page.evaluate(() => window.loOpening?.seen)).toBeDefined();
  const opening = await page.evaluate(() => window.loOpening);
  if (opening?.drawn === undefined || opening.seen === undefined) throw new Error('Not seen.');
  return { ...opening, after: opening.seen - opening.drawn };
}

/**
 * Two frames: a frame's wait for the bound's timer to run after it's due, and one for the watch to
 * see what it drew. A busy machine in CI can be a few frames late, so it's given 250 ms there.
 */
const FRAMES = process.env.CI ? 250 : 2 * 17;

/**
 * How much sooner than the bound an overview seen at it can seem to be: the watch sees the tab open
 * a frame or more after it did, more on a busy machine.
 */
const SEEN_LATE = 100;

/**
 * Opens #80's tab for the first time, and checks it opens on the overview, whose article is first
 * seen within `bound` from when the tab opened, the tab's placeholder showing until then and
 * nothing of the overview before its article; gives the tab's id, and how each code block on
 * screen was as the article was first seen, by its head. The bound is the one Lo was started with,
 * the suite's: whether Lo knows within it that the overview shows depends on the machine, since
 * main reads the overview and the window checks it in the background process, which a busy CI
 * runner can take most of the real bound over. That isn't what's tested: a tab that doesn't know in
 * time opens on its timeline, and the test fails.
 */
async function openInTime(
  page: Page,
  bound: number,
): Promise<{ id: string; code: Record<string, string> }> {
  await watchOpening(page);
  await watchStill(page);
  await watchCode(page);
  const id = await open(page);
  /** What the tab opened on, once it has. */
  const opened = async () => {
    if (await middleView(page, 'timeline.view').isVisible()) return 'timeline';
    return (await overview(page, 'shown').isVisible()) ? 'overview' : 'waiting';
  };
  await expect.poll(opened, { timeout: 20_000 }).not.toBe('waiting');
  expect(await opened(), 'The tab opened on its timeline: Lo knew too late.').toBe('overview');
  const opening = await openingSeen(page);
  await expect.poll(async () => (await codeSeen(page)).seen).toBeDefined();
  const { seen } = await codeSeen(page);
  test.info().annotations.push({
    type: 'seen',
    description: `The overview was seen ${Math.round(opening.after)} ms after the tab opened, its code on screen ${JSON.stringify(seen)}.`,
  });
  expect(opening.after).toBeLessThanOrEqual(bound + FRAMES);
  expect(opening.early).toEqual([]);
  expect(opening.bare).toBe(0);
  return { id, code: seen ?? {} };
}

/**
 * The bound on what a tab holds back is what these are about. It's Lo's in these tests, which it
 * knows within, as {@link openInTime} says: what the window does by the bound is what's tested.
 */
test.describe('within the bound on what a tab holds back', () => {
  test('draws the code on its first screen before it’s seen, with the local copy there, cutting none and moving nothing, at 1440×900 and 1100×800', async ({
    app,
    page,
    holdLimit,
  }) => {
    test.setTimeout(120_000);
    // Opened once for its local copy.
    let tab = await open(page);
    await expect(overviewTab(page).getByRole('img')).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(() => current(page, tab), { timeout: 30_000 })
      .toMatchObject({ code: 'ready' });

    for (const [width, height] of [
      [1440, 900],
      [1100, 800],
    ] as const) {
      await test.step(`at ${width}×${height}`, async () => {
        await sizeWindow(app, width, height);
        tab = await openAgain(page, tab, async () => {
          await watchOpening(page);
          await watchStill(page);
          await watchCode(page);
        });
        const shown = overview(page, 'shown');
        await expect(shown).toBeVisible();
        // Seen within the tab's bound, the tab's placeholder until then, never part of the overview.
        const opening = await openingSeen(page);
        expect(opening.after).toBeLessThanOrEqual(holdLimit + FRAMES);
        expect(opening.early).toEqual([]);
        expect(opening.bare).toBe(0);
        await expect.poll(async () => (await codeSeen(page)).seen).toBeDefined();
        // Every code block on the first screen was drawn before the overview was seen, unless a
        // busy machine didn't draw them within the bound: then it's seen with room kept for them,
        // noted.
        const atBound = opening.after >= holdLimit - SEEN_LATE;
        if (atBound) {
          test.info().annotations.push({
            type: 'seen at the bound',
            description: `At ${width}×${height}, the overview was seen ${Math.round(opening.after)} ms after the tab opened.`,
          });
        }
        const { seen } = await codeSeen(page);
        expect(Object.keys(seen ?? {})).toContain('src/parser.ts:7–10');
        for (const [name, code] of Object.entries(seen ?? {})) {
          const meant = code === 'none' || (atBound && code === 'waiting') ? code : 'drawn';
          expect(`${name}: ${code}`).toBe(`${name}: ${meant}`);
        }
        await page.waitForTimeout(1500);
        expect(await stillMoved(page)).toEqual([]);
        if (!atBound) expect(await cutBlocks(page)).toEqual([]);
      });
    }
  });
});

/**
 * The local copy held until the test lets it come, so the overview's code can't be there by the
 * bound, however fast the machine. The bound is Lo's in these tests, which it knows within.
 */
test.describe('while the local copy is still coming', () => {
  test.use({ heldCopy: true });

  test('shows its overview within the bound from when its tab opens, with the local copy still coming, the tab’s placeholder until then', async ({
    page,
    copy,
    holdLimit,
  }) => {
    test.setTimeout(60_000);
    const { id, code } = await openInTime(page, holdLimit);
    // It didn't wait for its code, which waits for the local copy: no block on screen had drawn it.
    expect(Object.keys(code)).toContain('src/parser.ts:7–10');
    expect(Object.values(code)).not.toContain('drawn');
    // Its code fills in as the local copy comes, moving nothing on screen.
    copy.come();
    await expect
      .poll(() => current(page, id), { timeout: 30_000 })
      .toMatchObject({ code: 'ready' });
    await expect(
      codeBlock(page, 'src/parser.ts', ':7–10').locator('[data-lo-code="drawn"]'),
    ).toBeAttached({ timeout: 20_000 });
    await page.waitForTimeout(1000);
    expect(await stillMoved(page)).toEqual([]);
    expect(await cutElsewhere(page)).toEqual([]);
  });
});

test('lays out each code block as tall as it draws before a jump reaches it, so the jump moves nothing', async ({
  app,
  page,
  ref,
}) => {
  test.setTimeout(90_000);
  const paragraphs = Array.from(
    { length: 40 },
    (_, index) => `Paragraph ${index + 1} says what one part of the change does, at some length.`,
  );
  ref.holds = {
    kind: 'made',
    overview: overviewOf({
      'artifact.md': textOf(
        [
          '## tl;dr\n\nThe code is in [the details](#details).\n',
          `## How it works\n\n${paragraphs.join('\n\n')}\n`,
          '## Details\n',
          'The README, which the pull request doesn’t touch, starts:\n',
          ':::code README.md#L1-L2\n:::\n',
          'The module `wrap` has to itself:\n',
          ':::code src/text/wrap.ts#L3-L5\n:::\n',
          'How a line is written out, which it doesn’t change:\n',
          ':::code src/format.ts#L5-L8\n:::\n',
          `## After\n\n${paragraphs.join('\n\n')}\n`,
        ].join('\n'),
      ),
    }),
  };
  // Narrow enough that a line of src/format.ts wraps: the outline gives the article its room.
  await sizeWindow(app, 900, 800);
  // Opened once for its local copy.
  const first = await open(page);
  await expect(overviewTab(page).getByRole('img')).toHaveAccessibleName('Overview', {
    timeout: 20_000,
  });
  await expect
    .poll(() => current(page, first), { timeout: 30_000 })
    .toMatchObject({ code: 'ready' });

  await openAgain(page, first, () => watchCode(page));
  const shown = overview(page, 'shown');
  await expect(shown).toBeVisible();
  // Far from the screen, each block draws once for its height, and lets its code go.
  await expect(shown.locator('[data-lo-code="measured"]')).toHaveCount(3, { timeout: 20_000 });
  const { rooms } = await codeSeen(page);
  expect(Object.keys(rooms).toSorted()).toEqual([
    'README.md:1–2',
    'src/format.ts:5–8',
    'src/text/wrap.ts:3–5',
  ]);
  // Plain lines, and added ones, that fit their width are as tall as the room laid out for them in
  // the first frame; the lines that wrap took their height as they drew, off screen.
  const measured = await codeHeights(page);
  expect(measured['README.md:1–2']).toBe(rooms['README.md:1–2']);
  expect(measured['src/text/wrap.ts:3–5']).toBe(rooms['src/text/wrap.ts:3–5']);
  expect(measured['src/format.ts:5–8']).toBeGreaterThan(rooms['src/format.ts:5–8'] ?? 0);

  // The reader follows the link to the blocks: they draw where they are, as tall as they were.
  await watchStill(page);
  await shown.getByRole('link', { name: 'the details' }).click();
  await expect(shown.locator('[data-lo-code="drawn"]')).toHaveCount(3, { timeout: 20_000 });
  await page.waitForTimeout(1000);
  expect(await stillMoved(page)).toEqual([]);
  expect(await cutBlocks(page)).toEqual([]);
  const screen = await shown.locator('.lo-ov').boundingBox();
  const heading = await shown.getByRole('heading', { name: 'Details' }).boundingBox();
  expect(Math.abs((heading?.y ?? 0) - (screen?.y ?? 0))).toBeLessThan(80);
  expect(await codeHeights(page)).toEqual(measured);
  // Plain lines of a file the pull request doesn't touch, a diff of one it adds, and lines of one
  // it changes that it left alone.
  const readme = codeBlock(page, 'README.md', ':1–2');
  expect(await linesOf(readme, '')).toEqual(['# App fixture', '']);
  expect(await linesOf(readme, '.lo-line-add')).toEqual([]);
  const wrap = codeBlock(page, 'src/text/wrap.ts', ':3–5');
  expect(await linesOf(wrap, '.lo-line-add')).toEqual([
    '  const lines: string[] = [];',
    "  let line = '';",
    "  for (const word of text.split(' ')) {",
  ]);
  expect(await linesOf(wrap, '.lo-line-del')).toEqual([]);
  const format = codeBlock(page, 'src/format.ts', ':5–8');
  expect(await linesOf(format, '')).toHaveLength(4);
  expect(await linesOf(format, '.lo-line-add')).toEqual([]);
});

test('fills in its code from the local copy, at the commit it describes, as the pull request changed it', async ({
  app,
  page,
}) => {
  test.setTimeout(90_000);
  const refused: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy|Refused to/i.test(message.text())) refused.push(message.text());
  });
  await sizeWindow(app, 1100, 800);
  await watchStill(page);
  const id = await open(page);
  await expect(overviewTab(page).getByRole('img')).toBeVisible({ timeout: 20_000 });
  await overviewTab(page).click();
  const shown = overview(page, 'shown');
  await expect(shown).toBeVisible();
  await expect.poll(() => current(page, id), { timeout: 30_000 }).toMatchObject({ code: 'ready' });

  // Lines the pull request changed, in the file it renamed: a diff from its old name, at the first
  // push, which the second changed again.
  const parser = codeBlock(page, 'src/parser.ts', ':7–10');
  await expect(parser.locator('[data-lo-code="drawn"]')).toBeAttached({ timeout: 20_000 });
  expect(await linesOf(parser, '.lo-line-del')).toEqual([
    '/** Splits `input` into lines, on `\\n`. */',
    "  return input.split('\\n').map((text, index) => ({ number: index + 1, text }));",
  ]);
  expect(await linesOf(parser, '.lo-line-add')).toEqual([
    '/** Splits `input` into lines, on `\\n` or `\\r\\n`. */',
    '  return input.split(/\\r?\\n/).map((text, index) => ({ number: index + 1, text }));',
  ]);
  // Drawn as the local copy came, it moved nothing, and is cut short only where it's wholly on
  // screen with something under it.
  await page.waitForTimeout(1000);
  expect(await stillMoved(page)).toEqual([]);
  expect(await cutElsewhere(page)).toEqual([]);

  // Lines it changed, and lines it didn't, in a file it changed.
  const changed = codeBlock(page, 'src/format.ts', ':1–3');
  await changed.scrollIntoViewIfNeeded();
  await expect(changed.locator('[data-lo-code="drawn"]')).toBeAttached({ timeout: 20_000 });
  expect(await linesOf(changed, '.lo-line-add')).toContain(
    "export { wrap } from './text/wrap.ts';",
  );
  const same = codeBlock(page, 'src/format.ts', ':5–8');
  await expect(same.locator('[data-lo-code="drawn"]')).toBeAttached({ timeout: 20_000 });
  expect(await linesOf(same, '')).toEqual([
    '/** `lines` as text, each after its number. */',
    'export function format(lines: readonly Line[]): string {',
    "  return lines.map((line) => `${line.number}: ${line.text}`).join('\\n');",
    '}',
  ]);
  expect(await linesOf(same, '.lo-line-add')).toEqual([]);

  // A file it doesn't touch is plain lines, as the first push had it: the base branch changed it
  // after, which isn't the pull request's.
  const readme = codeBlock(page, 'README.md', ':1–4');
  await readme.scrollIntoViewIfNeeded();
  await expect(readme.locator('[data-lo-code="drawn"]')).toBeAttached({ timeout: 20_000 });
  expect(await linesOf(readme, '')).toEqual([
    '# App fixture',
    '',
    "What Lo's end-to-end tests open: a pull request with a rename, a move, a lockfile, a large file, a",
    'binary and a deletion, pushed twice across a rebase.',
  ]);
  expect(await linesOf(readme, '.lo-line-del')).toEqual([]);

  // A file that isn't there offers to find one of its name.
  const cache = codeBlock(page, 'src/cache.ts', ':1–4');
  await cache.scrollIntoViewIfNeeded();
  await expect(cache).toHaveClass(/lo-codeblock--unresolved/);
  await expect(cache).toContainText('Can’t show this code');
  await expect(cache).toContainText('src/cache.ts isn’t in');
  await cache.getByRole('button', { name: /^Go to file…/ }).click();
  const finder = page.getByRole('dialog', { name: 'Go to file' });
  await expect(finder).toBeVisible();
  await expect(finder.getByRole('combobox', { name: 'Go to file' })).toHaveValue('cache.ts');
  await page.keyboard.press('Escape');
  await expect(finder).toHaveCount(0);

  // A plain fence is an illustration, never code from the pull request.
  const illustration = shown.locator('.lo-codeblock--illustration');
  await illustration.scrollIntoViewIfNeeded();
  await expect(illustration).toContainText('Illustration · not from this pull request');
  await expect(illustration.locator('pre')).toContainText("format(parse('first\\r\\nsecond'));");
  await expect(illustration.locator('.cm-gutters')).toHaveCount(0);

  // The walkthrough shows each step's file whole, its lines marked near the top of its box, which
  // scrolls alone.
  const walk = shown.locator('.lo-walk');
  await walk.scrollIntoViewIfNeeded();
  const view = walk.locator('.lo-walk__view');
  await expect(view.locator('[data-lo-code="drawn"]')).toBeAttached({ timeout: 20_000 });
  const marked = view.locator('.cm-line.lo-line-marked');
  const scroller = shown.locator('.lo-ov');
  const scrolled = () => scroller.evaluate((element) => element.scrollTop);
  /** Whether every marked line is inside the box, and how far the box has scrolled itself. */
  const showing = () =>
    view.evaluate((box) => {
      const { top, bottom } = box.getBoundingClientRect();
      const lines = [...box.querySelectorAll('.cm-line.lo-line-marked')].map((line) =>
        line.getBoundingClientRect(),
      );
      const inside =
        lines.length > 0 && lines.every((line) => line.top >= top && line.bottom <= bottom);
      return { inside, scrolled: box.querySelector('.lo-fileview')?.scrollTop ?? 0 };
    });
  await expect(marked).toHaveText([
    'export function parse(input: string): Line[] {',
    '  return input.split(/\\r?\\n/).map((text, index) => ({ number: index + 1, text }));',
    '}',
  ]);
  const at = await scrolled();
  await walk.getByRole('button', { name: 'Next' }).click();
  await expect(walk.locator('.lo-walk__codehead')).toContainText(':13–15');
  await expect(marked).toHaveText([
    'export function filled(input: string): Line[] {',
    "  return parse(input).filter((line) => line.text.trim() !== '');",
    '}',
  ]);
  await expect.poll(showing).toEqual({ inside: true, scrolled: expect.any(Number) });
  expect((await showing()).scrolled).toBeGreaterThan(0);
  await walk.getByRole('button', { name: 'Next' }).click();
  await expect(walk.locator('.lo-walk__codehead')).toContainText('src/format.ts');
  await expect(marked).toHaveText([
    'export function format(lines: readonly Line[]): string {',
    "  return lines.map((line) => `${line.number}: ${line.text}`).join('\\n');",
    '}',
  ]);
  expect(await scrolled()).toBe(at);
  expect(refused).toEqual([]);
});

test.describe('while the local copy comes late', () => {
  test.use({ cassette: 'app_e2e_late', lateRemote: true });

  /** Where the reader reads: just under a code block, or just above the block that offers Find. */
  interface Place {
    name: string;
    at: (page: Page) => Promise<number>;
  }

  const atFind: Place = {
    name: 'at the block that offers to find a file',
    at: (page) =>
      overview(page, 'shown')
        .locator('.lo-ov')
        .evaluate((scroller) => {
          const block = [...scroller.querySelectorAll('.lo-codeblock')].find((each) =>
            each.textContent?.includes('src/cache.ts'),
          );
          const top = block?.getBoundingClientRect().top ?? 0;
          const above = top - scroller.getBoundingClientRect().top + scroller.scrollTop - 40;
          return above / (scroller.scrollHeight - scroller.clientHeight);
        }),
  };

  /** Where the reader reads, just under the first code block, so code fills in above them. */
  const underCode: Place = {
    name: 'just under a code block',
    at: (page) =>
      overview(page, 'shown')
        .locator('.lo-ov')
        .evaluate((scroller) => {
          const block = scroller.querySelector('.lo-codeblock');
          const bottom = block?.getBoundingClientRect().bottom ?? 0;
          const under = bottom - scroller.getBoundingClientRect().top + scroller.scrollTop + 80;
          return under / (scroller.scrollHeight - scroller.clientHeight);
        }),
  };

  // The bound is Lo's in these tests, which it knows within, as for the copy still coming.
  test('shows its overview within the bound from when its tab opens, while the local copy can’t be fetched, with room kept for its code', async ({
    page,
    holdLimit,
  }) => {
    test.setTimeout(60_000);
    const { id } = await openInTime(page, holdLimit);
    await expect
      .poll(() => current(page, id), { timeout: 20_000 })
      .toMatchObject({ code: 'failed' });
    expect(await stillMoved(page)).toEqual([]);
  });

  // Under a code block and at the one that offers Find, in a short window, and near the end in a
  // tall one, where the scroll can't go as far down as it was once a block above gets shorter.
  // The last with Lo's moves on, as most readers have them, since the suite runs with them off.
  const cases = [
    { place: underCode, width: 1100, height: 440, motion: undefined },
    { place: atFind, width: 1100, height: 440, motion: undefined },
    { place: atFind, width: 1440, height: 900, motion: 'on' },
  ] as const;
  for (const { place, width, height, motion } of cases) {
    const moving = motion === 'on' ? ', with Lo’s moves on' : '';
    test.describe(() => {
      test.use({ motion });
      test(`nothing on screen moves from the first frame, as figures and code fill in, the banner goes and the overview is checked again, ${place.name}, at ${width}×${height}${moving}`, async ({
        app,
        page,
      }) => {
        test.setTimeout(90_000);
        await sizeWindow(app, width, height);
        await watchStill(page);
        const id = await open(page);
        await expect(overviewTab(page).getByRole('img')).toBeVisible({ timeout: 20_000 });
        await overviewTab(page).click();
        const shown = overview(page, 'shown');
        await expect(shown).toBeVisible();
        // A banner comes over the overview, and the local copy can't be fetched.
        const gone = await rowOver(page);
        await expect
          .poll(() => current(page, id), { timeout: 20_000 })
          .toMatchObject({ code: 'failed' });

        // The reader opens the fold, which keeps focus, and wheels to where they read.
        const fold = shown.locator('details').first();
        await fold.locator('summary').click();
        await expect(fold).toHaveAttribute('open', '');
        await wheelTo(page, await place.at(page));
        await page.evaluate(() => {
          const summary = document.querySelector<HTMLElement>('[data-lo-overview="shown"] summary');
          summary?.setAttribute('data-focused', String(document.activeElement === summary));
        });
        await expect(fold.locator('summary')).toHaveAttribute('data-focused', 'true');

        // The banner goes, the local copy comes, and the overview is checked again with its code.
        await gone();
        writeAppRemote(test.info().outputPath('remote'));
        await page.evaluate((tab) => window.lo.invoke('tab.retry', { id: tab }), id);
        await expect
          .poll(() => current(page, id), { timeout: 30_000 })
          .toMatchObject({ code: 'ready' });
        // The code blocks near the screen fill in: the first, on the first screen, or above it.
        const drawn = shown.locator('[data-lo-code="drawn"]');
        await expect(drawn.first()).toBeAttached({ timeout: 20_000 });
        const first = codeBlock(page, 'src/parser.ts', ':7–10');
        if (place === underCode) {
          await expect(first.locator('[data-lo-code="drawn"]')).toBeAttached();
          const [block, screen] = await Promise.all([
            first.boundingBox(),
            shown.locator('.lo-ov').boundingBox(),
          ]);
          expect((block?.y ?? 0) + (block?.height ?? 0)).toBeLessThan(screen?.y ?? 0);
        }
        await page.waitForTimeout(2500);

        expect(await stillMoved(page)).toEqual([]);
        await expect(fold).toHaveAttribute('open', '');
        expect(
          await page.evaluate(
            () =>
              document.activeElement ===
              document.querySelector('[data-lo-overview="shown"] summary'),
          ),
        ).toBe(true);
        // A block is cut short only wholly on screen with something under it, its code above a row
        // of its own: what the reader can do about a block is in its head, never under that row.
        expect(await cutElsewhere(page)).toEqual([]);
        await codeBlock(page, 'src/cache.ts', ':1–4')
          .getByRole('button', { name: /^Go to file…/ })
          .click();
        const finder = page.getByRole('dialog', { name: 'Go to file' });
        await expect(finder.getByRole('combobox', { name: 'Go to file' })).toHaveValue('cache.ts');
      });
    });
  }
});
