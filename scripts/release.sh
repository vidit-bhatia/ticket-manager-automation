#!/usr/bin/env bash
# Prepare a release commit: bump the version in package.json and manifest.json,
# move the CHANGELOG "Unreleased" entries into a new dated section, and commit
# "Release vX.Y.Z". It does not tag or push; it prints the commands for that.
# Usage: scripts/release.sh X.Y.Z
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

VERSION="${1:?Usage: $0 X.Y.Z}"
VERSION="${VERSION#v}"
if ! [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Version must look like X.Y.Z, got: $VERSION" >&2
  exit 1
fi
TAG="v$VERSION"
TODAY="$(date +%Y-%m-%d)"

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Working tree is not clean; commit or stash first." >&2
  exit 1
fi
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
  echo "Tag $TAG already exists." >&2
  exit 1
fi
CURRENT="$(node -p "require('./package.json').version")"
if [[ "$CURRENT" == "$VERSION" ]]; then
  echo "package.json is already at $VERSION." >&2
  exit 1
fi
if grep -q "^## \[$VERSION\]" CHANGELOG.md; then
  echo "CHANGELOG.md already has a $VERSION section." >&2
  exit 1
fi

# The Unreleased section must have content.
unreleased="$(awk '/^## \[Unreleased\]/ { f = 1; next } f && /^## \[/ { exit } f && /^\[[^]]+\]: / { exit } f && NF { print }' CHANGELOG.md)"
if [[ -z "$unreleased" ]]; then
  echo "CHANGELOG.md has nothing under [Unreleased]; add entries first." >&2
  exit 1
fi

node - "$VERSION" <<'JS'
const fs = require("fs");
const version = process.argv[2];
for (const f of ["package.json", "manifest.json"]) {
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  j.version = version;
  fs.writeFileSync(f, JSON.stringify(j, null, 2) + "\n");
}
JS

REPO_URL="https://github.com/vidit-bhatia/ticket-manager-automation"
awk -v v="$VERSION" -v d="$TODAY" -v cur="$CURRENT" -v url="$REPO_URL" '
  /^## \[Unreleased\]/ { print; print ""; print "## [" v "] - " d; next }
  /^\[Unreleased\]: / {
    print "[Unreleased]: " url "/compare/v" v "...HEAD"
    print "[" v "]: " url "/compare/v" cur "...v" v
    next
  }
  { print }
' CHANGELOG.md > CHANGELOG.md.tmp
mv CHANGELOG.md.tmp CHANGELOG.md

npm test >/dev/null || { echo "npm test failed; release commit not created." >&2; exit 1; }

git add package.json manifest.json CHANGELOG.md
git commit -q -m "Release $TAG"

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
cat <<MSG
Created commit "Release $TAG" on $BRANCH.

Next steps (not run):
  git push origin $BRANCH
  # after it is merged to main:
  git tag $TAG <merge-commit>
  git push origin $TAG
Or run the Release workflow manually (Actions -> Release -> Run workflow) with version $VERSION.
MSG
