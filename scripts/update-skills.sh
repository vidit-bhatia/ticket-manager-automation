#!/usr/bin/env bash
# Update the installed copies of this repo's skills (ticket-manager, leadership-work)
# for Claude Code and GitHub Copilot, from this repo or from a GitHub release.
#
# Usage: scripts/update-skills.sh [options]
#   --from repo|release   Source (default: repo). repo = git pull --ff-only, sync, install.
#                         release = gh release download, verify SHA256SUMS.txt, install.
#   --version vX.Y.Z      Release to install with --from release (default: latest).
#   --claude              Install to ~/.claude/skills/<name>            (Claude Code, all projects)
#   --copilot-user        Install to ~/.copilot/skills/<name>           (Copilot personal skills)
#   --copilot-repo PATH   Install to PATH/.github/skills/<name> and PATH/.github/prompts/<name>.prompt.md.
#                         Repeatable. Files are written only: nothing is committed or pushed there.
#                         With no target flag, the default is --claude --copilot-user.
#   --skill NAME          Only this skill. Repeatable. Default: every skill under skills/.
#   --link                Symlink ~/.claude and ~/.copilot targets to this repo instead of copying,
#                         so a later `git pull` updates them at once. (--from repo only; repo
#                         targets are always copied, since a committed symlink would break.)
#   --no-pull             With --from repo, skip `git pull` and install the checkout as it is.
#   --dry-run             Show what would change, and change nothing.
#   -h, --help            Show this help.
#
# Before overwriting, the old copy is backed up to ~/.cache/skill-backups/<name>-<timestamp>/
# (override with SKILL_BACKUP_DIR). Copies get a VERSION file (package version + git sha, or
# the release tag).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RELEASE_REPO="${SKILLS_RELEASE_REPO:-vidit-bhatia/ticket-manager-automation}"
BACKUP_ROOT="${SKILL_BACKUP_DIR:-$HOME/.cache/skill-backups}"
STAMP="$(date +%Y%m%d-%H%M%S)"

FROM="repo"
RELEASE_VERSION="latest"
DRY_RUN=0
LINK=0
PULL=1
T_CLAUDE=0
T_COPILOT_USER=0
COPILOT_REPOS=()
SKILLS=()

