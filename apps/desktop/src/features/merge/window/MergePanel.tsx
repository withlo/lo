// The merge panel, which hangs from the header's merge status: which revision merges into what, as whom,
// and under that the verdict and its one lit button (`./lit.ts`), over the place that was clicked, so a
// second click presses it. The two go together (`titleOf`): while the button checks, or can only try
// again, the verdict says so, and what follows says why, once. Under them, what a press needs known
// first: what went wrong with the last one, a newer push, a row for each reason it can't merge, the
// method and the squash commit's text,
// every layer that merges with it or moves after it, and what auto-merge waits for. What comes in as
// it's open only grows it downward. A press main holds until it's all read says so, and `Esc` takes it
// back; while a merge is on its way it says how far that has got. For a pull request in a merge queue, or
// ready to join one, its place there or what's ahead, and why it left. "Bypass rules…", for an account
// that may, gives way to the field that takes the number. And "Approve and merge…", where your approval
// is what's missing, turns the panel to that: what it approves, then what follows, a step each, and the
// main button does both.

import {
  Branch,
  Button,
  Callout,
  Checklist,
  Collapse,
  CommitText,
  Dialog,
  handOffFocus,
  HintButton,
  Key,
  MergeDot,
  MergeMethods,
  Offer as OfferBox,
  Problem,
  Tag,
  TypeToConfirm,
  type CheckItem,
} from '@lo/ui';
import { controlOf, keyLabels } from '@lo/ui/commands';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useStore } from 'zustand';

import { currentMenu, useMenuTarget } from '../../../window/commands/menus.tsx';
import { registry } from '../../../window/commands/registry.ts';
import { useReviewNow, useReviewUploading } from '../../comments/window/shared.ts';
import {
  revisionLabel,
  revisionsOf,
  useHeadOnScreen,
  useRevisions,
} from '../../revisions/window/shared.ts';
import stacks from '../../stacks/keys.ts';
import { useConvertOffer } from '../../stacks/window/shared.ts';
import { usePull, useTabState, withoutBidi, type PullTab } from '../../tab/window/shared.ts';
import type { Asked, InQueue, JobView, MergeState, MergeView, Placement } from '../contract.ts';
import {
  closePanel,
  keepTitleField,
  openPage,
  reasonRow,
  seeQueue,
  startBypass,
  whoOf,
} from './actions.ts';
import { changedList, listOf, newIn, typedUnder, typeUnder } from './bypass.ts';
import { withBranch } from './chips.tsx';
import {
  askedOf,
  CHECK_AGAIN,
  CHECKING,
  pressShown,
  type Lit,
  type PressShown,
  type TitleOf,
} from './lit.ts';
import { main } from './main.ts';
import {
  askAgain,
  checking,
  endedWhy,
  litIn,
  moveLayers,
  newerLabel,
  newerOf,
  newerThan,
  oldWhy,
  pressLit,
  seeNewer,
  submitThere,
  takeBack,
  type Newer,
} from './merging.ts';
import { joinLine, panelRows, queueHead, shownRows } from './places.ts';
import { aheads, forgetAhead, readAhead } from './queued.ts';
import { seen, sentOf } from './sent.ts';
import { isDoing, merges, needsVerdict, shownState, workingOf, type Sent } from './standing.ts';
import { merging, panels, type Panel } from './store.ts';
import { Going, Shipping, Taking } from './together.tsx';
import { typeCommit } from './typed.ts';
import {
  CANT_CHECK,
  cantOverride,
  detailsOf,
  failedWhy,
  goesInto,
  knownIn,
  leftLayers,
  mergeLabel,
  methodLabel,
  methodNote,
  methodsOf,
  moveLabel,
  offerIn,
  onceLine,
  outcomeTitle,
  panelHead,
  NEEDS_APPROVAL,
  passedLine,
  pushWarning,
  queueLine,
  saidOf,
  shownMethod,
  STACK_UNREAD,
  takesText,
  thenGoes,
  troubleLine,
  wantsYours,
  youApproved,
  type HeaderLine,
  type HeldPress,
  type PanelHead,
  type Row,
} from './words.ts';

/** The tab feature's `⌘R`, which shows a newer revision than the one the panel is open on. */
const REFRESH = 'tab.refresh';

/** The queue feature's `gq`, which shows the merge queue of the branch on screen. */
const QUEUE = 'queue.show';

/** The queue feature's `dd`, which takes the pull request on screen out of its merge queue. */
const UNQUEUE = 'queue.remove';

/** The stacks feature's `gS`, which makes the chain on screen a GitHub stack. */
const CONVERT = `${stacks.feature}.${'convert' satisfies keyof typeof stacks.commands}`;

/** The first key of command `id`, as this system shows it. */
function keyOf(id: string): string[] | undefined {
  const [first] = registry().keysOf(id);
  return first && keyLabels(first, registry().system);
}

/** The time now, again each half minute while `ticking`, for how old a status is. */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}

