// The merge panel, which hangs from the header's merge status: the verdict, what it merges into, as
// whom and at which revision, and its one lit button (`./lit.ts`), over the place that was clicked, so
// a second click presses it. Under them, what a press needs known first: what went wrong with the last
// one, a newer push, a row for each reason it can't merge, the method and the squash commit's text,
// every layer that merges with it or moves after it, and what auto-merge waits for. What comes in as
// it's open only grows it downward. While a merge is on its way it says how far that has got. For a
// pull request in a merge queue, or ready to join one, its place there or what's ahead, and why it
// left. "Bypass rules…", for an account that may, gives way to the field that takes the number. And
// "Approve and merge…", where your approval is what's missing, turns the panel to that: what it
// approves, then what follows, a step each, and the main button does both.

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
import { revisionLabel, revisionsOf, useRevisions } from '../../revisions/window/shared.ts';
import stacks from '../../stacks/keys.ts';
import { useConvertOffer } from '../../stacks/window/shared.ts';
import {
  pullOf,
  usePull,
  useTabState,
  withoutBidi,
  type PullTab,
} from '../../tab/window/shared.ts';
import type {
  Asked,
  InQueue,
  JobView,
  MergeState,
  MergeView,
  Offer,
  Placement,
} from '../contract.ts';
import {
  closePanel,
  keepTitleField,
  openPage,
  reasonRow,
  seeQueue,
  startBypass,
  whoOf,
} from './actions.ts';
import { withBranch } from './chips.tsx';
import { askedOf, CHECK_AGAIN, CHECKING } from './lit.ts';
import { main } from './main.ts';
import {
  askAgain,
  checking,
  litIn,
  moveLayers,
  newerLabel,
  newerOf,
  newerThan,
  oldWhy,
  pressLit,
  seeNewer,
  type Newer,
} from './merging.ts';
import { joinLine, panelRows, queueHead, shownRows } from './places.ts';
import { aheads, forgetAhead, readAhead } from './queued.ts';
import { seen, sentOf } from './sent.ts';
import { approving, merges, shownState, type Sent } from './standing.ts';
import { merging, panels, type Panel } from './store.ts';
import { Going, Shipping, Taking } from './together.tsx';
import {
  APPROVING,
  CANT_CHECK,
  cantOverride,
  detailsOf,
  failedWhy,
  goesAs,
  leftLayers,
  mergeLabel,
  methodLabel,
  methodNote,
  methodsOf,
  moveLabel,
  numbers,
  onceLine,
  OUT_OF_DATE,
  outcomeDetail,
  outcomeTitle,
  panelHead,
  passedLine,
  pushWarning,
  queueLine,
  saidOf,
  shownMethod,
  skipsOf,
  takesText,
  troubleLine,
  wantsYours,
  type HeaderLine,
  type PanelHead,
  type Row,
} from './words.ts';

/** The queue feature's `gq`, which shows the merge queue of the branch on screen. */
const QUEUE = 'queue.show';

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

