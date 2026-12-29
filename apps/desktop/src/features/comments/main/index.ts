// The comments feature in main: each view's review threads and your pending review, read for the
// view on screen and sent to the window as they change (`./threads.ts`); the comments the reader
// writes, kept as drafts until they're sent, and sent one at a time to a pull request
// (`./writer.ts`), with which lines GitHub takes them on (`./commentable.ts`); posts' HTML, read on
// demand as the window asks for the posts on screen, and offered to the other features as
// `comments.bodies`; the threads, your pending review and a turn among the writes, offered as
// `comments.reviews`, and the submit dialog's summary, kept with the drafts and offered as
// `comments.drafts` (`./summary.ts`), for submitting a review; and the images in posts, and
// avatars, which the window loads only on the image scheme, served here from GitHub's image hosts
// (`./images.ts`), and the videos in posts, a part at a time on the media scheme (`./videos.ts`).
// Posts' HTML and images are kept from run to run (`./wiring.ts`).
// An image or a video in a post is fetched, and kept, as the account its pull request's tab acts
// as, whose token goes only to GitHub's address for an attachment. And the files attached to
// comments, uploaded as the window hands them over (`./uploads.ts`).

import { attachmentTarget, PullRef } from '@lo/github';
import { app, net, session } from 'electron';

import { readImageAddress } from '../../../ipc/images.ts';
import { readVideoAddress } from '../../../ipc/media.ts';
import { catchesUp, githubSettings } from '../../../main/environment.ts';
import { defineFeature, type FeatureContext } from '../../../main/features.ts';
import { netFetch } from '../../../main/fetch.ts';
import { windowPartition } from '../../../main/policy.ts';
import { quitLeft } from '../../../main/quitting.ts';
import {
  serveImages,
  serveVideos,
  type ServedImage,
  type ServedVideo,
} from '../../../main/security.ts';
import { provides } from '../../../main/services.ts';
import { github } from '../../accounts/service.ts';
import { comparisons } from '../../revisions/service.ts';
import { clearing, settings } from '../../settings/service.ts';
import { openAgain, tabs } from '../../tab/service.ts';
import { contract, type UnsaidComment } from '../contract.ts';
import { bodies, drafts, type KeptBodies, reviews } from '../service.ts';
import { threads as threadsSetting, vim } from '../settings.ts';
import { Ahead, type BodiesSources, keptBodies, readAhead, readBodies } from './bodies.ts';
import { CommentableReads } from './commentable.ts';
import { DraftStore } from './drafts.ts';
import { Landing } from './landing.ts';
import { PressedStore } from './pressed.ts';
import { IMAGE_LIMITS, ImageError } from './images.ts';
import { Signatures } from './signatures.ts';
import { summaries } from './summary.ts';
import { ThreadReads } from './threads.ts';
import { Uploads } from './uploads.ts';
import { VideoError, Videos } from './videos.ts';
import { startKept, type Kept } from './wiring.ts';
import { Writer } from './writer.ts';

/**
 * Images come through Chromium's network stack in main's own session, as requests to GitHub do,
 * keeping nothing in Chromium's cache and no cookie, and reading no more of an answer than an image
 * may be.
 */
const fetch = netFetch((options) => net.request(options), { limit: IMAGE_LIMITS.bytes });

/** Videos come the same way, each part handed over as it arrives. */
const fetchStreamed = netFetch((options) => net.request(options), { stream: true });

const log = (line: string) => console.error(`comments: ${line}`);

/** Why a video didn't play: a video error names a host at most, and anything else is Lo's mistake. */
const whyNot = (error: unknown) => (error instanceof VideoError ? error.message : String(error));

let reads: ThreadReads | undefined;
let writer: Writer | undefined;
let commentable: CommentableReads | undefined;
let store: DraftStore | undefined;
let uploads: Uploads | undefined;
let keeping: Kept | undefined;
/** The addresses GitHub signed in the posts read last, for the images and videos in them. */
const signatures = new Signatures();
/** Descriptions' HTML read before the window could ask for it. */
const ahead = new Ahead();
const stops: (() => void)[] = [];

/** What `start` made, for a handler: the window asks nothing before main has started. */
function started<T>(made: T | undefined): T {
  if (made === undefined) throw new Error('The comments feature hasn’t started.');
  return made;
}

/** What reading posts' HTML needs of the other features. */
function bodiesSources({ use }: Pick<FeatureContext<typeof contract>, 'use'>): BodiesSources {
  return {
    pull: (view) => use(tabs).pull(view),
    poller: (login) => use(github).poller(login),
    signatures,
    renderings: started(keeping).renderings,
    ahead,
  };
}

/** Posts' HTML as the window gets it. */
const forWindow = ({ description, bodies: posts }: KeptBodies) => ({
  description: description ?? null,
  posts: [...posts].map(([id, html]) => ({ id, html })),
});