/** The reason a right-click in the panel's reasons is on, as the menus take it. */
function reasonAt(event: MouseEvent<HTMLElement>) {
  const row =
    event.target instanceof Element ? event.target.closest('[role="option"][data-key]') : null;
  const key = row?.getAttribute('data-key');
  return key ? { kind: 'row' as const, row: reasonRow(key) } : undefined;
}

/** Where the squash commit's text GitHub would start with is read: at a head, with a title. */
function squashAt(state: MergeState, title: string | undefined): string {
  return `${state.head}\n${title ?? ''}`;
}

/**
 * Reads the squash commit's text GitHub would start with for view `id`, unless it was read, or is
 * being read, at `at`.
 */
function readSquash(id: string, at: string): void {
  const now = panels.get(id).squash;
  if (now.kind !== 'none' && now.at === at) return;
  panels.update(id, (panel) => ({ ...panel, squash: { kind: 'reading', at } }));
  const settle = (squash: Panel['squash']) => {
    const current = panels.get(id).squash;
    if (current.kind === 'reading' && current.at === at) {
      panels.update(id, (panel) => ({ ...panel, squash }));
    }
  };
  main()
    .panel({ id })
    .then((read) => settle({ kind: 'read', at, title: read.title, message: read.message }))
    .catch((error: unknown) =>
      settle({ kind: 'failed', at, why: error instanceof Error ? error.message : String(error) }),
    );
}

/** Closes the panel and asks to convert the chain on screen to a GitHub stack, as `gS` does. */
function convert(id: string): void {
  closePanel(id);
  registry().run(CONVERT, { kind: 'none' });
}

/**
 * The offer to convert the chain to a GitHub stack first, `line`, made as the stack's tree makes it
 * and only while the stacks offer it (`stacks.offerConvert` on, and not dismissed for the stack):
 * Dismiss, whose menu is the tree offer's, and "Convert to GitHub stack…", which `gS` runs too.
 * Otherwise nothing, and no room; the main button still says why it can't merge. A dismissal here
 * or over the tree takes it away from both in the same frame.
 */
function ConvertOffer({ tab, line }: { tab: PullTab; line: string }) {
  const notice = useConvertOffer(tab);
  const keys = keyOf(CONVERT);
  // The offer leaving with focus in it, as one dismissed from its own Dismiss, whose menu gave focus
  // back there, gives the panel focus, its reasons where it has them, not the page: it goes inert
  // as its move starts, while it's still on the page.
  const box = useRef<HTMLDivElement>(null);
  const made = notice !== undefined;
  const had = useRef(made);
  useLayoutEffect(() => {
    if (had.current && !made) {
      const panel = box.current?.closest<HTMLElement>('[data-lo-scope="merge"]');
      handOffFocus([box.current], () => [
        panel?.querySelector<HTMLElement>('[role="listbox"]'),
        panel,
      ]);
    }
    had.current = made;
  });
  return (
    <Collapse open={made}>
      {notice && (
        <div ref={box}>
          <OfferBox
            {...notice}
            boxed
            line={withoutBidi(line)}
            action={
              <Button size="sm" onClick={() => convert(tab.id)}>
                Convert to GitHub stack…
                {keys && <Key keys={keys} decorative />}
              </Button>
            }
          />
        </div>
      )}
    </Collapse>
  );
}

/** Whether the last press sent nothing for where the pull request sits, which `placement` still says. */
function stoppedAt(placement: Placement | undefined, sent: Sent | undefined): boolean {
  if (placement?.kind !== 'refused' || placement.again || !sent?.needs) return false;
  const { state, approval } = sent.job;
  return state.kind === 'notSent' && approval !== 'done' && state.why === placement.why;
}

/**
 * What the panel says of where the pull request sits, beyond what its merge takes with it: only why
 * it doesn't merge from there, where the panel's title is `titled` that it doesn't.
 */
function Placed({
  tab,
  state,
  placement,
  titled,
}: {
  tab: PullTab;
  state: MergeState;
  placement: Placement | undefined;
  titled: boolean;
}): ReactNode {
  switch (placement?.kind) {
    case undefined:
    case 'alone':
    case 'stack':
    // Said first, under the panel's title.
    case 'unread':
      return null;
    case 'convert':
      return <ConvertOffer tab={tab} line={placement.offer} />;
    case 'chain':
      if (placement.reasons.length === 0) return null;
      return (
        <div className="text-fg-muted text-small">
          <p className="m-0 text-fg">Can’t convert to GitHub stack</p>
          <ul className="m-0 ps-16">
            {placement.reasons.map((reason) => (
              <li key={reason}>{withoutBidi(reason)}</li>
            ))}
          </ul>
        </div>
      );
    case 'refused':
      // Lo is still reading, as the main button and the line under the method say.
      if (placement.again) return null;
      return (
        <Problem
          title={titled ? undefined : `Can’t merge #${tab.number}`}
          reason={withoutBidi(placement.why)}
          action={{ label: 'Open on GitHub', onClick: () => openPage(tab.id, state.url) }}
        />
      );
    default:
      placement satisfies never;
      return null;
  }
}

