#!/bin/sh
# Decides whether CI's check job runs for the changes between two commits. Prints check=false
# when every changed path is docs, the brand's files, agent files or the license, and
# check=true otherwise, saying why on stderr. A moved file counts at its old path too, so moving
# code into docs/ still runs the checks. Generated files always run them, and so do the agent files
# that run code on everyone's machine: the overview skill, with its hook, and the files that name
# the hooks agents run, in any folder, since agents read them in the one they're started in.
# Usage: sh scripts/changes.sh <base> <head>
set -euf
base=$1
head=$2

# --no-renames lists a moved file as a deletion and an addition, so both paths count.
files=$(git diff --name-only --no-renames "$base...$head")
check=false
IFS='
'
for file in $files; do
  if [ "$(git check-attr linguist-generated -- "$file" | sed 's/.*: //')" = true ]; then
    echo "$file is generated, so the checks run." >&2
    check=true
    break
  fi
  # A disk that ignores case takes Settings.json for settings.json, and a checkout writes over it.
  case "/$(printf '%s' "$file" | LC_ALL=C tr '[:upper:]' '[:lower:]')" in
    # The overview skill carries a copy, which check:generated keeps current.
    /design/figures.md)
      echo "$file is copied into the overview skill, so the checks run." >&2
      check=true
      break
      ;;
    # Each folder too, since a link in its place is a file by its name.
    */.claude | */.claude/settings*.json | */.codex | */.codex/* | */.agents | \
      */.claude/skills | */.claude/skills/lo-overview | */.claude/skills/lo-overview/* | \
      */.agents/skills | */.agents/skills/lo-overview | */.agents/skills/lo-overview/*)
      echo "$file is what coding agents run, so the checks run." >&2
      check=true
      break
      ;;
  esac
  case "$file" in
    docs/* | brand/* | design/*.md | .claude/* | .agents/* | .github/*.md | LICENSE) ;;
    */*)
      echo "$file changed, so the checks run." >&2
      check=true
      break
      ;;
    *.md) ;;
    *)
      echo "$file changed, so the checks run." >&2
      check=true
      break
      ;;
  esac
done
echo "check=$check"
