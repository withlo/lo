/**
 * Answers any GraphQL query GitHub's schema allows from a few made objects. What an object gives is
 * what the query gets; a field it lacks gets the emptiest value its type allows: null, no items, or,
 * where the schema promises a value, zero, false, an empty string or an enum's first name. So a
 * query that changes needs nothing recorded again, and only a field a run depends on has to be made.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  buildASTSchema,
  type ExecutionResult,
  execute,
  getNamedType,
  type GraphQLOutputType,
  type GraphQLSchema,
  isAbstractType,
  isEnumType,
  isListType,
  isNonNullType,
  isObjectType,
  isScalarType,
  parse,
} from 'graphql';

/** An object a query reads: each field a value, or a function of the field's arguments. */
export type Made = Record<string, unknown>;

const SCHEMA = fileURLToPath(
  new URL('../../../packages/core/github/graphql/schema.graphql', import.meta.url),
);

let schema: GraphQLSchema | undefined;

/** GitHub's schema, read once. */
function githubSchema(): GraphQLSchema {
  schema ??= buildASTSchema(parse(readFileSync(SCHEMA, 'utf8'), { noLocation: true }), {
    assumeValid: true,
  });
  return schema;
}

/** The emptiest value of `type`. */
function emptiest(type: GraphQLOutputType): unknown {
  if (!isNonNullType(type)) {
    // A connection says there's nothing in it, where GitHub's always gives one.
    return getNamedType(type).name.endsWith('Connection') && !isListType(type) ? {} : null;
  }
  const inner = type.ofType;
  if (isListType(inner)) return [];
  if (isEnumType(inner)) return inner.getValues()[0]?.name;
  if (isScalarType(inner)) {
    if (inner.name === 'Int' || inner.name === 'Float') return 0;
    if (inner.name === 'Boolean') return false;
    if (inner.name.endsWith('DateTime')) return '2026-12-01T09:00:00Z';
    return '';
  }
  if (isObjectType(inner)) return {};
  throw new Error(`A made object has to give ${String(type)}, which has no empty value.`);
}

/** Answers `query` with `variables` from `root`, whose fields are the schema's query and mutation. */
export function answerQuery(
  root: Made,
  query: string,
  variables: Record<string, unknown>,
): ExecutionResult {
  const result = execute({
    schema: githubSchema(),
    document: parse(query, { noLocation: true }),
    rootValue: root,
    variableValues: variables,
    fieldResolver: (source: unknown, args: Record<string, unknown>, _context, info) => {
      const value: unknown =
        typeof source === 'object' && source !== null
          ? Reflect.get(source, info.fieldName)
          : undefined;
      const given: unknown =
        typeof value === 'function' ? Reflect.apply(value, source, [args]) : value;
      return given === undefined ? emptiest(info.returnType) : given;
    },
    typeResolver: (value, _context, info) => {
      const name: unknown =
        typeof value === 'object' && value !== null ? Reflect.get(value, '__typename') : undefined;
      if (typeof name === 'string') return name;
      const named = isAbstractType(info.returnType) ? info.returnType.name : info.fieldName;
      throw new Error(`A made ${named} has no __typename.`);
    },
  });
  if (result instanceof Promise) throw new Error('A made answer never waits.');
  return result;
}

/** The arguments of a connection's page. */
interface PageArguments {
  first?: number;
  last?: number;
  after?: string;
  before?: string;
}

/** A page of `items` as GitHub's connections give one: cursors are places in the list. */
export function page(items: readonly Made[], asked: PageArguments = {}): Made {
  const { first, last, after, before } = asked;
  let from = after ? Number(after) + 1 : 0;
  let to = before ? Number(before) : items.length;
  if (typeof first === 'number') to = Math.min(to, from + first);
  if (typeof last === 'number') from = Math.max(from, to - last);
  const nodes = items.slice(from, to);
  return {
    totalCount: items.length,
    nodes,
    edges: nodes.map((node, index) => ({ cursor: String(from + index), node })),
    pageInfo: {
      hasNextPage: to < items.length,
      hasPreviousPage: from > 0,
      startCursor: nodes.length === 0 ? null : String(from),
      endCursor: nodes.length === 0 ? null : String(to - 1),
    },
  };
}
