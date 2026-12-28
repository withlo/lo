// Every GraphQL query is valid against GitHub's vendored schema, as the GraphQL spec validates it:
// code generation checks fields, but not argument names or variable types, so a query GitHub would
// reject fails here instead. `scripts/update-github-schema.ts` runs these after a schema refresh.
// And every query a cassette recorded is one of these files, so no recording outlives its query, and
// what a write answers with has the fields the read of it does.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cassette, fixturesDir, queryHash, WHOLE_LIST } from '@lo/testing';
import {
  buildSchema,
  Kind,
  parse,
  print,
  validate,
  visit,
  type FieldNode,
  type FragmentDefinitionNode,
  type SelectionSetNode,
} from 'graphql';
import { expect, test } from 'vitest';

import * as generated from '../src/generated/graphql.ts';

const dir = fileURLToPath(new URL('../graphql', import.meta.url));
const schema = buildSchema(readFileSync(join(dir, 'schema.graphql'), 'utf8'));
const files = readdirSync(dir).filter(
  (file) => file.endsWith('.graphql') && file !== 'schema.graphql',
);

/** Every fragment the files define, by name. */
const fragments = new Map<string, FragmentDefinitionNode>();
for (const file of files) {
  for (const node of parse(readFileSync(join(dir, file), 'utf8')).definitions) {
    if (node.kind === Kind.FRAGMENT_DEFINITION) fragments.set(node.name.value, node);
  }
}

/** `file`'s query as it's sent: with the fragments it uses, whichever file defines them. */
function query(file: string): string {
  const own = parse(readFileSync(join(dir, file), 'utf8'));
  const used = new Map<string, FragmentDefinitionNode>();
  const collect = (node: Parameters<typeof visit>[0]): void => {
    visit(node, {
      FragmentSpread({ name: { value } }) {
        const fragment = fragments.get(value);
        if (!fragment || used.has(value)) return;
        used.set(value, fragment);
        collect(fragment);
      },
    });
  };
  collect(own);
  const operations = own.definitions.filter((node) => node.kind !== Kind.FRAGMENT_DEFINITION);
  return [...operations, ...used.values()].map((node) => print(node)).join('\n\n');
}

const queries = files.filter((file) => file !== 'rows.graphql');

/** What's wrong with `source` against the schema, if anything. */
function problems(source: string): string[] {
  return validate(schema, parse(source)).map((error) => error.message);
}

test('graphql schema validates every query', () => {
  expect(queries.length).toBeGreaterThanOrEqual(41);
  const invalid = queries.flatMap((file) =>
    problems(query(file)).map((message) => `${file}: ${message}`),
  );
  expect(invalid).toEqual([]);
});

test('graphql schema check catches what codegen misses', () => {
  const argumentTypo = `query Q($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) { pullRequest(numbr: $number) { title } }
  }`;
  expect(problems(argumentTypo).join('\n')).toContain('numbr');
  const wrongVariableType = `query Q($owner: String!, $name: String!, $number: String!) {
    repository(owner: $owner, name: $name) { pullRequest(number: $number) { title } }
  }`;
  expect(problems(wrongVariableType).join('\n')).toContain('$number');
});

