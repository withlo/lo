/**
 * How often to poll: by tier, by where Lo is for the person at the computer, and by how much of
 * GitHub's rate limit is left (`docs/design.md`, "Polling" and "Rate limit").
 *
 * Times are milliseconds: wall-clock times since the Unix epoch, and waits.
 */

import { fractionLeft, RESET_HORIZON, type RateLimits } from '../rate-limit.ts';

/** The resources polling spends: REST requests and GraphQL points. */
const RESOURCES = ['core', 'graphql'] as const;

/** The polling schedule and the rate-limit governor's thresholds. */
export interface PollConfig {
  /** Whether anything about the open pull request changed, free while nothing did, in front: 3 s. */
  glanceInterval: number;
  /** The same, while Lo is on screen and not in front: 10 s. */
  shownGlanceInterval: number;
  /** The open pull request, while Lo is in front: 10 s. */
  openInterval: number;
  /** The open pull request, while Lo is on screen and not in front: 20 s. */
  shownInterval: number;
  /** Every other watched pull request, free while nothing changed, while Lo is on screen: 30 s. */
  watchedInterval: number;
  /** The open pull requests around the watched ones of a repository, while Lo is on screen: 2 min. */
  stacksInterval: number;
  /** Everything, while Lo isn't on screen. */
  backgroundInterval: number;
  /**
   * The longest the open pull request's details go without being fetched in full while Lo is on
   * screen. Viewed marks set elsewhere change nothing a cheaper poll sees.
   */
  detailsMaxAge: number;
  /** Below this share of a rate limit left, every interval doubles. */
  slowBelow: number;
  /** Below this share, only the open pull request is polled, at most every `openOnlyInterval`. */
  openOnlyBelow: number;
  openOnlyInterval: number;
  /** Below this share, a pull request in a tab behind isn't read again until it's shown. */
  behindBelow: number;
  /** After a network error: the first wait before trying again, doubling up to `offlineMaxWait`. */
  offlineFirstWait: number;
  offlineMaxWait: number;
  /**
   * After a secondary rate limit without a `retry-after`: the wait for the first one in a row,
   * doubling with each after it (those with a `retry-after` count too) up to `secondaryMaxWait`.
   * GitHub asks for at least a minute.
   */
  secondaryFirstWait: number;
  secondaryMaxWait: number;
  /** The most of each backoff wait taken off at random, so retries don't line up. */
  jitter: number;
  /** The least time between the end of one write and the start of the next. GitHub asks for a second between mutations. */
  writeSpacing: number;
  /**
   * The longest the poller sleeps before working out again what's due. Timers don't run while the
   * computer sleeps, so a pause until a rate limit's reset is checked against the wall clock at
   * least this often.
   */
  maxWait: number;
  /** Wall-clock time, for rate-limit resets and the age of what was read. */
  now: () => number;
  /** A clock that only moves forward, and not while the computer sleeps, for intervals. */
  monotonic: () => number;
  /** A number from 0 to 1 to take jitter by. */
  random: () => number;
}

/** Lo's polling schedule, with `overrides`. */
export function pollConfig(overrides: Partial<PollConfig> = {}): PollConfig {
  return {
    glanceInterval: 3_000,
    shownGlanceInterval: 10_000,
    openInterval: 10_000,
    shownInterval: 20_000,
    watchedInterval: 30_000,
    stacksInterval: 2 * 60_000,
    backgroundInterval: 5 * 60_000,
    detailsMaxAge: 5 * 60_000,
    slowBelow: 0.2,
    openOnlyBelow: 0.05,
    openOnlyInterval: 2 * 60_000,
    behindBelow: 0.5,
    offlineFirstWait: 20_000,
    offlineMaxWait: 5 * 60_000,
    secondaryFirstWait: 60_000,
    secondaryMaxWait: 15 * 60_000,
    jitter: 0.2,
    writeSpacing: 1000,
    maxWait: 60_000,
    now: () => Date.now(),
    monotonic: () => performance.now(),
    random: Math.random,
    ...overrides,
  };
}

/**
 * Which schedule a poll follows: a glance at the pull request in the active tab, for whether it
 * changed, or a full look at it; another watched pull request; or a repository's stacks.
 */
export type Tier = 'glance' | 'open' | 'watched' | 'stacks';

/**
 * Where Lo is for the person at the computer: the window in front, the one they're using
 * (`front`); on screen, behind or beside the window in front, as Lo is beside a browser showing the
 * same pull request, or in front of nobody (`shown`); or not on screen at all, minimized, hidden or
 * behind a locked screen (`away`).
 */
export type Presence = 'front' | 'shown' | 'away';

/** Whether Lo is on screen, in front or not. */
export function isOnScreen(presence: Presence): boolean {
  return presence !== 'away';
}

/** A rate limit running low. */
export interface LowLimit {
  /** `core` (REST) or `graphql`. */
  resource: string;
  remaining: number;
  limit: number;
  /** When the limit resets. */
  reset: number;
}

/** Why polling is paused: a limit is used up, or GitHub's secondary limits kicked in. */
export type PauseReason = { kind: 'usedUp'; resource: string } | { kind: 'secondary' };

