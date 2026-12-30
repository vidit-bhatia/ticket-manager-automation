# Ticket Manager Workflow Reference

## Stage gates

### 1. Select

Run issue search once per invocation:

```text
repo:<owner>/<repo> <TICKET_MANAGER_QUERY>
```

Select up to `TICKET_MANAGER_SPEED` open issues (default 1, maximum 10) per run per day, in the search's result order. Exclude issues already associated with a plan or active PR unless the user explicitly resumes that ticket.

Daily limit, in UTC calendar days:

1. Count `already_picked_today`: issues whose `awaiting-plan-approval` label event has a `created_at` on today's UTC date.
2. `remaining = TICKET_MANAGER_SPEED - already_picked_today`. If `remaining <= 0`, select nothing and report `daily speed limit reached (N/N)`.
3. Otherwise select at most `remaining` issues. Recount before posting each plan.

An invalid speed (0, negative, non-integer, text, or above 10) is a configuration error: report it and select nothing.

Every selected ticket goes through stages 2 to 9 on its own: its own plan comment, its own separate human approval, and its own PRs. Speed changes only how many tickets enter stage 2 per day.

### 2. Plan

Fetch the issue title, body, labels, comments, assignees, linked PRs, and acceptance criteria. Produce objective, scope, desired behavior, files/packages likely to change, implementation steps, test cases, deployment config changes, risks, rollback, and required verification evidence.

Post the plan as one final comment. Do not append `approved` to that comment. Apply or report `awaiting-plan-approval` without creating PRs.

### 3. Verify approval

Fetch comments in chronological order. Locate a comment whose `body.trim()` equals `approved` and whose timestamp is after the final plan comment.

Confirm the author is a human. If author identity cannot be verified, stop. Never treat the skill's own or an automation's comment as approval.

### 4. Create feature branch

After exact approval, create `gstack/ticket-{issue}-feature` from the default branch and push it to origin. The test and implementation PRs for this ticket target this feature branch, never the default branch.

### 5. Test PR (tests fail)

Create `gstack/ticket-{issue}-test` from the feature branch and add test-only changes. Run the ticket's tests and record the command, exit code and output. They must fail because the feature is missing; a setup, import or syntax error does not count. Open a PR into the feature branch with the gstack `/ship` skill (or `gh pr create --base`), and report its URL and branch. Do not create or start the implementation PR in this stage.

### 6. Test merge, then implementation PR (tests pass)

Wait for the test PR to be merged, then verify the merged state and that its base was the feature branch. Only then create `gstack/ticket-{issue}-impl` from the updated feature branch and implement. The same test command must exit 0, without weakening, skipping or deleting tests. Open the PR into the feature branch with `/ship` (or `gh pr create --base`). Link it to the merged test PR and approved plan.

### 7. Feature PR to the default branch

Verify that the implementation PR is merged and that its base was the feature branch. Update the feature branch, rerun the tests, and open a PR from the feature branch to the default branch with `Closes #{issue}`. No other PR of the ticket may target the default branch.

### 8. Merge and deploy

Stop if the feature PR is not mergeable, required checks are pending/failing, required approvals are missing, or conflicts exist. If the merge triggers a production deploy, get human confirmation first.

Resolve conflicts only safely with exact commands and rerun tests. Otherwise report the blocker and stop.

Capture merge command/API call, exit status, merge SHA when returned, and deletion status. Resolve the E2E command and deploy config (env vars first, then auto-detection as described in SKILL.md). Update deployment configuration only if the plan requires it and a config was found; otherwise record the deploy step as skipped with the reason. Run the E2E command. Capture stdout/stderr and exit code; failure is not success.

### 9. Report

```markdown
## Ticket Manager Report
- Tickets picked this run (number, title, plan comment):
- Speed: `speed: picked X of SPEED (Y already picked today)` or `daily speed limit reached (N/N)`
- Ticket:
- Plan comment:
- Human approval:
- Feature branch:
- Test PR (base, merged):
- Failing test run (command, exit code):
- Implementation PR (base, merged):
- Passing test run (command, exit code):
- Feature PR:
- Merge verification:
- Deployment config:
- Dev E2E command (and how it was detected):
- Dev E2E exit code:
- Dev E2E evidence:
- Deployment status:
- Blockers:
- Next human action:
```
