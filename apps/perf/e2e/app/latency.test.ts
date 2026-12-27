import { expect, test } from 'vitest';

import { asGitHub, tripOf } from './latency.ts';

test('takes as long as GitHub did, by what a request reads and whose repository it is', () => {
  const latency = asGitHub('kubernetes');
  const get = (path: string) => latency({ path });
  const ask = (operation: string, owner: string) =>
    latency({ path: '/graphql', operation, variables: { owner } });

  expect(ask('ReviewThreads', 'kubernetes')).toBeGreaterThan(4000);
  expect(ask('ReviewThreads', 'acme')).toBeLessThan(400);
  expect(get('/repos/kubernetes/kubernetes')).toBeGreaterThan(get('/repos/acme/app'));
  expect(get('/repos/kubernetes/kubernetes/pulls?state=open&page=2')).toBeGreaterThan(
    get('/repos/kubernetes/kubernetes/pulls/1'),
  );
  expect(get('/user')).toBe(tripOf('github'));
});

test('reads --latency as a number of milliseconds', () => {
  expect(tripOf('800')).toBe(800);
});
