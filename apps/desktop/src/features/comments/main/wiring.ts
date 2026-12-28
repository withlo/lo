// The images in posts, and avatars, as main serves them, with all that's kept of them from run to
// run: the pictures (`./pictures.ts`), where bots' are (`./bots.ts`), and how big posts' images are
// (`./sizes.ts`). What lets go of that is here too: an account removed, and the cache cleared.

import type { Database } from '../../../main/database.ts';
import type { GithubAccess } from '../../accounts/service.ts';
import type { CacheClearing } from '../../settings/service.ts';
import { measuredImage, type BotPicture, type MeasuredImage } from '../contract.ts';
import { askGitHub, BotPictures, BotTable, type BotAccounts } from './bots.ts';
import { Images, type ImagesOptions } from './images.ts';
import { PictureFiles } from './pictures.ts';
import { SizeTable } from './sizes.ts';

export interface ServedImagesOptions {
  /** Who asks for an image, and where it's fetched from. */
  readonly asking: Pick<ImagesOptions, 'fetch' | 'acting' | 'token' | 'signatures' | 'route'>;
  readonly database: Database;
  /** The folder the pictures are kept in. */
  readonly folder: string;
  readonly github: BotAccounts & Pick<GithubAccess, 'onEvent'>;
  readonly clearing: CacheClearing;
  /** A bot's picture changed from the one drawn, so every window draws it again. */
  readonly changed: (bot: BotPicture) => void;
  readonly measured: (image: MeasuredImage) => void;
  readonly log: (line: string) => void;
}

/** Images, being served. */
export interface ServedImages {
  readonly images: Images;
  /** How big each image in a post is, for those measured. */
  sizes(): MeasuredImage[];
  /** Stops listening. Resolves once what's being kept or deleted is. */
  stop(): Promise<void>;
}

export function startImages(options: ServedImagesOptions): ServedImages {
  const { asking, database, folder, github, clearing, changed, measured, log } = options;
  const keptBots = new BotTable(database);
  const sizes = new SizeTable(database);
  const pictures = new PictureFiles({ folder, log });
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
        images.forgetAccount(event.login);
        sizes.clear();
        images.measureAgain();
      }
    }),
    clearing.onClear(
      async () => {
        const cleared = images.clear();
        try {
          keptBots.clear();
          sizes.clear();
        } finally {
          await cleared;
        }
      },
      () => pictures.room(),
    ),
  ];
  github
    .accounts()
    .then((accounts) => pictures.sweep(accounts.map(({ account }) => account.login)))
    .catch((error: unknown) => log(`Lo's accounts weren't read: ${String(error)}`));
  return {
    images,
    sizes: () => sizes.all(),
    async stop() {
      for (const stop of stops) stop();
      await pictures.settled();
    },
  };
}
