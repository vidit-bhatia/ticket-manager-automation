// Pure workflow logic for the ticket-manager Copilot extension.
// No Copilot SDK import here, so this module can be unit-tested with node:test.
// Keep the rules in sync with skills/ticket-manager/SKILL.md; npm test checks the shared constants.

import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export const APPROVAL_TEXT = "approved";
export const DEFAULT_QUERY = "is:open label:ready-to-plan";
export const DEFAULT_ENV = "dev";
// Speed: the maximum number of NEW tickets one run picks up per day (TICKET_MANAGER_SPEED).
export const DEFAULT_SPEED = 1;
export const MAX_SPEED = 10;
// "Today" for the daily limit is the UTC calendar day.
export const SPEED_TIMEZONE = "UTC";
export const PLAN_MARKER = "<!-- ticket-manager:plan -->";
export const LABELS = {
  ready: "ready-to-plan",
  awaiting: "awaiting-plan-approval",
  approved: "plan-approved",
  testPr: "test-pr-created",
  implPr: "impl-pr-created",
  featurePr: "feature-pr-created",
  deployed: "deployed",
};
// Issues carrying any of these are already in flight and are not picked again.
export const IN_FLIGHT_LABELS = [LABELS.awaiting, LABELS.approved, LABELS.testPr, LABELS.implPr, LABELS.featurePr, LABELS.deployed];
export const E2E_SCRIPT_PRIORITY = ["test:e2e", "e2e", "test:integration", "test"];
export const DEPLOY_CONFIG_FILES = [
  "app.yaml", "cloudbuild.yaml", "firebase.json", "vercel.json", "fly.toml", "Dockerfile",
  "docker-compose.yml", "docker-compose.yaml", "k8s", "helm",
  "config/deployment.yaml", "config/deployment.yml", "config/deployment.json",
];

export function branchName(issue, kind) {
  if (!["feature", "test", "impl"].includes(kind)) throw new Error(`unknown branch kind: ${kind}`);
  return `gstack/ticket-${issue}-${kind}`;
}

// True only when the PR was merged into the expected branch.
export function mergedInto(pr, base) {
  return Boolean(pr && pr.mergedAt && pr.baseRefName === base);
}

// expected: "red" (tests must fail) or "green" (tests must pass).
// Exit 126/127 means the command could not run, so it never counts as red.
export function checkTestPhase(expected, exitCode) {
  if (exitCode === 126 || exitCode === 127) return { ok: false, reason: `Test command could not run (exit ${exitCode}).` };
  if (expected === "red" && exitCode === 0) return { ok: false, reason: "Tests already pass without the implementation, so they do not prove the feature." };
  if (expected === "green" && exitCode !== 0) return { ok: false, reason: `Tests still fail (exit ${exitCode}).` };
  return { ok: true };
}

// ---------- process helpers (no shell: arguments are never interpolated) ----------

export function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { maxBuffer: 50 * 1024 * 1024, ...opts }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        exitCode: error ? (typeof error.code === "number" ? error.code : 1) : 0,
        stdout: String(stdout ?? ""),
        stderr: String(stderr ?? ""),
        command: [cmd, ...args].join(" "),
      });
    });
  });
}

export async function ghJson(args, opts) {
  const r = await run("gh", args, opts);
  if (!r.ok) throw new Error(`${r.command} failed (exit ${r.exitCode}): ${r.stderr.trim()}`);
  return JSON.parse(r.stdout || "null");
}

export function resolveConfig(args = {}, env = process.env) {
  const repo = args.repo || env.TICKET_MANAGER_REPO || "";
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new Error("Repository not configured: pass repo or set TICKET_MANAGER_REPO=owner/repo");
  }
  return {
    repo,
    query: args.filter || env.TICKET_MANAGER_QUERY || DEFAULT_QUERY,
    e2eCommand: env.TICKET_MANAGER_E2E_CMD || "",
    e2eEnv: args.env || env.TICKET_MANAGER_E2E_ENV || DEFAULT_ENV,
    deployConfigPath: env.DEPLOYMENT_CONFIG_PATH || "",
    speed: parseSpeed(args.speed ?? env.TICKET_MANAGER_SPEED),
  };
}

