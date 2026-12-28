/**
 * Cuts a repository's list of open pull requests down to the few a cassette is about. The test
 * organization's repository has hundreds, one or more for every fixture, and Lo reads the whole list
 * as it opens a pull request: a recording from the app would hold all of them, several times over,
 * for a test that looks at one.
 */

import { graphqlBody, isObject, parseJson, utf8, type Json } from './cassette.ts';

/** A repository's pull requests in the REST API, by the repository's name or, in a `Link`, its ID. */
const REST_LIST = /^\/(?:repos\/[^/]+\/[^/]+|repositories\/\d+)\/pulls$/;

/** The GraphQL query that lists a repository's open pull requests. */
const LIST_QUERY = 'OpenPullRequests';

interface JsonObject {
  [key: string]: Json;
}

/**
 * `fetch`, which answers a request for a repository's open pull requests as GitHub would if it had
 * none but those numbered `numbers`: in one page, with no `Link` to another. GitHub is asked for all
 * its pages, since the one a pull request is on moves as others are opened. Every other answer is
 * GitHub's own, one that the list hasn't changed (`304`) among them, and so is every answer without
 * `numbers`.
 */
export function onlyPulls(
  fetch: typeof globalThis.fetch,
  numbers: readonly number[] | undefined,
): typeof globalThis.fetch {
  if (!numbers) return fetch;
  const kept = (nodes: Json | undefined): Json[] =>
    (Array.isArray(nodes) ? nodes : []).filter(
      (node) => isObject(node) && numbers.some((number) => number === node['number']),
    );

  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const body = new Uint8Array(await request.clone().arrayBuffer());
    const query = graphqlBody(url, () => utf8(body));
    const list = request.method === 'GET' && listsOpen(url);
    // What asks for the pages after the first, signed as the first is.
    const headers = new Headers(request.headers);
    headers.delete('if-none-match');
    const response = await fetch(request);
    if (response.status !== 200) return response;

    if (list) {
      const pulls: Json[] = [];
      for (let page = response.clone(); ;) {
        pulls.push(...kept(await jsonOf(page)));
        const next = nextOf(page);
        if (next === undefined) return answered(response, pulls);
        page = await fetch(next, { headers });
      }
    }
    if (query?.operationName === LIST_QUERY && isObject(query.variables)) {
      const answer = await jsonOf(response.clone());
      const open = connection(answer, 'pullRequests');
      if (!open) return response;
      const nodes = kept(open['nodes']);
      for (let after = cursorOf(open); after !== undefined;) {
        const variables = { ...query.variables, after, merged: 0 };
        const asked = JSON.stringify({ ...query, variables });
        const page = await jsonOf(await fetch(url, { method: 'POST', headers, body: asked }));
        const more = connection(page, 'pullRequests');
        if (!more) throw new Error(`GitHub’s answer to ${LIST_QUERY} after ${after} holds no list`);
        nodes.push(...kept(more['nodes']));
        after = cursorOf(more);
      }
      Object.assign(open, {
        totalCount: nodes.length,
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes,
      });
      const merged = connection(answer, 'mergedPullRequests');
      if (merged) merged['nodes'] = kept(merged['nodes']);
      return answered(response, answer);
    }
    return response;
  };
}

/** Whether `url` is a repository's list of all its open pull requests, not of a branch's. */
function listsOpen({ pathname, searchParams }: URL): boolean {
  return (
    REST_LIST.test(pathname) &&
    (searchParams.get('state') ?? 'open') === 'open' &&
    !searchParams.has('head') &&
    !searchParams.has('base')
  );
}

/** The JSON `response` holds, which must be a page of the list. */
async function jsonOf(response: Response): Promise<Json> {
  if (response.status !== 200) {
    throw new Error(`GitHub answered ${response.status} for a page of open pull requests`);
  }
  return parseJson(await response.text());
}

/** The address of the page after `page`, by its `Link`. */
function nextOf(page: Response): string | undefined {
  return /<([^>]+)>; rel="next"/.exec(page.headers.get('link') ?? '')?.[1];
}

/** `response` with `body` in place of its own, all in one page. */
function answered(response: Response, body: Json): Response {
  const headers = new Headers(response.headers);
  headers.delete('link');
  const { status, statusText, url } = response;
  const copy = new Response(JSON.stringify(body), { status, statusText, headers });
  Object.defineProperty(copy, 'url', { value: url });
  return copy;
}

/** The connection `name` of the repository a GraphQL answer holds. */
function connection(answer: Json, name: string): JsonObject | undefined {
  const data = isObject(answer) ? answer['data'] : undefined;
  const repository = isObject(data) ? data['repository'] : undefined;
  const found = isObject(repository) ? repository[name] : undefined;
  return isObject(found) ? found : undefined;
}

/** The cursor the page after `list` starts at, if there is one. */
function cursorOf(list: JsonObject): string | undefined {
  const info = list['pageInfo'];
  if (!isObject(info) || info['hasNextPage'] !== true) return undefined;
  const cursor = info['endCursor'];
  return typeof cursor === 'string' ? cursor : undefined;
}
