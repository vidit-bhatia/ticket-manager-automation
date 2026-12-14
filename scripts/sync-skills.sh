#!/usr/bin/env bash
# Copy every canonical skill (skills/<name>) into the Claude Code project
# skill location (.claude/skills/<name>).
# skills/<name> is the single source of truth: edit it, then run this.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
synced=0

for SOURCE in "$ROOT"/skills/*/; do
  SOURCE="${SOURCE%/}"
  name="$(basename "$SOURCE")"
  TARGET="$ROOT/.claude/skills/$name"

  if [[ ! -f "$SOURCE/SKILL.md" ]]; then
    echo "Missing canonical skill: $SOURCE/SKILL.md" >&2
    exit 1
  fi

  rm -rf "$TARGET"
  mkdir -p "$TARGET"
  cp -R "$SOURCE/." "$TARGET/"
  echo "Synced $SOURCE -> $TARGET"
  synced=$((synced + 1))
done

if [[ "$synced" -eq 0 ]]; then
  echo "No skills found under $ROOT/skills" >&2
  exit 1
fi
