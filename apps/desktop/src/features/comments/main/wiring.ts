// What's kept of comments from run to run: posts as GitHub rendered them (`./renderings.ts`), and the
// images main serves, in posts and as avatars: the pictures (`./kept.ts`), where bots' are
// (`./bots.ts`), and how big posts' images are (`./sizes.ts`). What lets go of that is here too: an
// account removed, and the cache cleared.

import type { Database } from '../../../main/database.ts';
import type { GithubAccess } from '../../accounts/service.ts';
import type { CacheClearing } from '../../settings/service.ts';
import { measuredImage, type BotPicture, type MeasuredImage } from '../contract.ts';
import { askGitHub, BotPictures, BotTable, type BotAccounts } from './bots.ts';
import { Images, type ImagesOptions } from './images.ts';
import { KeptFiles, PICTURES, RENDERINGS } from './kept.ts';
import { Renderings } from './renderings.ts';
import { SizeTable } from './sizes.ts';

export interface KeptOptions {
  /** Who asks for an image, and where it's fetched from. */
  readonly asking: Pick<ImagesOptions, 'fetch' | 'acting' | 'token' | 'signatures' | 'route'>;
  readonly database: Database;
  /** Lo's cache folder, which holds a folder of posts and one of pictures. */
  readonly cacheFolder: string;
  readonly github: BotAccounts & Pick<GithubAccess, 'onEvent'>;
  readonly clearing: CacheClearing;
  /** A bot's picture changed from the one drawn, so every window draws it again. */
  readonly changed: (bot: BotPicture) => void;
  readonly measured: (image: MeasuredImage) => void;
  readonly log: (line: string) => void;
}

/** What's kept, and the images served from it. */
export interface Kept {
  readonly renderings: Renderings;
  readonly images: Images;
  /** How big each image in a post is, for those measured. */
  sizes(): MeasuredImage[];
  /** Stops listening. Resolves once what's being kept or deleted is. */
  stop(): Promise<void>;
}

export function startKept(options: KeptOptions): Kept {
  const { asking, database, cacheFolder, github, clearing, changed, measured, log } = options;
  const keptBots = new BotTable(database);
  const sizes = new SizeTable(database);
  const pictures = new KeptFiles(PICTURES, { cacheFolder, log });
  const posts = new KeptFiles(RENDERINGS, { cacheFolder, log });
  const renderings = new Renderings(posts);
  const bots = new BotPictures({
    ask: (login) => askGitHub(github, login),
    kept: keptBots,
    // A picture that moved is fetched anew, and drawn again.
    changed(login) {
      images.forgetBot(login);
      changed({ login });
    },
  });
  const images = new Images({
    ...asking,
    botPicture: (login) => bots.picture(login),
    botMissing: (login, address) => bots.missing(login, address),
    pictures,
    measured(image) {
      // Whatever goes wrong here, the image is shown all the same, and measured again the next time.
      try {
        // An SVG may say it's longer than the window takes, and an address may be too long to keep.
        if (!measuredImage.safeParse(image).success) return;
        measured(image);
        sizes.keep(image);
      } catch (error) {
        log(`an image's size wasn't kept: ${String(error)}`);
      }
    },
  });
  const stops = [
    github.onEvent((event) => {
      // An account added, or signed in again, may ask what the others couldn't.
      if (event.kind === 'added') bots.release();
      else if (event.kind === 'removed') {
        renderings.forgetAccount(event.login);
        images.forgetAccount(event.login);
        sizes.clear();
        images.measureAgain();
      }
    }),
    clearing.onClear(
      async () => {
        const cleared = Promise.all([renderings.clear(), images.clear()]);
        try {
          keptBots.clear();
          sizes.clear();
        } finally {
          await cleared;
        }
      },
      async () => (await posts.room()) + (await pictures.room()),
    ),
  ];
  github
    .accounts()
    .then((accounts) => {
      const logins = accounts.map(({ account }) => account.login);
      for (const files of [posts, pictures]) files.sweep(logins);
    })
    .catch((error: unknown) => log(`Lo's accounts weren't read: ${String(error)}`));
  return {
    renderings,
    images,
    sizes: () => sizes.all(),
    async stop() {
      for (const stop of stops) stop();
      await Promise.all([posts.settled(), pictures.settled()]);
    },
  };
}
