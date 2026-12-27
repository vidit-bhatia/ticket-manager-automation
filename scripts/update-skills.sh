#!/usr/bin/env bash
# Install or update the ticket-manager and leadership-work skills for Claude Code and GitHub
# Copilot. Works on its own (downloaded from a release, no clone needed) or inside a clone.
#
# Usage: update-skills.sh [options]
#   --from release|repo   Source. Default: release when run on its own, repo inside a clone.
#                         release = download a GitHub release, verify SHA256SUMS.txt, install.
#                         repo    = git pull --ff-only in the clone, sync, install (clone only).
#   --version vX.Y.Z      Release to install (default: latest).
#   --claude              Install to ~/.claude/skills/<name>            (Claude Code, all projects)
#   --copilot-user        Install to ~/.copilot/skills/<name>           (Copilot personal skills)
#   --copilot-repo PATH   Install into the repository at PATH: .github/skills/<name>,
#                         .github/prompts/<name>.prompt.md and, for ticket-manager, the Copilot
#                         extension in .github/extensions/ticket-manager-automation/.
#                         Repeatable. Files are written only: nothing is committed or pushed.
#                         With no target flag, the default is --claude --copilot-user.
#   --skill NAME          Only this skill. Repeatable. Default: every skill in the source.
#   --link                Symlink the ~/.claude and ~/.copilot targets to the clone instead of
#                         copying, so a later `git pull` updates them (clone only).
#   --no-pull             With --from repo, skip `git pull` and install the checkout as it is.
#   --dry-run             Show what would change, and change nothing.
#   -h, --help            Show this help.
#
# Before overwriting, the old copy is backed up to ~/.cache/skill-backups/<name>-<timestamp>/
# (override with SKILL_BACKUP_DIR). Copies get a VERSION file (the release tag, or the package
# version + git sha). Downloads use `gh` when installed, else curl (public repository).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
RELEASE_REPO="${SKILLS_RELEASE_REPO:-vidit-bhatia/ticket-manager-automation}"
BACKUP_ROOT="${SKILL_BACKUP_DIR:-$HOME/.cache/skill-backups}"
STAMP="$(date +%Y%m%d-%H%M%S)"
# Copilot extension shipped for a skill (ticket-manager runs on Copilot as an extension).
EXTENSION_FOR_ticket_manager="ticket-manager-automation"

IN_CLONE=0
if [[ -f "$ROOT/skills/ticket-manager/SKILL.md" && -f "$SCRIPT_DIR/sync-skills.sh" ]] \
  && git -C "$ROOT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  IN_CLONE=1
fi

FROM=""
RELEASE_VERSION="latest"
DRY_RUN=0
LINK=0
PULL=1
T_CLAUDE=0
T_COPILOT_USER=0
COPILOT_REPOS=()
SKILLS=()

die() { echo "update-skills: $*" >&2; exit 1; }
usage() { sed -n '2,27p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --from) [[ $# -ge 2 ]] || die "--from needs release or repo"; FROM="$2"; shift 2 ;;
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

if [[ -z "$FROM" ]]; then
  if [[ "$IN_CLONE" == 1 ]]; then FROM="repo"; else FROM="release"; fi
fi
[[ "$FROM" == "repo" || "$FROM" == "release" ]] || die "--from must be release or repo, got: $FROM"
if [[ "$IN_CLONE" == 0 ]]; then
  [[ "$FROM" == "repo" ]] && die "--from repo needs a clone of $RELEASE_REPO; this script is not inside one. Use --from release (the default here)."
  [[ "$LINK" == 1 ]] && die "--link needs a clone of $RELEASE_REPO to link to; this script is not inside one."
fi
if [[ "$FROM" == "release" && "$LINK" == 1 ]]; then
  die "--link works only with --from repo (a release is unpacked to a temporary folder)."
fi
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

sha256_check() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum -c SHA256SUMS.txt >/dev/null
  else shasum -a 256 -c SHA256SUMS.txt >/dev/null; fi
}

# Download every asset of release $TAG into $1.
download_release() {
  local dir="$1"
  mkdir -p "$dir"
  if [[ -n "${UPDATE_SKILLS_RELEASE_DIR:-}" ]]; then
    # Test hook: use a local folder of release assets instead of GitHub.
    cp "$UPDATE_SKILLS_RELEASE_DIR"/* "$dir/"
    return
  fi
  if command -v gh >/dev/null 2>&1; then
    gh release download "$TAG" --repo "$RELEASE_REPO" --dir "$dir" >/dev/null \
      || die "could not download release $TAG from $RELEASE_REPO (does it exist?)."
    return
  fi
  command -v curl >/dev/null 2>&1 || die "install gh (GitHub CLI) or curl to download releases."
  local base="https://github.com/$RELEASE_REPO/releases/download/$TAG"
  curl -fsSL -o "$dir/SHA256SUMS.txt" "$base/SHA256SUMS.txt" \
    || die "could not download $base/SHA256SUMS.txt (does release $TAG exist?)."
  local f
  for f in $(awk '{print $2}' "$dir/SHA256SUMS.txt"); do
    f="${f#\*}"
    curl -fsSL -o "$dir/$f" "$base/$f" || die "could not download $base/$f"
  done
}

resolve_tag() {
  if [[ -n "${UPDATE_SKILLS_RELEASE_DIR:-}" ]]; then
    local z
    z="$(ls "$UPDATE_SKILLS_RELEASE_DIR" | sed -n 's/^copilot-skills-\(v[^/]*\)\.zip$/\1/p' | head -n1)"
    echo "${z:-vtest}"
    return
  fi
  if [[ "$RELEASE_VERSION" != "latest" ]]; then echo "v${RELEASE_VERSION#v}"; return; fi
  if command -v gh >/dev/null 2>&1; then
    gh release view --repo "$RELEASE_REPO" --json tagName --jq .tagName 2>/dev/null || true
  else
    curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$RELEASE_REPO/releases/latest" 2>/dev/null \
      | sed -n 's|.*/releases/tag/\(v[^/]*\)$|\1|p'
  fi
}

