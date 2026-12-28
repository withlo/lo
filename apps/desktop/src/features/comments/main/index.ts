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
// An image or a video in a post is fetched, and kept, as the account its pull request's tab acts
// as, whose token goes only to GitHub's address for an attachment. And the files attached to
// comments, uploaded as the window hands them over (`./uploads.ts`).

import { attachmentTarget } from '@lo/github';
import { app, net, session } from 'electron';

import { readImageAddress } from '../../../ipc/images.ts';
import { readVideoAddress } from '../../../ipc/media.ts';
import { githubSettings } from '../../../main/environment.ts';
import { defineFeature } from '../../../main/features.ts';
import { netFetch } from '../../../main/fetch.ts';
import { windowPartition } from '../../../main/policy.ts';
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
import { tabs } from '../../tab/service.ts';
import { contract } from '../contract.ts';
import { bodies, drafts, reviews } from '../service.ts';
import { threads as threadsSetting, vim } from '../settings.ts';
import { openAgain } from './again.ts';
import { readBodies } from './bodies.ts';
import { askGitHub, BotPictures, BotTable } from './bots.ts';
import { CommentableReads } from './commentable.ts';
import { DraftStore } from './drafts.ts';
import { Landing } from './landing.ts';
import { IMAGE_LIMITS, ImageError, Images } from './images.ts';
import { PictureTable } from './pictures.ts';
import { Signatures } from './signatures.ts';
import { SizeTable } from './sizes.ts';
import { summaries } from './summary.ts';
import { ThreadReads } from './threads.ts';
import { Uploads } from './uploads.ts';
import { VideoError, Videos } from './videos.ts';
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

/**
 * How long Lo waits, as it quits, for the writes pressed before: a moment less than a feature may
 * take to stop, so it stops as it should.
 */
const QUIT_WAIT = 4_500;

let reads: ThreadReads | undefined;
let writer: Writer | undefined;
let commentable: CommentableReads | undefined;
let store: DraftStore | undefined;
let uploads: Uploads | undefined;
let sizes: SizeTable | undefined;
/** The addresses GitHub signed in the posts read last, for the images and videos in them. */
const signatures = new Signatures();
const stops: (() => void)[] = [];

/** What `start` made, for a handler: the window asks nothing before main has started. */
function started<T>(made: T | undefined): T {
  if (made === undefined) throw new Error('The comments feature hasn’t started.');
  return made;
}

export default defineFeature(contract, {
  uses: [github, tabs, comparisons, settings, clearing],
  provide: (context) => [
    provides(bodies, {
      read: (id, posts, options) =>
        readBodies(
          {
            pull: (view) => context.use(tabs).pull(view),
            poller: (login) => context.use(github).poller(login),
            signatures,
          },
          id,
          posts,
          options,
        ),
    }),
    // For the submit dialog: your pending review, a turn among the writes, and its summary.
    provides(reviews, {
      current: (id) => reads?.current(id) ?? { threads: undefined, review: undefined },
      inTurn: (id, write) => started(writer).inTurn(id, write),
    }),
    provides(
      drafts,
      summaries(() => started(store)),
    ),
  ],
  handlers: {
    async bodies({ id, posts, description }, { use }) {
      const read = await use(bodies).read(id, posts, { description });
      return {
        description: read.description ?? null,
        posts: [...read.bodies].map(([post, html]) => ({ id: post, html })),
        gone: read.gone,
      };
    },
    sizes: () => started(sizes).all(),
    measured({ images }) {
      started(sizes).keep(images);
    },
    current: ({ id }) => ({
      ...(reads?.current(id) ?? { threads: undefined, review: undefined }),
      drafts: writer?.draftsOf(id),
    }),
    reread({ id }) {
      reads?.reread(id);
    },
    draft({ id, as, place, text, home }) {
      started(writer).save(id, as, place, text, home);
    },
    discard({ id, as, place }) {
      started(writer).discard(id, as, place);
    },
    openAgain: ({ id, as }, { use }) => openAgain(use(tabs), started(writer).wrote(id, as)),
    commentable: ({ id, commit, path, previous }) =>
      started(commentable).read(id, commit, path, previous),
    send: ({ id, as, place, text, how }, { use }) =>
      started(writer).keeping(id, as, place, text, () =>
        use(tabs).sending(id, as, () => started(writer).send(id, place, text, how)),
      ),
    check({ id, place }) {
      started(writer).check(id, place);
    },
    checkAct({ id, node }) {
      started(writer).checkAct(id, node);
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
    resolve: ({ id, as, thread, resolved }, { use }) =>
      use(tabs).sending(id, as, () => started(writer).resolve(id, thread, resolved)),
    remove: ({ id, as, thread, comment, asked }, { use }) =>
      use(tabs).sending(id, as, () => started(writer).remove(id, thread, comment, asked)),
  },
  start({ use, publish, database }) {
    use(settings).declare(vim);
    use(settings).declare(threadsSetting);
    const service = use(tabs);
    const kept = new DraftStore(database);
    store = kept;
    const comparing = (id: string) => {
      const on = use(comparisons).onScreen(id);
      return on.kind === 'revisions' ? on.comparing.new : undefined;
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
      publish: (view) => publish('drafts', view),
      publishActs: (view) => publish('acts', view),
      publishJoined: (view) => publish('joined', view),
      landing,
      log: (line) => log(`writing: ${line}`),
      ahead: async (login) => (await use(github).client(login)).githubAhead(),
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
      poller: (login) => use(github).poller(login),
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
      publishThreads: (view) => publish('threads', view),
      publishReview: (view) => publish('review', view),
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
      service.onTabs(() => {
        commentable?.forgetClosed();
        landing.forgetClosed();
      }),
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
    const keptBots = new BotTable(database);
    const keptPictures = new PictureTable(database, { log });
    const keptSizes = new SizeTable(database);
    sizes = keptSizes;
    const bots = new BotPictures({
      ask: (login) => askGitHub(use(github), login),
      kept: keptBots,
      // A picture that moved is fetched anew, and drawn again, in every window.
      changed(slug) {
        images.forgetBot(slug);
        publish('bots', { login: slug });
      },
    });
    stops.push(
      // An account added, or signed in again, may ask what the others couldn't.
      use(github).onEvent((event) => {
        if (event.kind === 'added') bots.release();
        else if (event.kind === 'removed') {
          images.forgetAccount(event.login);
          keptSizes.clear();
        }
      }),
      // Pictures, where bots' are, and how big images are, go with the rest of the cache.
      use(clearing).onClear(() => {
        keptBots.clear();
        keptPictures.clear();
        keptSizes.clear();
      }),
    );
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
    const images = new Images({
      ...asking,
      fetch,
      botPicture: (login) => bots.picture(login),
      botMissing: (login, address) => bots.missing(login, address),
      pictures: keptPictures,
    });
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
    await writer?.finish(QUIT_WAIT);
    for (const stop of stops.splice(0)) stop();
    reads?.stop();
    reads = undefined;
    writer?.stop();
    writer = undefined;
    store = undefined;
    uploads?.stop();
    uploads = undefined;
    commentable = undefined;
  },
});