// ---------- speed (tickets per run per day) ----------

// Unset or empty means the default. Accepts a whole number from 1 to MAX_SPEED,
// as a number or a string of digits; anything else is an error, never a guess.
export function parseSpeed(value) {
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) return DEFAULT_SPEED;
  const n = typeof value === "number" ? value : /^\s*\+?\d+\s*$/.test(String(value)) ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(`Invalid speed "${value}": TICKET_MANAGER_SPEED must be a whole number from 1 to ${MAX_SPEED}.`);
  }
  if (n > MAX_SPEED) {
    throw new Error(`Speed ${n} is above the maximum of ${MAX_SPEED}: TICKET_MANAGER_SPEED must be a whole number from 1 to ${MAX_SPEED}.`);
  }
  return n;
}

export function utcDay(date) {
  return new Date(date).toISOString().slice(0, 10);
}

// eventsByIssue: { [issueNumber]: GitHub issue events }. A ticket counts as picked today when its
// awaiting-plan-approval label was added on the current UTC day. Returns the issue numbers.
export function ticketsPickedToday(eventsByIssue, now = new Date()) {
  const today = utcDay(now);
  return Object.entries(eventsByIssue || {})
    .filter(([, events]) => (events || []).some((e) =>
      e.event === "labeled" && e.label && e.label.name === LABELS.awaiting && e.created_at && utcDay(e.created_at) === today))
    .map(([n]) => Number(n));
}

export function speedReportLine(picked, speed, alreadyToday) {
  return `speed: picked ${picked} of ${speed} (${alreadyToday} already picked today)`;
}

export function speedLimitLine(alreadyToday, speed) {
  return `daily speed limit reached (${alreadyToday}/${speed})`;
}

// How many tickets this run may still pick, and which ones (in the query's order).
export function planPick({ issues, speed, pickedToday }) {
  const remaining = Math.max(0, speed - pickedToday);
  if (remaining === 0) {
    return { remaining, tickets: [], limitReached: true, report: speedLimitLine(pickedToday, speed) };
  }
  const tickets = selectTickets(issues, remaining);
  return { remaining, tickets, limitReached: false, report: speedReportLine(tickets.length, speed, pickedToday) };
}

// ---------- ticket selection ----------

export function isInFlight(issue) {
  return (issue.labels || []).some((l) => IN_FLIGHT_LABELS.includes(l.name));
}

// Up to `limit` issues, in the given (query) order, skipping issues already in flight.
export function selectTickets(issues, limit) {
  return (issues || []).filter((i) => !isInFlight(i)).slice(0, Math.max(0, limit));
}

export function selectTicket(issues) {
  return selectTickets(issues, 1)[0] || null;
}

// ---------- approval ----------

export function isBotUser(user) {
  if (!user) return true;
  return user.type === "Bot" || /\[bot\]$/i.test(user.login || "");
}

// comments: GitHub REST issue comments (chronological), each { id, body, user: { login, type }, created_at, html_url }
export function findApproval(comments) {
  const list = [...(comments || [])].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  let planIdx = -1;
  list.forEach((c, i) => {
    if ((c.body || "").includes(PLAN_MARKER)) planIdx = i;
  });
  if (planIdx === -1) return { approved: false, reason: "No plan comment found on the issue." };
  const plan = list[planIdx];
  for (const c of list.slice(planIdx + 1)) {
    if ((c.body || "").trim() !== APPROVAL_TEXT) continue;
    if (isBotUser(c.user)) continue;
    return {
      approved: true,
      plan: { id: plan.id, url: plan.html_url, createdAt: plan.created_at },
      approval: { id: c.id, url: c.html_url, author: c.user.login, createdAt: c.created_at, body: c.body },
    };
  }
  return {
    approved: false,
    plan: { id: plan.id, url: plan.html_url, createdAt: plan.created_at },
    reason: `No separate human comment exactly "${APPROVAL_TEXT}" after the latest plan comment.`,
  };
}