# CLAUDE_SRC_BASE/<name> is the Claude skill. COPILOT_SRC_BASE/.github/{skills,prompts,extensions}
# holds the Copilot versions.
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
  TAG="$(resolve_tag)"
  [[ -n "$TAG" ]] || die "$RELEASE_REPO has no releases yet.$([[ "$IN_CLONE" == 1 ]] && echo " Use --from repo instead.")"
  WORK="$(mktemp -d)"
  say "Downloading release $TAG from $RELEASE_REPO..."
  download_release "$WORK/dl"
  [[ -f "$WORK/dl/SHA256SUMS.txt" ]] || die "release $TAG has no SHA256SUMS.txt; refusing to install unverified files."
  ( cd "$WORK/dl" && sha256_check ) || die "checksum verification failed for release $TAG."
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

# Copilot skill for NAME (only a Copilot-specific copy: the Claude SKILL.md is never used for Copilot).
copilot_skill_src() {
  if [[ -f "$COPILOT_SRC_BASE/.github/skills/$1/SKILL.md" ]]; then echo "$COPILOT_SRC_BASE/.github/skills/$1"; fi
}
# Copilot extension folder name for NAME, if it has one.
extension_name() {
  local var="EXTENSION_FOR_${1//-/_}"
  echo "${!var:-}"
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
  local base="$BACKUP_ROOT/$name-$STAMP/$label"
  mkdir -p "$(dirname "$base")"
  local dir="$base" n=1
  while ! mkdir "$dir" 2>/dev/null; do
    dir="$base-$n"
    ((n += 1))
  done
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
  if [[ "$dest" == "$src" ]]; then
    say "[$label] $name: source and destination are the same; nothing to do"
    return
  fi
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
  cskill="$(copilot_skill_src "$name")"
  ext="$(extension_name "$name")"
  ext_src=""
  if [[ -n "$ext" && -d "$COPILOT_SRC_BASE/.github/extensions/$ext" ]]; then
    ext_src="$COPILOT_SRC_BASE/.github/extensions/$ext"
  fi

  if [[ "$T_CLAUDE" == 1 ]]; then
    install_one "$name" claude "$CLAUDE_SRC_BASE/$name" "$HOME/.claude/skills/$name" "$user_mode"
  fi
  if [[ "$T_COPILOT_USER" == 1 ]]; then
    if [[ -n "$cskill" ]]; then
      install_one "$name" copilot-user "$cskill" "$HOME/.copilot/skills/$name" "$user_mode"
    else
      say "[copilot-user] $name: skipped. On Copilot it runs as a repository extension, and Copilot has no documented personal location for extensions. Use --copilot-repo PATH."
    fi
  fi
  for r in ${COPILOT_REPOS[@]+"${COPILOT_REPOS[@]}"}; do
    r="$(cd "$r" && pwd)"
    label="copilot-repo:$(basename "$r")"
    if [[ -n "$cskill" ]]; then
      install_one "$name" "$label" "$cskill" "$r/.github/skills/$name" copy
    fi
    prompt="$COPILOT_SRC_BASE/.github/prompts/$name.prompt.md"
    if [[ -f "$prompt" ]]; then
      install_one "$name" "$label" "$prompt" "$r/.github/prompts/$name.prompt.md" copy
    fi
    if [[ -n "$ext_src" ]]; then
      install_one "$name" "$label" "$ext_src" "$r/.github/extensions/$ext" copy
    elif [[ -n "$ext" ]]; then
      say "[$label] $name: skipped. This source has no Copilot extension (older releases did not ship it; install a newer release)."
    fi
    if [[ -z "$cskill" && -z "$ext" ]]; then
      say "[$label] $name: skipped. There is no Copilot version of this skill."
    fi
  done
done

# ---------- what this script cannot update ----------

echo
if [[ ${#COPILOT_REPOS[@]} -gt 0 && "$DRY_RUN" == 0 ]]; then
  echo "Copilot repo targets were written but not committed. In each repo, review and commit:"
  for r in "${COPILOT_REPOS[@]}"; do
    echo "  git -C \"$r\" add .github && git -C \"$r\" commit -m \"Update skills to $NEW_VERSION\" && git -C \"$r\" push"
  done
  echo
fi
echo "Not updated by this script:"
echo "  - Claude Desktop / claude.ai uploaded skills. Upload the new .skill.zip once (Plugins -> Add -> Upload plugin,"
echo "    or Customize -> Skills -> + -> Upload a skill). Get it from https://github.com/$RELEASE_REPO/releases/$([[ -n "${TAG:-}" ]] && echo "tag/$TAG" || echo latest)"
if [[ "$IN_CLONE" == 1 ]]; then
  for name in "${SKILLS[@]}"; do
    echo "    or build it here: bash scripts/package-claude-skill.sh $name  -> $ROOT/dist/$name.skill.zip"
  done
fi
echo "  - Any schedule whose prompt has the skill's text pasted into it: change it to invoke the skill by name."