/** A row of the reasons, as the checklist draws it, its links opening through main. */
function itemOf(id: string, row: Row, base: string): CheckItem {
  const open = (url: string) => () => openPage(id, url);
  return {
    key: row.key,
    kind: row.kind,
    glyph: row.glyph,
    title: row.title,
    // The base branch a reason names is drawn as one: "`e4/gated` requires a code owner's approval."
    detail: typeof row.detail === 'string' ? withBranch(row.detail, base) : row.detail,
    link: row.link && { label: row.link.label, onOpen: open(row.link.url) },
    subs: row.subs.map((sub) => ({
      key: sub.key,
      name: sub.name,
      note: sub.note,
      tone: sub.tone,
      link: sub.link && { label: sub.link.label, onOpen: open(sub.link.url) },
    })),
    // Closes the panel and goes to the next unresolved thread, as `]t` does.
    end: row.nextThread ? (
      <HintButton command="merge.nextThread">Next thread</HintButton>
    ) : undefined,
  };
}

/** "Show r6", for a newer push than the one on screen, as `⌘R` does; busy until Lo has read it. */
function showNewer(id: string, newer: Newer) {
  const busy = newer.to === undefined;
  return {
    label: newerLabel(id, newer),
    keys: busy ? undefined : keyOf(REFRESH),
    busy,
    onClick: () => seeNewer(id, newer),
  };
}

/**
 * Why Lo couldn't read what the merge takes, as `placement` says, under the title that says so, whose
 * main button tries again.
 */
function Unread({
  id,
  placement: { why, details },
  url,
}: {
  id: string;
  placement: Extract<Placement, { kind: 'unread' }>;
  url: string;
}) {
  return (
    <Problem
      layout="inline"
      tone="warn"
      title={why === '' ? STACK_UNREAD : undefined}
      reason={withoutBidi(why) || undefined}
      details={details ?? undefined}
      others={[{ label: 'Open on GitHub', onClick: () => openPage(id, url) }]}
    />
  );
}

/**
 * How the last merge write of the pull request ended, for one that needs the reader: only why, where
 * the panel's title says how.
 */
function Ended({ tab, job, titled = false }: { tab: PullTab; job: JobView; titled?: boolean }) {
  const { state } = job;
  const reason = withoutBidi(endedWhy(tab.id, job));
  // The title has no room for the approval that did go.
  const said = titled && job.approval !== 'done' && reason !== '';
  const title = said ? undefined : withoutBidi(outcomeTitle(job) ?? '');
  if (state.kind === 'refused') {
    const { refusal } = state;
    const newer = newerOf(tab.id, refusal, job.head);
    const ours = refusal.kind === 'headMoved' || refusal.details !== undefined;
    // GitHub's words, where they were the reason, go behind Details.
    const raw = newer && !ours && refusal.text !== '' ? refusal.text : undefined;
    const there = submitThere(job);
    return (
      <Problem
        layout="inline"
        title={title}
        reason={reason || undefined}
        details={detailsOf(refusal) ?? raw}
        action={newer ? showNewer(tab.id, newer) : there}
      />
    );
  }
  const left = leftLayers(job).length > 0;
  const looks = {
    label: CHECK_AGAIN,
    busy: checking(job.key),
    working: CHECKING,
    onClick: () => void askAgain(job.key),
  };
  return (
    <Problem
      layout="inline"
      tone="warn"
      title={title}
      reason={reason || undefined}
      action={
        left
          ? { label: moveLabel(job), onClick: () => moveLayers(tab.id, job) }
          : // While no read has settled it, the main button does it.
            state.kind === 'unknown' && state.shows === 'open'
            ? looks
            : undefined
      }
      others={left ? [{ label: 'Dismiss', onClick: () => seen(job.key) }] : undefined}
    />
  );
}

/** Why the first read of the status failed, under the title that says it did, if there's more to say. */
function Failed({ view }: { view: Extract<MergeView, { kind: 'failed' }> }) {
  const why = withoutBidi(failedWhy(view));
  if (why === '' && view.details === undefined) return null;
  return (
    <Problem
      layout="inline"
      tone="warn"
      title={why === '' ? CANT_CHECK : undefined}
      reason={why || undefined}
      details={view.details}
    />
  );
}

