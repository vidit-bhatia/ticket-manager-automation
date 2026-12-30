---
name: ticket-manager
description: Safely operate the ticket-manager workflow in GitHub: select one ready ticket, post a final implementation plan, require separate human approval, create a feature branch per ticket and open its PRs into that branch in the required order (failing tests before implementation), open one PR from the feature branch to the default branch when both are merged, merge approved work, update deployment configuration, run dev E2E tests, and publish verifiable reports. Works in Claude Code (local gh, git, gstack) and Claude Desktop (GitHub connector or code execution).
---

# Ticket Manager

Use this skill to run one governed stage of the ticket-manager workflow. Never improvise an approval or claim a merge, deployment, or test result without command or API output.

## Configuration

Resolve these before acting, and ask for any that are missing:

- `TICKET_MANAGER_REPO`: GitHub `owner/repo` (no default; always ask if unset)
- `TICKET_MANAGER_QUERY`: GitHub issue search (default `is:open label:ready-to-plan`)
- `TICKET_MANAGER_SPEED`: maximum number of new tickets one run picks up per day (default `1`, maximum `10`). It must be a whole number from 1 to 10. Reject `0`, negatives, decimals, text, or anything above 10 with a clear error, and pick nothing; never round or guess.
- `TICKET_MANAGER_E2E_CMD`: dev E2E command (optional; auto-detected when unset)
- `TICKET_MANAGER_E2E_ENV`: target environment (default `dev`)
- `DEPLOYMENT_CONFIG_PATH`: deployment configuration file to update (optional; auto-detected when unset)

Do not assume a repository or query when it is ambiguous. An explicit env var always wins over auto-detection.

## Auto-detecting test and deploy setup

When `TICKET_MANAGER_E2E_CMD` or `DEPLOYMENT_CONFIG_PATH` is unset, inspect the target repository before stage 3 and record what you found and why in the plan comment:

1. **E2E command.** Look, in order, at: `package.json` scripts in the root and in workspace folders (`test:e2e`, `e2e`, `test:integration`, then `test`); Playwright/Cypress configs (`playwright.config.*`, `cypress.config.*`); `Makefile` targets (`e2e`, `test`); and the test steps in `.github/workflows/*.yml`. Prefer the command CI already runs. For a monorepo, run the command in the folder that owns the changed code.
2. **Deploy config.** Look at `.github/workflows/deploy*.yml` and the files they reference, plus common files such as `app.yaml`, `cloudbuild.yaml`, `firebase.json`, `vercel.json`, `fly.toml`, `Dockerfile`, `docker-compose*.yml`, `k8s/`, `helm/`, and `config/deployment.*`. Change deploy config only when the approved plan says the ticket needs it.
3. **Nothing found.** If no E2E command is found, run the best unit/integration test command instead and say so. If no deploy config or deploy workflow is found, skip the deploy step and report "skipped: no deploy config detected". Never invent a command or a file.

## Tool boundary

- **Claude Code:** requires authenticated `gh` and `git`, the gstack Claude skills (`/ship`, `/review`, `/land-and-deploy`, `/plan-eng-review`) when installed, and the target repository's test toolchain. Run commands directly and report their real output.
- **Claude Desktop:** works only when GitHub access is available through an enabled connector/MCP server or code execution. This package contains no GitHub client or executable tools.
- In either environment, never claim an operation succeeded unless the tool returned a successful result.

Follow `references/workflow.md` for the complete state machine, evidence rules, and report template.

## Workflow and safety gates

1. Pick up to `TICKET_MANAGER_SPEED` issues per run per day, in the order the configured query returns them. Skip issues that already carry `awaiting-plan-approval`, `plan-approved`, `test-pr-created`, `impl-pr-created`, `feature-pr-created`, or `deployed`. To enforce the per-day limit:
   - Before picking, count the tickets already picked today. A ticket counts when its `awaiting-plan-approval` label was added today, judged by the label event's timestamp on the current **UTC** calendar day (see the commands below).
   - Pick at most `TICKET_MANAGER_SPEED - already_picked_today`. If that is 0 or less, pick nothing and report `daily speed limit reached (N/N)` (already picked / speed).
   - Count again right before posting each plan, and stop if the limit has been reached in the meantime.