// ---------- merge gates ----------

const GOOD_CHECK = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

// pr: gh pr view --json state,isDraft,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,headRefName,baseRefName
export function evaluateMergeGates(pr) {
  const blockers = [];
  if (pr.state !== "OPEN") blockers.push(`PR state is ${pr.state}, expected OPEN.`);
  if (pr.isDraft) blockers.push("PR is a draft.");
  if (pr.reviewDecision !== "APPROVED") blockers.push(`Review decision is ${pr.reviewDecision || "none"}, expected APPROVED.`);
  if (pr.mergeable === "CONFLICTING" || pr.mergeStateStatus === "DIRTY") blockers.push("PR has merge conflicts.");
  else if (pr.mergeStateStatus && pr.mergeStateStatus !== "CLEAN") blockers.push(`Merge state is ${pr.mergeStateStatus}, expected CLEAN.`);
  for (const c of pr.statusCheckRollup || []) {
    const name = c.name || c.context || "check";
    const result = c.conclusion || c.state || c.status;
    if (c.status && c.status !== "COMPLETED") blockers.push(`Check "${name}" is still ${c.status}.`);
    else if (!GOOD_CHECK.has(String(result).toUpperCase())) blockers.push(`Check "${name}" is ${result}.`);
  }
  return { ok: blockers.length === 0, blockers };
}

// ---------- setup auto-detection ----------

function readJson(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}

function packageDirs(root) {
  const dirs = ["."];
  for (const entry of safeReaddir(root)) {
    if (entry.startsWith(".") || entry === "node_modules") continue;
    const p = join(root, entry);
    if (isDir(p) && existsSync(join(p, "package.json"))) dirs.push(entry);
  }
  return dirs;
}

function safeReaddir(p) { try { return readdirSync(p); } catch { return []; } }
function isDir(p) { try { return statSync(p).isDirectory(); } catch { return false; } }

function workflowFiles(root) {
  const dir = join(root, ".github", "workflows");
  return safeReaddir(dir).filter((f) => /\.ya?ml$/.test(f)).map((f) => ({ name: f, text: readFileSync(join(dir, f), "utf8") }));
}

