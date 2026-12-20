#!/usr/bin/env bash
# Print the body of one version's section from CHANGELOG.md.
# Usage: changelog-section.sh X.Y.Z   (exits 1 if the section is missing or empty)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="${1:?Usage: $0 X.Y.Z}"
VERSION="${VERSION#v}"

body="$(awk -v v="$VERSION" '
  $0 ~ "^## \\[" v "\\]" { found = 1; next }
  found && /^## \[/ { exit }
  found && /^\[[^]]+\]: / { exit }
  found { print }
' "$ROOT/CHANGELOG.md")"

# Trim leading and trailing blank lines.
body="$(printf '%s\n' "$body" | sed -e '/./,$!d' | awk 'NF { for (i = 0; i < blank; i++) print ""; blank = 0; print; next } { blank++ }')"

if [[ -z "$body" ]]; then
  echo "CHANGELOG.md has no entries for version $VERSION" >&2
  exit 1
fi
printf '%s\n' "$body"
