import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as L from "../.github/extensions/ticket-manager-automation/lib.mjs";

const human = { login: "alice", type: "User" };
const bot = { login: "copilot[bot]", type: "Bot" };
const c = (id, body, user, t) => ({ id, body, user, created_at: `2026-01-01T00:00:0${t}Z`, html_url: `u${id}` });

test("approval: exact human comment after plan passes", () => {
  const r = L.findApproval([c(1, `${L.PLAN_MARKER}\nplan`, bot, 1), c(2, "  approved \n", human, 2)]);
  assert.equal(r.approved, true);
  assert.equal(r.approval.author, "alice");
});

test("approval: rejects near-misses, bots, and approval before the plan", () => {
  const plan = c(2, `${L.PLAN_MARKER}\nplan`, bot, 2);
  for (const body of ["lgtm", "Approved!", "approved except tests", "looks good, approved"]) {
    assert.equal(L.findApproval([plan, c(3, body, human, 3)]).approved, false, body);
  }
  assert.equal(L.findApproval([plan, c(3, "approved", bot, 3)]).approved, false, "bot");
  assert.equal(L.findApproval([c(1, "approved", human, 1), plan]).approved, false, "before plan");
  assert.equal(L.findApproval([c(1, "approved", human, 1)]).approved, false, "no plan");
});

test("approval: a newer plan resets approval", () => {
  const r = L.findApproval([c(1, `${L.PLAN_MARKER} v1`, bot, 1), c(2, "approved", human, 2), c(3, `${L.PLAN_MARKER} v2`, bot, 3)]);
  assert.equal(r.approved, false);
});

test("ticket selection skips in-flight issues", () => {
  const t = L.selectTicket([
    { number: 1, labels: [{ name: "ready-to-plan" }, { name: L.LABELS.awaiting }] },
    { number: 2, labels: [{ name: "ready-to-plan" }] },
  ]);
  assert.equal(t.number, 2);
  assert.equal(L.selectTicket([]), null);
});

test("merge gates", () => {
  const good = { state: "OPEN", isDraft: false, reviewDecision: "APPROVED", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN",
    statusCheckRollup: [{ name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }] };
  assert.equal(L.evaluateMergeGates(good).ok, true);
  assert.equal(L.evaluateMergeGates({ ...good, reviewDecision: "REVIEW_REQUIRED" }).ok, false);
  assert.equal(L.evaluateMergeGates({ ...good, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" }).ok, false);
  assert.equal(L.evaluateMergeGates({ ...good, isDraft: true }).ok, false);
  assert.equal(L.evaluateMergeGates({ ...good, statusCheckRollup: [{ name: "ci", status: "IN_PROGRESS" }] }).ok, false);
  assert.equal(L.evaluateMergeGates({ ...good, statusCheckRollup: [{ name: "ci", status: "COMPLETED", conclusion: "FAILURE" }] }).ok, false);
});

test("feature branch: PRs count only when merged into the feature branch", () => {
  const feature = L.branchName(7, "feature");
  assert.equal(feature, "gstack/ticket-7-feature");
  assert.equal(L.mergedInto({ mergedAt: "x", baseRefName: feature }, feature), true);
  assert.equal(L.mergedInto({ mergedAt: "x", baseRefName: "main" }, feature), false);
  assert.equal(L.mergedInto({ mergedAt: null, baseRefName: feature }, feature), false);
  assert.equal(L.mergedInto(null, feature), false);
});

test("test phases: red must fail, green must pass", () => {
  assert.equal(L.checkTestPhase("red", 1).ok, true);
  assert.equal(L.checkTestPhase("red", 0).ok, false);
  assert.equal(L.checkTestPhase("red", 127).ok, false);
  assert.equal(L.checkTestPhase("green", 0).ok, true);
  assert.equal(L.checkTestPhase("green", 1).ok, false);
});

test("config: no default repo", () => {
  assert.throws(() => L.resolveConfig({}, {}), /Repository not configured/);
  assert.equal(L.resolveConfig({}, { TICKET_MANAGER_REPO: "a/b" }).query, L.DEFAULT_QUERY);
});

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "tm-"));
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), typeof body === "string" ? body : JSON.stringify(body));
  }
  return root;
}