2. For each picked issue, generate its own implementation plan and post it as one comment on that issue, then label the issue `awaiting-plan-approval`.
3. Stop. For each ticket, a human must reply on that issue with a separate comment whose body, after trimming whitespace, is exactly `approved`. Speed never batches approvals: one approval covers only its own ticket. Later stages (test PR, implementation PR, feature PR, merge and deploy) still handle one ticket at a time.
4. Verify the approval from issue comment data, including author and timestamp.
5. Only after that approval, create the feature branch `gstack/ticket-{issue}-feature` from the default branch and push it. The test and implementation PRs go **into this feature branch**, never into the default branch.
6. Create the test PR into the feature branch. Run the ticket's tests before opening it, and record the command, exit code and output. They must fail because the feature is missing. If they pass, or fail because of a setup, import or syntax error, fix the tests first.
7. Wait until a human merges the test PR. Verify that it is merged and that its base was the feature branch.
8. Only after the test PR merge, create the implementation branch from the updated feature branch and open the implementation PR into the feature branch. The same test command must now exit 0. Do not weaken, skip or delete tests to make them pass.
9. Wait until a human merges the implementation PR into the feature branch and verify it the same way. Then update the feature branch, rerun the tests, and open the feature PR from the feature branch into the default branch. This is the only PR of the ticket that targets the default branch.
10. Merge the feature PR only when it has required approvals, passing required checks, is mergeable, and has no conflicts. If merging to the default branch triggers a production deploy (a deploy workflow runs on push to it), stop and ask the human to confirm the production deploy in this conversation before merging.
11. Resolve conflicts only when the resolution is safe and verifiable; otherwise report the exact blocker and stop. Never silently discard changes.
12. After the feature PR merge is verified, update deployment configuration, run the configured dev E2E command keeping stdout/stderr and exit code, and publish a report. Only then is the ticket done.

## Approval rule

The approval comment must be:

- A separate comment posted after the final plan comment.
- Authored by a human (not the assistant, a bot, or an automation).
- Literally `approved` after trimming whitespace. Use exact comparison, not a substring search.

Do not accept "looks good", "lgtm", "approved except...", or approval inside the plan comment. Do not infer approval from labels alone. If the author cannot be verified as human, stop.

## Claude Code commands

```bash
gh issue list --repo "$TICKET_MANAGER_REPO" --search "$TICKET_MANAGER_QUERY" --limit 50 --json number,title,url,body,labels
# Tickets already picked today (UTC): issues updated today whose awaiting-plan-approval label was added today
TODAY="$(date -u +%Y-%m-%d)"
gh issue list --repo "$TICKET_MANAGER_REPO" --state all --search "updated:>=$TODAY" --limit 100 --json number --jq '.[].number'
gh api --paginate "repos/$TICKET_MANAGER_REPO/issues/ISSUE_NUMBER/events?per_page=100" \
  --jq '.[] | select(.event == "labeled" and .label.name == "awaiting-plan-approval") | .created_at'
gh issue view ISSUE_NUMBER --repo "$TICKET_MANAGER_REPO" --json number,title,url,body,labels,comments
gh issue comment ISSUE_NUMBER --repo "$TICKET_MANAGER_REPO" --body-file PLAN_FILE
```

Use the gstack Claude skills where they cover a step, and plain `git`/`gh` where they do not. gstack is a set of Claude Code skills, not a CLI: invoke them as skills, never as a `gstack` shell command.

Branch names are `gstack/ticket-{issue}-feature`, `gstack/ticket-{issue}-test` and `gstack/ticket-{issue}-impl`. The test and implementation PRs must have the feature branch as their base. `/ship` may choose the default branch, so check `baseRefName` after opening a PR and correct it with `gh pr edit PR_NUMBER --base gstack/ticket-{issue}-feature`. The test PR may contain only test files.