/** What went wrong, or changed, that the reader should know before they press anything. */
function Troubles({
  tab,
  state,
  panel,
  sent,
  titled,
}: {
  tab: PullTab;
  state: MergeState;
  panel: Panel;
  sent: Sent | undefined;
  titled: TitleOf;
}) {
  const newer = newerThan(tab.id, state);
  const { place } = state;
  const unread = titled === 'unread' && place?.kind === 'unread' ? place : undefined;
  // A press that didn't go for it has nothing else to say.
  const ended =
    sent?.needs && !(unread && sent.job.state.kind === 'notSent') ? sent.job : undefined;
  // How the last merge ended says so itself.
  const old = ended?.state.kind === 'refused' ? undefined : newer;
  return (
    <>
      {unread && <Unread id={tab.id} placement={unread} url={state.url} />}
      {ended && <Ended tab={tab} job={ended} titled={titled === 'ended'} />}
      {panel.trouble && (
        <Problem
          layout="inline"
          title={panel.trouble.title}
          reason={panel.trouble.reason}
          details={panel.trouble.details}
        />
      )}
      {panel.note !== undefined && !unread && (
        <Callout tone="warning" role="status">
          {panel.note}
        </Callout>
      )}
      {old && (
        <Problem
          layout="inline"
          tone="warn"
          title={oldWhy(tab, state)}
          action={showNewer(tab.id, old)}
        />
      )}
    </>
  );
}

/**
 * The method, of those the repository allows, and a squash's text, for what's `asked` of the panel. Once
 * it's `held`, pressed with what they say, they keep it.
 */
function How({
  tab,
  state,
  panel,
  asked,
  held,
}: {
  tab: PullTab;
  state: MergeState;
  panel: Panel;
  asked: Asked;
  held: boolean;
}) {
  const { id } = tab;
  const { squash } = panel;
  const methods = methodsOf(state, asked);
  if (methods.length === 0) return null;
  const method = shownMethod(state, panel.method, asked);
  const known = knownIn(state.offers[asked]);
  const stack = known?.together?.kind === 'stack';
  const squashes = method === 'SQUASH';
  const typed = takesText(state, panel.method, asked);
  const auto = asked === 'autoMerge' || known?.kind === 'autoMerge';
  const unused = auto && (panel.title.trim() || panel.message.trim()) !== '';
  const notes = [stack && squashes ? '1 commit per layer.' : undefined, methodNote(state)].filter(
    (note) => note !== undefined,
  );
  return (
    <>
      <MergeMethods
        methods={methods.map((value) => ({ value, label: methodLabel(value) }))}
        value={method}
        onChange={(value) => panels.update(id, (now) => ({ ...now, method: value }))}
        note={notes.length > 0 ? notes.join(' ') : undefined}
        keys={keyOf('merge.nextMethod')}
        disabled={held}
      />
      {squashes && unused && (
        <p className="m-0 text-fg-muted text-small">Auto-merge uses GitHub’s commit message.</p>
      )}
      {typed && (
        // Held, `Esc` in them is the panel's, which takes the press back.
        <div data-lo-scope={held ? undefined : 'commit'} data-lo-tab="browser">
          <CommitText
            titleRef={keepTitleField}
            readOnly={held}
            title={{
              value: panel.title,
              onChange: (title) => typeCommit(id, { title }),
              // GitHub's text, which the pull request's author wrote, drawn without the characters
              // that turn text around.
              placeholder: squash.kind === 'read' ? withoutBidi(squash.title) : undefined,
            }}
            message={{
              value: panel.message,
              onChange: (message) => typeCommit(id, { message }),
              placeholder: squash.kind === 'read' ? withoutBidi(squash.message) : undefined,
            }}
          />
          {squash.kind === 'failed' && (
            <div className="mt-6">
              <Problem
                title="Can’t show GitHub’s commit message"
                reason={squash.why === '' ? undefined : withoutBidi(squash.why)}
              />
            </div>
          )}
        </div>
      )}
    </>
  );
}

/** What auto-merge, as the panel has it `shown`, waits for, and what a commit pushed before then would do. */
function Waits({ state, shown, number }: { state: MergeState; shown: PressShown; number: number }) {
  const said = saidOf(shown);
  const warning = said && pushWarning(said, youApproved(state, shown.head));
  return (
    <>
      <p className="m-0 text-fg text-small">{withBranch(onceLine(shown, number), shown.base)}</p>
      {shown.kind === 'whenReady' && (
        <p className="m-0 text-fg-muted text-small">{queueLine(shown.method)}</p>
      )}
      {warning !== undefined && (
        <Callout tone="warning" role="status">
          {withoutBidi(warning)}
        </Callout>
      )}
    </>
  );
}

/**
 * What a merge past the rules bypasses, a line each, and the field it's confirmed in, with the pull
 * request's number, which has focus as it comes up in "Bypass rules…"'s place. A number typed counts
 * for the list it was typed under: once that changes, the field is empty, and what's new is marked.
 */
