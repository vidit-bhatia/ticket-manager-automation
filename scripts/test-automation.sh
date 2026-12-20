#!/usr/bin/env bash
# Static checks for this repository. Makes no GitHub calls.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

failures=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; failures=$((failures + 1)); }

# 1. Claude Code skill must match the canonical skill.
if diff -r skills/ticket-manager .claude/skills/ticket-manager >/dev/null; then
  pass "Claude Code skill matches skills/ticket-manager"
else
  fail "Claude Code skill has drifted; run: bash scripts/sync-skills.sh"
fi

# 2. SKILL.md frontmatter has name and description.
skill=skills/ticket-manager/SKILL.md
if [[ "$(head -n1 "$skill")" == "---" ]] \
  && grep -q '^name: ticket-manager$' "$skill" \
  && grep -q '^description: .\+' "$skill"; then
  pass "SKILL.md frontmatter has name and description"
else
  fail "SKILL.md frontmatter is missing name or description"
fi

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
if node --test tests/ >/tmp/tm-node-test.$$ 2>&1; then
  pass "node --test tests/ ($(grep -c '^ok ' /tmp/tm-node-test.$$) tests, incl. Claude/Copilot parity)"
else
  cat /tmp/tm-node-test.$$
  fail "node --test tests/"
fi
rm -f /tmp/tm-node-test.$$

# 8. The package script builds a ZIP with the expected layout.
if command -v zip >/dev/null && command -v unzip >/dev/null; then
  if out="$(bash scripts/package-claude-skill.sh 2>&1)" \
    && unzip -l dist/ticket-manager.skill.zip | grep -q 'ticket-manager/SKILL.md' \
    && unzip -l dist/ticket-manager.skill.zip | grep -q 'ticket-manager/references/workflow.md'; then
    pass "package-claude-skill.sh builds a valid ZIP"
  else
    echo "$out"
    fail "package-claude-skill.sh failed or ZIP layout is wrong"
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