test("detect: monorepo test scripts and production deploy on push to main", () => {
  const root = fixture({
    "backend/package.json": { scripts: { test: "vitest" } },
    "frontend/package.json": { scripts: { test: "vitest run" } },
    "backend/firebase.json": "{}",
    ".github/workflows/deploy-frontend.yml": "name: Deploy\non:\n  push:\n    branches:\n      - main\n  pull_request:\njobs: {}\n",
  });
  const s = L.detectSetup(root, {}, "main");
  assert.deepEqual(s.e2e.commands.map((x) => x.cwd).sort(), ["backend", "frontend"]);
  assert.equal(s.e2e.isTrueE2E, false);
  assert.equal(s.deploy.mergeDeploysToProduction, true);
  assert.ok(s.deploy.configFiles.includes("backend/firebase.json"));
});

test("detect: e2e script wins; nothing to deploy is skipped", () => {
  const root = fixture({ "package.json": { scripts: { test: "jest", "test:e2e": "playwright test" } } });
  const s = L.detectSetup(root, {}, "main");
  assert.equal(s.e2e.commands[0].command, "npm run test:e2e");
  assert.equal(s.e2e.isTrueE2E, true);
  assert.equal(s.deploy.skipped, true);
});

test("detect: env override wins", () => {
  const root = fixture({ "package.json": { scripts: { test: "jest" } } });
  const s = L.detectSetup(root, { e2eCommand: "make e2e-dev" }, "main");
  assert.equal(s.e2e.commands[0].command, "make e2e-dev");
});

test("parity: Claude SKILL.md states the same rules as the Copilot extension", () => {
  const skill = readFileSync(new URL("../skills/ticket-manager/SKILL.md", import.meta.url), "utf8");
  assert.ok(skill.includes(`exactly \`${L.APPROVAL_TEXT}\``), "approval text");
  assert.ok(skill.includes(L.DEFAULT_QUERY), "default query");
  assert.ok(skill.includes("gstack/ticket-{issue}-test") && skill.includes("gstack/ticket-{issue}-impl") && skill.includes("gstack/ticket-{issue}-feature"), "branch names");
  assert.equal(L.branchName(7, "test"), "gstack/ticket-7-test");
  for (const s of L.E2E_SCRIPT_PRIORITY) assert.ok(skill.includes(`\`${s}\``), `e2e script ${s}`);
  for (const f of ["firebase.json", "vercel.json", "fly.toml", "config/deployment.*"]) assert.ok(skill.includes(f), `deploy file ${f}`);
  for (const l of L.IN_FLIGHT_LABELS) assert.ok(skill.includes(`\`${l}\``), `label ${l}`);
  assert.ok(/production deploy/i.test(skill) && /confirm/i.test(skill), "production deploy confirmation");
  assert.ok(skill.includes("skipped: no deploy config detected"), "deploy skip wording");
});