| Step | gstack skill | Fallback without gstack |
|---|---|---|
| Review the plan before posting | `/plan-eng-review` | Self-review against the plan checklist in `references/workflow.md` |
| Open the test or implementation PR | `/ship`, with base `gstack/ticket-{issue}-feature` | `git push -u origin BRANCH` then `gh pr create --base gstack/ticket-{issue}-feature` |
| Open the feature PR | `/ship` on branch `gstack/ticket-{issue}-feature`, with the default branch as base | `gh pr create --base DEFAULT_BRANCH --head gstack/ticket-{issue}-feature` |
| Review a PR before merge | `/review` | `gh pr diff` and a manual review |
| Merge the feature PR and deploy | `/land-and-deploy`, only after every merge gate below is verified | `gh pr merge --squash` |

`/ship` may bump `VERSION` and `CHANGELOG.md`; keep that only if the target repo uses them. Do not let any gstack skill skip this skill's gates: approval, test-PR-before-implementation order, the feature-branch base, and merge checks still apply.

After the approval is verified, create the feature branch and the test PR:

```bash
FEATURE="gstack/ticket-ISSUE-feature"
DEFAULT_BRANCH="$(gh repo view "$TICKET_MANAGER_REPO" --json defaultBranchRef --jq .defaultBranchRef.name)"
git fetch origin
git switch --no-track --create "$FEATURE" "origin/$DEFAULT_BRANCH" && git push -u origin "$FEATURE"
git switch --create "gstack/ticket-ISSUE-test"
# make test-only changes, run the ticket's tests (must FAIL), commit
git push -u origin HEAD
gh pr create --repo "$TICKET_MANAGER_REPO" --base "$FEATURE" --fill
```

After the test PR merge into the feature branch is verified:

```bash
FEATURE="gstack/ticket-ISSUE-feature"
gh pr view TEST_PR --repo "$TICKET_MANAGER_REPO" --json state,mergedAt,baseRefName   # MERGED, base is $FEATURE
git fetch origin && git switch "$FEATURE" && git pull --ff-only
git switch --create "gstack/ticket-ISSUE-impl"
# implement, run the same tests (must PASS), commit
git push -u origin HEAD
gh pr create --repo "$TICKET_MANAGER_REPO" --base "$FEATURE" --fill
```

After the implementation PR merge into the feature branch is verified:

```bash
FEATURE="gstack/ticket-ISSUE-feature"
DEFAULT_BRANCH="$(gh repo view "$TICKET_MANAGER_REPO" --json defaultBranchRef --jq .defaultBranchRef.name)"
gh pr view IMPL_PR --repo "$TICKET_MANAGER_REPO" --json state,mergedAt,baseRefName   # MERGED, base is $FEATURE
git fetch origin && git switch "$FEATURE" && git pull --ff-only
# rerun the tests (must PASS)
gh pr create --repo "$TICKET_MANAGER_REPO" --base "$DEFAULT_BRANCH" --head "$FEATURE" --title "Ticket #ISSUE" --body "Closes #ISSUE"
gh pr view PR_NUMBER --repo "$TICKET_MANAGER_REPO" --json number,title,state,isDraft,baseRefName,mergeStateStatus,reviewDecision,statusCheckRollup
# only when the gates pass: /land-and-deploy (or: gh pr merge PR_NUMBER --repo "$TICKET_MANAGER_REPO" --squash)
```

Labels track progress: `plan-approved` after verified approval, `test-pr-created`, `impl-pr-created` and `feature-pr-created` when those PRs open, `deployed` after a verified merge of the feature PR.

Never merge or deploy because of an ordinary PR comment, CI completion, or label alone. Get explicit authorization for destructive or production changes.

## Reports

Report only verified facts. For a picking run, list each picked ticket (number, title, URL, plan comment URL) and end with the line `speed: picked X of SPEED (Y already picked today)`, or `daily speed limit reached (N/N)` when nothing could be picked. For every stage: action requested; command/API operation and exact result; PR or issue URL; approval author and comment body; merge SHA or merge API output; test command, exit code, and output; deployment configuration changed; blockers and next human action. Use the template in `references/workflow.md`.
