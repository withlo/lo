// The repo's definitions in a tab's overview: what each of its terms shows with them, for the
// document to draw (the definition, its tags, the glossary's where it suggests another, who it's
// by, whether the reader ignores it, and what its row holds expanded), with the names Lo finds in
// its text, the term's menu, "Stop ignoring", which rows are expanded and what a row and a card
// run; the line under the byline that says what the pull request suggests and what waits for its
// merge, with "Go to glossary"; the note under the Glossary heading when they can't be used, or
// where terms didn't join them for want of a workflow that would; and the section's foot, once
// they're read: how many terms the repo's glossary holds, and "Glossary", which shows it in its tab.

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
  type TermBylineShown,
  type TermCommands,
  type TermMark,
  type TermShown,
  type TermShownDetails,
  type TermWriter,
} from '@lo/ui/overview';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';

import { loginImage } from '../../../window/images.ts';
import { client } from '../../../window/ipc.ts';
import { contract as tabContract } from '../../tab/contract.ts';
import { useTabState, withoutBidi } from '../../tab/window/shared.ts';
import glossaryKeys from '../../glossary/keys.ts';
import termKeys from '../../terms/keys.ts';
import keys from '../keys.ts';
import type { RepoWorkflow, TermNow } from '../contract.ts';
import type { StoredTerm } from '../jobs.ts';
import {
  addsTerm,
  isOpen,
  namesOf,
  type Definitions,
  type ShownTerm,
  type TermByline,
} from './definitions.ts';
import { useNow, useOffline } from './hooks.ts';
import { stopIgnoringTerm } from './ignoring.ts';
import { main } from './main.ts';
import { namesIn } from './mentions.ts';
import {
  definitionsLine,
  didntJoin,
  joinsGlossary,
  mayHaveJoined,
  OWN_DEFINITIONS,
  problemReason,
  STORE_TITLE,
  storeReason,
  WAITING_HIDDEN,
  workflowWords,
} from './says.ts';
import { CHECKER_VERSION, INSTALL_REPO_COMMAND } from './skill.ts';
import { changeFailures, dropFailure, sameSuggestion, type ChangeFailure } from './changes.ts';
import { Changed } from './EditTerm.tsx';
import { readAction } from './States.tsx';
import { termMenu } from './termMenu.ts';
import { expandedRows } from './expanded.ts';
import { readTermsAgain, storeStates, type RepoName, type StoreFailure } from './terms.ts';
import { working, workKey, type Working } from './working.ts';

/** The command that goes to the Glossary section, from the line under the byline. */
const GO_GLOSSARY = `${keys.feature}.goGlossary`;

/** Edit term, the term card's first hint. */
const EDIT = `${termKeys.feature}.edit`;

/** What a term's row and its card's suggestions run: its row's chevron, and "2 suggestions". */
export const COMMANDS: TermCommands = {
  expand: `${termKeys.feature}.expand`,
  history: `${termKeys.feature}.history`,
  edit: EDIT,
  accept: `${termKeys.feature}.accept`,
  dismiss: `${termKeys.feature}.dismiss`,
  inGlossary: `${termKeys.feature}.inGlossary`,
};

/** `g l`, which shows the repo's glossary in its tab, from the Glossary section's foot. */
const SHOW_GLOSSARY = `${glossaryKeys.feature}.show`;

