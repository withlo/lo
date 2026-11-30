#!/bin/sh
# Checks that .agents/skills is a symlink to ../.claude/skills, so Codex finds the skills Claude Code
# does.
# Usage: sh scripts/check-symlinks.sh [repo root], defaulting to this script's repo.
root=${1:-$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)}
cd "$root" || exit 1

if [ ! -L .agents/skills ] || [ "$(readlink .agents/skills)" != ../.claude/skills ]; then
  echo ".agents/skills: must be a symlink to ../.claude/skills (ln -s ../.claude/skills .agents/skills)" >&2
  exit 1
fi
if [ ! -d .agents/skills ]; then
  echo ".agents/skills: doesn't resolve to a folder" >&2
  exit 1
fi
echo "Agent symlinks OK."