/** What the panel says of where the pull request sits, beyond what its merge takes with it. */
function Placed({
  tab,
  state,
  placement,
}: {
  tab: PullTab;
  state: MergeState;
  placement: Placement | undefined;
}): ReactNode {
  switch (placement?.kind) {
    case undefined:
    case 'alone':
    case 'stack':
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
      // Asked again soon, while the main button is busy.
      if (placement.again) return null;
      return (
        <Problem
          title={`Can’t merge #${tab.number}`}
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

/** "Show r6", for a newer push than the one on screen, busy until Lo has read it. */
function showNewer(id: string, newer: Newer) {
  return {
    label: newerLabel(id, newer),
    busy: newer.to === undefined,
    onClick: () => seeNewer(id, newer),
  };
}

/** How the last merge write of the pull request ended, for one that needs the reader. */
function Ended({ tab, job }: { tab: PullTab; job: JobView }) {
  const { state } = job;
  const reason = withoutBidi(outcomeDetail(job));
  const title = withoutBidi(outcomeTitle(job) ?? '');
  if (state.kind === 'refused') {
    const { refusal } = state;
    const newer = newerOf(tab.id, refusal, job.head);
    const ours = refusal.kind === 'headMoved' || refusal.details !== undefined;
    // GitHub's words, where they were the reason, go behind Details.
    const raw = newer && !ours && refusal.text !== '' ? refusal.text : undefined;
    return (
      <Problem
        layout="inline"
        title={title}
        reason={newer ? OUT_OF_DATE : reason || undefined}
        details={detailsOf(refusal) ?? raw}
        action={newer && showNewer(tab.id, newer)}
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

/** What went wrong, or changed, that the reader should know before they press anything. */
function Troubles({
  tab,
  state,
  panel,
  sent,
}: {
  tab: PullTab;
  state: MergeState;
  panel: Panel;
  sent: Sent | undefined;
}) {
  const newer = newerThan(tab.id, state);
  const ended = sent?.needs === true ? sent.job : undefined;
  // How the last merge ended says so itself.
  const old = ended?.state.kind === 'refused' ? undefined : newer;
  return (
    <>
      {ended && <Ended tab={tab} job={ended} />}
      {panel.trouble && (
        <Problem
          layout="inline"
          title={panel.trouble.title}
          reason={panel.trouble.reason}
          details={panel.trouble.details}
        />
      )}
      {panel.note !== undefined && (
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

/** The method, of those the repository allows, and a squash's text, for what's `asked` of the panel. */
function How({
  tab,
  state,
  panel,
  asked,
}: {
  tab: PullTab;
  state: MergeState;
  panel: Panel;
  asked: Asked;
}) {
  const { id } = tab;
  const { squash } = panel;
  const methods = methodsOf(state, asked);
  if (methods.length === 0) return null;
  const method = shownMethod(state, panel.method, asked);
  const stack = state.offers[asked]?.together?.kind === 'stack';
  const typed = takesText(state, panel.method, asked);
  const notes = [
    stack && method === 'SQUASH' ? '1 commit per layer.' : undefined,
    methodNote(state),
  ].filter((note) => note !== undefined);
  return (
    <>
      <MergeMethods
        methods={methods.map((value) => ({ value, label: methodLabel(value) }))}
        value={method}
        onChange={(value) => panels.update(id, (now) => ({ ...now, method: value }))}
        note={notes.length > 0 ? notes.join(' ') : undefined}
        keys={keyOf('merge.nextMethod')}
      />
      {typed && (
        <div data-lo-scope="commit" data-lo-tab="browser">
          <CommitText
            titleRef={keepTitleField}
            title={{
              value: panel.title,
              onChange: (title) => panels.update(id, (now) => ({ ...now, title })),
              // GitHub's text, which the pull request's author wrote, drawn without the characters
              // that turn text around.
              placeholder: squash.kind === 'read' ? withoutBidi(squash.title) : undefined,
            }}
            message={{
              value: panel.message,
              onChange: (message) => panels.update(id, (now) => ({ ...now, message })),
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

/** What auto-merge waits for, and what a commit pushed before then would do. */
function Waits({ offer, number }: { offer: Offer; number: number }) {
  const said = saidOf(offer);
  const warning = said && pushWarning(said);
  return (
    <>
      <p className="m-0 text-fg text-small">{withBranch(onceLine(offer, number), offer.base)}</p>
      {offer.kind === 'whenReady' && (
        <p className="m-0 text-fg-muted text-small">{queueLine(offer.method)}</p>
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
 * request's number, which has focus as it comes up in "Bypass rules…"'s place.
 */
function Bypass({ tab, state, panel }: { tab: PullTab; state: MergeState; panel: Panel }) {
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => field.current?.focus(), []);
  const offer = state.offers.override;
  const said = offer && saidOf(offer);
  const skips = said ? skipsOf(said) : [`The rules for ${state.base}`];
  return (
    <>
      <Callout tone="danger">
        <strong className="block font-semibold">Rules to bypass</strong>
        <ul className="m-0 mt-6 ps-16">
          {skips.map((skip) => (
            <li key={skip}>{withBranch(skip, state.base)}</li>
          ))}
        </ul>
      </Callout>
      <div data-lo-scope="commit" data-lo-tab="browser" data-lo-bypass="">
        <TypeToConfirm
          word={String(tab.number)}
          value={panel.bypass ?? ''}
          onChange={(bypass) => panels.update(tab.id, (now) => ({ ...now, bypass }))}
          inputRef={field}
          readOnly={panel.sending}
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

/** Whether the panel's own button turns auto-merge on or off, beside the main button. */
function turnsAuto({ auto, autoMerge }: MergeState, asked: Asked): boolean {
  if (autoMerge !== null) return true;
  if (auto.kind === 'on') return asked !== 'autoMerge';
  // Why it can't be, where the reader would look for it.
  return auto.kind === 'where' || (auto.kind === 'notPossible' && auto.reason === 'blocked');
}

/**
 * What else the panel does, as quiet buttons: your approval first, auto-merge, the queue, and a merge
 * past the rules.
 */
function Others({
  tab,
  state,
  panel,
  asked,
}: {
  tab: PullTab;
  state: MergeState;
  panel: Panel;
  asked: Asked;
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
  const cant = override.kind === 'override' ? null : cantOverride(state, tab.number, whoOf(tab));
  return (
    <div className="flex flex-wrap items-center gap-8">
      {ship && <HintButton command="merge.ship">Approve and merge…</HintButton>}
      {auto && (
        <HintButton command="merge.autoMerge">
          {state.autoMerge === null ? 'Turn on auto-merge' : 'Turn off auto-merge'}
        </HintButton>
      )}
      {queue && <SeeQueue id={tab.id} />}
      {bypass && (
        <Button
          variant="ghost"
          size="sm"
          disabled={cant !== null}
          hint={cant === null ? null : withoutBidi(cant ?? '')}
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
  rows,
  revision,
  why,
  list,
}: {
  tab: PullTab;
  state: MergeState;
  panel: Panel;
  sent: Sent | undefined;
  rows: readonly Row[];
  /** The revision on screen, as the panel names it: "r5". */
  revision: string;
  /** Why the main button can't go, where nothing else in the panel says so. */
  why: string | undefined;
  list: RefObject<HTMLUListElement | null>;
}) {
  const ahead = useTabState(aheads, tab.id);
  const asked = askedOf(state, panel);
  const offer = state.offers[asked];
  const passed = passedLine(state);
  // Approving first, the method Lo goes by is what follows takes.
  const goesBy = offer && { ...offer, method: shownMethod(state, panel.method, asked) ?? null };
  const goes = state.verdict === 'ready' || asked !== 'merge';
  const placed = asked === 'merge' || (asked === 'ship' && state.ship.kind === 'where');
  return (
    <>
      <Troubles tab={tab} state={state} panel={panel} sent={sent} />
      {why !== undefined && (
        <p role="status" className="m-0 text-warning text-small">
          {why}.
        </p>
      )}
      <Reasons tab={tab} state={state} rows={rows} focused={panel.focused} list={list} />
      {passed !== undefined && (
        <p className="m-0 text-fg-muted text-small">{withoutBidi(passed)}</p>
      )}
      {asked === 'override' && <Bypass tab={tab} state={state} panel={panel} />}
      {asked === 'ship' && goesBy && (
        <Shipping offer={goesBy} number={tab.number} revision={revision} />
      )}
      {goes && state.action.kind === 'enqueue' && (
        <p className="m-0 text-fg-muted text-small">{joinLine(state.action.method, ahead)}</p>
      )}
      {goes && <How tab={tab} state={state} panel={panel} asked={asked} />}
      {goes && placed && <Placed tab={tab} state={state} placement={state.place ?? undefined} />}
      {goes && asked !== 'ship' && goesBy && (
        <Taking offer={goesBy} number={tab.number} title={pullOf(tab.id)?.header?.title ?? ''} />
      )}
      {asked === 'autoMerge' && offer && <Waits offer={offer} number={tab.number} />}
      {state.verdict === 'queued' && state.queue.method !== null && (
        <p className="m-0 text-fg-muted text-small">{queueLine(state.queue.method)}</p>
      )}
      <Others tab={tab} state={state} panel={panel} asked={asked} />
    </>
  );
}

/**
 * The panel's head: the verdict, after its dot, and one line that's cut before it wraps, and holds
 * its room with nothing to say, so the main button beside them stays where it is.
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
        {head.after !== undefined && (
          <span className="min-w-0 truncate">{withoutBidi(head.after)}</span>
        )}
        {'\u00A0'}
      </span>
    ),
  };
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
  // Read for their changes: a merge Lo sent, what's being checked again, and the revisions' labels.
  useStore(merging);
  useRevisions(id);
  const pull = usePull(id);
  const list = useRef<HTMLUListElement>(null);
  const open = panel.open && line.opens;
  const now = useNow(open);
  const [tried, setTried] = useState(false);

  const sent = sentOf(tab);
  const merged = line.kind === 'merged';
  const going =
    sent?.going === true && (merges(sent.job) || approving(sent.job)) ? sent.job : undefined;
  const state = view?.kind === 'known' ? shownState(view.state, sent) : undefined;
  const asked = state && askedOf(state, panel);
  const lit = state && !merged ? litIn(tab, state) : undefined;
  const who = whoOf(tab);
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
  useEffect(() => setTried(false), [open, lit?.off]);

  const label = (head: string) => revisionLabel(revisionsOf(id), head) ?? head.slice(0, 7);
  const login = pull?.acting?.kind === 'account' ? pull.acting.login : undefined;
  const shown = pull?.shown;
  const revision = shown ? label(shown) : undefined;
  const as = goesAs(login, revision);
  const head = ((): PanelHead => {
    if (going) {
      const after = goesAs(going.login, label(going.head));
      const verdict = approving(going) ? APPROVING : 'Merging…';
      return { kind: 'ready', verdict, before: 'into', branch: going.base, after };
    }
    if (state && !merged) return queueHead(panelHead(state, as), state, queue);
    const branch = state?.base ?? sent?.job.base ?? pull?.header?.base.branch;
    const into = { before: branch === undefined ? undefined : 'into', branch };
    if (merged) return { kind: 'merged', verdict: 'Merged', ...into, after: undefined };
    const verdict = view?.kind === 'failed' ? CANT_CHECK : CHECKING;
    return { kind: 'waiting', verdict, ...into, after: as };
  })();
  // Its reasons say why it's blocked, and its other rows the rest.
  const listed =
    state !== undefined &&
    asked !== undefined &&
    (saysWhy(state, asked, rows) || newerThan(id, state) !== undefined);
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
      onOpenChange={(next) => {
        // A right-click menu over the panel is part of it: choosing from one closes nothing.
        if (!next && currentMenu() === undefined) closePanel(id);
      }}
      {...headOf(head)}
      size="md"
      over={over}
      at={panel.at}
      scope="merge"
      state="ask"
      action={
        lit
          ? {
              label: lit.label,
              onRun: () => pressLit(tab, lit),
              onRefused: () => setTried(true),
              disabled: lit.off === undefined ? undefined : withoutBidi(lit.off),
              busy: lit.busy,
              working: lit.working,
              pressed: lit.pressed,
              asks: lit.asks,
              tone: lit.does === 'override' ? 'danger' : 'primary',
              widest,
            }
          : view?.kind === 'loading'
            ? { label: plain, onRun: () => undefined, busy: true, working: CHECKING, widest }
            : undefined
      }
      initialFocus={rows.length > 0 ? list : undefined}
      container={document.getElementById('root')}
      testId="merge-panel"
    >
      {going ? (
        <>
          <Going job={going} revision={label(going.head)} />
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
            <Going job={sent.job} revision={label(sent.job.head)} />
          </>
        )
      ) : state ? (
        <Body
          tab={tab}
          state={state}
          panel={panel}
          sent={sent}
          rows={rows}
          revision={revision ?? `#${number}`}
          why={
            (tried || asked === 'ship') && !listed && lit?.off !== undefined
              ? withoutBidi(lit.off)
              : undefined
          }
          list={list}
        />
      ) : (
        view?.kind === 'failed' && (
          <Problem
            layout="inline"
            tone="warn"
            title={CANT_CHECK}
            reason={withoutBidi(failedWhy(view)) || undefined}
            details={view.details}
          />
        )
      )}
    </Dialog>
  );
}
