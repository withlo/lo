// Why something asked of GitHub failed, in the interface's words: one reason for each cause,
// whatever was asked, and none where the cause isn't known. GitHub's own text stays out of the
// reason: it goes behind Details, as it came. Nothing here calls Electron or GitHub.

import { GithubError, type GithubErrorDetail, type NetworkFailure } from '@lo/github';

/** Who asked, for the causes that name them. */
export interface Asker {
  /** The account it was asked as. */
  readonly login: string;
  /** The repo's owner, which single sign-on and an organization's approval name. */
  readonly owner?: string | undefined;
}

/** What GitHub failing says, where GitHub's own text says why. */
const RETURNED = 'GitHub returned an error.';

/** Where this computer keeps an account's sign-in. */
const KEPT_IN = process.platform === 'linux' ? 'the keyring' : 'the Keychain';

/** A number of minutes or hours, as a clock writes it: "05". */
function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

/** A clock time as the interface writes it: "14:05". */
export function clock(at: number): string {
  const time = new Date(at);
  return `${twoDigits(time.getHours())}:${twoDigits(time.getMinutes())}`;
}

/** The reason for a request that got no answer, as far as Lo can tell why. */
function networkCause(failure: NetworkFailure): string {
  switch (failure) {
    case 'offline':
      return 'Offline.';
    case 'tunnel':
      return 'The proxy couldn’t connect to GitHub.';
    case 'lost':
      return 'GitHub didn’t respond.';
    // A certificate or a proxy's refusal, which can't be told apart; or anything else.
    case 'refused':
    case 'unknown':
      return '';
    default:
      failure satisfies never;
      return '';
  }
}

/** The reason for `detail`'s cause, or none where the cause isn't known. */
export function causeOfDetail(detail: GithubErrorDetail, { login, owner }: Asker): string {
  switch (detail.kind) {
    case 'unauthorized':
      return `${login} is signed out.`;
    case 'ssoRequired':
      return owner === undefined ? '' : `${owner} requires single sign-on.`;
    case 'oauthAppRestricted': {
      const org = detail.org ?? owner;
      return org === undefined ? '' : `${org} hasn’t approved Lo.`;
    }
    case 'rateLimited':
      return detail.reset === undefined
        ? 'GitHub’s rate limit was reached.'
        : `GitHub’s rate limit resets at ${clock(detail.reset * 1000)}.`;
    case 'notFound':
      return `It doesn’t exist, or ${login} can’t see it.`;
    case 'network':
      return networkCause(detail.failure);
    case 'tokenUnavailable':
      return `${login}’s sign-in can’t be read from ${KEPT_IN}.`;
    case 'api':
    case 'graphql':
    case 'inconsistent':
    case 'decode':
      return RETURNED;
    case 'notSent':
      return detail.message;
    case 'refusedUrl':
      return '';
    default:
      detail satisfies never;
      return '';
  }
}

/** The reason for `error`'s cause, or none where the cause isn't known. */
export function causeOf(error: unknown, asker: Asker): string {
  return error instanceof GithubError ? causeOfDetail(error.detail, asker) : '';
}

/**
 * Whether GitHub refused a read since the account that asked can't see what it read, or isn't let:
 * asking again as it is no use until someone gives it access.
 */
export function refusesAccess(error: unknown): boolean {
  if (!(error instanceof GithubError)) return false;
  const { detail } = error;
  switch (detail.kind) {
    case 'notFound':
    case 'ssoRequired':
    case 'oauthAppRestricted':
      return true;
    case 'api':
      return detail.status === 403;
    case 'graphql':
      return detail.errors.some(({ type }) => type === 'FORBIDDEN');
    case 'unauthorized':
    case 'tokenUnavailable':
    case 'rateLimited':
    case 'network':
    case 'inconsistent':
    case 'decode':
    case 'refusedUrl':
    case 'notSent':
      return false;
    default:
      detail satisfies never;
      return false;
  }
}

/** How many reads in a row GitHub refuses an account before Lo gives up on it: one may be a slip. */
export const REFUSALS = 2;

/**
 * Why `error` happened, for the reader: its cause's reason, or nothing where the cause isn't known.
 * GitHub's own text never joins it: that's {@link rawOf}'s, which only Details shows.
 */
export function explained(error: unknown, asker: Asker): string {
  return causeOf(error, asker);
}

/** What `error` said, as it came: GitHub's own text, for Details. */
export function rawOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
