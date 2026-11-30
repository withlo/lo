---
format: 1
pr: 391
commit: a0dcfe1d569b6a946785ac5467e199b58a4727e4
---

## tl;dr

Only people now add, change or delete the repository's definitions, the `terms.json` at `refs/lo/terms`, and an overview can only suggest a change to one. Before, a merge turned words written for one overview's readers into definitions for every overview. `terms.json` gains `waiting`: terms a person added that join the definitions when a pull request merges. The same checker release also limits the transcript an overview's writer gets to that of the agent that pushed, because a subagent's push used to hand over its whole session's conversation.

## How it works

### The definitions

A waiting term sits in `terms.json` under its pull request's number, so a fork can't write one. [`waitingOf()`](code:packages/core/artifact/src/store.ts#L483-L495) refuses any that says an agent wrote it. Waiting terms [count toward the 5,000-term limit](code:packages/core/artifact/src/store.ts#L313-L324) when the file is read, so there's always room to add them at the merge.

`fold`, the command the repository's workflow runs, now goes by the pull request's state:

:::walkthrough A pull request closes
:::step skill/checker/src/fold.ts#L81-L105
`fold()` asks GitHub for the state. An open pull request changes nothing, and neither does any pull request in a repository with no `refs/lo/terms`. [`stateOf()`](code:skill/checker/src/github.ts#L170-L178) refuses an answer whose `state`, `merged` and `merged_at` contradict each other, so a merged pull request is never read as closed.
:::
:::step skill/checker/src/fold.ts#L108-L128
Closed without merging: the terms that wait for it are dropped. The state is read again after each read of the store, and a pull request that's open again keeps its terms.
:::
:::step packages/core/artifact/src/edits.ts#L193-L230
Merged: `addWaiting()` settles each waiting term, in a commit of its own, before the overview is read. The table below says how.
:::
:::step skill/checker/src/fold.ts#L384-L426
Then each term the overview marks `(changed)` becomes an agent's suggestion. It's skipped when the definitions don't have the term, hold that definition already, or have one from this pull request.
:::
:::step skill/checker/src/fold.ts#L203-L260
Both writes go through `change()`. It drops any locks, checks that what it's about to push parses, and pushes fast-forward only. When the ref moved, it reads the store again and makes the change again, five times at most.
:::
:::

| At the merge, the definitions… | The waiting term… |
| --- | --- |
| don't have it | is added, without any alias another term goes by |
| have it, with the same definition | waits no more, and nothing changes |
| have it, with another definition | becomes a suggestion, in place of one its overview made |
| have it, and can't take the suggestion | waits on, with a warning in the workflow's log |

A term can't take a suggestion in two cases, both in [`withSuggestion()`](code:packages/core/artifact/src/edits.ts#L105-L120): people wrote all 50 it holds, or one from the same pull request and time is there. Past 50, the oldest suggestion an agent wrote goes, and never a person's.

An overview's `(new)` now [reads as no mark](code:packages/core/artifact/src/reading.ts#L1050-L1053), and an unmarked term the definitions lack is the overview's own. A mark in a stack's overview is [an error](code:packages/core/artifact/src/check.ts#L219-L226), because `fold` doesn't read stack overviews.

### The transcript

A subagent's commands carry its session's id in their environment, so the environment alone can't tell who pushed. The hook now names the agent and its call, and passes both as the skill's fourth argument:

:::code skill/hook.mjs#L1715-L1734
:::

[`findTranscript()`](code:skill/checker/src/transcript.ts#L200-L219) then looks only under that agent's own files. [`holdsCall()`](code:skill/checker/src/transcript.ts#L225-L247) requires the transcript to hold the call, made by that agent. This second check covers a Claude Code version whose hook gives no `agent_id`: the subagent's call is then named `main:<call>`, and the session's transcript doesn't hold it. Where the agent can't be told, nothing is copied, and a writer the hook didn't start gets no transcript.

Lines a branched session copied from another [are left out](code:skill/checker/src/transcript.ts#L306-L311), because each says so. A forked session's lines don't all say so, so [none of it is copied](code:skill/checker/src/transcript.ts#L275-L286).

### The workflow

The template [runs on every close](code:skill/checker/workflow/lo-overview.yml#L46-L49), and gives the step that copies a fork's overview [three of the job's ten minutes](code:skill/checker/workflow/lo-overview.yml#L59-L60). This repository's own [`lo-overview.yml`](code:.github/workflows/lo-overview.yml#L41-L64) loses its `fold` step, which runs checker 0.1.14 and would go on adding `(new)` terms.

## Where to look

- **Accept can take the wrong suggestion.** One pull request can now make [several suggestions of one term](code:packages/core/artifact/src/edits.test.ts#L493-L511), when two waiting terms name it. `Suggestion` is named by pull request and time, but the app's [`TermTarget.suggestion`](code:packages/desktop/ui/src/commands/targets.ts#L139-L143) is still the pull request's number, and [`suggestionOf()`](code:apps/desktop/src/features/overview/window/changes.ts#L166-L174) takes the first match, the newest. Accept or Dismiss on the older one acts on the newer. [`busy`](code:apps/desktop/src/features/overview/window/Glossary.tsx#L341-L344) marks both too. The app can't add a waiting term yet, so nothing in Lo makes such a pair today.
- **Unlock dismisses a person's suggestion too.** [`unlock`](code:packages/core/artifact/src/changes.ts#L66-L74) empties a term's suggestions, which could only be an agent's before. Its question still says ["Merged pull requests change it again."](code:apps/desktop/src/features/overview/window/UnlockTerm.tsx#L24-L28)
- **The app still says a marked term joins.** On an open pull request, a `(changed)` term the definitions lack reads ["Joins the glossary when … merges"](code:apps/desktop/src/features/overview/window/says.ts#L250-L252). The merge now leaves it out, and [the checker refuses the mark](code:packages/core/artifact/src/check.ts#L249-L258). The description says the app still tags such a term New.
- **A reopen between the check and the push.** [`dropWaiting()`](code:skill/checker/src/fold.ts#L116-L122) reads the state, then pushes. A pull request that opens again in between loses its waiting terms, unless `refs/lo/terms` moved and made the push start over. They stay in the ref's history.
- **The format's number stays 1.** Checker 0.1.14 refuses a `terms.json` that holds `waiting`, or suggestions on a term that isn't locked, whole. The description says no released Lo reads `terms.json`.
- **The transcript checks read fields Lo doesn't define.** `derived-from`, `requestSessionId`, `forkedFrom`, `isSidechain` and [`meta.json`'s `agentType`](code:skill/checker/src/transcript.ts#L164-L173) are Claude Code's own. The description says a session forked by a version that marks none of this isn't told from any other.
- **This repository's installed skill is still 0.1.14.** [`.claude/skills/lo-overview`](code:.claude/skills/lo-overview/SKILL.md#L257-L258) isn't changed here, so a writer here still copies the transcript of the session its environment names, until someone installs 0.1.15.
- **Which workflow runs as this merges isn't known.** The author's agent lists it as open: GitHub may run the copy before this change, whose `fold` adds terms marked `(new)`. This overview marks none.

## How it was checked

On this commit, 12 of the pull request's checks had passed when this was written, `format`, `oldest-git`, `shellcheck` and one of the four `app` jobs among them. `check` and the other three `app` jobs were still running.

The author's agent says:

- `pnpm nx affected -t lint typecheck test build` passed at the first commit, for 14 projects, and those four targets passed after later commits for the projects they touched.
- `vitest` passed 892 tests in the artifact package, 401 in the checker, with 1 skipped, and 609 in the app's overview code.
- `sync:check`, `format:check`, `check:boundaries`, `check:generated` and `check:symlinks` passed at the last commit.
- Each fix's new tests failed against the source before it.
- The six definitions tests in [`reading.spec.ts`](code:apps/desktop/e2e/reading.spec.ts) passed at the first commit, and weren't run again. The description says the same.

Not run, by the description: the workflow on GitHub, including whether `fold` runs after the copying step's time runs out; the transcript step with a live hook's arguments; and anything on Codex itself. The author's agent also leaves open whether Codex gives its hook the id its rollout names a call by. If it doesn't, no Codex transcript is copied.

None of the pull request's code was run for this overview.
