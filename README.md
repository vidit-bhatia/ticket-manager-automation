# Ticket Manager Automation

This repository ships two AI skills, each for Claude and for GitHub Copilot:

- **ticket-manager** picks one GitHub issue, posts an implementation plan, waits for an exact human `approved` comment, then opens a test PR before the implementation PR, merges only when every gate passes, runs dev E2E tests, and reports verified results.
- **leadership-work** handles non-code leadership and management work, such as status reports, weekly updates, briefs, analyses, decks and memos. Each run first resolves which project the work belongs to (Stage 0). It then turns the request into a precise prompt, makes a plan, and executes and delivers. It is safe to run on a schedule.

This README is the authoritative setup and operating guide. The files under `docs/` add background and detail. Where they disagree with this README, this README wins.

## 1. What's in this repo

| Skill | Claude Code | Claude Desktop / claude.ai | GitHub Copilot |
|---|---|---|---|
| ticket-manager | `.claude/skills/ticket-manager/` (synced from `skills/ticket-manager/`) | `dist/ticket-manager.skill.zip`, built from `skills/ticket-manager/` | `.github/extensions/ticket-manager-automation/` (`extension.mjs` + `lib.mjs`), plus the daily automation prompts in `docs/AUTOMATION_PROMPTS.md` |
| leadership-work | `.claude/skills/leadership-work/` (synced from `skills/leadership-work/`) | `dist/leadership-work.skill.zip`, built from `skills/leadership-work/` | `.github/skills/leadership-work/` (`SKILL.md` + `references/`), plus the prompt file `.github/prompts/leadership-work.prompt.md` |

Other paths:

| Path | What it is |
|---|---|
| `skills/<name>/` | Canonical Claude skill sources. Edit these only. |
| `skills/ticket-manager/references/workflow.md` | ticket-manager state machine, evidence rules and report template |
| `skills/leadership-work/references/projects.example.yml` | Example project registry for leadership-work (also under `.github/skills/leadership-work/references/`) |
| `scripts/sync-skills.sh` | Copies `skills/*` into `.claude/skills/*` |
| `scripts/package-claude-skill.sh` | Builds `dist/<name>.skill.zip` for Claude Desktop / claude.ai |
| `scripts/test-automation.sh` | `npm test`: static checks, unit tests, parity checks and packaging checks |
| `scripts/stage1-daily-planning.sh`, `stage2-pr-creation.sh`, `stage3-deploy.sh`, `setup-automation.sh` | Optional shell scripts for the ticket workflow |
| `manifest.json` | Copilot extension manifest (tools, labels, configuration) |
| `tests/lib.test.mjs` | Unit tests and Claude/Copilot parity tests |

## 2. Prerequisites

**All platforms (to build, test or package from this repo):** `git`, Node.js 18 or later (for `node --test`), and `zip`/`unzip` for packaging.

**Claude Code**
- Claude Code installed and signed in.
- For ticket-manager: an authenticated GitHub CLI (`gh auth status`), and optionally the gstack Claude skills (`/ship`, `/review`, `/land-and-deploy`, `/plan-eng-review`) in `~/.claude/skills/`. gstack is a set of Claude Code skills, not a shell command. Without it, the skill falls back to plain `git` and `gh`.
- For leadership-work: whichever connectors your sources need (for example Google Drive, Gmail, Calendar, Jira or Confluence).

**Claude Desktop / claude.ai**
- A plan with Skills enabled, and code execution turned on in **Settings → Capabilities** (custom skills need it).
- For ticket-manager: a GitHub connector or MCP server, or code execution with GitHub access. The ZIP contains instructions only. It has no GitHub client.
- For leadership-work: the connectors for your sources and destinations.

