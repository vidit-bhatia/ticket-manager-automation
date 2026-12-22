#!/usr/bin/env bash
# Static checks for this repository. Makes no GitHub calls.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

failures=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; failures=$((failures + 1)); }

# 1. Each Claude Code skill must match its canonical skill.
# 2. Each SKILL.md frontmatter has name and description.
for dir in skills/*/; do
  name="$(basename "$dir")"
  if diff -r "skills/$name" ".claude/skills/$name" >/dev/null 2>&1; then
    pass "Claude Code skill matches skills/$name"
  else
    fail "Claude Code skill $name has drifted; run: bash scripts/sync-skills.sh"
  fi
  skill="skills/$name/SKILL.md"
  if [[ "$(head -n1 "$skill")" == "---" ]] \
    && grep -q "^name: $name\$" "$skill" \
    && grep -q '^description: .\+' "$skill"; then
    pass "$skill frontmatter has name and description"
  else
    fail "$skill frontmatter is missing name or description"
  fi
done

# 3. Files the skill references exist.
if [[ -f skills/ticket-manager/references/workflow.md ]]; then
  pass "references/workflow.md exists"
else
  fail "references/workflow.md is missing"
fi

# 4. Shell scripts parse.
for f in scripts/*.sh; do
  if bash -n "$f"; then pass "bash -n $f"; else fail "bash -n $f"; fi
done

# 5. JSON files parse.
for f in package.json manifest.json; do
  if node -e "JSON.parse(require('fs').readFileSync('$f','utf8'))"; then
    pass "$f is valid JSON"
  else
    fail "$f is invalid JSON"
  fi
done

# 6. Copilot extension parses.
for ext in .github/extensions/ticket-manager-automation/*.mjs; do
  if node --check "$ext"; then pass "node --check $ext"; else fail "node --check $ext"; fi
done

# 7. Unit tests for the Copilot extension logic, plus Claude/Copilot parity checks.
if node --test tests/*.test.mjs >/tmp/tm-node-test.$$ 2>&1; then
  pass "node --test tests/*.test.mjs ($(grep -c '^ok ' /tmp/tm-node-test.$$) tests, incl. Claude/Copilot parity)"
else
  cat /tmp/tm-node-test.$$
  fail "node --test tests/*.test.mjs"
fi
rm -f /tmp/tm-node-test.$$

# 8a. CHANGELOG.md has a section for the package.json version.
pkg_version="$(node -p "require('./package.json').version")"
if bash scripts/changelog-section.sh "$pkg_version" >/dev/null 2>&1; then
  pass "CHANGELOG.md has entries for $pkg_version"
else
  fail "CHANGELOG.md has no section for package.json version $pkg_version"
fi
if [[ "$(node -p "require('./manifest.json').version")" == "$pkg_version" ]]; then
  pass "manifest.json version matches package.json ($pkg_version)"
else
  fail "manifest.json version does not match package.json ($pkg_version)"
fi

# 8. The package script builds a ZIP with the expected layout.
if command -v zip >/dev/null && command -v unzip >/dev/null; then
  # Capture the listing first: piping unzip into grep -q under pipefail can
  # fail with SIGPIPE when grep exits early.
  if out="$(bash scripts/package-claude-skill.sh 2>&1)" \
    && listing="$(unzip -l dist/ticket-manager.skill.zip)" \
    && [[ "$listing" == *'ticket-manager/SKILL.md'* ]] \
    && [[ "$listing" == *'ticket-manager/references/workflow.md'* ]]; then
    pass "package-claude-skill.sh builds a valid ZIP"
  else
    echo "$out"
    fail "package-claude-skill.sh failed or ZIP layout is wrong"
  fi
  if out="$(bash scripts/package-claude-skill.sh leadership-work 2>&1)" \
    && listing="$(unzip -l dist/leadership-work.skill.zip)" \
    && [[ "$listing" == *'leadership-work/SKILL.md'* ]] \
    && [[ "$listing" == *'leadership-work/references/projects.example.yml'* ]]; then
    pass "package-claude-skill.sh leadership-work builds a valid ZIP"
  else
    echo "$out"
    fail "package-claude-skill.sh leadership-work failed or ZIP layout is wrong"
  fi
  # Release bundle: Copilot ZIP carries the ticket-manager extension; installer is an asset.
  if out="$(bash scripts/build-release.sh 0.0.0 2>&1)" \
    && listing="$(unzip -l dist/release/copilot-skills-v0.0.0.zip)" \
    && [[ "$listing" == *'.github/extensions/ticket-manager-automation/extension.mjs'* ]] \
    && [[ "$listing" == *'.github/extensions/ticket-manager-automation/lib.mjs'* ]] \
    && [[ "$listing" == *'.github/skills/leadership-work/SKILL.md'* ]] \
    && [[ -f dist/release/update-skills.sh ]] \
    && grep -q ' update-skills.sh$' dist/release/SHA256SUMS.txt; then
    pass "build-release.sh bundles the Copilot extension and update-skills.sh with checksums"
  else
    echo "$out"
    fail "build-release.sh release bundle is incomplete"
  fi
else
  echo "SKIP  zip/unzip not installed; packaging not tested"
fi

echo
if (( failures > 0 )); then
  echo "$failures check(s) failed"
  exit 1
fi
echo "All checks passed"
