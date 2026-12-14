#!/usr/bin/env bash
set -euo pipefail

# Usage: package-claude-skill.sh [skill-name]   (default: ticket-manager)
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NAME="${1:-ticket-manager}"
SOURCE="$ROOT/skills/$NAME"
DIST="$ROOT/dist"
OUTPUT="$DIST/$NAME.skill.zip"

if [[ ! -f "$SOURCE/SKILL.md" ]]; then
  echo "Missing required skill file: $SOURCE/SKILL.md" >&2
  exit 1
fi

if ! command -v zip >/dev/null 2>&1; then
  echo "Missing required tool: zip" >&2
  exit 1
fi

mkdir -p "$DIST"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

mkdir -p "$tmp/$NAME"
cp "$SOURCE/SKILL.md" "$tmp/$NAME/SKILL.md"
if [[ -d "$SOURCE/references" ]]; then
  cp -R "$SOURCE/references" "$tmp/$NAME/references"
fi
if [[ -d "$SOURCE/scripts" ]]; then
  cp -R "$SOURCE/scripts" "$tmp/$NAME/scripts"
fi
if [[ -d "$SOURCE/assets" ]]; then
  cp -R "$SOURCE/assets" "$tmp/$NAME/assets"
fi

rm -f "$OUTPUT"
(
  cd "$tmp"
  zip -q -r "$OUTPUT" "$NAME"
)

echo "$OUTPUT"
unzip -t "$OUTPUT" >/dev/null
unzip -l "$OUTPUT"