die() { echo "update-skills: $*" >&2; exit 1; }
usage() { sed -n '2,25p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --from) [[ $# -ge 2 ]] || die "--from needs repo or release"; FROM="$2"; shift 2 ;;
    --version) [[ $# -ge 2 ]] || die "--version needs vX.Y.Z or latest"; RELEASE_VERSION="$2"; shift 2 ;;
    --claude) T_CLAUDE=1; shift ;;
    --copilot-user) T_COPILOT_USER=1; shift ;;
    --copilot-repo) [[ $# -ge 2 ]] || die "--copilot-repo needs a path"; COPILOT_REPOS+=("$2"); shift 2 ;;
    --skill) [[ $# -ge 2 ]] || die "--skill needs a name"; SKILLS+=("$2"); shift 2 ;;
    --link) LINK=1; shift ;;
    --no-pull) PULL=0; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option: $1 (see --help)" ;;
  esac
done

[[ "$FROM" == "repo" || "$FROM" == "release" ]] || die "--from must be repo or release, got: $FROM"
[[ "$FROM" == "release" && "$LINK" == 1 ]] && die "--link works only with --from repo (a release is unpacked to a temporary folder)."
if [[ "$T_CLAUDE" == 0 && "$T_COPILOT_USER" == 0 && ${#COPILOT_REPOS[@]} -eq 0 ]]; then
  T_CLAUDE=1
  T_COPILOT_USER=1
fi
for r in ${COPILOT_REPOS[@]+"${COPILOT_REPOS[@]}"}; do
  [[ -d "$r" ]] || die "--copilot-repo path does not exist: $r"
done

say() { echo "$*"; }
[[ "$DRY_RUN" == 1 ]] && say "Dry run: nothing will be changed."

# ---------- resolve the source ----------

WORK=""
cleanup() { if [[ -n "$WORK" ]]; then rm -rf "$WORK"; fi; }
trap cleanup EXIT

# CLAUDE_SRC_BASE/<name> is the Claude skill; COPILOT_SRC_BASE/.github/{skills,prompts} holds
# Copilot-specific copies, used when present (otherwise Copilot gets the Claude skill).
if [[ "$FROM" == "repo" ]]; then
  cd "$ROOT"
  if [[ -n "$(git status --porcelain)" ]]; then
    die "the repo at $ROOT has uncommitted changes; commit or stash them first."
  fi
  if [[ "$PULL" == 1 ]]; then
    if [[ "$DRY_RUN" == 1 ]]; then
      say "Would run: git pull --ff-only, then scripts/sync-skills.sh (showing changes against the current checkout)."
    else
      say "Pulling the latest changes..."
      git pull --ff-only
    fi
  fi
  if [[ "$DRY_RUN" == 0 ]]; then
    bash scripts/sync-skills.sh >/dev/null
  fi
  CLAUDE_SRC_BASE="$ROOT/skills"
  COPILOT_SRC_BASE="$ROOT"
  NEW_VERSION="$(node -p "require('./package.json').version" 2>/dev/null || echo unknown)+$(git rev-parse --short HEAD)"
else
  command -v gh >/dev/null || die "gh (GitHub CLI) is required for --from release."
  WORK="$(mktemp -d)"
  if ! gh release list --repo "$RELEASE_REPO" --limit 1 --json tagName --jq '.[].tagName' 2>/dev/null | grep -q .; then
    die "$RELEASE_REPO has no releases yet. Use --from repo instead (the default)."
  fi
  if [[ "$RELEASE_VERSION" == "latest" ]]; then
    TAG="$(gh release view --repo "$RELEASE_REPO" --json tagName --jq .tagName)"
  else
    TAG="v${RELEASE_VERSION#v}"
  fi
  say "Downloading release $TAG from $RELEASE_REPO..."
  gh release download "$TAG" --repo "$RELEASE_REPO" --dir "$WORK/dl" >/dev/null \
    || die "could not download release $TAG (does it exist?)."
  [[ -f "$WORK/dl/SHA256SUMS.txt" ]] || die "release $TAG has no SHA256SUMS.txt; refusing to install unverified files."
  ( cd "$WORK/dl"
    if command -v sha256sum >/dev/null 2>&1; then sha256sum -c SHA256SUMS.txt >/dev/null
    else shasum -a 256 -c SHA256SUMS.txt >/dev/null; fi ) || die "checksum verification failed for release $TAG."
  say "Checksums verified."
  mkdir -p "$WORK/claude" "$WORK/copilot"
  for z in "$WORK"/dl/*.skill.zip; do
    [[ -e "$z" ]] || continue
    unzip -q "$z" -d "$WORK/claude"
  done
  for z in "$WORK"/dl/copilot-skills-*.zip; do
    [[ -e "$z" ]] || continue
    unzip -q "$z" -d "$WORK/copilot"
  done
  CLAUDE_SRC_BASE="$WORK/claude"
  COPILOT_SRC_BASE="$WORK/copilot"
  NEW_VERSION="$TAG"
fi

if [[ ${#SKILLS[@]} -eq 0 ]]; then
  for d in "$CLAUDE_SRC_BASE"/*/; do
    [[ -f "$d/SKILL.md" ]] && SKILLS+=("$(basename "$d")")
  done
fi
[[ ${#SKILLS[@]} -gt 0 ]] || die "no skills found in $CLAUDE_SRC_BASE"
for name in "${SKILLS[@]}"; do
  [[ -f "$CLAUDE_SRC_BASE/$name/SKILL.md" ]] || die "unknown skill: $name"
done

copilot_src() {
  if [[ -f "$COPILOT_SRC_BASE/.github/skills/$1/SKILL.md" ]]; then echo "$COPILOT_SRC_BASE/.github/skills/$1"
  else echo "$CLAUDE_SRC_BASE/$1"; fi
}

# ---------- install ----------

# Changed files between an installed copy and the source, ignoring VERSION.
changes() {
  local dest="$1" src="$2"
  if [[ ! -e "$dest" && ! -L "$dest" ]]; then echo "    new install"; return; fi
  if [[ -L "$dest" ]]; then echo "    replaces symlink -> $(readlink "$dest")"; return; fi
  local out
  out="$(diff -rq -x VERSION "$dest" "$src" 2>&1 || true)"
  if [[ -z "$out" ]]; then echo "    no content changes"; return; fi
  printf '%s\n' "$out" | sed -e "s|$dest/\{0,1\}||g" -e "s|$src/\{0,1\}||g" \
    -e 's/^Files \(.*\) and .* differ$/    changed: \1/' -e 's/^Only in \(.*\): \(.*\)$/    only in \1: \2/' | head -20
}

old_version() {
  local dest="$1"
  if [[ -L "$dest" ]]; then echo "linked"
  elif [[ -f "$dest/VERSION" ]]; then head -n1 "$dest/VERSION"
  elif [[ -f "$dest" ]]; then echo "file"
  elif [[ -e "$dest" ]]; then echo "unversioned"
  else echo "none"; fi
}

backup() {
  local name="$1" label="$2" dest="$3"
  [[ -e "$dest" || -L "$dest" ]] || return 0
  local dir="$BACKUP_ROOT/$name-$STAMP/$label"
  mkdir -p "$dir"
  if [[ -L "$dest" ]]; then
    readlink "$dest" > "$dir/SYMLINK_TARGET"
  else
    cp -R "$dest" "$dir/"
  fi
  echo "    backup: $dir"
}

# install_one NAME LABEL SRC DEST MODE(copy|link)
install_one() {
  local name="$1" label="$2" src="$3" dest="$4" mode="$5"
  local old new
  old="$(old_version "$dest")"
  if [[ "$mode" == "link" ]]; then new="linked ($NEW_VERSION)"; else new="$NEW_VERSION"; fi
  say "[$label] $name: $old -> $new"
  say "    $dest"
  if [[ "$mode" == "link" && -L "$dest" && "$(readlink "$dest")" == "$src" ]]; then
    say "    already linked to $src"
    return
  fi
  changes "$dest" "$src"
  [[ "$DRY_RUN" == 1 ]] && return
  backup "$name" "$label" "$dest"
  rm -rf "$dest"
  mkdir -p "$(dirname "$dest")"
  if [[ "$mode" == "link" ]]; then
    ln -s "$src" "$dest"
  elif [[ -d "$src" ]]; then
    mkdir -p "$dest"
    cp -R "$src/." "$dest/"
    printf '%s\n' "$NEW_VERSION" > "$dest/VERSION"
  else
    cp "$src" "$dest"
  fi
}

user_mode="copy"
[[ "$LINK" == 1 ]] && user_mode="link"

for name in "${SKILLS[@]}"; do
  if [[ "$T_CLAUDE" == 1 ]]; then
    install_one "$name" claude "$CLAUDE_SRC_BASE/$name" "$HOME/.claude/skills/$name" "$user_mode"
  fi
  if [[ "$T_COPILOT_USER" == 1 ]]; then
    install_one "$name" copilot-user "$(copilot_src "$name")" "$HOME/.copilot/skills/$name" "$user_mode"
  fi
  for r in ${COPILOT_REPOS[@]+"${COPILOT_REPOS[@]}"}; do
    r="$(cd "$r" && pwd)"
    label="copilot-repo:$(basename "$r")"
    install_one "$name" "$label" "$(copilot_src "$name")" "$r/.github/skills/$name" copy
    prompt="$COPILOT_SRC_BASE/.github/prompts/$name.prompt.md"
    if [[ -f "$prompt" ]]; then
      install_one "$name" "$label" "$prompt" "$r/.github/prompts/$name.prompt.md" copy
    fi
  done
done

# ---------- what this script cannot update ----------

echo
if [[ ${#COPILOT_REPOS[@]} -gt 0 && "$DRY_RUN" == 0 ]]; then
  echo "Copilot repo targets were written but not committed. In each repo, review and commit:"
  for r in "${COPILOT_REPOS[@]}"; do
    echo "  git -C \"$r\" add .github/skills .github/prompts && git -C \"$r\" commit -m \"Update skills to $NEW_VERSION\" && git -C \"$r\" push"
  done
  echo
fi
echo "Not updated by this script:"
echo "  - Claude Desktop / claude.ai uploaded skills: build the ZIP and upload it again in Settings -> Capabilities -> Skills:"
for name in "${SKILLS[@]}"; do
  case "$name" in
    ticket-manager) echo "      npm run package:claude-skill        -> $ROOT/dist/ticket-manager.skill.zip" ;;
    leadership-work) echo "      npm run package:leadership-skill    -> $ROOT/dist/leadership-work.skill.zip" ;;
    *) echo "      bash scripts/package-claude-skill.sh $name -> $ROOT/dist/$name.skill.zip" ;;
  esac
done
echo "  - Any schedule whose prompt has the skill's text pasted into it: change it to invoke the skill by name."
