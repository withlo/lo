// The repo's definitions in a tab's overview: what each of its terms shows with them, for the
// document to draw (the definition, its tags, the one a Changed term replaces, who it's by, whether
// the reader ignores it, and what its row holds expanded), with the term's menu, "Stop ignoring",
// which rows are expanded and what a row and a card run; the line under the byline that says what
// the pull request adds and changes, with "Go to glossary"; the note under the Glossary heading
// when they can't be used; and the section's foot, once they're read: how many terms the repo's
// glossary holds, and "Glossary", which shows it in its tab.

import { STORE_LIMITS, type Account } from '@lo/artifact';
import { ago, Collapse, HintButton, Problem, Ticks, type ProblemAction } from '@lo/ui';
import {
  OverviewLine,
  type OverviewTerms,
  type TermCommands,
  type TermShown,
  type TermShownDetails,
  type TermWriter,
} from '@lo/ui/overview';
import { useMemo, useState, type ReactNode } from 'react';

import { client } from '../../../window/ipc.ts';
import { contract as tabContract } from '../../tab/contract.ts';
import { usePull, useTabState, withoutBidi, type PullTab } from '../../tab/window/shared.ts';
import glossaryKeys from '../../glossary/keys.ts';
import termKeys from '../../terms/keys.ts';
import keys from '../keys.ts';
import type { StoredTerm } from '../jobs.ts';
import { namesOf, type Definitions, type ShownTerm, type TermByline } from './definitions.ts';
import { useNow } from './hooks.ts';
import { stopIgnoringTerm } from './ignoring.ts';
import {
  definitionsLine,
  OWN_DEFINITIONS,
  problemReason,
  STORE_TITLE,
  storeReason,
} from './says.ts';
import { readAction } from './States.tsx';
import { termMenu } from './termMenu.ts';
import { expandedRows } from './termRows.ts';
import { readTermsAgain, type RepoName, type StoreFailure } from './terms.ts';

/** The command that goes to the Glossary section, from the line under the byline. */
const GO_GLOSSARY = `${keys.feature}.goGlossary`;

/** What a term's row and its card's suggestions run: its row's chevron, and "2 suggestions". */
const COMMANDS: TermCommands = {
  expand: `${termKeys.feature}.expand`,
  history: `${termKeys.feature}.history`,
};

/** Edit term, the term card's first hint. */
const EDIT = 'terms.edit';

/** `g l`, which shows the repo's glossary in its tab, from the Glossary section's foot. */
const SHOW_GLOSSARY = `${glossaryKeys.feature}.show`;

/**
 * What tab `tab`'s overview, of a pull request in `repo`, shows for each of its terms with the
 * repo's definitions, `definitions` (`useDefinitions`), once it shows, and the note its Glossary
 * section has when they can't be used. Who wrote a definition ages as it stays on screen.
 */
export function useOverviewTerms(
  tab: string,
  repo: string,
  definitions: Definitions | undefined,
): OverviewTerms | undefined {
  const now = useNow(true, 60_000);
  const expanded = useTabState(expandedRows, tab);
  const { terms } = definitions ?? {};
  const note = useMemo(
    () => (terms?.kind === 'unreadable' ? <StoreNote tab={tab} why={terms.why} /> : undefined),
    [tab, terms],
  );
  const foot = useMemo(
    () => (terms?.kind === 'read' ? <Foot terms={terms} /> : undefined),
    [terms],
  );
  return useMemo(
    () =>
      definitions === undefined
        ? undefined
        : { ...shownWith(definitions, repo, now, note, expanded), foot },
    [definitions, repo, now, note, expanded, foot],
  );
}

/**
 * The Glossary section's foot, once the repo's definitions are read: "214 terms in rozed-dev/e2e",
 * and "Glossary" (`g l`), which shows them all in the glossary's tab.
 */
