/**
 * Where files attached to posts are. GitHub signs an attachment's address anew in each rendering of
 * a post, for 5 minutes, and its path holds what its lasting address is made of. So an attachment
 * goes by one address however often its post is read.
 */

const SIGNED_HOST = 'private-user-images.githubusercontent.com';

/** Where attachments were until May 2023, and still are. */
export const OLD_HOST = 'user-images.githubusercontent.com';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/**
 * A signed address's path: who attached it, its number and its UUID, then what its file's name ends
 * in, as it was written there: `.png`, `.PNG`, or anything else.
 */
const SIGNED_PATH = new RegExp(`^/\\d{1,19}/(\\d{1,19})-(${UUID})[^/]*$`, 'i');

/** An attachment's path on github.com. */
const PATH = new RegExp(`^/user-attachments/assets/${UUID}$`);

/** The address an attachment had from May 2023, under the repo it was attached in. */
const REPO_PATH = new RegExp(`^/[\\w.-]+/[\\w.-]+/assets/\\d{1,19}/(${UUID})$`, 'i');

/**
 * The number from which an attachment is at an address on github.com; they count up. GitHub began to
 * put them there at about 236,959,000, on 2023-05-09. One from before may be on
 * `user-images.githubusercontent.com` alone, and those around then are at both.
 */
const FIRST_ON_GITHUB = 236_800_000;

/** Whether `url` is where GitHub serves an attachment only with a signature. */
export function isSignedAddress(url: URL): boolean {
  return url.hostname === SIGNED_HOST;
}

/** Whether `url` is where an attachment stays on github.com, which doesn't say what it is. */
export function isAttachment(url: URL): boolean {
  return url.hostname === 'github.com' && PATH.test(url.pathname);
}

/**
 * Where the attachment at `url` stays for good, when `url` is an address of one that doesn't, or
 * that GitHub has since moved. Undefined for any other address, and for a signed one that doesn't
 * say.
 */
export function lastingAddress(url: URL): string | undefined {
  if (isSignedAddress(url)) {
    const [, number, uuid] = SIGNED_PATH.exec(url.pathname) ?? [];
    if (uuid === undefined) return undefined;
    return Number(number) < FIRST_ON_GITHUB
      ? `https://${OLD_HOST}${url.pathname}`
      : attachment(uuid);
  }
  const uuid = url.hostname === 'github.com' ? REPO_PATH.exec(url.pathname)?.[1] : undefined;
  return uuid === undefined ? undefined : attachment(uuid);
}

/** Where the attachment `uuid` names is on github.com, which writes it in lowercase. */
function attachment(uuid: string): string {
  return `https://github.com/user-attachments/assets/${uuid.toLowerCase()}`;
}
