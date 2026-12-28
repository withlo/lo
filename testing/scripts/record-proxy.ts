// Records a cassette from the app: a proxy standing in for GitHub that forwards each request to
// GitHub as the test organization's bot, and records it.
//
//   LO_FIXTURE_TOKEN_FILE=<file holding the bot's token> \
//     node testing/scripts/record-proxy.ts <cassette> <repository> <pull requests> <description>
//
// It prints the address to start Lo with as LO_GITHUB, with a stand-in token in
// LO_TEST_TOKEN_FILE: the proxy signs every request with the bot's token, so Lo never holds it.
// GitHub's image hosts are forwarded and recorded too, each under /images/<host>/, with only an
// attachment's address on github.com signed, and signed addresses redacted.
// <pull requests> are the open ones the cassette is about, by number, such as 94,95: lists of the
// repository's have only those, for Lo and in the cassette. For a repository whose whole list the
// cassette needs, it's `all`.
// Drive Lo through what the cassette should hold, then stop the proxy with Ctrl+C, or by closing
// its input, to write the cassette. Nothing that writes to GitHub is sent unless LO_RECORD_WRITES=1
// is set, for a recording of what Lo writes. testing/README.md has the details.

import { readFileSync } from 'node:fs';

import { cassetteDir } from '../src/cassette.ts';
import { startRecordingProxy } from '../src/proxy.ts';
import { checkRecordingAccount } from '../src/record.ts';

const [name, repo, about, description] = process.argv.slice(2);
if (!name || !repo || !about || !description || !/^(?:all|[1-9]\d*(?:,[1-9]\d*)*)$/.test(about)) {
  console.error(
    'Usage: node testing/scripts/record-proxy.ts <cassette> <repository> <pull requests, such as 94,95, or all> <description>',
  );
  process.exit(2);
}
const pulls = about === 'all' ? undefined : about.split(',').map(Number);
const tokenFile = process.env['LO_FIXTURE_TOKEN_FILE'];
if (!tokenFile) {
  console.error("Set LO_FIXTURE_TOKEN_FILE to a file holding the bot's token.");
  process.exit(2);
}
const token = readFileSync(tokenFile, 'utf8').trim();
await checkRecordingAccount(fetch, token);

const writes = process.env['LO_RECORD_WRITES'] === '1';
const proxy = await startRecordingProxy({ dir: cassetteDir(name), token, writes, pulls });
console.log(`LO_GITHUB=${new URL(proxy.urls.api).origin}`);
if (writes) console.log('Writes to GitHub are sent and recorded.');

let finishing = false;
const finish = async () => {
  if (finishing) return;
  finishing = true;
  await proxy.finish({ description, repo });
  for (const failure of proxy.failures) console.error(`not recorded: ${failure}`);
  console.log(`${name}: recorded`);
  process.exit(proxy.failures.length > 0 ? 1 : 0);
};
process.on('SIGINT', () => void finish());
process.on('SIGTERM', () => void finish());
process.stdin.on('end', () => void finish());
process.stdin.resume();
