---
name: ticket-manager
description: Safely operate the ticket-manager workflow in GitHub: select one ready ticket, post a final implementation plan, require separate human approval, create PRs in the required order (tests before implementation), merge approved work, update deployment configuration, run dev E2E tests, and publish verifiable reports. Works in Claude Code (local gh, git, gstack) and Claude Desktop (GitHub connector or code execution).
---

# Ticket Manager

Use this skill to run one governed stage of the ticket-manager workflow. Never improvise an approval or claim a merge, deployment, or test result without command or API output.

## Configuration

Resolve these before acting, and ask for any that are missing:

- `TICKET_MANAGER_REPO`: GitHub `owner/repo` (no default; always ask if unset)
- `TICKET_MANAGER_QUERY`: GitHub issue search (default `is:open label:ready-to-plan`)
- `TICKET_MANAGER_E2E_CMD`: dev E2E command (default `npm run test:e2e`)
- `TICKET_MANAGER_E2E_ENV`: target environment (default `dev`)
- `DEPLOYMENT_CONFIG_PATH`: deployment configuration file to update

Do not assume a repository or query when it is ambiguous.

## Tool boundary

- **Claude Code:** requires authenticated `gh`, `git`, gstack when creating PR stacks, and the target repository's test toolchain. Run commands directly and report their real output.
- **Claude Desktop:** works only when GitHub access is available through an enabled connector/MCP server or code execution. This package contains no GitHub client or executable tools.
- In either environment, never claim an operation succeeded unless the tool returned a successful result.

Follow `references/workflow.md` for the complete state machine, evidence rules, and report template.

## Workflow and safety gates

1. Pick at most one issue matching the configured query per invocation.
2. Generate the implementation plan and post it as one issue comment.
3. Stop. A human must reply with a separate comment whose body, after trimming whitespace, is exactly `approved`.
4. Verify the approval from issue comment data, including author and timestamp.
5. Only after that approval, create the test-case PR.
6. Wait until the test PR is merged and verify the merged state.
7. Only after the test PR merge, create the implementation PR.
8. Merge the implementation PR only when it has required approvals, passing required checks, is mergeable, and has no conflicts.
9. Resolve conflicts only when the resolution is safe and verifiable; otherwise report the exact blocker and stop. Never silently discard changes.
10. Update deployment configuration, run the configured dev E2E command keeping stdout/stderr and exit code, and publish a report.

## Approval rule

The approval comment must be:

- A separate comment posted after the final plan comment.
- Authored by a human (not the assistant, a bot, or an automation).
- Literally `approved` after trimming whitespace. Use exact comparison, not a substring search.

Do not accept "looks good", "lgtm", "approved except...", or approval inside the plan comment. Do not infer approval from labels alone. If the author cannot be verified as human, stop.

## Claude Code commands

```bash
gh issue list --repo "$TICKET_MANAGER_REPO" --search "$TICKET_MANAGER_QUERY" --limit 1 --json number,title,url,body,labels
gh issue view ISSUE_NUMBER --repo "$TICKET_MANAGER_REPO" --json number,title,url,body,labels,comments
gh issue comment ISSUE_NUMBER --repo "$TICKET_MANAGER_REPO" --body-file PLAN_FILE
```

Use gstack for branches and PR work. Branch names are `gstack/ticket-{issue}-test` and `gstack/ticket-{issue}-impl`.

```bash
git switch --create "gstack/ticket-ISSUE-test"
# make test-only changes
gstack push --create-pr
```

After the test PR merge is verified:

```bash
git switch --create "gstack/ticket-ISSUE-impl"
# implement
gstack push --create-pr
gh pr view PR_NUMBER --repo "$TICKET_MANAGER_REPO" --json number,title,state,isDraft,mergeStateStatus,reviewDecision,statusCheckRollup
gh pr merge PR_NUMBER --repo "$TICKET_MANAGER_REPO" --squash
```

Never merge or deploy because of an ordinary PR comment, CI completion, or label alone. Get explicit authorization for destructive or production changes.

## Reports

Report only verified facts: action requested; command/API operation and exact result; PR or issue URL; approval author and comment body; merge SHA or merge API output; test command, exit code, and output; deployment configuration changed; blockers and next human action. Use the template in `references/workflow.md`.
