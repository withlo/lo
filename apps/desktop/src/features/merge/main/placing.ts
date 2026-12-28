// Where each pull request sits, and what its merge takes with it, worked out as its merge status is
// read, so the merge panel says it from its first frame and a press waits for none of it: from the
// stacks as the stacks feature lists them, whether a merged pull request came from its root branch,
// GitHub's Stacks API where that decides what merges, and the rules of the branch a chain's bottom
// layer moves onto first. What was worked out stands until something it came from changes: the
// pull request's place in its merge facts, the repository's stacks, or its stack's layers; and for as
// long as the list the stacks came from is recent, so a tab that comes back after an hour is read
// again first. That list is due by its age while the pull request is on screen (`Poller`), so only a
// press asks for it, and nothing is asked for a tab nobody looks at. What Lo couldn't work out is
// tried again while someone looks at it. Whose commits its merge takes is known only for the heads
// that merge, so not from a push until the stacks have it. What changes on GitHub meanwhile, the
// merge's own turn checks (`mergeAsync`), which sends nothing then. Nothing here calls Electron.

import {
  factsOnto,
  isListOld,
  mergedPullRequests,
  openPullRequest,
  rulesBase,
  rulesOnto,
  STACK_LAYERS,
  stacksHolding,
  type GithubClient,
  type Cached,
  type MergeFacts,
  type OpenPullRequestList,
  type Poller,
  type PullRef,
  type ReadKind,
  type ReadPriorityNow,
  type RepoRef,
} from '@lo/github';

import type { CommitsKnown, Forest, LayerAt } from '../../stacks/service.ts';
import { explained, rawOf } from './causes.ts';
import { backoff } from './merging.ts';
import { layerState, needsStacks, NO_ANSWER, takingOf, type Taking } from './together.ts';
import { leftToLookUp, mergedIn, placedBy, where, type Unsure, type Where } from './where.ts';

/** What placing uses of an account's poller. */
export interface PlacingPoller extends Pick<
  Poller,
  'login' | 'listAgain' | 'openPullRequests' | 'readMergeFactsAgain' | 'waitedOn' | 'waitOn'
> {
  cachedRead<T>(pull: PullRef, kind: ReadKind<T>): Cached<T> | undefined;
  readOnce<T>(
    request: (client: GithubClient) => Promise<T>,
    signal?: AbortSignal,
    priority?: ReadPriorityNow,
  ): Promise<T>;
}

/** Where a pull request sits, and what its merge takes with it, as worked out. */
interface Worked {
  readonly where: Where;
  readonly taking: Taking;
  /**
   * What decides its merge once it goes so, from what decides it as it stands: that as it is, or,
   * for a chain's bottom layer that moves onto the root first, under the root's rules; or why those
   * can't be read.
   */
  readonly onto:
    ((facts: MergeFacts) => MergeFacts) | { readonly why: string; readonly details: string };
}

/** A place, with the open pull requests it was worked out from. */
interface WorkedFrom extends Worked {
  readonly list: OpenPullRequestList | undefined;
}

/** Where a pull request sits, and what its merge takes with it, as far as Lo knows now. */
export interface Place extends Worked {
  /**
   * Whether every open pull request is known whose commits its merge takes ({@link Forest.commits}),
   * which holds up nothing else here: `unread` too once GitHub hasn't said in time, until it does.
   */
  readonly commits: CommitsKnown;
  /** How many times it was worked out, this the last. */
  readonly tries: number;
}

export interface PlacingOptions {
  /** `repo`'s stacks as `login`'s poller lists them, once they're known. */
  readonly forest: (repo: RepoRef, login: string) => Forest | undefined;
  /**
   * Where `pull` sits, as `login` has it, was worked out again, or can be: what shows it on screen
   * asks for it again ({@link Placing.known}).
   */
  readonly changed: (pull: PullRef, login: string) => void;
  readonly log: (line: string) => void;
  /** The time, in milliseconds since the Unix epoch. */
  readonly now?: () => number;
  /** How long Lo waits for the open pull requests to be listed again, in milliseconds: 15 s. */
  readonly listWait?: number;
  /** How long GitHub gets to say whose commits a merge takes, in milliseconds: 10 s. */
  readonly commitsWait?: number;
}