function Foot({ terms }: { terms: Extract<Definitions['terms'], { kind: 'read' }> }) {
  const count = terms.terms.terms.size;
  const { owner, name } = terms.repository;
  return (
    <>
      <span className="text-fg-muted text-small">
        {withoutBidi(
          `${count.toLocaleString('en-US')} ${count === 1 ? 'term' : 'terms'} in ${owner}/${name}`,
        )}
      </span>
      <HintButton command={SHOW_GLOSSARY}>Glossary</HintButton>
    </>
  );
}

/**
 * What the document shows for each term of `definitions`, each worked out once, as asked for, with
 * the terms' menu, "Stop ignoring", which turns off both of a term's switches in `repo`, the rows
 * `expanded`, and what a row and a card run.
 */
function shownWith(
  definitions: Definitions,
  repo: string,
  now: number,
  note: ReactNode,
  expanded: ReadonlySet<string>,
): OverviewTerms {
  const { terms } = definitions;
  const reading = terms.kind === 'reading';
  const repository = terms.kind === 'reading' ? undefined : terms.repository;
  const known = new Map<string, TermShown | undefined>();
  return {
    of(key) {
      if (known.has(key)) return known.get(key);
      const term = definitions.of(key);
      const shown = term && shownOf(term, reading, now, repository);
      known.set(key, shown);
      return shown;
    },
    note,
    menu: termMenu,
    // Each shown while its command can run: Edit term with push access, History while the term has
    // a row with what the glossary holds.
    hints: (key) => [
      { command: EDIT, target: { kind: 'term', term: key }, label: 'Edit…' },
      { command: COMMANDS.history, target: { kind: 'term', term: key }, label: 'History' },
    ],
    stopIgnoring(key) {
      const term = definitions.of(key);
      if (term) stopIgnoringTerm(repo, namesOf(term), key);
    },
    expanded: (key) => expanded.has(key),
    commands: COMMANDS,
  };
}

/**
 * What the document shows for `term`: its definition, tags and the one it replaces, and who it's
 * by, or, while the repo's definitions are still being read, a wait in its byline's place.
 */
export function shownOf(
  term: ShownTerm,
  reading: boolean,
  now: number,
  repository: RepoName | undefined,
): TermShown {
  const { stored } = term;
  return {
    source: term.source,
    name: term.name,
    blocks: term.blocks,
    marks: {
      mark: term.tag,
      locked: stored?.locked !== undefined,
      suggestions: stored?.suggestions.length ?? 0,
    },
    before: term.before?.blocks,
    byline: reading ? { reading: true } : term.byline && bylineFacts(term.byline, now, repository),
    ignored: term.ignored,
    // Its byline is the repo's definition's, there while the row or what it replaces shows it.
    details: stored && detailsOf(stored, term.byline !== undefined, now, repository),
  };
}

/**
 * What the row of `stored`, a term the repo's definitions hold, shows expanded: who locked it, its
 * other names, its suggestions, oldest first, each a merged pull request's overview's, and its
 * earlier definitions, newest first, each with who it's by. Led by their definition now, where
 * neither the row nor what it replaces shows it (`shown` false), as for a term a merged pull request
 * changed that's changed again since.
 */
function detailsOf(
  stored: StoredTerm,
  shown: boolean,
  now: number,
  repository: RepoName | undefined,
): TermShownDetails {
  const { locked, aliases, suggestions, changes } = stored;
  const earlier = changes.map((change, at) => ({
    // Counted from the oldest kept: what tells each from the others in the list now.
    key: String(changes.length - at),
    blocks: change.blocks,
    byline: bylineFacts(change, now, repository),
  }));
  return {
    locked: locked && { by: writerOf(locked.by), when: ago(Date.parse(locked.at), now) },
    aliases,
    // The repo's definitions keep the newest first.
    suggestions: suggestions.toReversed().map((suggestion, at) => ({
      key: `${at} ${suggestion.from} ${suggestion.at}`,
      blocks: suggestion.blocks,
      byline: bylineFacts({ ...suggestion, written: 'agent' }, now, repository),
    })),
    earlier: shown
      ? earlier
      : [
          {
            key: 'now',
            blocks: stored.blocks,
            byline: bylineFacts(stored, now, repository),
            now: true,
          },
          ...earlier,
        ],
    capped: changes.length >= STORE_LIMITS.changes,
  };
}

