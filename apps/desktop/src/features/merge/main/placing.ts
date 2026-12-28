// Where each pull request sits, and what its merge takes with it, worked out as its merge status is
// read, so the merge panel says it from its first frame and a press waits for none of it: from the
// stacks as the stacks feature lists them, whether a merged pull request came from its root branch,
// GitHub's Stacks API where that decides what merges, and the rules of the branch a chain's bottom
// layer moves onto first. What was worked out stands until something it came from changes: the
// pull request's place in its merge facts, the repository's stacks, or its stack's layers. Whose
// commits its merge takes is known only for the heads that merge, so not from a push until the stacks
// have it. What changes on GitHub meanwhile, the merge's own turn checks (`mergeAsync`), which sends
// nothing then. Nothing here calls Electron.

import {
  factsOnto,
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
  /** Where `pull` sits, as `login` has it, was worked out again. */
  readonly changed: (pull: PullRef, login: string) => void;
  readonly log: (line: string) => void;
  /** The time, in milliseconds since the Unix epoch. */
  readonly now?: () => number;
  /** How long Lo waits for the open pull requests to be listed again, in milliseconds: 15 s. */
  readonly listWait?: number;
  /** How long after a place Lo couldn't work out it's worked out again, in milliseconds: 10 s. */
  readonly retryAfter?: number;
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
  /** When to work it out again though nothing it came from changed, as after a read that failed. */
  again: number | undefined;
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
   * GitHub puts it elsewhere. Works it out again where what it came from, `facts` among it, changed,
   * and says so once it has.
   */
  known(poller: PlacingPoller, pull: PullRef, facts: MergeFacts): Place | undefined {
    const kept = this.#keep(poller, pull, facts);
    return kept.place && this.#asOfNow(poller, pull, facts, kept, kept.place);
  }

  /**
   * Where `pull` sits now: as it was worked out, while nothing it came from changed and `takes`
   * takes it, else once it's worked out again.
   */
  async of(
    poller: PlacingPoller,
    pull: PullRef,
    facts: MergeFacts,
    takes: (place: Place) => boolean = () => true,
  ): Promise<Place> {
    const as = (from: Kept, worked: WorkedFrom) => this.#asOfNow(poller, pull, facts, from, worked);
    const kept = this.#keep(poller, pull, facts);
    if (kept.under) return as(kept, await kept.under);
    const known = kept.place && as(kept, kept.place);
    if (known && takes(known)) return known;
    const next = this.#keep(poller, pull, facts, true);
    return as(next, (await next.under) ?? unread(poller, pull));
  }

  /**
   * Works out where `pull` sits again, for someone who waits on it, once Lo couldn't: as it's being
   * worked out, if it is. What GitHub's list of open pull requests last said isn't taken for it.
   */
  async again(poller: PlacingPoller, pull: PullRef, facts: MergeFacts): Promise<void> {
    const done = poller.waitOn(pull);
    try {
      if (this.#options.forest(pull.repo, poller.login)?.covers(pull.number) !== true) {
        poller.listAgain(pull.repo);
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

  /** What's kept of `pull`'s place, being worked out where it has to be. */
  #keep(poller: PlacingPoller, pull: PullRef, facts: MergeFacts, afresh = false): Kept {
    const key = keyOf(poller, pull);
    const from: From = {
      placed: JSON.stringify(placedBy(facts)),
      stacks: this.#options.forest(pull.repo, poller.login)?.stacks,
      layers: poller.cachedRead(pull, STACK_LAYERS)?.value,
    };
    const was = this.#kept.get(key);
    const same =
      was !== undefined &&
      was.from.placed === from.placed &&
      was.from.stacks === from.stacks &&
      was.from.layers === from.layers;
    const due = was?.again !== undefined && this.#now() >= was.again;
    if (was && same && (was.under !== undefined || (!afresh && !due))) return was;
    // Worked out again where GitHub still puts it there, it stands meanwhile.
    const stands = was?.from.placed === from.placed ? was.place : undefined;
    const tries = was?.tries ?? 0;
    const kept: Kept = { from, place: stands, tries, under: undefined, again: undefined };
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
        if (unsettled(place)) kept.again = this.#now() + (this.#options.retryAfter ?? 10_000);
        if (!this.#stopped && this.#kept.get(key) === kept) {
          this.#options.changed(pull, poller.login);
        }
        return place;
      });
    return kept;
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
   * does for their first listing. With it comes the list it was found in.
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
      // Its first listing is under way.
      const listing = why.kind === 'unread';
      if (!found.listAgain && !listing) return { found, list };
      if (came !== undefined || this.#stopped) {
        // The lookups go on by themselves.
        if (why.kind === 'lookups') return { found, list };
        const text = found.text || (came ? unlisted(why, pull.number) : NO_ANSWER);
        return { found: { ...found, text, gaveUp: true }, list };
      }
      if (listing) {
        came = await this.#listed(pull.repo, poller.login, (now) => now.covers(pull.number));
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
