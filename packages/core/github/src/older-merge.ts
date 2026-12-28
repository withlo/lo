// The merges Lo never asks GitHub for, refused where every request leaves, whatever wrote its path:
// `PUT /pulls/{number}/merge`, which lets an admin past rules that aren't met, without asking, where a
// branch protection exempts admins, and GraphQL's `mergePullRequest`, untried there. Lo merges only
// through `merge-async` (`docs/design.md`, "As it's sent").

import { GithubError } from './errors.ts';

/** The path of the older merge endpoint, by its repository's name or its ID. */
const PATH = /\/pulls\/+[^/]+\/+merge\/*$/i;

/** The mutation, by any name its query gives it. */
const MUTATION = /\bmergePullRequest\b/;

/** `path` as GitHub reads it: with each character written out. */
function written(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** The query a GraphQL request's `body` runs, or all of it where it isn't one Lo can read. */
function queryIn(body: string): string {
  try {
    const query: unknown = Reflect.get(Object(JSON.parse(body)), 'query');
    return typeof query === 'string' ? query : body;
  } catch {
    return body;
  }
}

/**
 * Fails a request that would merge a pull request in either way, before it's sent: nothing was. Asking
 * whether one has merged, a `GET` of the same path, goes, and so does a comment that names the
 * mutation.
 */
export function refuseOlderMerge(
  method: string,
  url: string,
  body: string | Uint8Array | undefined,
): void {
  if (method === 'GET' || method === 'HEAD') return;
  const path = written(new URL(url).pathname);
  let merges = PATH.test(path);
  if (!merges && body !== undefined && /\/graphql\/*$/i.test(path)) {
    const text = typeof body === 'string' ? body : new TextDecoder().decode(body);
    merges = MUTATION.test(text) && MUTATION.test(queryIn(text));
  }
  if (!merges) return;
  throw new GithubError({ kind: 'notSent', message: 'Lo merges only through merge-async' });
}