// Lo merges only through `merge-async` (docs/design.md, "As it's sent"). `lo/no-older-merge` refuses
// this mutation in TypeScript, which these files aren't.
test('no query merges a pull request at once', () => {
  const merging = queries.filter((file) =>
    /\bmergePullRequest\s*\(/.test(readFileSync(join(dir, file), 'utf8')),
  );
  expect(merging).toEqual([]);
});

test('graphql schema has stacks', () => {
  const pullRequest = schema.getType('PullRequest');
  expect(pullRequest && 'getFields' in pullRequest && 'stackEntry' in pullRequest.getFields()).toBe(
    true,
  );
  expect(schema.getType('PullRequestStack')).toBeDefined();
});

/** The field whose response key is `key`, anywhere in `set`. */
function find(set: SelectionSetNode | undefined, key: string): FieldNode | undefined {
  for (const selection of set?.selections ?? []) {
    if (selection.kind === Kind.FIELD) {
      if ((selection.alias ?? selection.name).value === key) return selection;
      const found = find(selection.selectionSet, key);
      if (found) return found;
    } else if (selection.kind === Kind.INLINE_FRAGMENT) {
      const found = find(selection.selectionSet, key);
      if (found) return found;
    }
  }
  return undefined;
}

function operation(file: string): SelectionSetNode {
  const document = parse(readFileSync(join(dir, file), 'utf8'));
  const definition = document.definitions.find((node) => node.kind === Kind.OPERATION_DEFINITION);
  if (!definition) throw new Error(`${file} has no operation`);
  return definition.selectionSet;
}

/** The `itemTypes` the field `key` of `file`'s one operation asks for. */
function itemTypes(file: string, key: string): string[] {
  const argument = find(operation(file), key)?.arguments?.find(
    ({ name }) => name.value === 'itemTypes',
  );
  if (argument?.value.kind !== Kind.LIST) throw new Error(`${file}'s itemTypes isn't a list`);
  return argument.value.values
    .map((value) => (value.kind === Kind.ENUM ? value.value : `not an item type: ${value.kind}`))
    .toSorted();
}

/** `HeadRefForcePushedEvent`'s item type, `HEAD_REF_FORCE_PUSHED_EVENT`. */
function itemType(typename: string): string {
  return typename.replace(/(?!^)([A-Z])/g, '_$1').toUpperCase();
}

test('the check watches the item types the timeline reads', () => {
  const node = find(operation('timeline.graphql'), 'node');
  const read = (node?.selectionSet?.selections ?? [])
    .flatMap((selection) =>
      selection.kind === Kind.INLINE_FRAGMENT && selection.typeCondition
        ? [itemType(selection.typeCondition.name.value)]
        : [],
    )
    .toSorted();
  expect(itemType('HeadRefForcePushedEvent')).toBe('HEAD_REF_FORCE_PUSHED_EVENT');
  expect(read.length).toBeGreaterThan(20);
  const known = schema.getType('PullRequestTimelineItemsItemType');
  const values = known && 'getValues' in known ? known.getValues().map(({ name }) => name) : [];
  expect(read.filter((name) => !values.includes(name))).toEqual([]);
  expect(itemTypes('pull_request_check.graphql', 'timelineEvents')).toEqual(read);
  expect(itemTypes('timeline.graphql', 'timelineEvents')).toEqual(read);
});

test('every query a cassette recorded is one of the query files', () => {
  const hashes = new Set(queries.map((file) => queryHash(query(file))));
  const stale: string[] = [];
  let recorded = 0;
  for (const name of readdirSync(fixturesDir)) {
    for (const { file, interaction } of cassette(name).interactions) {
      const { request } = interaction;
      const hash = request.query_sha256;
      // Lo no longer asks for a repository's whole list: what it asks is answered out of those
      // recorded.
      if (hash === undefined || request.operation === WHOLE_LIST) continue;
      recorded += 1;
      if (!hashes.has(hash)) stale.push(`${name}/${file}: ${request.operation ?? ''}`);
    }
  }
  expect(recorded).toBeGreaterThan(100);
  expect(stale).toEqual([]);
});

test('the client sends each query as its file has it', () => {
  const documents = Object.entries(generated).filter(([name]) => name.endsWith('Document'));
  expect(documents).toHaveLength(queries.length);
  const sent = new Set(queries.map((file) => queryHash(query(file))));
  const differing = documents.filter(([, document]) => !sent.has(queryHash(String(document))));
  expect(differing.map(([name]) => name)).toEqual([]);
});

/** The fields `set` asks for, but for `without`'s. */
function fields(set: SelectionSetNode | undefined, without?: string): string[] {
  return (set?.selections ?? [])
    .filter((node) => node.kind !== Kind.FIELD || node.name.value !== without)
    .map((node) => print(node));
}

test('what a write answers with has the fields its read asks for', () => {
  const thread = find(operation('review_threads.graphql'), 'nodes');
  expect(fields(fragments.get('ThreadFields')?.selectionSet)).toEqual(
    fields(thread?.selectionSet, 'comments'),
  );
  const items = find(operation('timeline.graphql'), 'node')?.selectionSet?.selections ?? [];
  const item = (type: string) =>
    items.find(
      (node) => node.kind === Kind.INLINE_FRAGMENT && node.typeCondition?.name.value === type,
    );
  for (const [name, type] of [
    ['CommentItem', 'IssueComment'],
    ['ReviewItem', 'PullRequestReview'],
  ] as const) {
    const read = item(type);
    expect(fields(fragments.get(name)?.selectionSet)).toEqual(
      fields(read?.kind === Kind.INLINE_FRAGMENT ? read.selectionSet : undefined),
    );
  }
});