/** Who wrote a definition, as its byline says it: "ravi-k · agent-written · #264 · 3 d ago". */
function bylineFacts(byline: TermByline, now: number, repository: RepoName | undefined) {
  const { by, written, from, at } = byline;
  return {
    by: writerOf(by),
    written,
    pull:
      typeof from === 'number'
        ? { number: from, onOpen: repository && (() => openPull(repository, from)) }
        : undefined,
    when: ago(Date.parse(at), now),
  };
}

/** Who wrote or locked a definition, as a byline draws them: a login, or a commit's name. */
function writerOf(by: Account): TermWriter {
  return 'login' in by ? { login: by.login } : { name: by.name };
}

/** Opens pull request `number` of the repo the definitions are in, in its tab. */
function openPull(repository: RepoName, number: number): void {
  client(tabContract)
    .open({ kind: 'pull', owner: repository.owner, repo: repository.name, number })
    .catch((error: unknown) => console.error(`Lo couldn’t open #${number}:`, error));
}

/**
 * The line under the byline of an overview whose glossary adds or changes terms: what it adds and
 * changes, what it added and changed once merged, or would have, closed, and "Go to glossary". It
 * comes and goes as the repo's definitions make a term new or changed, or none. A stack's overview,
 * with `stack`, follows the definitions as they are now, as an open pull request's does.
 */
export function DefinitionsLine({
  tab,
  definitions,
  stack = false,
}: {
  tab: PullTab;
  definitions: Definitions | undefined;
  stack?: boolean;
}) {
  // Until GitHub has said what state the pull request is in, it's taken as open.
  const pull = usePull(tab.id)?.header?.state ?? 'open';
  const state = stack ? 'open' : pull;
  const fact = definitions && definitionsLine(definitions.added, definitions.changed, state);
  return (
    <Collapse open={fact !== undefined}>
      {fact !== undefined && (
        <div className="pt-8">
          <OverviewLine icon="book-a" action={{ command: GO_GLOSSARY }}>
            {fact}
          </OverviewLine>
        </div>
      )}
    </Collapse>
  );
}

/**
 * Why the repo's definitions can't be used, under the Glossary heading: the cause, and that each
 * definition shown is the overview's own. Try again reads them again where that could help.
 */
function StoreNote({ tab, why }: { tab: string; why: StoreFailure }) {
  const [trying, setTrying] = useState(false);
  const tryAgain: ProblemAction = {
    label: 'Try again',
    busy: trying,
    working: 'Trying…',
    onClick: () => {
      setTrying(true);
      readTermsAgain(tab)
        .catch((error: unknown) => console.error("Lo couldn't read the definitions again:", error))
        .finally(() => setTrying(false));
    },
  };
  if (why.kind === 'problem') {
    const { problem } = why;
    const details =
      problem.kind === 'blocked' || problem.kind === 'failed' || problem.kind === 'offline'
        ? withoutBidi(problem.message)
        : undefined;
    return (
      <Problem
        layout="inline"
        tone="warn"
        title={STORE_TITLE}
        reason={<Reason cause={problemReason(problem).cause} />}
        action={readAction(problem, tryAgain)}
        details={details === '' ? undefined : details}
      />
    );
  }
  const { cause, details, again } = storeReason(why);
  return (
    <Problem
      layout="inline"
      tone="warn"
      title={STORE_TITLE}
      reason={<Reason cause={cause} />}
      action={again ? tryAgain : undefined}
      details={details === undefined ? undefined : withoutBidi(details)}
    />
  );
}

/** The cause, a file's name in it as code, then that each definition is the overview's own. */
function Reason({ cause }: { cause: string }) {
  return (
    <>
      {cause !== '' && (
        <>
          <Ticks text={cause} />{' '}
        </>
      )}
      {OWN_DEFINITIONS}
    </>
  );
}
