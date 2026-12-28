// Where each pull request's diff started, kept in the database by account and pull request.

import { PullRef } from '@lo/github';
import { expect, it } from 'vitest';

import { openDatabase, type Database } from '../../../main/database.ts';
import { migrate } from '../../../main/migrations.ts';
import { KEPT_STARTS, Starts, type Start } from './starts.ts';

// The feature's migrations, named by their paths in the app, as main finds them.
const migrations = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../migrations/*.sql', {
      eager: true,
      query: '?raw',
      import: 'default',
    }),
  ).map(([path, sql]) => [path.replace(/^\.\.\//, '/src/features/tab/'), sql]),
);

function database(): Database {
  const opened = openDatabase(':memory:');
  migrate(opened, migrations);
  return opened;
}

const PULL = new PullRef('rozed-dev', 'e2e', 84);
const LAYER: Start = {
  head: 'a'.repeat(40),
  base: { branch: 'stack/root', sha: 'b'.repeat(40) },
  from: 'c'.repeat(40),
  below: 'stack/b',
};

it('keeps the last start of each pull request for each account, in any case, for a Lo started again', () => {
  const opened = database();
  const starts = new Starts(opened);
  expect(starts.get('rozed-bot', PULL)).toBeUndefined();
  starts.keep('rozed-bot', PULL, { ...LAYER, head: 'd'.repeat(40) }, 1);
  starts.keep('Rozed-Bot', new PullRef('Rozed-Dev', 'E2E', 84), LAYER, 2);
  const onItsBase = { ...LAYER, from: undefined, below: undefined };
  starts.keep('elle-kzn', PULL, onItsBase, 3);
  const again = new Starts(opened);
  expect(again.get('rozed-bot', PULL)).toEqual(LAYER);
  expect(again.get('elle-kzn', PULL)).toEqual(onItsBase);
  expect(again.get('rozed-bot', new PullRef('rozed-dev', 'e2e', 85))).toBeUndefined();

  again.forget('ROZED-BOT');
  expect(again.get('rozed-bot', PULL)).toBeUndefined();
  expect(again.get('elle-kzn', PULL)).toBeDefined();
});

it('keeps only the newest', () => {
  const starts = new Starts(database());
  for (let number = 1; number <= KEPT_STARTS + 1; number += 1) {
    starts.keep('rozed-bot', new PullRef('rozed-dev', 'e2e', number), LAYER, number);
  }
  const at = (number: number) => starts.get('rozed-bot', new PullRef('rozed-dev', 'e2e', number));
  expect(at(1)).toBeUndefined();
  expect(at(2)).toEqual(LAYER);
  expect(at(KEPT_STARTS + 1)).toEqual(LAYER);
});
