# Ticket Manager Automation

Ticket Manager provides a staged workflow for selecting one GitHub ticket, producing an implementation plan, creating test and implementation pull requests, merging approved work, updating deployment configuration, running dev E2E tests, and publishing a report.

This repository supports three distinct integrations:

| Integration | Location | GitHub access |
|---|---|---|
| Claude Desktop | `skills/ticket-manager/SKILL.md` | Connector/MCP or code execution must be enabled separately |
| Claude Code | `.claude/skills/ticket-manager/SKILL.md` (synced copy) | Local authenticated `gh`, `git`, and gstack |
| GitHub Copilot automation | `.github/extensions/ticket-manager-automation/extension.mjs` | GitHub Copilot extension environment |

`skills/ticket-manager/` is the single source of truth for the Claude skill. Edit it there, then run `npm run sync:skills` to refresh the Claude Code copy. `npm test` fails if the two drift apart.

The Copilot extension enforces the same gates as the Claude skill (exact human approval, test PR before implementation, merge checks, production-deploy confirmation, auto-detected tests and deploy setup). Its logic lives in `.github/extensions/ticket-manager-automation/lib.mjs`, and `npm test` runs unit tests plus parity checks against `SKILL.md` and `manifest.json`. It uses `git` and `gh` for PR steps because Copilot cannot run gstack's Claude skills.

The Claude packages are not GitHub Copilot extensions. `.github/extensions/.mjs` is a GitHub Copilot extension and is not an Agent Skill.

## GitHub Copilot daily agent setup

To run this as a daily Copilot automation in GitHub:

1. Open your target repository in GitHub.
2. Go to **Settings → Automations**.
3. Create a new automation with a **daily** schedule (recommended: 09:00 UTC).
4. Use a prompt that runs only Stage 1 each day (pick one ticket + post plan), for example:

   ```text
   Run Stage 1 ticket planning for owner/repo.
   Pick exactly one issue matching is:open label:ready-to-plan.
   Post one implementation plan comment and stop.
   Do not create PRs. Wait for a separate human comment with exact text approved.
   ```

5. Set repository configuration in the automation or environment:
   - `TICKET_MANAGER_REPO=owner/repo`
   - `TICKET_MANAGER_QUERY=is:open label:ready-to-plan`
   - `TICKET_MANAGER_E2E_CMD=npm run test:e2e` (optional; auto-detected if unset)
   - `TICKET_MANAGER_E2E_ENV=dev`
   - `DEPLOYMENT_CONFIG_PATH=config/deployment.yaml` (optional; auto-detected if unset)

For full end-to-end flow, keep PR creation and deployment as separate automations triggered by explicit approval/merge states; do not combine all stages into one blind daily run.

## Safety and approval workflow

The workflow never auto-approves or creates PRs from a plan alone:

1. Pick one ticket from `TICKET_MANAGER_REPO` using `TICKET_MANAGER_QUERY`.
2. Post the final implementation plan in a comment.
3. Wait for a **separate human comment** whose body, after trimming whitespace, is exactly `approved`.
4. Create the test-case PR only after that comment is verified.
5. Merge the test PR and verify the merge.
6. Create the implementation PR only after test PR merge.
7. Merge only an implementation PR with required approvals, passing checks, and no conflicts.
8. Update deployment configuration, run the configured dev E2E command, and publish a report.

Use the gstack Claude skills (`/ship`, `/review`, `/land-and-deploy`) for PR work, with `git`/`gh` as fallback. gstack is a set of Claude Code skills, not a CLI. Never claim a merge, deployment, or passing test without verifiable command or API output. Resolve conflicts explicitly or report the blocker.

## Claude Desktop install

1. Package the skill:

   ```bash
   npm run package:claude-skill
   ```

2. Confirm that `dist/ticket-manager.skill.zip` contains a top-level `ticket-manager/` folder with `SKILL.md` and `references/workflow.md`.
3. In Claude Desktop, open Settings, then the Skills or Skills/Capabilities section, and add/upload the ZIP as a custom skill.
4. Enable the skill for conversations where it should be available.
5. Enable a GitHub connector/MCP server and/or code execution only if you want GitHub operations. The ZIP itself provides instructions, not a fake GitHub tool.
6. Test with:

   ```text
   Use the ticket-manager skill. In repository OWNER/REPO, search with is:open label:ready-to-plan and select one ticket for planning. Do not create PRs.
   ```

Claude Desktop operations depend on connector, MCP, or code-execution availability. It cannot use local repository files or `gh` by default.

## Claude Code install