/** What a place is worked out from: it stands while none of it changes. */
interface From {
  /** Where the merge facts put the pull request, as text. */
  readonly placed: string;
  readonly stacks: unknown;
  readonly layers: unknown;
}

/** A pull request's place, as last worked out, and as it's being worked out. */
interface Kept {
  from: From;
  place: WorkedFrom | undefined;
  /** How many times {@link Kept.place} was worked out. */
  tries: number;
  under: Promise<WorkedFrom> | undefined;
  /** Whether a press that waits for it has had its old list read again. */
  pressed: boolean;
  /** How many times in a row Lo couldn't work it out, but for those a list didn't come in time. */
  failures: number;
  /** When to work it out again though nothing it came from changed, as after a read that failed. */
  again: number | undefined;
  /** Says it can be worked out again, for whoever looks at it. */
  timer: NodeJS.Timeout | undefined;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What `pull`'s place is kept under, as `poller`'s account has it. */
function keyOf(poller: PlacingPoller, pull: PullRef): string {
  return `${poller.login.toLowerCase()}\n${pull.key}`;
}

/** What decides a merge, as it stands: for a merge that moves onto no other branch first. */
function asTheyAre(facts: MergeFacts): MergeFacts {
  return facts;
}

/** A wait for whose commits a merge takes, until that's read. */
interface Wait {
  timer: NodeJS.Timeout | undefined;
  /** Whether GitHub gave no answer, or none in time: the next read of it says nothing until it's in. */
  over: boolean;
}

/** Where `facts` put their pull request, as text, for {@link From.placed}. */
function placedAt(facts: MergeFacts): string {
  return JSON.stringify(placedBy(facts));
}

/** Whether `place` isn't known since the list to find it in is too old, and none came in time. */
function isStale({ where: found }: Worked): boolean {
  return found.kind === 'unknown' && found.why.kind === 'stale';
}

/** Whether Lo couldn't work `place` out, or not yet, which working it out again may. */
function unsettled({ taking, onto }: Worked): boolean {
  if (typeof onto !== 'function' || taking.kind === 'unread') return true;
  return taking.kind === 'refused' && taking.reading === true;
}

export class Placing {
  readonly #options: PlacingOptions;
  readonly #kept = new Map<string, Kept>();
  /** The waits for whose commits a merge takes, by who asks and the pull request, as `#kept` is. */
  readonly #waits = new Map<string, Wait>();
  #stopped = false;

  constructor(options: PlacingOptions) {
    this.#options = options;
  }

  /**
   * Where `pull` sits, as `poller`'s account last had it worked out: nothing until it was, nor once
   * GitHub puts it elsewhere or the list it came from is too old to go by. Works it out again where
   * that, `facts` or anything else it came from changed, and says so once it has: only while it's
   * `seen`, since that may have its repository's stacks read ahead of what's on screen.
   */
  known(poller: PlacingPoller, pull: PullRef, facts: MergeFacts, seen = true): Place | undefined {
    const kept = seen ? this.#keep(poller, pull, facts) : this.#recent(poller, pull);
    if (!kept?.place || kept.from.placed !== placedAt(facts)) return undefined;
    return this.#asOfNow(poller, pull, facts, kept, kept.place);
  }