**GitHub Copilot**
- A Copilot plan that supports agent skills. GitHub lists the Copilot app, Copilot CLI, Copilot cloud agent and agent mode in VS Code, Visual Studio and JetBrains IDEs; IDE support depends on version (see [About agent skills](https://docs.github.com/en/copilot/concepts/agents/about-agent-skills)).
- For the prompt file: VS Code with Copilot Chat.
- For ticket-manager automation: repository admin rights to create labels and automations, and `gh` if you use the shell scripts.

## 3. Install

Clone the repository first:

```bash
git clone https://github.com/vidit-bhatia/ticket-manager-automation.git
cd ticket-manager-automation
```

### Claude Code

- **In this repository:** nothing to install. Claude Code loads the project skills in `.claude/skills/ticket-manager/` and `.claude/skills/leadership-work/` when you start `claude` here.
- **In every project (personal skills):** copy the canonical folders to your user skill directory:

  ```bash
  mkdir -p ~/.claude/skills
  cp -R skills/ticket-manager skills/leadership-work ~/.claude/skills/
  ```

- **In another repository only:** copy the folder into that repository's `.claude/skills/<name>/`.

### Claude Desktop / claude.ai

1. Build the ZIPs:

   ```bash
   npm run package:claude-skill        # dist/ticket-manager.skill.zip
   npm run package:leadership-skill    # dist/leadership-work.skill.zip
   ```

   Each ZIP holds one top-level folder (`ticket-manager/` or `leadership-work/`) with `SKILL.md` and `references/`. `dist/` is git-ignored.
2. In Claude Desktop or claude.ai, open **Settings → Capabilities**, find **Skills**, choose **Upload skill**, and pick the ZIP.
3. Turn the skill on. It then appears in your skills list and is available in every conversation in that account, on Desktop and on claude.ai.

### GitHub Copilot

- **leadership-work in a target repository:** copy both folders into the repository where you want to use it, and commit them:

  ```bash
  TARGET=/path/to/your/repo
  mkdir -p "$TARGET/.github/skills" "$TARGET/.github/prompts"
  cp -R .github/skills/leadership-work "$TARGET/.github/skills/"
  cp .github/prompts/leadership-work.prompt.md "$TARGET/.github/prompts/"
  ```

  GitHub also reads project skills from `.claude/skills/` and `.agents/skills/`.
- **leadership-work for yourself in every repository:** GitHub supports personal skills in `~/.copilot/skills/` (or `~/.agents/skills/`):

  ```bash
  mkdir -p ~/.copilot/skills
  cp -R .github/skills/leadership-work ~/.copilot/skills/
  ```

  A user-level prompt file is created in VS Code with **Chat: New Prompt File** (choose *User profile*). There is no fixed folder to copy into.
- **ticket-manager:** Copilot uses the extension in `.github/extensions/ticket-manager-automation/` and the automations described in [Run → Scheduled runs](#scheduled-runs). It is a Copilot extension, not an agent skill and not a Claude skill.

## Updating the skills

`scripts/update-skills.sh` (`npm run update-skills`) refreshes the installed copies of the skills on this machine. By default it updates both Claude Code (`~/.claude/skills/<name>`) and Copilot personal skills (`~/.copilot/skills/<name>`).

```bash
npm run update-skills -- --dry-run                 # show what would change; change nothing
npm run update-skills                              # git pull --ff-only, sync, copy to ~/.claude and ~/.copilot
npm run update-skills -- --link                    # symlink instead, so a later `git pull` is enough
npm run update-skills -- --claude --skill ticket-manager
npm run update-skills -- --copilot-repo ~/code/app # write .github/skills and .github/prompts into another repo
npm run update-skills -- --from release            # install the latest GitHub release (checksums verified)
npm run update-skills -- --from release --version v1.1.0
```

- **Sources:** `--from repo` (the default) refuses to run if this checkout has uncommitted changes. It then pulls, runs `scripts/sync-skills.sh` and installs. `--from release` downloads the release assets with `gh`, checks them against `SHA256SUMS.txt`, and installs. If there are no releases yet, it says so; use `--from repo`.
- **Targets:** `--claude`, `--copilot-user` and `--copilot-repo PATH` (repeatable). Both platforms get the same set of skills. Copilot gets the Copilot version of a skill where one exists (`.github/skills/<name>`), and the Claude version otherwise. `--copilot-repo` only writes files: it prints the `git add/commit/push` commands for you to run, and it always copies, because a committed symlink would break for others.
- **Safety:** before replacing an installed copy, the script backs it up to `~/.cache/skill-backups/<name>-<timestamp>/`. It prints the changed files and `old -> new` version for each target. Each copied skill gets a `VERSION` file (package version + git sha, or the release tag).
- **Not covered:** skills uploaded to Claude Desktop / claude.ai, and schedules that have skill text pasted into their prompt. The script prints a reminder for both.

### Do updates reach my schedules?

- **Schedules that invoke a skill by name pick up the update.** This covers prompts such as `/ticket-manager`, "use the ticket-manager skill", or `claude -p "Use the leadership-work skill: …"`. Each run is a new session that loads the installed skill from disk when it starts. After you update the installed copy, every such schedule uses the new version on its next run. A run already in progress keeps the version it loaded.
- **Schedules with the skill's text pasted into the prompt do not.** That text is a frozen copy. Change those prompts to invoke the skill by name.
- **Claude Desktop / claude.ai:** uploaded skills belong to your account, not to one machine or one schedule. Upload the new ZIP once (`npm run package:claude-skill` or `npm run package:leadership-skill`, then Settings → Capabilities → Skills). Every chat and scheduled task in that account then uses it.
- **Claude Code:** schedules and `claude -p` cron jobs load the personal copy in `~/.claude/skills/<name>` (every project) and the project copy in `<repo>/.claude/skills/<name>` (that repo only). Update the copy the schedule's working folder sees. If both exist, update both, or remove one, so you know which one runs.
- **GitHub Copilot:** repository skills live in each repository's `.github/skills/`, so each repo needs its own update and commit (`--copilot-repo PATH`). Copilot automations and the cloud agent run on GitHub and read the repository's copy. For Copilot CLI and IDEs on this machine, `~/.copilot/skills/<name>` is one shared copy for all repos. GitHub's docs say personal skills do not apply to GitHub Actions–based sessions.
- **`--link`:** with symlinks into this checkout, a `git pull` here updates every Claude Code and Copilot schedule on this machine that loads `~/.claude/skills` or `~/.copilot/skills`.

## 4. Configure

### ticket-manager

| Setting | Environment variable | Default |
|---|---|---|
| Repository (`owner/repo`) | `TICKET_MANAGER_REPO` | none. Always set it; the skill asks if it is missing. |
| Issue search | `TICKET_MANAGER_QUERY` | `is:open label:ready-to-plan` |
| Speed: max new tickets per run per day | `TICKET_MANAGER_SPEED` | `1` (whole number, 1 to 10) |
| Dev E2E command | `TICKET_MANAGER_E2E_CMD` | auto-detected (`test:e2e`, `e2e`, `test:integration`, then `test` scripts; Playwright/Cypress configs; Makefile; CI steps) |
| Target environment | `TICKET_MANAGER_E2E_ENV` | `dev` |
| Deployment config file | `DEPLOYMENT_CONFIG_PATH` | auto-detected (deploy workflows, `firebase.json`, `vercel.json`, `fly.toml`, `config/deployment.*`, and others). Skipped with "skipped: no deploy config detected" if none. |

An explicit variable always wins over auto-detection.

```bash
export TICKET_MANAGER_REPO="owner/repo"
export TICKET_MANAGER_QUERY="is:open label:ready-to-plan"
```

#### Speed (tickets per run per day)

`TICKET_MANAGER_SPEED` sets how many new tickets one scheduled run of ticket-manager may pick up per day. The default is `1`, which picks one ticket per run, as before. The maximum is `10`. `0`, negatives, decimals, text and values above 10 are rejected with a clear error, and nothing is picked.

- **The day is UTC.** Before picking, the skill counts tickets already picked today, meaning issues whose `awaiting-plan-approval` label was added on the current UTC date. It then picks only `speed - already picked today`. If that is zero or less, it picks nothing and reports `daily speed limit reached (N/N)`. So a schedule that runs several times a day still stays within the speed.
- **Tickets are taken in query order**, skipping issues already in progress.
- **Each ticket still needs its own approval.** Each picked ticket gets its own plan comment, and a human must comment exactly `approved` on that issue. Speed never batches approvals. Test PRs, implementation PRs and merges still happen one ticket at a time.
- **The run report** lists each picked ticket and ends with `speed: picked X of SPEED (Y already picked today)`.

Examples:

- Claude scheduled task, or cron with the Claude CLI, planning up to three tickets each morning:

  ```bash
  TICKET_MANAGER_REPO=owner/repo TICKET_MANAGER_SPEED=3 claude -p "Use the ticket-manager skill: run Stage 1 planning and stop before PR creation."
  ```

  In a Claude scheduled task, set `TICKET_MANAGER_SPEED=3` in the environment or write "speed 3" in the task prompt.
- GitHub Copilot: set `TICKET_MANAGER_SPEED=3` in the automation's environment, or pass `speed: 3` to the `pick-ticket` tool. The tool parameter wins over the environment variable. `post-plan` checks the same daily limit again before it takes on a new ticket.
- Shell script: `OWNER=owner REPO=repo TICKET_MANAGER_SPEED=3 bash scripts/stage1-daily-planning.sh`.

Create the workflow labels once per target repository with `bash scripts/setup-automation.sh OWNER REPO`. The stage shell scripts read `OWNER` and `REPO` (not `TICKET_MANAGER_REPO`), for example `OWNER=me REPO=app bash scripts/stage1-daily-planning.sh`.

### leadership-work: the project registry

Stage 0 picks the project from a registry file named `leadership-projects.yml`. The skill looks for it in this order and uses the first one found:

1. The path in `LEADERSHIP_WORK_PROJECTS`.
2. `leadership-projects.yml` in the current workspace root.
3. `~/.config/leadership-work/projects.yml`.

Start from the example:

```bash
mkdir -p ~/.config/leadership-work
cp skills/leadership-work/references/projects.example.yml ~/.config/leadership-work/projects.yml
```

Fields for each entry under `projects:`:

| Field | Required | Meaning |
|---|---|---|
| `name` | yes | Project id. Use it in prompts as `project: <name>`. |
| `aliases` | no | Other names people use for it. |
| `keywords` | no | Words that suggest a task belongs here. |
| `path` | one of `path`/`repo` | Local working folder. The skill changes to it. |
| `repo` | one of `path`/`repo` | GitHub `owner/repo`. Checked out when there is no `path`. |
| `sources` | no | Default sources for Stage 1 (Drive folders, sheets, Jira projects, and so on). |
| `audience` | no | Default audience. |
| `output` | no | Where deliverables go, and where a "needs project" note goes on unattended runs. |
| `style` | no | Default length and tone. |
| `schedules` | no | Names of schedules or triggers bound to this project. |

Two environment variables:

- `LEADERSHIP_WORK_PROJECT`: force a project by name (for example in a cron job).
- `LEADERSHIP_WORK_PROJECTS`: path to the registry file.

Resolution order: explicit project (`project: <name>` in the task, or `LEADERSHIP_WORK_PROJECT`), then schedule binding, then one clear match on `name`/`aliases`/`keywords`, then the project whose `path`/`repo` is the current folder. The Stage 1 output starts with a line such as `Project: catalog-quality (from schedule binding)`.

## 5. Run

### Interactive

**ticket-manager**

- Claude Code (in any repo, with `TICKET_MANAGER_REPO` set):

  ```text
  Use the ticket-manager skill to pick one ticket and post only the implementation plan. Stop before PR creation.
  ```

- Claude Desktop / claude.ai (with a GitHub connector):

  ```text
  Use the ticket-manager skill. In OWNER/REPO, search is:open label:ready-to-plan and select one ticket for planning. Do not create PRs.
  ```

- GitHub Copilot: run the Stage 1 prompt from `docs/AUTOMATION_PROMPTS.md` in Copilot, or use the extension's tools.

**leadership-work**

- Claude Code: type `/leadership-work`, or just describe the task:

  ```text
  project: catalog-quality — write this week's catalog quality update for the leadership team.
  ```

- Claude Desktop / claude.ai: describe the task; the uploaded skill is picked up. Add `project: <name>` if you have more than one project.
- GitHub Copilot in VS Code: in Copilot Chat (agent mode) run `/leadership-work`, fill in the optional **project** and the **task**. Or just describe the task; Copilot picks up the skill from `.github/skills/`. In the Copilot CLI or cloud agent, describe the task and the skill is picked up the same way. VS Code says prompt files run only in its Local harness, which it plans to remove in February 2027. The skill itself keeps working after that.

### Scheduled runs

**leadership-work on Claude**

- **Claude scheduled tasks** (Claude Desktop): create a scheduled task whose prompt names the skill and the project, for example `Use leadership-work. project: network-growth. Write the Monday growth brief.` To bind by schedule instead, add the scheduled task's name to that project's `schedules:` list in the registry.
- **cron with the Claude CLI**: run Claude Code non-interactively, setting the project explicitly:

  ```bash
  # crontab: 08:00 every Monday
  0 8 * * 1 cd ~/Development/work/network-growth && LEADERSHIP_WORK_PROJECT=network-growth claude -p "Use the leadership-work skill: write the Monday growth brief." >> ~/leadership-work.log 2>&1
  ```

**leadership-work on Copilot**: use a Copilot automation or a GitHub Actions workflow that runs Copilot in the target repository, with `project: <name>` in the prompt, or list the automation's name under that project's `schedules:`.

**What happens if the project cannot be resolved**: in an unattended run the skill does not guess and does not execute. It writes a short "needs project" note, listing the candidates and the reason, to the project's default `output` location, or to the run log, and stops. If the project is found but its folder, repo or connector is unreachable, it stops and reports what is missing. It never runs in whatever folder the job happened to start in.

**ticket-manager on Copilot (daily)**

1. In the target repository on GitHub, go to **Settings → Automations**.
2. Create an automation with a **daily** schedule (for example 09:00 UTC) and a Stage 1-only prompt:

   ```text
   Run Stage 1 ticket planning for owner/repo.
   Pick up to TICKET_MANAGER_SPEED issues (default 1) matching is:open label:ready-to-plan,
   minus those already picked today (UTC).
   Post one implementation plan comment per picked issue and stop.
   Do not create PRs. Wait for a separate human comment with exact text approved.
   ```

3. Set `TICKET_MANAGER_REPO`, `TICKET_MANAGER_QUERY`, `TICKET_MANAGER_SPEED` (optional, default 1) and, if needed, the E2E and deploy variables from the table above.

Keep PR creation and deployment as separate automations triggered by explicit approval or merge states. Do not combine all stages into one blind daily run. Full prompts for all three automations are in [docs/AUTOMATION_PROMPTS.md](docs/AUTOMATION_PROMPTS.md).

**ticket-manager on Claude (scheduled)**: schedule only Stage 1, the same way as above (a Claude scheduled task or `claude -p` in cron with `TICKET_MANAGER_REPO` set).

## 6. Safety and approvals

ticket-manager:

1. Picks at most `TICKET_MANAGER_SPEED` new issues per run per UTC day (default 1), skipping issues labelled `awaiting-plan-approval`, `plan-approved`, `test-pr-created`, `impl-pr-created` or `deployed`.
2. Posts the plan as one comment and labels the issue `awaiting-plan-approval`.
3. Waits for a **separate human comment** whose body, after trimming whitespace, is exactly `approved`. "lgtm", "approved except …", bot comments and labels do not count. A newer plan resets approval.
4. Opens the test PR (`gstack/ticket-{issue}-test`, test files only), and only after it is merged opens the implementation PR (`gstack/ticket-{issue}-impl`).
5. Merges only with required approvals, passing checks, no conflicts and not a draft. If merging deploys to production, it asks a human to confirm first.
6. Never claims a merge, deployment or passing test without command or API output.

leadership-work:

- Never sends email, posts to chat, or shares a document without explicit approval. It creates drafts instead.
- Stops for approval when executing would publish anything outside the conversation, or when a high-impact recommendation rests on unconfirmed assumptions.
- Never invents data. Every number is traced to a source or labelled as an estimate.
- On unattended runs it never guesses the project (see Stage 0).

## 7. Development

- Edit skills only in `skills/<name>/`. Never edit `.claude/skills/` directly.
- After editing, sync and test:

  ```bash
  npm run sync:skills
  npm test
  ```

- `npm test` runs `scripts/test-automation.sh`. It checks that `.claude/skills` matches `skills/`, frontmatter, script syntax, JSON validity and the extension syntax. It runs the unit tests in `tests/` and builds both ZIPs, checking their layout (including `leadership-work/references/projects.example.yml`).
- **Parity rule:** the Claude and Copilot versions must stay at parity. For leadership-work, `.github/skills/leadership-work/SKILL.md` must keep the same headings as `skills/leadership-work/SKILL.md`, with identical Stage 0, Stage 2, Stage 3 and Rules sections and an identical `references/projects.example.yml`. Only the Stage 1 source wording and the Routing section may differ, to fit each platform. For ticket-manager, `tests/lib.test.mjs` checks that `SKILL.md`, `manifest.json` and the extension share the approval text, query, branch names, labels and deploy rules. Change both sides in the same PR.
- Packaging: `npm run package:claude-skill` and `npm run package:leadership-skill` write to `dist/`. Do not commit `dist/`.

## Releases

Releases are versioned with [Semantic Versioning](https://semver.org/), and [CHANGELOG.md](CHANGELOG.md) follows [Keep a Changelog](https://keepachangelog.com/). Each GitHub release has these assets:

| Asset | Contents |
|---|---|
| `ticket-manager-vX.Y.Z.skill.zip` | Claude skill ZIP for Claude Desktop / claude.ai |
| `leadership-work-vX.Y.Z.skill.zip` | Claude skill ZIP for Claude Desktop / claude.ai |
| `copilot-skills-vX.Y.Z.zip` | `.github/skills/` and `.github/prompts/`, ready to unzip into a repository root |
| `SHA256SUMS.txt` | SHA-256 checksums of the ZIPs (`sha256sum -c SHA256SUMS.txt`) |

CI (`.github/workflows/ci.yml`) runs `npm test` on every pull request and on every push to `main`.

To cut a release:

1. Add entries under `## [Unreleased]` in `CHANGELOG.md` as you merge changes.
2. On a branch, run `bash scripts/release.sh X.Y.Z`. It bumps the version in `package.json` and `manifest.json`, moves the Unreleased entries into a dated `X.Y.Z` section, runs `npm test`, and commits `Release vX.Y.Z`. It does not tag or push. It prints the commands for that.
3. Merge that commit to `main`, then either:
   - push the tag: `git tag vX.Y.Z <merge-commit>` and `git push origin vX.Y.Z`; or
   - run **Actions → Release → Run workflow** on `main` with version `X.Y.Z`, which creates and pushes the tag for you.

The release workflow (`.github/workflows/release.yml`) checks that the tag equals `v` plus the `package.json` version and that `CHANGELOG.md` has that section. It then runs `npm test`, builds the assets with `scripts/build-release.sh`, and publishes the release with `gh release create`, using the changelog section as release notes. Only that job has `contents: write`, and it uses no third-party release actions. To build the assets locally, run `bash scripts/build-release.sh`; they land in `dist/release/`.

## 8. Troubleshooting

| Symptom | Fix |
|---|---|
| `npm test` says a Claude Code skill "has drifted" | Run `npm run sync:skills` and commit the result. |
| A parity test fails | You changed one platform's copy. Make the same change in the other (see the parity rule). |
| The skill does not show up in Claude Code | Check that `SKILL.md` is at `.claude/skills/<name>/SKILL.md` or `~/.claude/skills/<name>/SKILL.md`, and restart `claude`. |
| The ZIP upload is rejected in Claude Desktop | Turn on code execution in **Settings → Capabilities**, and rebuild the ZIP with the npm script so it has one top-level folder. |
| Copilot ignores leadership-work | Check that the folder is at `.github/skills/leadership-work/` in the repository you have open (or `~/.copilot/skills/`), and that your Copilot surface supports agent skills. |
| leadership-work stops with "needs project" | Add `project: <name>` to the prompt, set `LEADERSHIP_WORK_PROJECT`, or add the schedule's name to the project's `schedules:` list. Check that the registry is in one of the three lookup locations. |
| leadership-work says the project is not reachable | Create or clone the folder in `path`/`repo`, or connect the missing connector. |
| ticket-manager finds no tickets | Label an issue `ready-to-plan`, or adjust `TICKET_MANAGER_QUERY`. |
| ticket-manager will not create PRs | The `approved` comment must be a separate human comment, exactly `approved`, posted after the latest plan. |
| `gh` errors | Run `gh auth status` and `gh auth login`. |

## 9. License

Licensed under the Apache License, Version 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
