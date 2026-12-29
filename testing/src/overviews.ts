/**
 * Answers an overview's text, asked for by its path in the overview's commit, for a cassette that
 * recorded it by its ID: Lo asks for it beside the commit's tree, which is what names the ID
 * (`testing/README.md`, "An overview's text").
 */

import {
  isObject,
  responseBody,
  type Interaction,
  type Json,
  type RecordedResponse,
} from './cassette.ts';

/** Where GitHub gives an overview's text by its path, in the commit the query names. */
const TEXT = /^\/repos\/[^/]+\/[^/]+\/contents\/(artifact\.md)$/;

/** The entries of `body`, a tree as GitHub lists one. */
function entries(body: Json | undefined): readonly Json[] {
  const tree = isObject(body) ? body['tree'] : undefined;
  return Array.isArray(tree) ? tree : [];
}

/**
 * GitHub's answer to a `GET` of `url`, where that asks for an overview's text and `recorded` has
 * the commit's tree, and the text by the ID it has there: as GitHub gives a file by its path.
 */
export function overviewText(
  url: URL,
  recorded: readonly Interaction[],
): RecordedResponse | undefined {
  const [, path] = TEXT.exec(url.pathname) ?? [];
  const commit = url.searchParams.get('ref');
  if (path === undefined || commit === null) return undefined;
  const git = `${url.origin}${url.pathname.replace(/\/contents\/.*$/, '/git')}`;
  const answered = (what: string) =>
    recorded.find(({ request, response }) => request.url === what && response.status === 200)
      ?.response;
  const tree = answered(`${git}/trees/${commit}?recursive=1`);
  const entry = entries(tree?.body).find((each) => isObject(each) && each['path'] === path);
  const sha = isObject(entry) ? entry['sha'] : undefined;
  const text = typeof sha === 'string' ? answered(`${git}/blobs/${sha}`) : undefined;
  if (sha === undefined || !text) return undefined;
  const bytes = Buffer.from(responseBody(text));
  return {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: {
      type: 'file',
      path,
      sha,
      size: bytes.length,
      encoding: 'base64',
      // GitHub breaks it into lines.
      content: bytes.toString('base64').replaceAll(/.{60}/g, '$&\n'),
    },
  };
}