  /**
   * Where `pull` sits now, for a merge someone pressed, on screen or not: as it was worked out, while
   * nothing it came from changed and `takes` takes it, else once it's worked out again. A list too
   * old to go by is read again at once for it.
   */
  async of(
    poller: PlacingPoller,
    pull: PullRef,
    facts: MergeFacts,
    takes: (place: Place) => boolean = () => true,
  ): Promise<Place> {
    const as = (from: Kept, worked: WorkedFrom) => this.#asOfNow(poller, pull, facts, from, worked);
    let kept = this.#keep(poller, pull, facts);
    if (!kept.under) {
      const known = kept.place && as(kept, kept.place);
      if (known && takes(known)) return known;
      kept = this.#keep(poller, pull, facts, true);
    }
    if (!kept.pressed && this.#isOld(poller, pull)) {
      kept.pressed = true;
      poller.listAgain(pull.repo, { pressed: true });
    }
    return as(kept, (await kept.under) ?? unread(poller, pull));
  }

  /**
   * Works out where `pull` sits again, for someone who waits on it, once Lo couldn't: as it's being
   * worked out, if it is. What GitHub's list of open pull requests last said isn't taken for it.
   */
  async again(poller: PlacingPoller, pull: PullRef, facts: MergeFacts): Promise<void> {
    const done = poller.waitOn(pull);
    try {
      if (this.#options.forest(pull.repo, poller.login)?.covers(pull.number) !== true) {
        poller.listAgain(pull.repo, { pressed: true });
      }
      await this.of(poller, pull, facts, () => false);
    } finally {
      done();
    }
  }

  /** Has `pull`'s place worked out again the next time it's asked for: it's elsewhere on GitHub. */
  moved(pull: PullRef): void {
    for (const [key, kept] of this.#kept) {
      if (key.endsWith(`\n${pull.key}`)) kept.from = { ...kept.from, placed: '' };
    }
  }

  /** Works nothing more out. */
  stop(): void {
    this.#stopped = true;
    for (const { timer } of this.#kept.values()) clearTimeout(timer);
    this.#kept.clear();
    for (const { timer } of this.#waits.values()) clearTimeout(timer);
    this.#waits.clear();
  }

  #now(): number {
    return this.#options.now?.() ?? Date.now();
  }

  /** `worked`, where `pull` sits, with whether it's known whose commits its merge takes, as of now. */
  #asOfNow(
    poller: PlacingPoller,
    pull: PullRef,
    facts: MergeFacts,
    { tries }: Kept,
    worked: WorkedFrom,
  ): Place {
    const { where: found, taking, onto } = worked;
    const commits = this.#commits(poller, pull, facts, worked);
    return { where: found, taking, onto, commits, tries };
  }