function Bypass({ tab, state, panel }: { tab: PullTab; state: MergeState; panel: Panel }) {
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => field.current?.focus(), []);
  const { bypass } = panel;
  const sent = panel.sending !== undefined;
  const list = listOf(offerIn(state.offers.override));
  // While it's read again, the last one read stands, and nothing goes.
  const now = list ?? bypass?.list;
  if (!bypass) return null;
  const skips = now?.skips ?? [`The rules for ${state.base}`];
  const fresh = now ? newIn(bypass, now) : [];
  // As it's sent, the field keeps what went.
  const changed = !sent && changedList(bypass, list);
  return (
    <>
      <Callout tone="danger">
        <strong className="block font-semibold">Rules to bypass</strong>
        <ul className="m-0 mt-6 ps-16">
          {skips.map((skip) => (
            <li key={skip}>
              {withBranch(skip, state.base)}
              {fresh.includes(skip) && (
                <>
                  {' '}
                  <Tag tone="danger">New</Tag>
                </>
              )}
            </li>
          ))}
        </ul>
      </Callout>
      {changed && (
        <p role="status" className="m-0 text-warning text-small">
          The rules to bypass have changed.
        </p>
      )}
      <div data-lo-scope="commit" data-lo-tab="browser" data-lo-bypass="">
        <TypeToConfirm
          word={String(tab.number)}
          value={sent ? bypass.typed : typedUnder(bypass, list)}
          onChange={(typed) =>
            panels.update(tab.id, (was) => ({
              ...was,
              bypass: was.bypass && typeUnder(was.bypass, list, typed),
            }))
          }
          inputRef={field}
          readOnly={sent}
        />
      </div>
    </>
  );
}

/** The button that shows the branch's merge queue, as `gq` does. */
function SeeQueue({ id }: { id: string }) {
  const control = controlOf(QUEUE);
  const keys = control?.keys ?? keyOf(QUEUE);
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={control?.off !== undefined}
      hint={control?.off ?? null}
      onClick={() => seeQueue(id)}
    >
      {control?.label ?? 'Merge queue'}
      {keys && <Key keys={keys} quiet decorative />}
    </Button>
  );
}

/**
 * Whether the panel's own button turns auto-merge on or off, beside the main button. What it waits for
 * isn't on screen while a merge past the rules is being confirmed, or while your approval goes first.
 */
function turnsAuto({ auto, autoMerge }: MergeState, asked: Asked): boolean {
  if (asked === 'override') return false;
  if (autoMerge !== null) return true;
  if (asked === 'ship') return false;
  if (auto.kind === 'on') return asked !== 'autoMerge';
  // Why it can't be, where the reader would look for it.
  return auto.kind === 'where' || (auto.kind === 'notPossible' && auto.reason === 'blocked');
}

/**
 * What else the panel does, as quiet buttons: your approval first, auto-merge, leaving the queue and
 * seeing it, and a merge past the rules.
 */
function Others({
  tab,
  state,
  panel,
  asked,
  held,
}: {
  tab: PullTab;
  state: MergeState;
  panel: Panel;
  asked: Asked;
  held: boolean;
}) {
  const auto = turnsAuto(state, asked);
  const ship = asked !== 'ship' && wantsYours(state);
  const queue = state.verdict === 'queued' || state.action.kind === 'enqueue';
  const { override } = state;
  const bypass =
    panel.bypass === undefined &&
    (override.kind === 'override' ||
      override.kind === 'where' ||
      (override.kind === 'notPossible' && override.reason === 'stackLayer'));
  if (!ship && !auto && !queue && !bypass) return null;
  const cant = held ? CHECKING : cantOverride(state, tab.number, whoOf(tab));
  return (
    <div className="flex flex-wrap items-center gap-8">
      {ship && <HintButton command="merge.ship">Approve and merge…</HintButton>}
      {auto && (
        <HintButton command="merge.autoMerge">
          {state.autoMerge === null ? 'Turn on auto-merge' : 'Turn off auto-merge'}
        </HintButton>
      )}
      {state.verdict === 'queued' && <HintButton command={UNQUEUE} />}
      {queue && <SeeQueue id={tab.id} />}
      {bypass && (
        <Button
          variant="ghost"
          size="sm"
          disabled={cant !== undefined}
          hint={cant === undefined ? null : withoutBidi(cant)}
          onClick={() => startBypass(tab.id)}
        >
          Bypass rules…
        </Button>
      )}
    </div>
  );
}

/** The reasons it can't merge, and what else is worth knowing, a row each. */
function Reasons({
  tab,
  state,
  rows,
  focused,
  list,
}: {
  tab: PullTab;
  state: MergeState;
  rows: readonly Row[];
  focused: string | undefined;
  list: RefObject<HTMLUListElement | null>;
}) {
  const id = useId();
  const menu = useMenuTarget(reasonAt);
  if (rows.length === 0) return null;
  return (
    <div {...menu}>
      <Checklist
        label="Reasons"
        id={`merge-${id}`}
        rows={rows.map((row) => itemOf(tab.id, row, state.base))}
        focused={focused}
        listRef={list}
      />
      {rows.length > 1 && (
        // The keys that move between the reasons, as buttons: focus stays on the list.
        <div className="flex justify-end gap-6 pt-6">
          <HintButton command="merge.up" />
          <HintButton command="merge.down" />
        </div>
      )}
    </div>
  );
}

