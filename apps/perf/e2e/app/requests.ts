// How the app's requests followed one another as it opened a pull request: how many there were, how
// many were asked twice, how many had to wait for the one before, and the picture of it.

import type { MadeRequest } from '@lo/testing/github';

/** What a request asks for: the same for two that ask for the same thing. */
export function asks(request: MadeRequest): string {
  return request.operation === undefined
    ? `${request.method} ${request.path}`
    : `${request.operation} ${JSON.stringify(request.variables)}`;
}

/** Requests that aren't pictures, which a page draws without. */
export const reads = (requests: readonly MadeRequest[]): MadeRequest[] =>
  requests.filter((each) => !each.path.startsWith('/images/'));

/** How many of `requests` ask for what an earlier one asked for. */
export function askedTwice(requests: readonly MadeRequest[]): number {
  return requests.length - new Set(requests.map(asks)).size;
}

/** The longest run of requests that each began only once the one before had its answer. */
export function oneAfterAnother(requests: readonly MadeRequest[]): number {
  const runs = requests.map(() => 1);
  let longest = 0;
  for (const [index, request] of requests.entries()) {
    for (let earlier = 0; earlier < index; earlier++) {
      const ended = requests[earlier]!.ended;
      if (ended !== undefined && ended <= request.started) {
        runs[index] = Math.max(runs[index]!, runs[earlier]! + 1);
      }
    }
    longest = Math.max(longest, runs[index]!);
  }
  return longest;
}

const WIDTH = 64;

/** The requests as bars on one clock from `from`, one a line, for the report. */
export function waterfall(requests: readonly MadeRequest[], from: number): string {
  const end = Math.max(...requests.map((each) => each.ended ?? each.started), from + 1);
  const at = (time: number) => Math.round(((time - from) / (end - from)) * WIDTH);
  return requests
    .map((request) => {
      const start = at(request.started);
      const bar = '█'.repeat(Math.max(1, at(request.ended ?? end) - start));
      const name = (request.operation ?? `${request.method} ${request.path}`)
        .replace(/[0-9a-f]{40}/, (oid) => oid.slice(0, 7))
        .replace(/^GET \/repos\/[^/]+\/[^/]+/, 'GET …')
        .slice(0, 60);
      const time = String(request.started - from).padStart(6);
      const size = `${((request.bytes ?? 0) / 1000).toFixed(0)} kB`.padStart(8);
      return `${time} ${(' '.repeat(start) + bar).padEnd(WIDTH + 1)} ${size}  ${name}`;
    })
    .join('\n');
}