export default defineFeature(contract, {
  uses: [github, tabs, comparisons, settings, clearing],
  provide: (context) => [
    provides(bodies, {
      kept: (id, asked) => keptBodies(bodiesSources(context), id, asked),
      read: (id, asked) => readBodies(bodiesSources(context), id, asked),
      ahead: (id) => readAhead(bodiesSources(context), id),
    }),
    // For the submit dialog: your pending review, a turn among the writes, and its summary.
    provides(reviews, {
      current: (id) => reads?.current(id) ?? { threads: undefined, review: undefined },
      inTurn: (...asked) => started(writer).inTurn(...asked),
      goesWith: (login, pull, ...asked) => started(writer).goesWith({ login, pull }, ...asked),
      uploading: (login, pull) => started(store).reviewWaits(login, pull),
    }),
    provides(
      drafts,
      summaries(() => started(store)),
    ),
  ],
  handlers: {
    async bodies({ id, posts, description }, { use }) {
      const read = await use(bodies).read(id, { posts, description: description ?? undefined });
      return { ...forWindow(read), gone: read.gone };
    },
    kept: async ({ id, posts, description }, { use }) =>
      forWindow(await use(bodies).kept(id, { posts, description: description ?? undefined })),
    sizes: () => started(keeping).sizes(),
    current: ({ id }) =>
      reads?.current(id) ?? { threads: undefined, turn: undefined, review: undefined },
    currentReview: ({ id }) => reads?.current(id).review,
    currentDrafts: ({ id }) => writer?.draftsOf(id),
    async reread({ id }) {
      await reads?.reread(id);
    },
    draft({ id, as, place, text, home, on, waits, base }) {
      started(writer).save(id, as, place, text, home, on, waits, base);
    },
    discard({ id, as, place }) {
      started(writer).discard(id, as, place);
    },
    openAgain(asked, { use }) {
      if ('id' in asked) {
        return openAgain(use(tabs), started(writer).wrote(asked.id, asked.as));
      }
      const { owner, repo, number } = asked.pull;
      return openAgain(use(tabs), { login: asked.as, pull: new PullRef(owner, repo, number) });
    },
    unsaid: () =>
      started(store)
        .takeWaiting()
        .map(({ account, pull, place }): UnsaidComment => {
          const { owner, name: repo } = pull.repo;
          return { pull: { kind: 'pull', owner, repo, number: pull.number }, as: account, place };
        }),
    unsaidActs: () => started(writer).unsaidActs(),
    saidActs({ acts }) {
      for (const { pull, as, node } of acts) {
        const { owner, repo, number } = pull;
        started(writer).saidAct({ login: as, pull: new PullRef(owner, repo, number) }, node);
      }
    },
    commentable: ({ id, on, path, previous }) => started(commentable).read(id, on, path, previous),
    numbered: ({ id, place, on }) => started(writer).numbered(id, place, on),
    send: ({ id, as, place, text, how, moves: heard, on, send }, { use }) =>
      started(writer).keeping(
        id,
        as,
        place,
        text,
        () =>
          use(tabs).sending(id, as, () =>
            started(writer).send(id, place, text, how, { heard, on, send }),
          ),
        on,
      ),
    check({ id, place }) {
      started(writer).check(id, place);
    },
    checkAct({ id, node }, _context, { page }) {
      started(writer).checkAct(id, node, page);
    },
    attachable: ({ id }) => started(uploads).check(id),
    upload({ id, as, upload, name, bytes }, { use }) {
      // Its tab may close before a file's turn comes: it goes into the draft all the same.
      const closed = use(tabs).pull(id) ? undefined : use(tabs).written(id, as);
      const send = () => started(uploads).upload(id, upload, name, bytes, closed);
      return closed ? send() : use(tabs).sending(id, as, send);
    },
    cancelUpload({ id, upload }) {
      started(uploads).cancel(id, upload);
    },
    editing: ({ id, as, place, base }, { use }) =>
      use(tabs).sending(id, as, () => started(writer).editing(id, place, base)),
    edit: ({ id, as, place, text }, { use }) =>
      started(writer).keeping(id, as, place, text, () =>
        use(tabs).sending(id, as, () => started(writer).edit(id, place, text)),
      ),
    resolve: ({ id, as, thread, resolved }, { use }, { page }) =>
      use(tabs).sending(id, as, () => started(writer).resolve(id, thread, resolved, page)),
    remove: ({ id, as, thread, comment, asked }, { use }, { page }) =>
      use(tabs).sending(id, as, () => started(writer).remove(id, thread, comment, asked, page)),
  },
  start({ use, publish, database, cacheFolder }) {
    use(settings).declare(vim);
    use(settings).declare(threadsSetting);
    const service = use(tabs);
    const kept = new DraftStore(database);
    store = kept;
    const comparing = (id: string) => {
      const on = use(comparisons).onScreen(id);
      return on.kind === 'revisions' ? on.comparing : undefined;
    };
    const landing = new Landing({
      view: (id) => service.pull(id),
      clone: (id) => service.clone(id),
      comparing,
    });
    const writing = new Writer({
      poller: (login) => use(github).poller(login),
      view: (id) => service.pull(id),
      written: (id, login) => service.written(id, login),
      drafts: kept,
      pressed: new PressedStore(database),
      publish: (view) => publish('drafts', view),
      publishActs: (view) => publish('acts', view),
      undone: () => publish('undone', {}),
      publishJoined: (view) => publish('joined', view),
      found: (login, pull) => reads?.renamed(login, pull),
      landing,
      takeStart: (id) => service.takeStart(id),
      log: (line) => log(`writing: ${line}`),
      ahead: async (login) => (await use(github).client(login)).githubAhead(),
      catchesUp: catchesUp({ packaged: app.isPackaged, env: process.env }),
    });
    writer = writing;
    uploads = new Uploads({
      poller: (login) => use(github).poller(login),
      target: async (login, repo) => attachmentTarget(await use(github).client(login), repo),
      view: (id) => service.pull(id),
      ghToken: (login) => use(github).ghToken(login),
      publish: (progress) => publish('uploads', progress),
      log: (line) => log(`uploading: ${line}`),
    });
    commentable = new CommentableReads({
      view: (id) => service.pull(id),
      clone: (id) => service.clone(id),
      comparing,
      log: (line) => log(`commentable lines: ${line}`),
    });
    const threads = new ThreadReads({
      poller: (login) => use(github).poller(login),
      view: (id) => service.pull(id),
      onScreen: () => service.list().active,
      compared(id) {
        const on = use(comparisons).onScreen(id);
        if (on.kind !== 'revisions') return null;
        const { key, old, new: now } = on.comparing;
        // A revision compared from the base starts where it branched off.
        const from = old.head === now.base ? null : old.head;
        return { key, from, replayed: old.base !== now.base };
      },
      publishThreads: (sent) => publish('threads', sent),
      publishReview: (view) => publish('review', view),
      sends: {
        named: (login, pull, rows) => writing.named(login, pull, rows),
        taken: () => writing.taken(),
      },
      log: (line) => log(`threads: ${line}`),
    });
    reads = threads;
    const followWriting = (id: string) => {
      landing.heard(id);
      writing.follow(id);
      void writing.headShown(id);
    };
    stops.push(
      service.onPull((id) => {
        threads.follow(id);
        followWriting(id);
      }),
      service.onTabs(() => landing.closed()),
      use(github).onEvent((event) => {
        if (event.kind === 'removed') writing.forget(event.login);
      }),
      // The view shown reads its threads, the first time it's on screen.
      service.onTabs(({ active }) => {
        if (active !== undefined) threads.follow(active);
      }),
      use(comparisons).onChange((id) => {
        threads.compared(id);
      }),
    );
    for (const tab of service.list().tabs) {
      if (tab.kind !== 'pull') continue;
      threads.follow(tab.id);
      followWriting(tab.id);
    }
    // In a test run, GitHub's image hosts are the test's server, as GitHub itself is. A packaged
    // build always fetches from the hosts.
    const { images: stand } = githubSettings({ packaged: app.isPackaged, env: process.env });
    /** Who asks for what's attached to a post, and where it's sent. */
    const asking = {
      route: (address: URL) =>
        stand === undefined
          ? address.href
          : `${stand}/${address.host}${address.pathname}${address.search}`,
      acting(view: string) {
        const acting = use(tabs).pull(view)?.acting;
        return acting?.kind === 'account' ? acting.login : undefined;
      },
      async token(login: string) {
        return (await use(github).client(login)).token;
      },
      signatures,
    };
    keeping = startKept({
      asking: { ...asking, fetch },
      database,
      cacheFolder,
      github: use(github),
      clearing: use(clearing),
      changed: (bot) => publish('bots', bot),
      measured: (image) => publish('measured', image),
      log,
    });
    const { images } = keeping;
    const windowSession = session.fromPartition(windowPartition);
    stops.push(
      serveImages(windowSession, async (address): Promise<ServedImage | undefined> => {
        const asked = readImageAddress(address);
        if (asked === undefined) return undefined;
        try {
          return await images.load(asked);
        } catch (error) {
          // An image error names a host at most; anything else is Lo's own mistake.
          const why = error instanceof ImageError ? error.message : String(error);
          const what = asked.kind === 'post' ? 'an image' : `${asked.login}’s avatar`;
          log(`${what} wasn't shown: ${why}`);
          return undefined;
        }
      }),
    );
    const videos = new Videos({
      ...asking,
      fetch: fetchStreamed,
      stopped: (error) => log(`a video stopped: ${whyNot(error)}`),
    });
    stops.push(
      serveVideos(windowSession, async (address, range): Promise<ServedVideo | undefined> => {
        const asked = readVideoAddress(address);
        if (asked === undefined) return undefined;
        try {
          return await videos.open(asked, range);
        } catch (error) {
          log(`a video wasn't shown: ${whyNot(error)}`);
          return undefined;
        }
      }),
    );
  },
  async stop({ use }) {
    // What was pressed goes, before anything it needs stops, and no poll holds it up.
    use(github).finishing();
    await writer?.finish(quitLeft());
    for (const stop of stops.splice(0)) stop();
    reads?.stop();
    reads = undefined;
    writer?.stop();
    writer = undefined;
    store = undefined;
    uploads?.stop();
    uploads = undefined;
    commentable = undefined;
    // What an account removed just now had fetched goes before Lo does.
    await keeping?.stop();
    keeping = undefined;
  },
});
