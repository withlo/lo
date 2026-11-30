---
format: 1
pr: 392
commit: cf842d54a5cf48b6ce74404c9ab208a797097793
---

## tl;dr

This updates the installed overview skill, its hook and its workflow from 0.1.14 to 0.1.15, the version #391 published. As a pull request closes, the workflow now updates the repository's definitions, `refs/lo/terms`: it adds the terms people had wait for the merge, and suggests the changes the overview marks `(changed)`. The skill now copies the transcript of the agent that pushed, or none. Before, a subagent's push copied its whole session's transcript. Each installed file matches its source in `skill/`, except for the version in the commands.

## How it works

### The workflow

:::walkthrough As a pull request closes
:::step .github/workflows/lo-overview.yml#L47-L49
The job now runs when any pull request closes, merged or not. Before, it skipped every pull request from a branch of this repository.
:::
:::step .github/workflows/lo-overview.yml#L55-L68
`keep` still runs only for a fork's pull request. Its new limit of three minutes leaves the rest of the job's ten for the next step.
:::
:::step .github/workflows/lo-overview.yml#L70-L80
The new step runs `fold` when a pull request closes, or when someone runs the workflow by hand. It runs even after `keep` fails, but not when the run is cancelled.
:::
:::step skill/checker/src/fold.ts#L81-L105
`fold`, which this pull request doesn't change, does nothing when the repository has no `refs/lo/terms`. For a pull request that closed without merging, it drops the terms that wait for it. For a merged one, it first adds the terms that waited for it, then suggests the changes its overview marks.
:::
:::

### The skill

The definitions are people's now. The skill's [glossary rules](code:.claude/skills/lo-overview/SKILL.md#L483-L506) follow from that:

- A term the definitions don't have is the overview's own. The skill no longer writes the mark `(new)`, and [one that's still in an overview reads as no mark](code:.claude/skills/lo-overview/references/format.md#L346-L348).
- `(changed)` marks a definition only when the pull request makes theirs wrong. When the pull request merges, it becomes a suggestion that someone accepts or dismisses in Lo.
- A term is a named thing a reader would look up, in lower case unless it's a proper noun or a name from code. [Rule 15](code:.claude/skills/lo-overview/references/writing.md#L156-L167) has the example.

Step 5 of the skill also lists [the terms waiting for this pull request](code:.claude/skills/lo-overview/SKILL.md#L325-L332), which `terms.json` now holds under [`waiting`](code:.claude/skills/lo-overview/references/format.md#L444-L448).

### The hook

The hook now tells the writer which agent pushed, as a fourth argument of the skill:

:::code .claude/skills/lo-overview/hook.mjs#L1715-L1721
:::

Step 3 passes it to the checker's `transcript --caller`, so [the writer copies that agent's transcript](code:.claude/skills/lo-overview/SKILL.md#L258-L269) or none, and works from the handoff file alone when there's none. `hook.mjs` changes, but `.codex/hooks.json` doesn't. The description says nobody on Codex has to approve the hook again.

## Where to look

- **What the workflow's token can now write.** It runs on `pull_request_target` with [`contents: write`](code:.github/workflows/lo-overview.yml#L33-L35), as before, and the new step uses it to push to `refs/lo/terms` for every pull request that closes. [The script gets only the pull request's number](code:.github/workflows/lo-overview.yml#L70-L80), in `PR`, and runs from an empty folder. [`fold` pushes fast-forward only](code:skill/checker/src/fold.ts#L203-L260), and from an overview it [only suggests](code:skill/checker/src/fold.ts#L140-L186), on terms the definitions already have.
- **`fold` has nothing to do yet.** `refs/lo/terms` held no terms when this was written, and the description says Lo can't add a waiting term yet. Until someone adds a term in Lo, `fold` has nothing to add or suggest.
- **Codex subagents.** [`AGENT_ID`](code:.claude/skills/lo-overview/hook.mjs#L1690-L1697) takes the shape Claude Code gives a subagent's id, and the comment says a Codex subagent's has another. A push by a Codex subagent therefore names no caller, so its writer copies no transcript.

## How it was checked

- The pull request's checks pass on this commit, except that `swift` hadn't finished when this was written. The workflow's own `overview` job skipped, as it does for an open pull request from this repository.
- Comparing the files in git, the installed `hook.mjs`, `LICENSE` and references are the same as in `skill/`. `SKILL.md` and the workflow differ from their sources only by `0.1.15` in place of `{version}`.
- The author's agent says `npx @withlo/overview@0.1.15 install --repo` wrote the files and, run again, changed nothing. It says `npm audit signatures` verified the package's registry signature and attestation, and that `scripts/overview-npm.sh compare` packed the same from this repository's source.
- The author's agent says `sync:check`, `format:check`, `check:boundaries`, `check:generated` and `check:symlinks` passed, and that `nx affected` has no projects.
- The description says the workflow hasn't run with this text, and can't until it's merged. The pull request adds and changes no tests.
