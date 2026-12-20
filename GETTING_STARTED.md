# Getting Started

The [README](README.md) is the single, authoritative guide for this repository. This page is a five-step path through it.

1. **Pick your skill and platform.** See [What's in this repo](README.md#1-whats-in-this-repo): `ticket-manager` (GitHub issue workflow) and `leadership-work` (reports, updates, briefs), each for Claude Code, Claude Desktop / claude.ai and GitHub Copilot.
2. **Check prerequisites.** See [Prerequisites](README.md#2-prerequisites).
3. **Install.** See [Install](README.md#3-install). In short:
   - Claude Code: open this repository in `claude`, or copy `skills/<name>` to `~/.claude/skills/`.
   - Claude Desktop / claude.ai: `npm run package:claude-skill` or `npm run package:leadership-skill`, then upload the ZIP from `dist/` under **Settings → Capabilities → Skills**.
   - GitHub Copilot: copy `.github/skills/leadership-work` and `.github/prompts/leadership-work.prompt.md` into your repository. ticket-manager on Copilot uses `.github/extensions/ticket-manager-automation/` and the automations in `docs/AUTOMATION_PROMPTS.md`.
4. **Configure.** See [Configure](README.md#4-configure): set `TICKET_MANAGER_REPO` for ticket-manager, and create `leadership-projects.yml` for leadership-work.
5. **Run.** See [Run](README.md#5-run). Try a read-only first run:

   ```text
   Use the ticket-manager skill. In OWNER/REPO, search is:open label:ready-to-plan and select one ticket for planning. Do not create PRs.
   ```

   ```text
   Use leadership-work. project: <your project>. Draft this week's status update for the leadership team.
   ```

If something goes wrong, see [Troubleshooting](README.md#8-troubleshooting).
