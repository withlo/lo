// The repo's definitions in a tab's overview: what each of its terms shows with them, for the
// document to draw (the definition, its tags, the one a Changed term replaces, who it's by, whether
// the reader ignores it, and what its row holds expanded), with the term's menu, "Stop ignoring",
// which rows are expanded and what a row and a card run; the line under the byline that says what
// the pull request adds and changes, with "Go to glossary"; the note under the Glossary heading
// when they can't be used; and the section's foot, once they're read: how many terms the repo's
// glossary holds, and "Glossary", which shows it in its tab.

import { sameDefinition, STORE_LIMITS, type Account } from '@lo/artifact';
import {
  ago,
  Button,
  Callout,
  Collapse,
  HintButton,
  Problem,
  Ticks,
  type ProblemAction,
} from '@lo/ui';
import {
  DefinitionPreview,
  OverviewLine,
  type OverviewTerms,
  type TermCommands,
  type TermShown,
  type TermShownDetails,
  type TermWriter,
} from '@lo/ui/overview';
import { useMemo, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';

import { loginImage } from '../../../window/images.ts';
import { client } from '../../../window/ipc.ts';
import { contract as tabContract } from '../../tab/contract.ts';
import { usePull, useTabState, withoutBidi, type PullTab } from '../../tab/window/shared.ts';
import glossaryKeys from '../../glossary/keys.ts';
import termKeys from '../../terms/keys.ts';
import keys from '../keys.ts';
import type { TermNow } from '../contract.ts';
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
import { changeFailures, dropFailure, type ChangeFailure } from './changes.ts';
import { Changed } from './EditTerm.tsx';
import { readAction } from './States.tsx';
import { termMenu } from './termMenu.ts';
import { expandedRows } from './termRows.ts';
import { readTermsAgain, type RepoName, type StoreFailure } from './terms.ts';
import { working, workKey, type Working } from './working.ts';

/** The command that goes to the Glossary section, from the line under the byline. */
const GO_GLOSSARY = `${keys.feature}.goGlossary`;

/** What a term's row and its card's suggestions run: its row's chevron, and "2 suggestions". */
export const COMMANDS: TermCommands = {
  expand: `${termKeys.feature}.expand`,
  history: `${termKeys.feature}.history`,
  accept: `${termKeys.feature}.accept`,
  dismiss: `${termKeys.feature}.dismiss`,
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
  const work = useStore(working, (state) => state.at);
  const failures = useStore(changeFailures, (state) => state.at);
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
        : {
            ...shownWith(definitions, repo, now, note, expanded, {
              work: (key) => work.get(workKey(tab, key)),
              failure: (key) => failures.get(workKey(tab, key)),
              drop: (key) => dropFailure(tab, key),
            }),
            foot,
          },
    [tab, definitions, repo, now, note, expanded, work, failures, foot],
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

/** The changes to each term of a tab's definitions at work, and what failed of them, by its key. */
interface Changes {
  readonly work: (key: string) => Working | undefined;
  readonly failure: (key: string) => ChangeFailure | undefined;
  /** Takes the failure in the term's row away, as a conflict's Cancel does. */
  readonly drop: (key: string) => void;
}

/**
 * What the document shows for each term of `definitions`, each worked out once, as asked for, with
 * the terms' menu, "Stop ignoring", which turns off both of a term's switches in `repo`, the rows
 * `expanded`, what a row and a card run, and what `changes` are at work and failed.
 */
function shownWith(
  definitions: Definitions,
  repo: string,
  now: number,
  note: ReactNode,
  expanded: ReadonlySet<string>,
  changes: Changes,
): OverviewTerms {
  const { terms } = definitions;
  const reading = terms.kind === 'reading';
  const repository = terms.kind === 'reading' ? undefined : terms.repository;
  const known = new Map<string, TermShown | undefined>();
  return {
    of(key) {
      if (known.has(key)) return known.get(key);
      const term = definitions.of(key);
      const shown = term && shownOf(term, reading, now, repository, changes.work(term.key));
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
    problem(key) {
      const failure = changes.failure(key);
      return (
        failure && (
          <ChangeProblem
            failure={failure}
            stored={definitions.of(key)?.stored}
            now={now}
            drop={() => changes.drop(key)}
          />
        )
      );
    },
  };
}

/**
 * What failed of a change to a term, in its row: a conflict, as Edit term's is, where Accept
 * found its definition edited since, whose Cancel takes it away (`drop`); else what failed, with
 * its one thing to do. `stored` is the term as the tab's definitions hold it.
 */
export function ChangeProblem({
  failure,
  stored,
  now,
  drop,
}: {
  failure: ChangeFailure;
  stored: StoredTerm | undefined;
  now: number;
  drop: () => void;
}) {
  const { conflict, action } = failure;
  if (conflict) {
    return (
      <AcceptConflict
        theirs={conflict}
        stored={stored}
        now={now}
        accept={action.run}
        cancel={drop}
      />
    );
  }
  return (
    <Problem
      layout="inline"
      tone="danger"
      title={failure.title}
      reason={failure.reason === undefined ? undefined : <Ticks text={failure.reason} />}
      details={failure.details}
      action={{ label: action.label, onClick: action.run }}
    />
  );
}

/**
 * Accept over a definition edited since the reader saw it, in the term's row, as Edit term's
 * conflict is: who changed it and when, theirs as it reads, and Accept suggestion, which accepts
 * over theirs, or Cancel, which leaves theirs. Theirs reads as the store draws it once the tab's
 * definitions hold it.
 */
function AcceptConflict({
  theirs,
  stored,
  now,
  accept,
  cancel,
}: {
  theirs: TermNow;
  stored: StoredTerm | undefined;
  now: number;
  accept: () => void;
  cancel: () => void;
}) {
  const drawn = stored && sameDefinition(stored.definition, theirs.definition) ? stored : undefined;
  return (
    <Callout tone="warning" role="status">
      <Changed term={theirs} now={now} />
      <div className="mt-4">
        {drawn ? (
          <DefinitionPreview blocks={drawn.blocks} />
        ) : (
          <p className="lo-selectable m-0 text-fg">{theirs.definition}</p>
        )}
      </div>
      <div className="mt-8 flex gap-8">
        <Button size="sm" onClick={accept}>
          Accept suggestion
        </Button>
        <Button size="sm" variant="ghost" onClick={cancel}>
          Cancel
        </Button>
      </div>
    </Callout>
  );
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
  work?: Working,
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
    details: stored && detailsOf(stored, term.byline !== undefined, now, repository, work),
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
  work: Working | undefined,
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
      // A pull request offers one at most: its place in the list changes as others go.
      key: `${suggestion.from} ${suggestion.at}`,
      // `a` and `x` take the oldest.
      keyed: at === 0,
      blocks: suggestion.blocks,
      byline: bylineFacts({ ...suggestion, written: 'agent' }, now, repository),
      from: suggestion.from,
      // Accepting or dismissing it, until the store shows it.
      busy:
        (work?.kind === 'accept' || work?.kind === 'dismiss') && work.from === suggestion.from
          ? work.kind
          : undefined,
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
  return 'login' in by ? { login: by.login, image: loginImage(by.login, 'xs') } : { name: by.name };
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