test("parity: every workflow tool is registered in the Copilot extension", () => {
  const ext = readFileSync(new URL("../.github/extensions/ticket-manager-automation/extension.mjs", import.meta.url), "utf8");
  const registered = [...ext.matchAll(/\{ name: "([a-z-]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(registered, [
    "check-approval", "create-feature-pr", "create-impl-pr", "create-test-pr", "get-status",
    "get-ticket-context", "merge-and-deploy", "pick-ticket", "post-plan",
  ]);
});

test("parity: leadership-work Claude and Copilot skills share stages and rules", () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
  const claude = read("../skills/leadership-work/SKILL.md");
  const copilot = read("../.github/skills/leadership-work/SKILL.md");
  const prompt = read("../.github/prompts/leadership-work.prompt.md");
  const headings = (s) => [...s.matchAll(/^#{1,3} .+$/gm)].map((m) => m[0]);
  const section = (s, h) => {
    const start = s.indexOf(`## ${h}\n`);
    assert.ok(start >= 0, `missing section ${h}`);
    const next = s.indexOf("\n## ", start + 1);
    return s.slice(start, next < 0 ? undefined : next).trim();
  };
  for (const s of [claude, copilot]) {
    assert.match(s, /^---\nname: leadership-work\ndescription: .+\n---/);
    for (const h of ["Stage 1: Turn the task into a prompt", "Stage 2: Plan", "Stage 3: Execute and deliver", "Routing", "Rules"]) {
      assert.ok(s.includes(`## ${h}\n`), `heading ${h}`);
    }
  }
  assert.deepEqual(headings(copilot), headings(claude), "same heading structure");
  for (const h of ["Stage 2: Plan", "Stage 3: Execute and deliver", "Rules"]) {
    assert.equal(section(copilot, h), section(claude, h), `section ${h} identical`);
  }
  assert.ok(prompt.includes(".github/skills/leadership-work/SKILL.md"), "prompt points at the Copilot skill");
  assert.match(prompt, /^---\n[\s\S]*agent: agent[\s\S]*---/);
});

test("parity: leadership-work Stage 0 project resolution matches on both platforms", () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
  const claude = read("../skills/leadership-work/SKILL.md");
  const copilot = read("../.github/skills/leadership-work/SKILL.md");
  const prompt = read("../.github/prompts/leadership-work.prompt.md");
  const stage0 = (s) => {
    const start = s.indexOf("## Stage 0: Resolve the project\n");
    assert.ok(start >= 0, "missing Stage 0");
    return s.slice(start, s.indexOf("\n## ", start + 1)).trim();
  };
  assert.equal(stage0(copilot), stage0(claude), "Stage 0 identical");
  for (const s of [claude, copilot]) {
    assert.ok(s.indexOf("## Stage 0") < s.indexOf("## Stage 1"), "Stage 0 before Stage 1");
    assert.ok(s.includes("Project: … (how it was chosen)"), "output template names the project");
    for (const k of ["LEADERSHIP_WORK_PROJECTS", "LEADERSHIP_WORK_PROJECT`", "~/.config/leadership-work/projects.yml", "Never fall back silently"]) {
      assert.ok(s.includes(k), `mentions ${k}`);
    }
  }
  const yClaude = read("../skills/leadership-work/references/projects.example.yml");
  const yCopilot = read("../.github/skills/leadership-work/references/projects.example.yml");
  assert.equal(yCopilot, yClaude, "projects.example.yml identical");
  assert.match(yClaude, /^projects:$/m);
  assert.match(yClaude, /^\s+schedules: \[/m);
  assert.ok(prompt.includes("${input:project:"), "prompt has a project input");
  assert.ok(/Stage 0/.test(prompt), "prompt mentions Stage 0");
});

test("speed: default 1, accepts 1-10, rejects 0, negatives, decimals, text and values above the cap", () => {
  assert.equal(L.DEFAULT_SPEED, 1);
  assert.equal(L.MAX_SPEED, 10);
  assert.equal(L.parseSpeed(undefined), 1);
  assert.equal(L.parseSpeed(""), 1);
  assert.equal(L.parseSpeed("3"), 3);
  assert.equal(L.parseSpeed(" 2 "), 2);
  assert.equal(L.parseSpeed(10), 10);
  for (const bad of [0, "0", -1, "-1", 1.5, "1.5", "abc", "2x", 11, "11", NaN]) {
    assert.throws(() => L.parseSpeed(bad), /TICKET_MANAGER_SPEED must be a whole number from 1 to 10/, String(bad));
  }
  assert.throws(() => L.parseSpeed(11), /above the maximum of 10/);
  assert.equal(L.resolveConfig({}, { TICKET_MANAGER_REPO: "a/b" }).speed, 1);
  assert.equal(L.resolveConfig({}, { TICKET_MANAGER_REPO: "a/b", TICKET_MANAGER_SPEED: "4" }).speed, 4);
  assert.equal(L.resolveConfig({ speed: 2 }, { TICKET_MANAGER_REPO: "a/b", TICKET_MANAGER_SPEED: "4" }).speed, 2, "tool param wins");
  assert.throws(() => L.resolveConfig({}, { TICKET_MANAGER_REPO: "a/b", TICKET_MANAGER_SPEED: "0" }), /must be a whole number/);
});

test("speed: picks min(speed - pickedToday, available) in query order, skipping in-flight issues", () => {
  const issues = [
    { number: 1, labels: [{ name: L.LABELS.awaiting }] },
    { number: 2, labels: [] },
    { number: 3, labels: [] },
    { number: 4, labels: [{ name: L.LABELS.deployed }] },
    { number: 5, labels: [] },
  ];
  const p = L.planPick({ issues, speed: 3, pickedToday: 1 });
  assert.deepEqual(p.tickets.map((t) => t.number), [2, 3]);
  assert.equal(p.remaining, 2);
  assert.equal(p.report, "speed: picked 2 of 3 (1 already picked today)");
  const all = L.planPick({ issues, speed: 10, pickedToday: 0 });
  assert.deepEqual(all.tickets.map((t) => t.number), [2, 3, 5], "fewer available than speed");
  assert.equal(all.report, "speed: picked 3 of 10 (0 already picked today)");
  assert.deepEqual(L.planPick({ issues, speed: 1, pickedToday: 0 }).tickets.map((t) => t.number), [2], "default speed keeps one-ticket behaviour");
});

test("speed: nothing is picked once the daily limit is reached", () => {
  for (const pickedToday of [3, 4]) {
    const p = L.planPick({ issues: [{ number: 9, labels: [] }], speed: 3, pickedToday });
    assert.equal(p.limitReached, true);
    assert.deepEqual(p.tickets, []);
    assert.equal(p.report, `daily speed limit reached (${pickedToday}/3)`);
  }
});

test("speed: tickets picked today are counted by awaiting label events on the UTC day", () => {
  const now = new Date("2026-12-21T10:00:00Z");
  const labeled = (name, at) => ({ event: "labeled", label: { name }, created_at: at });
  const picked = L.ticketsPickedToday({
    1: [labeled(L.LABELS.awaiting, "2026-12-21T00:00:01Z")],
    2: [labeled(L.LABELS.awaiting, "2026-12-20T23:59:59Z")],
    3: [labeled(L.LABELS.approved, "2026-12-21T09:00:00Z")],
    4: [{ event: "unlabeled", label: { name: L.LABELS.awaiting }, created_at: "2026-12-21T09:00:00Z" }],
    5: [labeled(L.LABELS.awaiting, "2026-12-19T08:00:00Z"), labeled(L.LABELS.awaiting, "2026-12-21T08:00:00Z")],
  }, now);
  assert.deepEqual(picked.sort(), [1, 5]);
  assert.equal(L.SPEED_TIMEZONE, "UTC");
});

test("parity: speed setting matches across the Claude skill and Copilot extension", () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
  const skill = read("../skills/ticket-manager/SKILL.md");
  const workflow = read("../skills/ticket-manager/references/workflow.md");
  const lib = read("../.github/extensions/ticket-manager-automation/lib.mjs");
  const ext = read("../.github/extensions/ticket-manager-automation/extension.mjs");
  assert.ok(skill.includes(`\`TICKET_MANAGER_SPEED\`: maximum number of new tickets one run picks up per day (default \`${L.DEFAULT_SPEED}\`, maximum \`${L.MAX_SPEED}\`)`), "skill config line");
  assert.ok(lib.includes("env.TICKET_MANAGER_SPEED"), "Copilot reads TICKET_MANAGER_SPEED");
  assert.ok(/speed:\s*\{ type: "integer", minimum: 1, maximum: MAX_SPEED/.test(ext), "pick-ticket has a bounded speed parameter");
  for (const doc of [skill, workflow]) {
    assert.ok(doc.includes("UTC"), "UTC day");
    assert.ok(doc.includes("daily speed limit reached (N/N)"), "limit wording");
  }
  assert.ok(skill.includes("speed: picked X of SPEED (Y already picked today)"), "report line");
  assert.equal(L.speedReportLine(1, 2, 0), "speed: picked 1 of 2 (0 already picked today)");
  assert.equal(L.speedLimitLine(2, 2), "daily speed limit reached (2/2)");
  assert.ok(/Speed never batches approvals/.test(skill), "approvals stay per ticket");
});