/** What the panel shows of a status Lo has read, under its head, while nothing is merging. */
function Body({
  tab,
  state,
  panel,
  sent,
  shown,
  held,
  rows,
  revision,
  why,
  tried,
  title,
  titled,
  list,
}: {
  tab: PullTab;
  state: MergeState;
  panel: Panel;
  sent: Sent | undefined;
  /** All it says of what the main button does. */
  shown: PressShown;
  /** What the main button does was pressed, and is held until Lo has read what it takes. */
  held: boolean;
  rows: readonly Row[];
  /** The revision on screen, as the panel names it: "r5". */
  revision: string;
  /** Why the main button can't go, where nothing else in the panel says so. */
  why: string | undefined;
  /** The main button was pressed since it can't. */
  tried: boolean;
  /** The pull request's title. */
  title: string;
  /** What the panel's title is of. */
  titled: TitleOf;
  list: RefObject<HTMLUListElement | null>;
}) {
  const ahead = useTabState(aheads, tab.id);
  const asked = askedOf(state, panel);
  const offering = state.offers[asked];
  const passed = passedLine(state);
  const goes = state.verdict === 'ready' || asked !== 'merge';
  const placed = asked === 'merge' || (asked === 'ship' && state.ship.kind === 'where');
  const sits = goes && placed ? (state.place ?? undefined) : undefined;
  // What stopped the last press is said once: where the pull request sits, if that's it.
  const stopped = stoppedAt(sits, sent);
  return (
    <>
      <Troubles
        tab={tab}
        state={state}
        panel={panel}
        sent={stopped ? undefined : sent}
        titled={titled}
      />
      {why !== undefined && (
        // A new line as it's pressed: a screen reader says it then, though it was on screen before.
        <p key={String(tried)} role="status" className="m-0 text-warning text-small">
          {why}.
        </p>
      )}
      <Reasons tab={tab} state={state} rows={rows} focused={panel.focused} list={list} />
      {passed !== undefined && (
        <p className="m-0 text-fg-muted text-small">{withoutBidi(passed)}</p>
      )}
      {asked === 'override' && <Bypass tab={tab} state={state} panel={panel} />}
      {asked === 'ship' && shown.approval && (
        <Shipping offer={shown} number={tab.number} revision={revision} />
      )}
      {goes && state.action.kind === 'enqueue' && (
        <p className="m-0 text-fg-muted text-small">{joinLine(state.action.method, ahead)}</p>
      )}
      {goes && <How tab={tab} state={state} panel={panel} asked={asked} held={held} />}
      <Placed tab={tab} state={state} placement={sits} titled={stopped || titled === 'refused'} />
      {goes && offering.kind === 'reading' && offering.what !== null && (
        <p role="status" className="m-0 text-fg-muted text-small">
          {withoutBidi(offering.what)}
        </p>
      )}
      {goes && asked !== 'ship' && <Taking offer={shown} number={tab.number} title={title} />}
      {asked === 'autoMerge' && <Waits state={state} shown={shown} number={tab.number} />}
      {state.verdict === 'queued' && state.queue.method !== null && (
        <p className="m-0 text-fg-muted text-small">{queueLine(state.queue.method)}</p>
      )}
      <Others tab={tab} state={state} panel={panel} asked={asked} held={held} />
    </>
  );
}

/**
 * The panel's head: the verdict, after its dot, and one line over it, which holds its room with nothing
 * to say, so the main button beside the verdict stays where it is. Only a branch's name is ever cut
 * there, and that has it whole as its tooltip.
 */
function headOf(head: PanelHead) {
  return {
    title: (
      <span className="flex min-w-0 items-center gap-8">
        <MergeDot kind={head.kind} size="md" />
        <span className="min-w-0 truncate">{withoutBidi(head.verdict)}</span>
      </span>
    ),
    description: (
      <span className="flex min-w-0 items-center gap-6 whitespace-nowrap">
        {/* The spaces between the parts are read, not drawn: the line's gap spaces them. */}
        {head.before !== undefined && <span className="flex-none">{head.before} </span>}
        {head.branch !== undefined && <Branch name={head.branch} base />}{' '}
        {head.after !== undefined && <span className="flex-none">{withoutBidi(head.after)}</span>}
        {'\u00A0'}
      </span>
    ),
  };
}

/** `press`, as main holds it, or as it's on its way there, for what the head says it does. */
function heldPress(press: JobView | PressShown): HeldPress {
  const { kind, base, approval } = press;
  const alone = 'already' in press ? press.already : press.approval?.alone === true;
  return { kind, base, approves: approval && (alone ? 'alone' : 'first') };
}

/** The longest of `words`, which the main button holds the room of whatever it says. */
function widestOf(words: readonly (string | undefined)[]): string {
  return words.reduce<string>(
    (wide, word) => (word && word.length > wide.length ? word : wide),
    '',
  );
}