/**
 * What tab `tab`'s overview, of a pull request in `repo`, shows for each of its terms with the
 * repo's definitions, `definitions` (`useDefinitions`), once it shows, and the note its Glossary
 * section has when they can't be used, or its terms didn't join them. Who wrote a definition ages as
 * it stays on screen.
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
  // A row's controls that write dim with it.
  const off = useOffline(tab);
  const { terms, subject } = definitions ?? {};
  const open = subject?.state !== undefined && isOpen(subject.state);
  const checkedAt = terms?.kind === 'read' ? terms.checkedAt : null;
  const workflow = useWorkflow(tab, (definitions?.late ?? 0) > 0, checkedAt);
  const wrong = workflow && workflowWords(workflow, CHECKER_VERSION);
  const note = useMemo(
    () =>
      terms?.kind === 'unreadable' ? (
        <StoreNote tab={tab} why={terms.why} waits={open} />
      ) : (
        // Over the terms that didn't join, with the command that writes the workflow.
        wrong && (
          <Problem layout="inline" tone="warn" {...wrong} commands={[INSTALL_REPO_COMMAND]} />
        )
      ),
    [tab, terms, open, wrong],
  );
  const names = useMemo(() => definitions && namesIn(definitions), [definitions]);
  const foot = useMemo(
    () => (terms?.kind === 'read' ? <Foot terms={terms} /> : undefined),
    [terms],
  );
  return useMemo(
    () =>
      definitions === undefined
        ? undefined
        : {
            ...shownWith(tab, definitions, repo, now, note, expanded, {
              work: (key) => work.get(workKey(tab, key)),
              failure: (key) => failures.get(workKey(tab, key)),
              drop: (key) => dropFailure(tab, key),
            }),
            names,
            foot,
          },
    [tab, definitions, repo, now, note, names, expanded, work, failures, foot, off],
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
 * What the document shows for each term of tab `tab`'s `definitions`, each worked out once, as
 * asked for, with the terms' menu, "Stop ignoring", which turns off both of a term's switches in
 * `repo`, the rows `expanded`, what a row and a card run, and what `changes` are at work and
 * failed.
 */
function shownWith(
  tab: string,
  definitions: Definitions,
  repo: string,
  now: number,
  note: ReactNode,
  expanded: ReadonlySet<string>,
  changes: Changes,
): OverviewTerms {
  const { terms, subject } = definitions;
  const reading = terms.kind === 'reading';
  const repository = terms.kind === 'reading' ? undefined : terms.repository;
  const known = new Map<string, TermShown | undefined>();
  return {
    of(key) {
      if (known.has(key)) return known.get(key);
      const term = definitions.of(key);
      const work = term?.stored && changes.work(term.stored.key);
      const shown = term && shownOf(term, reading, now, repository, work, subject.number);
      known.set(key, shown);
      return shown;
    },
    note,
    menu: termMenu,
    // Each shown while its command can run: Edit term, or Add to glossary on a term the glossary
    // doesn't have, with push access, History on a term it does.
    hints: (key) => {
      const term = definitions.of(key);
      return [
        {
          command: EDIT,
          target: { kind: 'term', term: key },
          label: term && addsTerm(term) ? 'Add to glossary…' : 'Edit…',
        },
        { command: COMMANDS.history, target: { kind: 'term', term: key }, label: 'History' },
      ];
    },
    stopIgnoring(key) {
      const term = definitions.of(key);
      if (term) stopIgnoringTerm(repo, namesOf(term), key);
    },
    expanded: (key) => expanded.has(key),
    commands: COMMANDS,
    problem(key) {
      const stored = definitions.of(key)?.stored;
      const failure = stored && changes.failure(stored.key);
      return (
        failure && (
          <ChangeProblem
            tab={tab}
            failure={failure}
            stored={stored}
            now={now}
            drop={() => changes.drop(stored.key)}
          />
        )
      );
    },
  };
}

/**
 * What failed of a change to a term, in its row: a conflict, as Edit term's is, where Accept
 * found its definition edited since, whose Cancel takes it away (`drop`); else what failed, with
 * its one thing to do, dimmed offline. `stored` is the term as tab `tab`'s definitions hold it.
 */
