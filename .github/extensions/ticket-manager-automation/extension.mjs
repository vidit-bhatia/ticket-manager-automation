// Extension: ticket-manager-automation (GitHub Copilot)
// Same workflow and gates as the Claude skill in skills/ticket-manager/SKILL.md:
// pick up to TICKET_MANAGER_SPEED tickets per run per day -> post one plan per ticket -> separate human "approved" comment -> test PR -> test PR merged
// -> implementation PR -> merge only when gates pass (and the human confirms a production deploy)
// -> run detected tests -> report. Copilot cannot run gstack's Claude skills, so PR steps use git and gh.
// All logic that can be tested without GitHub lives in ./lib.mjs.

import { joinSession } from "@github/copilot-sdk/extension";
import {
  LABELS, PLAN_MARKER, APPROVAL_TEXT, DEFAULT_SPEED, MAX_SPEED, SPEED_TIMEZONE,
  branchName, run, ghJson, resolveConfig, findApproval, evaluateMergeGates, detectSetup,
  utcDay, ticketsPickedToday, planPick, speedLimitLine, mergedInto, checkTestPhase,
} from "./lib.mjs";

const TEST_FILE_PATTERN = /(^|\/)(tests?|__tests__|spec|e2e|cypress|playwright)\/|\.(test|spec|e2e)\.[cm]?[jt]sx?$/i;

function fail(error, extra = {}) {
  return { success: false, error, ...extra };
}

async function addLabel(repo, issue, label) {
  const r = await run("gh", ["issue", "edit", String(issue), "--repo", repo, "--add-label", label]);
  return r.ok ? null : `Could not add label "${label}" (create it in the repo if missing): ${r.stderr.trim()}`;
}

async function removeLabel(repo, issue, label) {
  await run("gh", ["issue", "edit", String(issue), "--repo", repo, "--remove-label", label]);
}

async function issueComments(repo, issue) {
  return ghJson(["api", "--paginate", `repos/${repo}/issues/${issue}/comments?per_page=100`]).then((x) => x || []);
}

// Issues whose awaiting-plan-approval label was added today (UTC): the tickets already picked today.
async function pickedToday(repo, now = new Date()) {
  const day = utcDay(now);
  const updated = await ghJson(["issue", "list", "--repo", repo, "--state", "all", "--search", `updated:>=${day}`, "--limit", "100", "--json", "number"]);
  const eventsByIssue = {};
  for (const { number } of updated || []) {
    eventsByIssue[number] = await ghJson(["api", "--paginate", `repos/${repo}/issues/${number}/events?per_page=100`]).then((x) => x || []);
  }
  return ticketsPickedToday(eventsByIssue, now);
}

async function defaultBranch(repo) {
  const r = await ghJson(["repo", "view", repo, "--json", "defaultBranchRef"]);
  return r.defaultBranchRef.name;
}

async function findPrForBranch(repo, head, state = "all") {
  const prs = await ghJson(["pr", "list", "--repo", repo, "--head", head, "--state", state, "--json", "number,url,state,mergedAt,mergeCommit,baseRefName"]);
  return prs[0] || null;
}

async function requireApproval(repo, issue) {
  const result = findApproval(await issueComments(repo, issue));
  return result;
}

