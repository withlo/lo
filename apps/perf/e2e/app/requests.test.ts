import type { MadeRequest } from '@lo/testing/github';
import { expect, test } from 'vitest';

import { askedTwice, oneAfterAnother, reads, waterfall } from './requests.ts';

const get = (path: string, started: number, ended: number): MadeRequest => ({
  method: 'GET',
  path,
  started,
  ended,
});
const ask = (operation: string, variables: object, started: number, ended: number) => ({
  method: 'POST',
  path: '/graphql',
  operation,
  variables,
  started,
  ended,
});

test('counts only the requests that waited for another', () => {
  // Two at once, one after both, and one that began while that one ran.
  const requests = [get('/a', 0, 10), get('/b', 0, 12), get('/c', 12, 20), get('/d', 15, 30)];

  expect(oneAfterAnother(requests)).toBe(2);
  expect(oneAfterAnother([...requests, get('/e', 30, 40)])).toBe(3);
  expect(oneAfterAnother([])).toBe(0);
});

test('knows a request asked twice by what it asks for', () => {
  const requests = [
    get('/repos/a/b', 0, 1),
    get('/repos/a/b', 2, 3),
    ask('Timeline', { number: 1 }, 0, 1),
    ask('Timeline', { number: 2 }, 0, 1),
    ask('Timeline', { number: 2 }, 0, 1),
  ];

  expect(askedTwice(requests)).toBe(2);
});

test('leaves pictures out of what it reads', () => {
  expect(reads([get('/images/avatars/1', 0, 1), get('/user', 0, 1)])).toEqual([get('/user', 0, 1)]);
});

test('draws the requests on one clock', () => {
  const lines = waterfall([get('/repos/a/b/pulls/1', 100, 200), get('/user', 200, 300)], 100);

  expect(lines.split('\n')).toEqual([
    `     0 ${'█'.repeat(32).padEnd(65)}     0 kB  GET …/pulls/1`,
    `   100 ${' '.repeat(32)}${'█'.repeat(32)}      0 kB  GET /user`,
  ]);
});