export function ChangeProblem({
  tab,
  failure,
  stored,
  now,
  drop,
}: {
  tab: string;
  failure: ChangeFailure;
  stored: StoredTerm | undefined;
  now: number;
  drop: () => void;
}) {
  const { conflict, action } = failure;
  // As the term's other commands that write refuse.
  const refused = useOffline(tab) ?? null;
  if (conflict) {
    return (
      <AcceptConflict
        theirs={conflict}
        stored={stored}
        now={now}
        refused={refused}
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
      action={{ label: action.label, onClick: action.run, refused }}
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
  refused,
  accept,
  cancel,
}: {
  theirs: TermNow;
  stored: StoredTerm | undefined;
  now: number;
  refused: string | null;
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
        <Button size="sm" disabled={refused !== null} hint={refused} onClick={accept}>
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
 * What the document shows for `term`: its definition, its tags, the glossary's where it suggests
 * another, and who it's by, or, while the repo's definitions are still being read, a wait in its
 * byline's place. `pull` is the pull request a term that waits waits for, merged or not.
 */
export function shownOf(
  term: ShownTerm,
  reading: boolean,
  now: number,
  repository: RepoName | undefined,
  work?: Working,
  pull?: number,
): TermShown {
  const { stored } = term;
  return {
    source: sourceOf(term),
    name: term.name,
    blocks: term.blocks,
    marks: { mark: markOf(term), suggestions: stored?.suggestions.length ?? 0 },
    stored: term.kind === 'glossary' ? undefined : stored?.blocks,
    byline: reading ? { reading: true } : shownByline(term, now, repository),
    ignored: term.ignored,
    details: reading ? undefined : detailsOf(term, pull, now, repository, work),
  };
}

/** The tag of `term` for what the pull request does to it, if it does anything. */
function markOf({ kind }: ShownTerm): TermMark | undefined {
  return kind === 'glossary' || kind === 'own' ? undefined : kind;
}

/** Whose definition of `term` shows, as the document draws it. */
function sourceOf({ kind, waiting }: ShownTerm): TermShown['source'] {
  if (waiting) return 'waiting';
  return kind === 'glossary' ? 'store' : 'overview';
}

/** Who the definition of `term` is by, as its card and its row say it. */
function shownByline(
  term: ShownTerm,
  now: number,
  repository: RepoName | undefined,
): TermBylineShown {
  // One that didn't join says who its own definition is by, whoever the repository's is.
  if (term.byline && term.kind !== 'late') return bylineFacts(term.byline, now, repository);
  // Only a person adds one, in Lo: who, and when.
  if (term.waiting) {
    const { by, at } = term.waiting;
    return { by: writerOf(by), when: ago(Date.parse(at), now) };
  }
  return { own: true };
}

/**
 * What the row of `term` shows expanded, besides who it's by: for one that waits, when it joins the
 * glossary, as `pull` merges, or that it may have, or didn't, and its other names; for one the
 * glossary doesn't have, nor will by itself, that it can be added; and for one the repo's definitions
 * hold, its other names, its suggestions, oldest first, and its earlier definitions, newest first,
 * each with who it's by.
 */
function detailsOf(
  term: ShownTerm,
  pull: number | undefined,
  now: number,
  repository: RepoName | undefined,
  work: Working | undefined,
): TermShownDetails {
  const { stored, waiting } = term;
  const adds = addsTerm(term);
  if (!stored) {
    return {
      note: noteOf(term, pull),
      adds,
      aliases: waiting?.aliases ?? [],
      suggestions: [],
      capped: false,
    };
  }
  const { aliases, suggestions, changes } = stored;
  const earlier = changes.map((change, at) => ({
    // Counted from the oldest kept: what tells each from the others in the list now.
    key: String(changes.length - at),
    blocks: change.blocks,
    byline: bylineFacts(change, now, repository),
  }));
  return {
    note: noteOf(term, pull),
    adds,
    aliases,
    // The repo's definitions keep the newest first.
    suggestions: suggestions.toReversed().map((suggestion, at) => ({
      // Its place in the list changes as others go.
      key: `${suggestion.from} ${suggestion.at}`,
      // `a` and `x` take the oldest.
      keyed: at === 0,
      blocks: suggestion.blocks,
      byline: bylineFacts(suggestion, now, repository),
      name: { from: suggestion.from, at: suggestion.at },
      // Accepting or dismissing it, until the store shows it.
      busy: work && sameSuggestion(work.suggestion, suggestion) ? work.kind : undefined,
    })),
    earlier,
    capped: changes.length >= STORE_LIMITS.changes,
  };
}

/**
 * What the row of `term` says first, expanded: when it joins the glossary, or that it may have, or
 * didn't.
 */
function noteOf({ kind }: ShownTerm, pull: number | undefined): string | undefined {
  if (pull === undefined) return undefined;
  switch (kind) {
    case 'waiting':
      return joinsGlossary(pull);
    case 'unsettled':
      return mayHaveJoined(pull);
    case 'late':
      return didntJoin(pull);
    case 'glossary':
    case 'own':
    case 'suggestion':
      return undefined;
    default:
      kind satisfies never;
      throw new Error(`A kind of term Lo doesn’t know: ${JSON.stringify(kind)}.`);
  }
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

/** Who wrote a definition, as a byline draws them: a login, or a commit's name. */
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
 * The line under the byline of an overview that suggests definitions, or whose pull request has
 * terms that wait for it: what it suggests and what waits, what it suggested and what joined once
 * merged, and "Go to glossary": the overview's Glossary section (`section`), or with none, as once
 * its terms that waited have joined, the glossary's tab. It comes and goes as the repo's definitions
 * change. A stack's overview, which no merge is the whole of, follows them as an open pull request's
 * does, but for what didn't join as the layer on screen merged.
 */
export function DefinitionsLine({
  definitions,
  section,
}: {
  definitions: Definitions | undefined;
  section: boolean;
}) {
  // Until GitHub has said what state the pull request is in, it's taken as open.
  const { subject } = definitions ?? {};
  const known = subject?.state ?? 'open';
  const state = subject?.kind === 'stack' && known !== 'merged' ? 'open' : known;
  const fact = definitions && definitionsLine(definitions, state);
  return (
    <Collapse open={fact !== undefined}>
      {fact !== undefined && (
        <div className="pt-8">
          <OverviewLine
            icon="book-a"
            action={
              section
                ? { command: GO_GLOSSARY }
                : { command: SHOW_GLOSSARY, label: keys.commands.goGlossary.label }
            }
          >
            {fact}
          </OverviewLine>
        </div>
      )}
    </Collapse>
  );
}

/** "Try again": reads tab `tab`'s repo's definitions again, its button busy until they're read. */
function useReadAgain(tab: string): ProblemAction {
  const [trying, setTrying] = useState(false);
  return {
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
}

/**
 * Why the repo's definitions can't be used, under the Glossary heading: the cause, that each
 * definition shown is the overview's own, and, where terms may wait for the pull request, `waits`,
 * that those aren't shown. Try again reads them again where that could help.
 */
function StoreNote({ tab, why, waits }: { tab: string; why: StoreFailure; waits: boolean }) {
  const tryAgain = useReadAgain(tab);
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
        reason={<Reason cause={problemReason(problem).cause} waits={waits} />}
        action={storeAction(why, tryAgain)}
        details={details === '' ? undefined : details}
      />
    );
  }
  const { cause, details } = storeReason(why);
  return (
    <Problem
      layout="inline"
      tone="warn"
      title={STORE_TITLE}
      reason={<Reason cause={cause} waits={waits} />}
      action={storeAction(why, tryAgain)}
      details={details === undefined ? undefined : withoutBidi(details)}
    />
  );
}

/**
 * Which overview workflow tab `tab`'s repo has, once main says: asked only where some of the pull
 * request's terms didn't join the glossary, `late`, and the account can push, so it can merge what
 * would put it right. Asked again each time the glossary is read, at `checkedAt`, as someone may have
 * by then, and nothing's known where it can't be read.
 */
function useWorkflow(
  tab: string,
  late: boolean,
  checkedAt: number | null,
): RepoWorkflow | undefined {
  const push = useTabState(storeStates, tab, (state) => state?.push === true);
  const [said, setSaid] = useState<{ tab: string; workflow: RepoWorkflow }>();
  const asks = late && push;
  useEffect(() => {
    if (!asks) return undefined;
    let live = true;
    main()
      .workflow({ id: tab })
      .then((workflow) => {
        if (live) setSaid({ tab, workflow });
      })
      .catch((error: unknown) => {
        console.error("Lo couldn't read the repo's overview workflow:", error);
        if (live) setSaid(undefined);
      });
    return () => {
      live = false;
    };
  }, [tab, asks, checkedAt]);
  return asks && said?.tab === tab ? said.workflow : undefined;
}

/** What to do about the repo's definitions not being read, `why`: none where `tryAgain` can't help. */
function storeAction(why: StoreFailure, tryAgain: ProblemAction): ProblemAction | undefined {
  if (why.kind === 'problem') return readAction(why.problem, tryAgain);
  return storeReason(why).again ? tryAgain : undefined;
}

/**
 * The cause, a file's name in it as code, then that each definition is the overview's own, and with
 * `waits`, that the terms that join at merge aren't shown.
 */
function Reason({ cause, waits }: { cause: string; waits: boolean }) {
  return (
    <>
      {cause !== '' && (
        <>
          <Ticks text={cause} />{' '}
        </>
      )}
      {OWN_DEFINITIONS}
      {waits && ` ${WAITING_HIDDEN}`}
    </>
  );
}