1. Clone or open this repository.
2. The project skill at `.claude/skills/ticket-manager/` is generated from `skills/ticket-manager/` by `npm run sync:skills`. Do not edit it directly.
3. Authenticate local tools:

   ```bash
   gh auth status
   git --version
   ls ~/.claude/skills/ship ~/.claude/skills/land-and-deploy   # gstack Claude skills
   ```

4. Configure environment variables:

   ```bash
   export TICKET_MANAGER_REPO="owner/repo"
   export TICKET_MANAGER_QUERY="is:open label:ready-to-plan"
   export TICKET_MANAGER_E2E_CMD="npm run test:e2e"   # optional; auto-detected if unset
   export TICKET_MANAGER_E2E_ENV="dev"
   export DEPLOYMENT_CONFIG_PATH="config/deployment.yaml"   # optional; auto-detected if unset
   ```

5. Start Claude Code in the repository and ask:

   ```text
   Use the ticket-manager project skill to pick one ticket and post only the implementation plan. Stop before PR creation.
   ```

Claude Code uses local `gh`, `git`, gstack, and test commands directly. It still requires the exact human approval comment and test-PR merge gates.

## ZIP structure

```text
ticket-manager.skill.zip
└── ticket-manager/
    ├── SKILL.md
    └── references/
        └── workflow.md
```

Generated ZIPs are ignored under `dist/` and should not be committed unless a release workflow intentionally requires a binary artifact.

## Leadership work skill

`leadership-work` is a general-purpose skill for non-code leadership and management work: status reports, weekly or monthly updates, analyses, briefs, decision memos, decks and meeting prep. Every task runs in three stages: **Prompt** (turn the request into a structured prompt with goal, audience, deliverable, sources and success criteria), **Plan** (outline, source pulls, analysis, checks), then **Execute** (gather, analyze, draft, self-review, deliver). It asks questions only when a missing detail would materially change the result, and never sends or shares anything without approval.

Where each version lives:

| Version | Path | Notes |
| --- | --- | --- |
| Claude (canonical) | `skills/leadership-work/SKILL.md` | Edit this one. |
| Claude Code project skill | `.claude/skills/leadership-work/` | Generated by `npm run sync:skills`; do not edit. |
| Claude Desktop ZIP | `dist/leadership-work.skill.zip` | Build with `npm run package:leadership-skill`. |
| GitHub Copilot skill | `.github/skills/leadership-work/SKILL.md` | Same stages and rules; routing adapted to Copilot (workspace files, GitHub, configured MCP servers). |
| VS Code Copilot prompt | `.github/prompts/leadership-work.prompt.md` | Slash prompt that runs the Copilot skill. |

`npm test` checks that the Claude and Copilot copies keep the same Stage 1/2/3 headings and identical Stage 2, Stage 3 and Rules sections.

How to invoke:

- **Claude Code:** type `/leadership-work`, or describe the task (for example "Write this week's status report for the leadership team") and the skill is picked up.
- **Claude Desktop:** upload the ZIP as a custom skill, then describe the task.
- **GitHub Copilot (VS Code):** run the `/leadership-work` prompt in Copilot Chat agent mode and enter the task, or just describe the task; Copilot picks up the skill from `.github/skills/` automatically.

## Configuration

| Setting | Environment variable | Default |
|---|---|---|
| Repository | `TICKET_MANAGER_REPO` | none |
| Ticket query | `TICKET_MANAGER_QUERY` | `is:open label:ready-to-plan` |
| Dev E2E command | `TICKET_MANAGER_E2E_CMD` | `npm run test:e2e` |
| Environment | `TICKET_MANAGER_E2E_ENV` | `dev` |
| Deployment config | `DEPLOYMENT_CONFIG_PATH` | repository-defined |

## Existing automation scripts

The stage scripts remain available for local or GitHub automation use:

- `scripts/stage1-daily-planning.sh`
- `scripts/stage2-pr-creation.sh`
- `scripts/stage3-deploy.sh`

Run scripts only with deliberate configuration and review their output. They do not replace the Claude skill's approval and evidence checks.

## Documentation

- [Claude skill deployment](docs/CLAUDE_SKILL_DEPLOYMENT.md)
- [Claude quick start](docs/CLAUDE_SKILL_QUICK_START.md)
- [Automation plan](docs/AUTOMATION_PLAN.md)
- [Configuration guide](docs/CONFIGURATION_GUIDE.md)
- [Testing guide](docs/TESTING_GUIDE.md)

## Limitations

- Claude Desktop needs separately enabled GitHub/terminal capabilities.
- Approval is verified only from comment data and never inferred from labels or conversational text.
- The implementation PR cannot be created until the test PR merge is verified.
- Protected branches may require manual review or merge.
- Merge conflicts require safe resolution or a human blocker report.
- A successful deployment cannot be claimed until command/API evidence is available.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