/** Whether what the panel shows of `state`, `rows` among it, says why what's `asked` of it can't go. */
function saysWhy({ ship, place }: MergeState, asked: Asked, rows: readonly Row[]): boolean {
  if (asked === 'override') return true;
  const refused = place?.kind === 'refused';
  if (asked !== 'ship') return refused || rows.some((row) => row.inTheWay);
  if (ship.kind === 'where') return refused;
  return ship.kind === 'notPossible' && (ship.reason === 'blocked' || ship.reason === 'draft');
}

/** Whether how the last press ended, `sent`, says `why` already. */
function endedFor(sent: Sent | undefined, why: string): boolean {
  if (!sent?.needs) return false;
  const { state } = sent.job;
  return state.kind === 'notSent' && state.why === why;
}

/** Why a press of the main button did nothing, once one was `tried`, as its tooltip says it. */
function whyNothing(lit: Lit | undefined, loading: boolean): string | undefined {
  if (!lit) return loading ? 'Merge status isn’t read yet' : undefined;
  return lit.now.kind === 'ready' ? undefined : lit.now.why;
}

/** The merge panel of `tab`'s pull request, over the header's status, `over`, which reads `line`. */
export function MergePanel({
  tab,
  view,
  queue,
  line,
  over,
}: {
  tab: PullTab;
  view: MergeView | undefined;
  queue: InQueue | undefined;
  line: HeaderLine;
  over: HTMLElement | null;
}) {
  const { id, number } = tab;
  const panel = useTabState(panels, id);
  // Read for their changes: a merge Lo sent, what's being checked again, the revisions' labels, and
  // whether a comment that goes with your approval waits for a file, or isn't confirmed yet.
  useStore(merging);
  useRevisions(id);
  useReviewUploading(id);
  useReviewNow(id);
  const pull = usePull(id);
  const list = useRef<HTMLUListElement>(null);
  const open = panel.open && line.opens;
  const now = useNow(open);
  const [tried, setTried] = useState(false);

  const sent = sentOf(tab);
  const merged = line.kind === 'merged';
  // As it's pressed, the panel stays as it was until it goes.
  const pressing = panel.sending !== undefined;
  const doing = !pressing && sent?.going === true && isDoing(sent.job) ? sent.job : undefined;
  // A queue entry, or auto-merge, that waits with no approval first leaves the panel as it was pressed.
  const going = doing && (merges(doing) || doing.approval !== undefined) ? doing : undefined;
  const held = sent?.held === true || panel.sending === 'hold';
  const state = view?.kind === 'known' ? shownState(view.state, sent) : undefined;
  const asked = state && askedOf(state, panel);
  const { lit, titled } =
    state && !merged ? litIn(tab, state) : { lit: undefined, titled: 'status' as const };
  const who = whoOf(tab);
  // The head on screen.
  const on = useHeadOnScreen(id) ?? '';
  const rows =
    state && asked && !merged && !going
      ? shownRows(panelRows(state, queue, now, who), state, asked)
      : [];

  const typed =
    open &&
    !merged &&
    !going &&
    state !== undefined &&
    asked !== undefined &&
    takesText(state, panel.method, asked);
  const at = typed ? squashAt(state, pull?.header?.title) : undefined;
  // Read as the panel opens on a squash, and again when the head or the title moves.
  useEffect(() => {
    if (at !== undefined) readSquash(id, at);
  }, [at, id]);
  const joining = open && state?.verdict === 'ready' && state.action.kind === 'enqueue';
  // What's ahead in the queue it would join, read once as the panel opens on it.
  useEffect(() => {
    if (joining) readAhead(id);
    else forgetAhead(id);
  }, [joining, id]);
  // The header says it merged, or closed: there's nothing left to say here.
  const spent = panel.open && !line.opens;
  useEffect(() => {
    if (spent) closePanel(id);
  }, [spent, id]);
  const nothing = whyNothing(lit, view?.kind === 'loading');
  const lights = lit?.now.kind;
  // Asked for your approval first, it says at once why it can't have it.
  const dimmedShip = asked === 'ship' && lights === 'off';
  useEffect(() => setTried(false), [open, lights, nothing]);

  const revision = (head: string | null | undefined) =>
    head ? (revisionLabel(revisionsOf(id), head) ?? head.slice(0, 7)) : undefined;
  const namedAt = (head: string) => revision(head) ?? `#${number}`;
  const login = pull?.acting?.kind === 'account' ? pull.acting.login : undefined;
  const newer = state && newerThan(id, state);
  // The revision that would merge: with a newer one than what's on screen, that one.
  const goesAt = newer ? newer.to : on;
  const goes = { revision: revision(goesAt), login };
  const shown = state && asked && pressShown(state, asked, { who, head: on, chosen: panel.method });
  const head = ((): PanelHead => {
    if (doing) {
      const into = goesInto({ revision: revision(doing.head), login: doing.login });
      return { kind: 'ready', verdict: workingOf(doing), ...into, branch: doing.base };
    }
    const press = held ? (sent?.held ? sent.job : shown) : undefined;
    if (press) {
      const then = thenGoes(heldPress(press), {
        revision: revision(press.head),
        login: press.login,
      });
      return { kind: 'waiting', verdict: CHECKING, ...then };
    }
    if (state && !merged) {
      const into = { ...goesInto(goes), branch: state.base };
      switch (titled) {
        case 'pressed':
          // It says what it sends: what the button does, from the press.
          if (lit?.now.kind !== 'busy') break;
          return { kind: 'ready', verdict: lit.now.working, ...into };
        case 'reading':
          return { kind: 'waiting', verdict: CHECKING, ...into };
        case 'unread':
          return { kind: 'waiting', verdict: STACK_UNREAD, ...into };
        case 'ended':
          if (!sent) break;
          return {
            kind: sent.job.state.kind === 'refused' ? 'blocked' : 'waiting',
            verdict: needsVerdict(sent.job),
            ...into,
          };
        case 'refused':
          return { kind: 'blocked', verdict: 'Can’t merge', ...into };
        case 'yours':
          return { kind: 'waiting', verdict: NEEDS_APPROVAL, ...into };
        case 'status':
          break;
        default:
          titled satisfies never;
      }
      return queueHead(panelHead(state, goes), state, queue);
    }
    const branch = state?.base ?? sent?.job.base ?? pull?.header?.base.branch;
    if (merged) {
      const before = branch === undefined ? undefined : 'Into';
      return { kind: 'merged', verdict: 'Merged', before, branch, after: undefined };
    }
    const verdict = view?.kind === 'failed' ? CANT_CHECK : CHECKING;
    return { kind: 'waiting', verdict, ...goesInto(goes), branch };
  })();
  // Its reasons say why it's blocked, and its other rows the rest.
  const listed =
    newer !== undefined ||
    (state !== undefined && asked !== undefined && saysWhy(state, asked, rows));
  const title = pull?.header?.title ?? '';
  const plain = mergeLabel(number);
  const widest = widestOf([
    plain,
    'Turn on auto-merge',
    CHECKING,
    CHECK_AGAIN,
    state && lit?.does !== 'override' ? lit?.label : undefined,
  ]);
  return (
    <Dialog
      // It has nothing to hang from until the header has drawn its status.
      open={open && over !== null}
      onOpenChange={(next, by) => {
        // A right-click menu over the panel is part of it: choosing from one closes nothing.
        if (next || currentMenu() !== undefined) return;
        // Leaving it for the view behind, or another tab, takes nothing back.
        if (by === 'leave') takeBack(tab);
        closePanel(id);
      }}
      {...headOf(head)}
      size="md"
      over={over}
      at={panel.at}
      scope="merge"
      state="ask"
      // What was pressed is stopped by leaving until the last of it has left, which main says.
      leaves={sent?.job.stoppable ? 'Cancel' : undefined}
      action={
        lit
          ? {
              label: lit.label,
              onRun: () => {
                pressLit(tab, lit);
                setTried(true);
              },
              onRefused: () => setTried(true),
              disabled: lit.now.kind === 'off' ? withoutBidi(lit.now.why) : undefined,
              busy: lit.now.kind === 'busy',
              working: lit.now.kind === 'busy' ? lit.now.working : undefined,
              keeps: true,
              // What it sends, drawn anew as Lo reads more.
              asks: lit.press && JSON.stringify(lit.press),
              looks: lit.does === 'check' || lit.does === 'tryAgain',
              tone: lit.does === 'override' ? 'danger' : 'primary',
              widest,
            }
          : view?.kind === 'loading'
            ? {
                label: plain,
                onRun: () => setTried(true),
                busy: true,
                working: CHECKING,
                keeps: true,
                widest,
              }
            : undefined
      }
      initialFocus={rows.length > 0 ? list : undefined}
      container={document.getElementById('root')}
      testId="merge-panel"
    >
      {going ? (
        <>
          <Going job={going} title={title} revision={namedAt(going.head)} />
          {going.state.kind === 'pending' && going.state.trouble !== null && (
            <p role="status" className="m-0 text-fg-muted text-small">
              {troubleLine()}
            </p>
          )}
        </>
      ) : merged ? (
        sent && (
          <>
            {sent.needs && <Ended tab={tab} job={sent.job} />}
            <Going job={sent.job} title={title} revision={namedAt(sent.job.head)} />
          </>
        )
      ) : state && shown ? (
        <Body
          tab={tab}
          state={state}
          panel={panel}
          sent={sent}
          shown={shown}
          held={held}
          rows={rows}
          revision={namedAt(shown.head)}
          why={
            nothing !== undefined &&
            (tried || dimmedShip) &&
            !(listed && lights === 'off') &&
            !endedFor(sent, nothing)
              ? withoutBidi(nothing)
              : undefined
          }
          tried={tried}
          title={title}
          titled={titled}
          list={list}
        />
      ) : view?.kind === 'loading' ? (
        tried && (
          <p role="status" className="m-0 text-warning text-small">
            {nothing}.
          </p>
        )
      ) : (
        view?.kind === 'failed' && <Failed view={view} />
      )}
    </Dialog>
  );
}
