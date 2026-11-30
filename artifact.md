---
format: 1
stack: 395
commit: 38e81431112dadbcb0480d88537c27f4d5aa1133
---

## tl;dr

Since #391, only people change a repo's [glossary](term:glossary). This stack makes Lo's overviews
show that, and lets people do it. Overviews tell the glossary's terms from their own and underline
the glossary's wherever the text mentions them. People with push access can then add terms, to join
now or as a pull request merges.

## How the layers fit

The bottom layer reads and shows. It tells
[four kinds of term](code:apps/desktop/src/features/overview/window/definitions.ts#L192-L228) apart,
shows each [waiting term](<term:waiting term>) on its pull request, and removes locks. Nothing in it
adds a waiting term.

The layer above it writes. Its dialog adds a term, or edits, deletes or joins now one that waits, by
[`editWaiting()` and `joinNow()`](code:packages/core/artifact/src/edits.ts#L359-L437). It relies on
the bottom layer to show what it added: the "Joins at merge" tag, the row in the overview's Glossary
section, and the count in the overview's top line.

## Glossary

- **glossary**: the repo's definitions of its terms, which read the same in every overview. They're
  kept in `terms.json` at `refs/lo/terms`.
- **waiting term**: a term someone added from a pull request. It joins the glossary as the pull
  request merges, and until then only that pull request's readers see it.