  /**
   * Whether it's known whose commits `pull`'s merge takes, as `poller`'s account has it, at the head
   * `facts` have, with what goes with it where it sits. GitHub has a while to say; after that it isn't
   * known, whatever is asked again meanwhile, until it has said.
   */
  #commits(
    poller: PlacingPoller,
    pull: PullRef,
    facts: MergeFacts,
    { taking, list }: WorkedFrom,
  ): CommitsKnown {
    const forest = this.#options.forest(pull.repo, poller.login);
    // Lo is still finding out where it sits.
    if (forest?.covers(pull.number) !== true || this.#stopped) return 'reading';
    const key = keyOf(poller, pull);
    const wait = this.#waits.get(key) ?? { timer: undefined, over: false };
    // Among the pull requests listed since, it may sit elsewhere: that's being worked out.
    const stands = poller.openPullRequests(pull.repo)?.value === list;
    const known = stands ? forest.commits(...takenOf(pull, facts, taking)) : 'reading';
    if (known === 'reading' && !wait.over) {
      wait.timer ??= setTimeout(() => {
        wait.over = true;
        this.#options.changed(pull, poller.login);
      }, this.#options.commitsWait ?? 10_000);
      this.#waits.set(key, wait);
      return known;
    }
    clearTimeout(wait.timer);
    wait.timer = undefined;
    if (known === 'read') {
      this.#waits.delete(key);
      return known;
    }
    wait.over = true;
    this.#waits.set(key, wait);
    return 'unread';
  }

  /** Whether the list `pull`'s place comes from is too old to go by. */
  #isOld(poller: PlacingPoller, pull: PullRef): boolean {
    const forest = this.#options.forest(pull.repo, poller.login);
    return forest !== undefined && isListOld(forest, this.#now());
  }

  /** What's kept of `pull`'s place, without one that's from too old a list to go by. */
  #recent(poller: PlacingPoller, pull: PullRef): Kept | undefined {
    const kept = this.#kept.get(keyOf(poller, pull));
    // As old as its list, it goes with it: only that Lo can't tell stands meanwhile.
    if (kept && kept.place?.where.kind !== 'unknown' && this.#isOld(poller, pull)) {
      kept.place = undefined;
    }
    return kept;
  }

  /** What's kept of `pull`'s place, being worked out where it has to be. */
  #keep(poller: PlacingPoller, pull: PullRef, facts: MergeFacts, afresh = false): Kept {
    const from: From = {
      placed: placedAt(facts),
      stacks: this.#options.forest(pull.repo, poller.login)?.stacks,
      layers: poller.cachedRead(pull, STACK_LAYERS)?.value,
    };
    const was = this.#recent(poller, pull);
    const same =
      was !== undefined &&
      was.from.placed === from.placed &&
      was.from.stacks === from.stacks &&
      was.from.layers === from.layers;
    const relisted = was?.place && isStale(was.place) && !this.#isOld(poller, pull);
    const due = relisted || (was?.again !== undefined && this.#now() >= was.again);
    if (was && same && (was.under !== undefined || (was.place !== undefined && !afresh && !due)))
      return was;
    // Worked out again where GitHub still puts it there, it stands meanwhile.
    const stands = was?.from.placed === from.placed ? was.place : undefined;
    const kept: Kept = {
      from,
      place: stands,
      tries: was?.tries ?? 0,
      under: undefined,
      pressed: false,
      failures: was?.failures ?? 0,
      again: undefined,
      timer: undefined,
    };
    const key = keyOf(poller, pull);
    clearTimeout(was?.timer);
    this.#kept.set(key, kept);
    kept.under = this.#workOut(poller, pull, facts)
      .catch((error: unknown): WorkedFrom => {
        this.#options.log(`${pull.toString()}: ${describe(error)}`);
        return unread(poller, pull);
      })
      .then((place) => {
        kept.under = undefined;
        kept.place = place;
        kept.tries += 1;
        if (this.#stopped || this.#kept.get(key) !== kept) return place;
        const changed = () => this.#options.changed(pull, poller.login);
        if (unsettled(place)) this.#tryAgain(kept, isStale(place), changed);
        else kept.failures = 0;
        changed();
        return place;
      });
    return kept;
  }

  /**
   * Has `kept`, which Lo couldn't work out, worked out again a while from now: when it's next asked
   * for, which `say` has whoever looks at it do, each time later. One that's `stale` only waits for its
   * list, which asks GitHub nothing, so it goes on as soon each time: nothing says when a list was
   * confirmed as it was.
   */
  #tryAgain(kept: Kept, stale: boolean, say: () => void): void {
    if (!stale) kept.failures += 1;
    kept.again = this.#now() + backoff(1);
    kept.timer = setTimeout(
      () => {
        kept.again = 0;
        say();
      },
      backoff(stale ? 1 : kept.failures),
    );
  }

  async #workOut(poller: PlacingPoller, pull: PullRef, facts: MergeFacts): Promise<WorkedFrom> {
    const { found, list } = await this.#where(poller, pull, facts);
    const taking = await this.#taking(poller, pull, facts, found);
    const forest = this.#options.forest(pull.repo, poller.login);
    const [at, below] = takenOf(pull, facts, taking);
    // A layer below was pushed to since the open pull requests were read, which has them read again
    // only when it's in a tab itself.
    if (forest?.commits(at) === 'read' && forest.commits(at, below) !== 'read') {
      poller.listAgain(pull.repo);
    }
    return { where: found, taking, onto: await this.#onto(poller, pull, taking), list };
  }

  /**
   * Where `pull` sits, as the account's stacks have it, and whether a merged pull request came from
   * its root branch, where the list's lookups haven't got to it. When the list doesn't hold it where
   * GitHub says, Lo reads the open pull requests around it again, once, and waits for that, as it
   * does for their first listing, and for the next one when the last is too old to go by. With it
   * comes the list it was found in.
   */
  async #where(
    poller: PlacingPoller,
    pull: PullRef,
    facts: MergeFacts,
  ): Promise<{ readonly found: Where; readonly list: OpenPullRequestList | undefined }> {
    const placed = placedBy(facts);
    const mergedFrom = new Map<string, boolean>();
    /** Whether the list Lo waited for came in time, once it did wait. */
    let came: boolean | undefined;
    for (;;) {
      const forest = this.#options.forest(pull.repo, poller.login);
      const list = poller.openPullRequests(pull.repo)?.value;
      const found = where({
        number: pull.number,
        facts: placed,
        forest,
        mergedFrom: new Map([...mergedIn(list?.lookups ?? []), ...mergedFrom]),
        toLookUp: () => (list && forest ? leftToLookUp(list, forest.trunks) : undefined),
        now: this.#now(),
      });
      if (found.kind !== 'unknown') return { found, list };
      const { why } = found;
      if (why.kind === 'unlooked' && !mergedFrom.has(why.branch)) {
        const { branch } = why;
        try {
          const read = await this.#read(poller, pull, (client) =>
            mergedPullRequests(client, pull.repo, [branch]),
          );
          mergedFrom.set(
            branch,
            read.some((pr) => pr.headRefName === branch && !pr.isCrossRepository),
          );
        } catch (error) {
          this.#options.log(`${pull.toString()}: ${describe(error)}`);
          const asker = { login: poller.login, owner: pull.repo.owner };
          const text = explained(error, asker);
          return { found: { ...found, text, gaveUp: true, details: rawOf(error) }, list };
        }
        continue;
      }
      // Its first listing is under way, or the next one, due by the last one's age.
      const coming = why.kind === 'unread' || why.kind === 'stale';
      if (!found.listAgain && !coming) return { found, list };
      if (came !== undefined || this.#stopped) {
        // The lookups go on by themselves. And while nothing reads the list again, a press does: it's
        // still to be read.
        const unasked = why.kind === 'stale' && forest?.listing === false;
        if (why.kind === 'lookups' || unasked) return { found, list };
        const text = found.text || (came ? unlisted(why, pull.number) : NO_ANSWER);
        return { found: { ...found, text, gaveUp: true }, list };
      }
      if (coming) {
        const will = (now: Forest) => now.covers(pull.number) && !isListOld(now, this.#now());
        came = await this.#listed(pull.repo, poller.login, will);
      } else {
        const asked = this.#now();
        poller.listAgain(pull.repo);
        // A read under way since before may have them as they were.
        came = await this.#listed(pull.repo, poller.login, (now) => now.listedAt >= asked);
      }
    }
  }