// Light YAML reading: enough to tell whether a workflow runs on push, and to which branches.
export function workflowPushBranches(text) {
  const lines = text.split(/\r?\n/);
  const onIdx = lines.findIndex((l) => /^["']?on["']?\s*:/.test(l));
  if (onIdx === -1) return { onPush: false, branches: [] };
  const inline = lines[onIdx].replace(/^["']?on["']?\s*:/, "").trim();
  if (inline) return { onPush: /\bpush\b/.test(inline), branches: [] };
  const block = [];
  for (const l of lines.slice(onIdx + 1)) {
    if (/^\S/.test(l)) break;
    block.push(l);
  }
  const pushIdx = block.findIndex((l) => /^\s+push\s*:/.test(l));
  if (pushIdx === -1) return { onPush: false, branches: [] };
  const indent = block[pushIdx].match(/^\s*/)[0].length;
  const pushBlock = [];
  for (const l of block.slice(pushIdx + 1)) {
    if (l.trim() && l.match(/^\s*/)[0].length <= indent) break;
    pushBlock.push(l);
  }
  const branches = [];
  let inBranches = false;
  for (const l of pushBlock) {
    const m = l.match(/^\s+branches\s*:\s*(.*)$/);
    if (m) {
      inBranches = true;
      const arr = m[1].match(/^\[(.*)\]/);
      if (arr) branches.push(...arr[1].split(",").map((x) => x.trim().replace(/['"]/g, "")).filter(Boolean));
      continue;
    }
    if (/^\s+[\w-]+\s*:/.test(l)) { inBranches = false; continue; }
    const item = l.match(/^\s+-\s*['"]?([^'"\s#]+)/);
    if (inBranches && item) branches.push(item[1]);
  }
  return { onPush: true, branches };
}

export function detectSetup(root, config = {}, defaultBranch = "main") {
  const notes = [];
  // E2E command
  let e2e = null;
  if (config.e2eCommand) {
    e2e = { commands: [{ command: config.e2eCommand, argv: ["sh", "-c", config.e2eCommand], cwd: ".", source: "TICKET_MANAGER_E2E_CMD" }], isTrueE2E: true, source: "TICKET_MANAGER_E2E_CMD" };
  } else {
    const candidates = [];
    for (const dir of packageDirs(root)) {
      const pkg = readJson(join(root, dir, "package.json"));
      const scripts = (pkg && pkg.scripts) || {};
      E2E_SCRIPT_PRIORITY.forEach((s, rank) => {
        if (scripts[s]) candidates.push({ rank, command: `npm run ${s}`, argv: ["npm", "run", s], cwd: dir, source: `${dir}/package.json scripts.${s}` });
      });
    }
    for (const cfg of ["playwright.config.ts", "playwright.config.js", "cypress.config.ts", "cypress.config.js"]) {
      if (existsSync(join(root, cfg))) notes.push(`Found ${cfg}.`);
    }
    if (existsSync(join(root, "Makefile")) && /^(e2e|test):/m.test(readFileSync(join(root, "Makefile"), "utf8"))) {
      const t = /^e2e:/m.test(readFileSync(join(root, "Makefile"), "utf8")) ? "e2e" : "test";
      candidates.push({ rank: t === "e2e" ? 0.5 : 3.5, command: `make ${t}`, argv: ["make", t], cwd: ".", source: `Makefile target ${t}` });
    }
    candidates.sort((a, b) => a.rank - b.rank);
    const best = candidates.length ? candidates[0].rank : null;
    const top = candidates.filter((c) => c.rank === best);
    if (top.length) {
      e2e = { commands: top.map(({ rank, ...c }) => c), isTrueE2E: best < 3, source: "auto-detected" };
      if (best >= 3) notes.push("No E2E script found; falling back to the unit/integration test command.");
    } else {
      notes.push("No test command detected.");
    }
  }
  // Deploy setup
  const workflows = workflowFiles(root);
  const deployWorkflows = workflows
    .filter((w) => /deploy|release|publish/i.test(w.name) || /\bdeploy\b/i.test(w.text.split("\n").slice(0, 3).join(" ")))
    .map((w) => {
      const { onPush, branches } = workflowPushBranches(w.text);
      const deploysOnMerge = onPush && (branches.length === 0 || branches.includes(defaultBranch));
      return { file: `.github/workflows/${w.name}`, deploysOnMergeToDefaultBranch: deploysOnMerge };
    });
  const configFiles = config.deployConfigPath
    ? [config.deployConfigPath]
    : DEPLOY_CONFIG_FILES.filter((f) => existsSync(join(root, f))).concat(
        packageDirs(root).filter((d) => d !== ".").flatMap((d) =>
          DEPLOY_CONFIG_FILES.filter((f) => existsSync(join(root, d, f))).map((f) => `${d}/${f}`))
      );
  const deploy = {
    workflows: deployWorkflows,
    configFiles,
    mergeDeploysToProduction: deployWorkflows.some((w) => w.deploysOnMergeToDefaultBranch),
    skipped: deployWorkflows.length === 0 && configFiles.length === 0,
  };
  if (deploy.skipped) notes.push("skipped: no deploy config detected");
  return { e2e, deploy, notes };
}