/**
 * How the rate limit is shaping polling, for a banner (`docs/design.md`, "Rate limit", and "Rate
 * limit used up" under "Errors and edge cases").
 */
export type RateLimitState =
  /** Plenty left. */
  | { kind: 'normal' }
  /** Under 20% left: every interval is doubled. "Polling slowed: GitHub rate limit low." */
  | { kind: 'slowed'; low: LowLimit }
  /** Under 5% left: only the open pull request is polled, every 2 minutes. */
  | { kind: 'openOnly'; low: LowLimit }
  /** Nothing is polled until `until`: "GitHub rate limit used up. Resets at <time>." */
  | { kind: 'paused'; until: number; reason: PauseReason };

/** A pause GitHub asked for in an error, rather than in its rate-limit headers. */
export interface Cooldown {
  until: number;
  reason: PauseReason;
}

const SEVERITY: Record<RateLimitState['kind'], number> = {
  normal: 0,
  slowed: 1,
  openOnly: 2,
  paused: 3,
};

/**
 * What's left at `now` of each limit polling spends. A window whose reset has passed has started
 * over, so it doesn't count.
 */
function counting(limits: RateLimits, now: number): LowLimit[] {
  return RESOURCES.flatMap((resource) => {
    const limit = limits.get(resource);
    if (!limit) return [];
    const reset = limit.reset * 1000;
    // A reset further off than any window GitHub keeps, as from a proxy's nonsense header or a
    // clock off by hours, isn't one Lo waits for: a refused request still pauses polling, for an
    // hour at most.
    if (reset <= now || reset > now + RESET_HORIZON * 1000) return [];
    return [{ resource, remaining: limit.remaining, limit: limit.limit, reset }];
  });
}

/** Whether enough is left at `now` to read again what nobody looks at yet, as in a tab behind. */
export function hasPlenty(limits: RateLimits, now: number, { behindBelow }: PollConfig): boolean {
  return counting(limits, now).every((limit) => fractionLeft(limit) >= behindBelow);
}

/** The governor's verdict at `now`: the worst state any resource is in. */
export function rateLimitState(
  limits: RateLimits,
  cooldown: Cooldown | undefined,
  now: number,
  config: PollConfig,
): RateLimitState {
  let worst: RateLimitState = { kind: 'normal' };
  const consider = (candidate: RateLimitState): void => {
    const worse =
      worst.kind === 'paused' && candidate.kind === 'paused'
        ? candidate.until > worst.until
        : SEVERITY[candidate.kind] > SEVERITY[worst.kind];
    if (worse) worst = candidate;
  };
  if (cooldown && cooldown.until > now) {
    consider({ kind: 'paused', until: cooldown.until, reason: cooldown.reason });
  }
  for (const low of counting(limits, now)) {
    const { resource, remaining, reset } = low;
    if (remaining === 0) {
      consider({ kind: 'paused', until: reset, reason: { kind: 'usedUp', resource } });
    } else if (fractionLeft(low) < config.openOnlyBelow) {
      consider({ kind: 'openOnly', low });
    } else if (fractionLeft(low) < config.slowBelow) {
      consider({ kind: 'slowed', low });
    }
  }
  return worst;
}

/**
 * How long between polls of `tier` while Lo is on screen, in front or not, and nothing holds it back.
 */
function onScreenInterval(tier: Tier, front: boolean, config: PollConfig): number {
  switch (tier) {
    case 'glance':
      return front ? config.glanceInterval : config.shownGlanceInterval;
    case 'open':
      return front ? config.openInterval : config.shownInterval;
    case 'watched':
      return config.watchedInterval;
    case 'stacks':
      return config.stacksInterval;
    default:
      tier satisfies never;
      return config.backgroundInterval;
  }
}

/**
 * How long between polls of a tier, or nothing when the tier isn't polled at all: the open pull
 * request most often while Lo is in front, less often while it's only on screen, and everything
 * least often while it isn't on screen, where a glance says nothing its poll doesn't.
 */
export function interval(
  tier: Tier,
  presence: Presence,
  state: RateLimitState,
  config: PollConfig,
): number | undefined {
  const onScreen = isOnScreen(presence);
  if (tier === 'glance' && !onScreen) return undefined;
  const base = onScreen
    ? onScreenInterval(tier, presence === 'front', config)
    : config.backgroundInterval;
  switch (state.kind) {
    case 'normal':
      return base;
    case 'slowed':
      return base * 2;
    case 'openOnly':
      return tier === 'open' ? Math.max(base, config.openOnlyInterval) : undefined;
    case 'paused':
      return undefined;
    default:
      throw new Error(
        `a rate limit state Lo doesn't know: ${JSON.stringify(state satisfies never)}`,
      );
  }
}

/**
 * The wait before try number `attempt` (from 1): `first` doubling up to `max`, less up to
 * `jitter` of it at random (`random` is from 0 to 1).
 */
export function backoff(
  attempt: number,
  first: number,
  max: number,
  jitter: number,
  random: number,
): number {
  const doublings = Math.min(Math.max(attempt - 1, 0), 31);
  const wait = Math.min(first * 2 ** doublings, max);
  return wait * (1 - clamp(jitter) * clamp(random));
}

function clamp(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}
