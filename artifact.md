---
format: 1
pr: 405
commit: 5b3295f7837f1337ddcec5e5afdf3dc59e381340
---

## tl;dr

This repository's copies of the overview skill, its hook and its workflow move from 0.1.15 to
0.1.17. The new checker refuses a `(changed)` definition that holds a character no one sees, or an
HTML entity for one, and [`fold`](term:fold) suggests nothing for it when a pull request merges. A
`(changed)` definition becomes a suggestion that a person accepts into the repository's definitions,
so hidden text in it would reach every reader unseen.

## How it works

The published package's installer wrote the files. Three of them change:

- **`SKILL.md`:** the version in its seven commands, such as
  [`start`](code:.claude/skills/lo-overview/SKILL.md#L248).
- **`format.md`:** [one sentence](code:.claude/skills/lo-overview/references/format.md#L361-L363)
  saying what an invisible character is. It's the only text that changes.
- **`lo-overview.yml`:** the version in its two `npx` commands,
  [`keep`](code:.github/workflows/lo-overview.yml#L68) and
  [`fold`](code:.github/workflows/lo-overview.yml#L80). Its triggers, permissions and steps stay the
  same.

`hook.mjs`, `.claude/settings.json` and `.codex/hooks.json` don't change. The description says nobody
has to approve the hook again, as a result.

The new behavior is in code that's already on `main`, in #400. `hidesDefinition()` tests a definition
as written, and again as it reads, so an entity such as `&#xAD;` counts as the character it names:

:::code packages/core/artifact/src/definitions.ts#L104-L111
:::

`hidesText()` adds two tests to the older one, `UNSAFE`. U+FE0F, the emoji's
[variation selector](<term:variation selector>), is allowed right after an emoji or in a keycap.
Every other one is refused.

:::code packages/core/artifact/src/findings.ts#L182-L211
:::

The checker says such a definition
["holds a control or invisible character"](code:packages/core/artifact/src/reading.ts#L1236). `fold`
[warns and leaves it out](code:skill/checker/src/fold.ts#L159-L166).

## Where to look

- **The version a write token runs.** The workflow runs on `pull_request_target` with
  `contents: write`, and both of its commands now run 0.1.17 from npm. The evidence that 0.1.17 is
  this repository's source is under [How it was checked](#how-it-was-checked).
- **"Invisible character" means more in one place than in others.** The new sentence in
  [`format.md`](code:.claude/skills/lo-overview/references/format.md#L361-L363) is in the rules for a
  marked definition, where the checker uses `hidesDefinition()`. The same words appear in the rules
  for [paths](code:.claude/skills/lo-overview/references/format.md#L276-L279) and
  [terms](code:.claude/skills/lo-overview/references/format.md#L310-L311), where
  [`readPath()`](code:packages/core/artifact/src/targets.ts#L36-L38) and
  [`isPlainTerm()`](code:packages/core/artifact/src/definitions.ts#L20-L22) test `UNSAFE` alone. Neither
  refuses a Hangul filler.
- **What stays readable in an older `terms.json`.** The store's test is
  [`UNSAFE` alone](code:packages/core/artifact/src/store.ts#L621-L623), as before. So a stored
  definition holding a Hangul filler is still read, and one holding a zero-width space still makes
  the file unreadable.

## How it was checked

- The checks on this commit pass: 17 pass, `ci-ok` among them. The `lo-overview` workflow's
  `overview` job is skipped, since the pull request isn't from a fork and hasn't closed.
- The author's agent ran `install --repo` from 0.1.17, which updated the skill folder and the
  workflow and kept the rest. Run again, it changed nothing.
- It ran `npm audit signatures`, which found a verified registry signature and a verified
  attestation. It says the attestation names `publish.yml` on `main` at `5845557d`.
- It compared npm's tarball's SHA-512 with npm's record, and they match. It ran
  `sh scripts/overview-npm.sh compare`, which printed that `skill/checker` packs the same as 0.1.17
  on npm.
- It ran `sync:check`, `format:check`, `check:boundaries`, `check:generated` and `check:symlinks`,
  which passed, and lint, typecheck, test and build for the `checker` and `skill` projects, which
  passed.
- I compared `SKILL.md`, `hook.mjs`, the three references and the workflow at this commit with
  `skill/`, with 0.1.17 as the version. Each is identical.
- The workflow hasn't run with this version. It can't until it's merged.

## Glossary

- **fold**: the checker's command that the overview workflow runs as a pull request closes. If the
  pull request merged, it adds the terms that waited for it to the repository's definitions, and
  suggests the changes its overview's glossary marks.
- **variation selector**: a Unicode character that chooses how the character before it is drawn, such
  as U+FE0F, which draws an emoji in color.
