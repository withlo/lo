// The merges the client never sends, however their path or query was written, and what it still does.

import { expect, test } from 'vitest';

import { GithubClient } from '../src/client.ts';
import { TypedDocumentString } from '../src/generated/graphql.ts';
import { unchecked } from '../src/json.ts';
import { Token } from '../src/token.ts';

const PULL = '/repos/rozed-dev/playground/pulls/1';

test('a merge other than through merge-async is never sent, whatever wrote its path', async () => {
  const sent: string[] = [];
  const client = new GithubClient({
    fetch: (input, init) => {
      const { method, url } = new Request(input, init);
      sent.push(`${method} ${new URL(url).pathname}`);
      return Promise.resolve(Response.json({ data: {} }));
    },
    token: new Token('gho_FAKE'),
  });
  const paths = [
    `${PULL}/merge`,
    ['', 'repos', 'rozed-dev', 'playground', 'pulls', 1, 'merge'].join('/'),
    `${PULL}/merge/`,
    `${PULL}/merge?merge_method=squash`,
    `${PULL}/merge-async/../merge`,
    `${PULL}/%6Derge`,
    '/repositories/42/pulls/1/merge',
    `https://api.github.com${PULL}/merge`,
  ];
  const refused = { detail: { kind: 'notSent' } };
  for (const path of paths) {
    await expect(client.send('PUT', path, {})).rejects.toMatchObject(refused);
  }
  const merge = new TypedDocumentString<unknown, { id: string }>(
    'mutation ($id: ID!) { mergePullRequest(input: { pullRequestId: $id }) { clientMutationId } }',
  );
  await expect(client.graphql(merge, { id: 'PR_1' })).rejects.toMatchObject(refused);
  expect(sent).toEqual([]);

  // Whether it merged, the merges Lo sends, and words that name the mutation all go.
  await client.get(`${PULL}/merge`, unchecked<unknown>);
  await client.send('PUT', `${PULL}/merge-async`, {});
  const comment = new TypedDocumentString<unknown, { body: string }>(
    'mutation ($body: String!) { addComment(input: { body: $body }) { clientMutationId } }',
  );
  await client.graphql(comment, { body: 'Why not mergePullRequest?' });
  expect(sent).toEqual([`GET ${PULL}/merge`, `PUT ${PULL}/merge-async`, 'POST /graphql']);
});