// Verify the local checkout is on the expected branch and return its changed files vs the base.
async function inspectBranch(workdir, expected, base) {
  const head = await run("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: workdir });
  if (!head.ok) return { error: `Not a git checkout: ${workdir}` };
  if (head.stdout.trim() !== expected) return { error: `Checkout is on "${head.stdout.trim()}", expected "${expected}". Create it with: git switch --create ${expected}` };
  const dirty = await run("git", ["status", "--porcelain"], { cwd: workdir });
  if (dirty.stdout.trim()) return { error: "Uncommitted changes in the checkout. Commit them first." };
  await run("git", ["fetch", "origin", base], { cwd: workdir });
  const diff = await run("git", ["diff", "--name-only", `origin/${base}...HEAD`], { cwd: workdir });
  if (!diff.ok) return { error: `git diff failed: ${diff.stderr.trim()}` };
  const files = diff.stdout.split("\n").filter(Boolean);
  if (!files.length) return { error: `No commits on ${expected} ahead of origin/${base}.` };
  return { files };
}

async function pushAndOpenPr({ repo, workdir, branch, base, title, body }) {
  const existing = await findPrForBranch(repo, branch, "open");
  const push = await run("git", ["push", "-u", "origin", branch], { cwd: workdir });
  if (!push.ok) return fail(`git push failed: ${push.stderr.trim()}`);
  if (existing) return { success: true, pr: existing, reused: true };
  const create = await run("gh", ["pr", "create", "--repo", repo, "--base", base, "--head", branch, "--title", title, "--body", body], { cwd: workdir });
  if (!create.ok) return fail(`gh pr create failed: ${create.stderr.trim()}`);
  const pr = await findPrForBranch(repo, branch, "open");
  return { success: true, pr };
}

// Create gstack/ticket-N-feature from the default branch if it does not exist yet.
async function ensureFeatureBranch(workdir, feature, base) {
  const found = await run("git", ["ls-remote", "--exit-code", "--heads", "origin", feature], { cwd: workdir });
  if (found.ok) return null;
  if (found.exitCode !== 2) return `git ls-remote failed: ${found.stderr.trim()}`;
  const fetched = await run("git", ["fetch", "origin", base], { cwd: workdir });
  if (!fetched.ok) return `git fetch failed: ${fetched.stderr.trim()}`;
  const push = await run("git", ["push", "origin", `refs/remotes/origin/${base}:refs/heads/${feature}`], { cwd: workdir });
  return push.ok ? null : `Could not create ${feature}: ${push.stderr.trim()}`;
}

async function runTicketTests(workdir, command, expected) {
  if (!command) return { ok: false, reason: "Pass testCommand: the command that runs this ticket's tests." };
  const r = await run("sh", ["-c", command], { cwd: workdir, env: { ...process.env, CI: "true" } });
  return { ...checkTestPhase(expected, r.exitCode), command, exitCode: r.exitCode, output: (r.stdout + r.stderr).slice(-20000) };
}

// ---------- tools ----------

async function pickTicket(args) {
  try {
    const cfg = resolveConfig(args);
    const already = await pickedToday(cfg.repo);
    const issues = await ghJson(["issue", "list", "--repo", cfg.repo, "--search", cfg.query, "--limit", "50", "--json", "number,title,url,labels"]);
    const pick = planPick({ issues, speed: cfg.speed, pickedToday: already.length });
    const base = { success: true, speed: cfg.speed, pickedToday: already, timezone: SPEED_TIMEZONE, tickets: pick.tickets, ticket: pick.tickets[0] || null, report: pick.report };
    if (pick.limitReached) return { ...base, message: `Picked nothing: ${pick.report}.` };
    if (!pick.tickets.length) return { ...base, message: `No ticket matching "${cfg.query}" that is not already in progress. ${pick.report}` };
    const list = pick.tickets.map((t) => `#${t.number}: ${t.title}`).join("; ");
    return { ...base, message: `Picked ${list}. ${pick.report}. For each ticket separately: get-ticket-context, write its plan, then post-plan. Each ticket needs its own human approval.` };
  } catch (e) { return fail(e.message); }
}

async function getTicketContext(args) {
  try {
    const cfg = resolveConfig(args);
    const issue = await ghJson(["issue", "view", String(args.issue), "--repo", cfg.repo, "--json", "number,title,url,body,labels,assignees,comments"]);
    const base = await defaultBranch(cfg.repo);
    const setup = args.workdir ? detectSetup(args.workdir, cfg, base) : null;
    return {
      success: true,
      issue,
      defaultBranch: base,
      detectedSetup: setup,
      instructions: [
        "Write one implementation plan covering: objective, scope, files likely to change, implementation steps, test cases, deploy config changes, risks, rollback, and the verification evidence you will collect.",
        "Say which test command and deploy setup were detected and why (detectedSetup). If none, say deploy will be skipped.",
        "Post it with post-plan. Then stop: do not create PRs until check-approval passes.",
      ],
      ...(setup ? {} : { note: "Pass workdir (a local checkout of the repo) to auto-detect the test command and deploy setup." }),
    };
  } catch (e) { return fail(e.message); }
}

async function postPlan(args) {
  try {
    const cfg = resolveConfig(args);
    const plan = String(args.plan || "").trim();
    if (plan.length < 200) return fail("Plan is too short. Write a real plan (see get-ticket-context instructions).");
    for (const word of ["test", "rollback"]) {
      if (!plan.toLowerCase().includes(word)) return fail(`Plan must include a ${word} section.`);
    }
    if (/^\s*approved\s*$/im.test(plan)) return fail(`The plan must not contain a line that says "${APPROVAL_TEXT}".`);
    // Enforce the daily speed limit again at the moment a new ticket is taken on.
    const already = await pickedToday(cfg.repo);
    if (!already.includes(Number(args.issue)) && already.length >= cfg.speed) {
      return fail(`Blocked: ${speedLimitLine(already.length, cfg.speed)}. Raise TICKET_MANAGER_SPEED or wait for the next UTC day.`, { gate: "speed" });
    }
    const body = `${PLAN_MARKER}\n${plan}\n\n---\nTo approve, reply with a separate comment whose entire text is \`${APPROVAL_TEXT}\`.`;
    const r = await run("gh", ["issue", "comment", String(args.issue), "--repo", cfg.repo, "--body", body]);
    if (!r.ok) return fail(`gh issue comment failed: ${r.stderr.trim()}`);
    const warning = await addLabel(cfg.repo, args.issue, LABELS.awaiting);
    return { success: true, commentUrl: r.stdout.trim(), warning, message: "Plan posted. Stop here until a human comments exactly \"approved\"." };
  } catch (e) { return fail(e.message); }
}

async function checkApproval(args) {
  try {
    const cfg = resolveConfig(args);
    const result = await requireApproval(cfg.repo, args.issue);
    if (result.approved) await addLabel(cfg.repo, args.issue, LABELS.approved);
    return { success: true, ...result };
  } catch (e) { return fail(e.message); }
}

async function createTestPr(args) {
  try {
    const cfg = resolveConfig(args);
    const approval = await requireApproval(cfg.repo, args.issue);
    if (!approval.approved) return fail(`Blocked: ${approval.reason}`, { gate: "approval" });
    const base = branchName(args.issue, "feature");
    const branchError = await ensureFeatureBranch(args.workdir, base, await defaultBranch(cfg.repo));
    if (branchError) return fail(branchError);
    const branch = branchName(args.issue, "test");
    const info = await inspectBranch(args.workdir, branch, base);
    if (info.error) return fail(info.error);
    const nonTest = info.files.filter((f) => !TEST_FILE_PATTERN.test(f));
    if (nonTest.length) return fail("The test PR may contain only test changes.", { nonTestFiles: nonTest });
    const red = await runTicketTests(args.workdir, args.testCommand, "red");
    if (!red.ok) return fail(`Blocked: ${red.reason}`, { gate: "tests-red", tests: red });
    const body = `Test cases for #${args.issue}.\n\nPlan: ${approval.plan.url}\nApproved by @${approval.approval.author}: ${approval.approval.url}\n\nExpected to fail until the implementation lands: \`${red.command}\` exited ${red.exitCode}.\nThis PR merges into ${base}, not the default branch.`;
    const pr = await pushAndOpenPr({ repo: cfg.repo, workdir: args.workdir, branch, base, title: args.title || `test: cases for #${args.issue}`, body });
    if (!pr.success) return pr;
    await addLabel(cfg.repo, args.issue, LABELS.testPr);
    return { ...pr, files: info.files, tests: red, message: "Test PR open. Check that the output shows failed assertions for this feature, not a setup error. Next: a human reviews and merges it; then create-impl-pr." };
  } catch (e) { return fail(e.message); }
}

async function createImplPr(args) {
  try {
    const cfg = resolveConfig(args);
    const approval = await requireApproval(cfg.repo, args.issue);
    if (!approval.approved) return fail(`Blocked: ${approval.reason}`, { gate: "approval" });
    const base = branchName(args.issue, "feature");
    const testPr = await findPrForBranch(cfg.repo, branchName(args.issue, "test"));
    if (!mergedInto(testPr, base)) return fail(`Blocked: the test PR is not merged into ${base} yet.`, { gate: "test-pr-merged", testPr });
    const branch = branchName(args.issue, "impl");
    const info = await inspectBranch(args.workdir, branch, base);
    if (info.error) return fail(info.error);
    const green = await runTicketTests(args.workdir, args.testCommand, "green");
    if (!green.ok) return fail(`Blocked: ${green.reason}`, { gate: "tests-green", tests: green });
    const body = `Implements #${args.issue}.\n\nPlan: ${approval.plan.url}\nApproved by @${approval.approval.author}: ${approval.approval.url}\nTests merged in ${testPr.url}`;
    const pr = await pushAndOpenPr({ repo: cfg.repo, workdir: args.workdir, branch, base, title: args.title || `Implement #${args.issue}`, body });
    if (!pr.success) return pr;
    await addLabel(cfg.repo, args.issue, LABELS.implPr);
    return { ...pr, files: info.files, tests: green, message: "Implementation PR open. Next: a human reviews and merges it into the feature branch; then create-feature-pr." };
  } catch (e) { return fail(e.message); }
}

async function createFeaturePr(args) {
  try {
    const cfg = resolveConfig(args);
    const approval = await requireApproval(cfg.repo, args.issue);
    if (!approval.approved) return fail(`Blocked: ${approval.reason}`, { gate: "approval" });
    const branch = branchName(args.issue, "feature");
    const testPr = await findPrForBranch(cfg.repo, branchName(args.issue, "test"));
    const implPr = await findPrForBranch(cfg.repo, branchName(args.issue, "impl"));
    if (!mergedInto(testPr, branch)) return fail(`Blocked: the test PR is not merged into ${branch}.`, { gate: "test-pr-merged" });
    if (!mergedInto(implPr, branch)) return fail(`Blocked: the implementation PR is not merged into ${branch}.`, { gate: "impl-pr-merged" });
    const base = await defaultBranch(cfg.repo);
    const info = await inspectBranch(args.workdir, branch, base);
    if (info.error) return fail(info.error);
    const green = await runTicketTests(args.workdir, args.testCommand, "green");
    if (!green.ok) return fail(`Blocked: ${green.reason}`, { gate: "tests-green", tests: green });
    const body = `Closes #${args.issue}.\n\nPlan: ${approval.plan.url}\nTests: ${testPr.url}\nImplementation: ${implPr.url}\n\n\`${green.command}\` exited 0.`;
    const pr = await pushAndOpenPr({ repo: cfg.repo, workdir: args.workdir, branch, base, title: args.title || `Ticket #${args.issue}: tests and implementation`, body });
    if (!pr.success) return pr;
    await addLabel(cfg.repo, args.issue, LABELS.featurePr);
    return { ...pr, files: info.files, tests: green, message: "Feature PR open. Merge only via merge-and-deploy once reviews and checks pass." };
  } catch (e) { return fail(e.message); }
}

async function mergeAndDeploy(args) {
  try {
    const cfg = resolveConfig(args);
    const pr = await ghJson(["pr", "view", String(args.pr), "--repo", cfg.repo, "--json",
      "number,url,state,isDraft,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,headRefName,headRefOid,baseRefName"]);
    const m = pr.headRefName.match(/^gstack\/ticket-(\d+)-feature$/);
    if (!m) return fail(`PR head ${pr.headRefName} is not a feature branch (gstack/ticket-N-feature).`);
    if (pr.baseRefName !== await defaultBranch(cfg.repo)) return fail(`Feature PR targets ${pr.baseRefName}, not the default branch.`);
    const issue = Number(m[1]);
    const approval = await requireApproval(cfg.repo, issue);
    if (!approval.approved) return fail(`Blocked: ${approval.reason}`, { gate: "approval" });
    const testPr = await findPrForBranch(cfg.repo, branchName(issue, "test"));
    const implPr = await findPrForBranch(cfg.repo, branchName(issue, "impl"));
    if (!mergedInto(testPr, pr.headRefName)) return fail("Blocked: the test PR is not merged into the feature branch.", { gate: "test-pr-merged" });
    if (!mergedInto(implPr, pr.headRefName)) return fail("Blocked: the implementation PR is not merged into the feature branch.", { gate: "impl-pr-merged" });
    const gates = evaluateMergeGates(pr);
    if (!gates.ok) return fail("Blocked: merge gates not met.", { gate: "merge", blockers: gates.blockers });
    if (!args.workdir) return fail("Pass workdir (a local checkout) so the deploy setup and tests can be detected and run.");
    const setup = detectSetup(args.workdir, cfg, pr.baseRefName);
    if (setup.deploy.mergeDeploysToProduction && args.confirmProductionDeploy !== true) {
      return fail("Blocked: merging this PR triggers a production deploy. Ask the human to confirm, then call again with confirmProductionDeploy: true.", {
        gate: "production-deploy-confirmation",
        deployWorkflows: setup.deploy.workflows.filter((w) => w.deploysOnMergeToDefaultBranch),
      });
    }
    const merge = await run("gh", ["pr", "merge", String(args.pr), "--repo", cfg.repo, "--squash", "--delete-branch", "--match-head-commit", pr.headRefOid]);
    if (!merge.ok) return fail(`gh pr merge failed: ${merge.stderr.trim()}`, { gate: "merge" });
    const merged = await ghJson(["pr", "view", String(args.pr), "--repo", cfg.repo, "--json", "state,mergedAt,mergeCommit"]);
    if (merged.state !== "MERGED") return fail(`Merge not confirmed: PR state is ${merged.state}.`);
    const sha = merged.mergeCommit && merged.mergeCommit.oid;

    // Bring the checkout to the merge commit and run the detected tests.
    await run("git", ["fetch", "origin", pr.baseRefName], { cwd: args.workdir });
    await run("git", ["switch", pr.baseRefName], { cwd: args.workdir });
    await run("git", ["merge", "--ff-only", `origin/${pr.baseRefName}`], { cwd: args.workdir });
    const tests = [];
    for (const c of (setup.e2e && setup.e2e.commands) || []) {
      const [cmd, ...rest] = c.argv;
      const r = await run(cmd, rest, { cwd: `${args.workdir}/${c.cwd}`, env: { ...process.env, CI: "true" } });
      tests.push({ command: c.command, cwd: c.cwd, source: c.source, exitCode: r.exitCode, passed: r.ok, output: (r.stdout + r.stderr).slice(-20000) });
    }
    const runs = sha ? await ghJson(["run", "list", "--repo", cfg.repo, "--commit", sha, "--json", "name,status,conclusion,url"]).catch(() => []) : [];
    if (sha) await addLabel(cfg.repo, issue, LABELS.deployed);
    await removeLabel(cfg.repo, issue, LABELS.awaiting);

    const testLine = tests.length
      ? tests.map((t) => `\`${t.command}\` in \`${t.cwd}\` → exit ${t.exitCode} (${t.passed ? "passed" : "FAILED"})`).join("; ")
      : "none detected";
    const deployLine = setup.deploy.skipped
      ? "skipped: no deploy config detected"
      : `deploy workflows: ${setup.deploy.workflows.map((w) => w.file).join(", ") || "none"}; runs for merge commit: ${runs.map((r) => `${r.name} ${r.status}/${r.conclusion || "-"}`).join(", ") || "none yet"}`;
    const report = [
      "## Ticket Manager Report",
      `- Ticket: #${issue}`,
      `- Plan comment: ${approval.plan.url}`,
      `- Human approval: @${approval.approval.author} "${approval.approval.body.trim()}" ${approval.approval.url}`,
      `- Test PR: ${testPr.url} (merged ${testPr.mergedAt})`,
      `- Implementation PR: ${implPr.url} (merged ${implPr.mergedAt})`,
      `- Feature PR: ${pr.url}`,
      `- Merge verification: state MERGED, commit ${sha || "unknown"}`,
      `- Deployment: ${deployLine}`,
      `- Tests (${setup.e2e && setup.e2e.isTrueE2E ? "E2E" : "fallback, no E2E script found"}): ${testLine}`,
      `- Blockers: ${tests.some((t) => !t.passed) ? "test failures, see output" : "none"}`,
      `- Next human action: ${tests.some((t) => !t.passed) ? "investigate failing tests" : "verify the deployment"}`,
    ].join("\n");
    await run("gh", ["issue", "comment", String(issue), "--repo", cfg.repo, "--body", report]);
    return { success: tests.every((t) => t.passed), mergeCommit: sha, tests, workflowRuns: runs, report };
  } catch (e) { return fail(e.message); }
}

async function getStatus(args) {
  try {
    const cfg = resolveConfig(args);
    if (args.issue) {
      const issue = await ghJson(["issue", "view", String(args.issue), "--repo", cfg.repo, "--json", "number,title,url,labels,state"]);
      const approval = findApproval(await issueComments(cfg.repo, args.issue));
      const testPr = await findPrForBranch(cfg.repo, branchName(args.issue, "test"));
      const implPr = await findPrForBranch(cfg.repo, branchName(args.issue, "impl"));
      const featurePr = await findPrForBranch(cfg.repo, branchName(args.issue, "feature"));
      return { success: true, issue, approval, testPr, implPr, featurePr };
    }
    const labels = Object.values(LABELS).join(",");
    const issues = await ghJson(["issue", "list", "--repo", cfg.repo, "--search", `label:${labels}`, "--state", "all", "--limit", "50", "--json", "number,title,labels,state"]);
    const byStage = Object.fromEntries(Object.values(LABELS).map((l) => [l, []]));
    for (const i of issues) {
      const names = i.labels.map((l) => l.name);
      const stage = [...Object.values(LABELS)].reverse().find((l) => names.includes(l));
      if (stage) byStage[stage].push({ number: i.number, title: i.title, state: i.state });
    }
    return { success: true, byStage };
  } catch (e) { return fail(e.message); }
}

// ---------- registration ----------

const repo = { type: "string", description: "GitHub repository owner/repo. Defaults to TICKET_MANAGER_REPO." };
const issue = { type: "number", description: "Issue number" };
const testCommand = { type: "string", description: "Command that runs this ticket's tests, from the workdir root" };
const workdir = { type: "string", description: "Absolute path to a local checkout of the repository" };

await joinSession({
  tools: [
    { name: "pick-ticket", description: "Pick up to speed open issues matching the query that are not already in progress, minus the tickets already picked today (UTC). Read-only.",
      parameters: { type: "object", properties: { repo, filter: { type: "string", description: "Issue search (default is:open label:ready-to-plan)" },
        speed: { type: "integer", minimum: 1, maximum: MAX_SPEED, description: `Max new tickets per run per day, 1-${MAX_SPEED}. Defaults to TICKET_MANAGER_SPEED, else ${DEFAULT_SPEED}.` } } }, handler: pickTicket },
    { name: "get-ticket-context", description: "Fetch the issue, its comments, and the auto-detected test command and deploy setup, so you can write the plan.",
      parameters: { type: "object", properties: { repo, issue, workdir }, required: ["issue"] }, handler: getTicketContext },
    { name: "post-plan", description: "Post the implementation plan you wrote as one issue comment and label the issue awaiting-plan-approval. Then stop.",
      parameters: { type: "object", properties: { repo, issue, plan: { type: "string", description: "Full plan in Markdown" },
        speed: { type: "integer", minimum: 1, maximum: MAX_SPEED, description: "Same speed as pick-ticket, so the daily limit is enforced here too." } }, required: ["issue", "plan"] }, handler: postPlan },
    { name: "check-approval", description: `Verify that a human (not a bot) posted a separate comment exactly "${APPROVAL_TEXT}" after the latest plan comment.`,
      parameters: { type: "object", properties: { repo, issue }, required: ["issue"] }, handler: checkApproval },
    { name: "create-test-pr", description: "After approval, push the committed test-only changes on gstack/ticket-{issue}-test and open the test PR into gstack/ticket-{issue}-feature. The tests must fail.",
      parameters: { type: "object", properties: { repo, issue, workdir, testCommand, title: { type: "string" } }, required: ["issue", "workdir", "testCommand"] }, handler: createTestPr },
    { name: "create-impl-pr", description: "After the test PR is merged, push gstack/ticket-{issue}-impl and open the implementation PR into gstack/ticket-{issue}-feature. The tests must pass.",
      parameters: { type: "object", properties: { repo, issue, workdir, testCommand, title: { type: "string" } }, required: ["issue", "workdir", "testCommand"] }, handler: createImplPr },
    { name: "create-feature-pr", description: "After the test and implementation PRs are merged into the feature branch, open the feature PR into the default branch.",
      parameters: { type: "object", properties: { repo, issue, workdir, testCommand, title: { type: "string" } }, required: ["issue", "workdir", "testCommand"] }, handler: createFeaturePr },
    { name: "merge-and-deploy", description: "Merge the feature PR into the default branch only if approval, test-PR and implementation-PR merges, reviews, checks and mergeability all pass. If merging triggers a production deploy, ask the human first and pass confirmProductionDeploy: true. Then run detected tests and post a report.",
      parameters: { type: "object", properties: { repo, pr: { type: "number", description: "Feature PR number" }, workdir,
        confirmProductionDeploy: { type: "boolean", description: "Set true only after the human explicitly confirmed the production deploy in this conversation" },
        env: { type: "string", enum: ["dev", "staging", "production"] } }, required: ["pr", "workdir"] }, handler: mergeAndDeploy },
    { name: "get-status", description: "Show where tickets are in the workflow, or the full state of one ticket.",
      parameters: { type: "object", properties: { repo, issue } }, handler: getStatus },
  ],
});
