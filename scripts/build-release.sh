#!/usr/bin/env bash
# Build the versioned release assets in dist/release/:
#   ticket-manager-vX.Y.Z.skill.zip, leadership-work-vX.Y.Z.skill.zip,
#   copilot-skills-vX.Y.Z.zip (.github/skills, .github/prompts, .github/extensions),
#   update-skills.sh (installer), SHA256SUMS.txt
# Usage: build-release.sh [X.Y.Z]   (default: version in package.json)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

VERSION="${1:-$(node -p "require('./package.json').version")}"
VERSION="${VERSION#v}"
OUT="$ROOT/dist/release"

rm -rf "$OUT"
mkdir -p "$OUT"

for skill in ticket-manager leadership-work; do
  bash scripts/package-claude-skill.sh "$skill" >/dev/null
  mv "dist/$skill.skill.zip" "$OUT/$skill-v$VERSION.skill.zip"
done

zip -q -r "$OUT/copilot-skills-v$VERSION.zip" .github/skills .github/prompts .github/extensions
cp scripts/update-skills.sh "$OUT/update-skills.sh"

(
  cd "$OUT"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -- *.zip update-skills.sh > SHA256SUMS.txt
  else
    shasum -a 256 -- *.zip update-skills.sh > SHA256SUMS.txt
  fi
)

for f in "$OUT"/*.zip; do unzip -tq "$f" >/dev/null; done
ls -1 "$OUT"