  /** What `pull`'s merge takes with it, where it sits as `found` says, or why Lo doesn't merge it. */
  async #taking(
    poller: PlacingPoller,
    pull: PullRef,
    facts: MergeFacts,
    found: Where,
  ): Promise<Taking> {
    let github: Awaited<ReturnType<typeof stacksHolding>> | 'unread' = 'unread';
    if (needsStacks(found)) {
      try {
        github = await this.#read(poller, pull, (client) =>
          stacksHolding(client, pull.repo, pull.number),
        );
      } catch (error) {
        this.#options.log(`${pull.toString()}: ${describe(error)}`);
        return {
          kind: 'unread',
          why: explained(error, { login: poller.login, owner: pull.repo.owner }),
          details: rawOf(error),
        };
      }
    }
    const list = poller.openPullRequests(pull.repo)?.value;
    const layers = poller.cachedRead(pull, STACK_LAYERS)?.value.layers ?? [];
    const taking = takingOf({
      number: pull.number,
      base: rulesBase(facts),
      where: found,
      forest: this.#options.forest(pull.repo, poller.login),
      github,
      title: (number) => (list && openPullRequest(list, number)?.title) ?? '',
      state: (number) => layerState(layers.find((layer) => layer.number === number)),
      queued: layers.flatMap((layer) => (layer.isInMergeQueue ? [layer.number] : [])),
    });
    if (taking.kind === 'refused' && taking.readAgain === true) poller.readMergeFactsAgain(pull);
    return taking;
  }

  /** What decides `pull`'s merge once it goes as `taking` says, for {@link Place.onto}. */
  async #onto(poller: PlacingPoller, pull: PullRef, taking: Taking): Promise<Worked['onto']> {
    const before = taking.kind === 'chain' ? taking.plan.retargetBefore : undefined;
    if (before === undefined) return asTheyAre;
    try {
      const onto = await this.#read(poller, pull, (client) =>
        rulesOnto(client, pull.repo, before.to),
      );
      return (facts) => factsOnto(facts, onto);
    } catch (error) {
      this.#options.log(`${pull.toString()}: ${describe(error)}`);
      return {
        why: explained(error, { login: poller.login, owner: pull.repo.owner }),
        details: rawOf(error),
      };
    }
  }

  /**
   * Reads `request`, of where `pull` sits, for someone at the screen: once what they wait on first is
   * in, unless this is what they wait on.
   */
  #read<T>(
    poller: PlacingPoller,
    pull: PullRef,
    request: (client: GithubClient) => Promise<T>,
  ): Promise<T> {
    return poller.readOnce(request, undefined, () =>
      poller.waitedOn(pull) ? 'foreground' : 'next',
    );
  }

  /**
   * Waits for `login`'s stacks in `repo` to be ones that `will` do, looking every quarter second,
   * for {@link PlacingOptions.listWait} at most, and says whether they came to be.
   */
  async #listed(repo: RepoRef, login: string, will: (forest: Forest) => boolean): Promise<boolean> {
    const every = 250;
    for (let waited = 0; waited < (this.#options.listWait ?? 15_000); waited += every) {
      if (this.#stopped) return false;
      const forest = this.#options.forest(repo, login);
      if (forest && will(forest)) return true;
      await new Promise((resolve) => setTimeout(resolve, every));
    }
    return false;
  }
}

/** Why Lo can't tell where pull request `number` sits, once the list it waited for came, if that says. */
function unlisted(why: Unsure, number: number): string {
  return why.kind === 'missing' ? `GitHub’s open pull requests don’t include #${number}.` : '';
}

/**
 * What's merged with `pull`, at the head `facts` have, as `taking` says, for {@link Forest.commits}:
 * it, and the layers below it that GitHub merges with it, at the heads GitHub gave.
 */
function takenOf(
  { number }: PullRef,
  { pullRequest: { head } }: MergeFacts,
  taking: Taking,
): [LayerAt, readonly LayerAt[]] {
  return [{ number, head }, taking.kind === 'stack' ? taking.below : []];
}

/** `pull`'s place where Lo couldn't work it out, for no reason it knows: it's worked out again later. */
function unread(poller: PlacingPoller, pull: PullRef): WorkedFrom {
  return {
    where: {
      kind: 'unknown',
      why: { kind: 'unread' },
      text: '',
      listAgain: true,
      gaveUp: true,
    },
    taking: { kind: 'unread', why: '' },
    onto: asTheyAre,
    list: poller.openPullRequests(pull.repo)?.value,
  };
}
