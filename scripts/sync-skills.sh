#!/usr/bin/env bash
# Copy the canonical skill (skills/ticket-manager) into the Claude Code
# project skill location (.claude/skills/ticket-manager).
# skills/ticket-manager is the single source of truth: edit it, then run this.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SOURCE="$ROOT/skills/ticket-manager"
TARGET="$ROOT/.claude/skills/ticket-manager"

if [[ ! -f "$SOURCE/SKILL.md" ]]; then
  echo "Missing canonical skill: $SOURCE/SKILL.md" >&2
  exit 1
fi

rm -rf "$TARGET"
mkdir -p "$TARGET"
cp -R "$SOURCE/." "$TARGET/"
echo "Synced $SOURCE -> $TARGET"
