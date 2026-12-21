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
  assert.ok(skill.includes("gstack/ticket-{issue}-test") && skill.includes("gstack/ticket-{issue}-impl"), "branch names");
  assert.equal(L.branchName(7, "test"), "gstack/ticket-7-test");
  for (const s of L.E2E_SCRIPT_PRIORITY) assert.ok(skill.includes(`\`${s}\``), `e2e script ${s}`);
  for (const f of ["firebase.json", "vercel.json", "fly.toml", "config/deployment.*"]) assert.ok(skill.includes(f), `deploy file ${f}`);
  for (const l of L.IN_FLIGHT_LABELS) assert.ok(skill.includes(`\`${l}\``), `label ${l}`);
  assert.ok(/production deploy/i.test(skill) && /confirm/i.test(skill), "production deploy confirmation");
  assert.ok(skill.includes("skipped: no deploy config detected"), "deploy skip wording");
});

test("parity: manifest.json matches the extension's tools and labels", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  const ext = readFileSync(new URL("../.github/extensions/ticket-manager-automation/extension.mjs", import.meta.url), "utf8");
  const registered = [...ext.matchAll(/\{ name: "([a-z-]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(manifest.tools.map((t) => t.name).sort(), registered);
  assert.deepEqual(Object.keys(manifest.labels).sort(), Object.values(L.LABELS).sort());
  assert.equal(manifest.configuration.repository.default, "");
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

// ---------- scripts/update-skills.sh ----------

import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, readlinkSync, readdirSync, realpathSync } from "node:fs";

const REPO_ROOT = new URL("..", import.meta.url).pathname;

// A throwaway git repo with this repo's skills and scripts, plus an empty HOME.
function updateFixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "us-repo-")));
  const home = realpathSync(mkdtempSync(join(tmpdir(), "us-home-")));
  for (const p of ["skills", ".github/skills", ".github/prompts", "scripts/update-skills.sh", "scripts/sync-skills.sh", "package.json"]) {
    cpSync(join(REPO_ROOT, p), join(root, p), { recursive: true });
  }
  const git = (...a) => execFileSync("git", a, { cwd: root, stdio: "pipe" });
  git("init", "-q");
  git("-c", "user.name=t", "-c", "user.email=t@t", "add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  // sync-skills writes .claude/skills; commit it so the repo stays clean.
  execFileSync("bash", ["scripts/sync-skills.sh"], { cwd: root, stdio: "pipe" });
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "sync");
  const run = (...args) => spawnSync("bash", ["scripts/update-skills.sh", "--no-pull", ...args], {
    cwd: root, encoding: "utf8", env: { ...process.env, HOME: home, SKILL_BACKUP_DIR: join(home, "backups") },
  });
  return { root, home, run };
}

const skillNames = readdirSync(join(REPO_ROOT, "skills")).filter((n) => existsSync(join(REPO_ROOT, "skills", n, "SKILL.md")));

test("update-skills: dry run installs nothing", () => {
  const f = updateFixture();
  const r = f.run("--dry-run");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: nothing will be changed/);
  assert.ok(!existsSync(join(f.home, ".claude")) && !existsSync(join(f.home, ".copilot")), "no files in HOME");
});

test("update-skills: copy mode installs every skill to Claude and Copilot, writes VERSION, backs up on rerun", () => {
  const f = updateFixture();
  let r = f.run();
  assert.equal(r.status, 0, r.stderr);
  for (const name of skillNames) {
    for (const base of [".claude/skills", ".copilot/skills"]) {
      const dest = join(f.home, base, name);
      assert.ok(existsSync(join(dest, "SKILL.md")), `${base}/${name}`);
      assert.ok(!lstatSync(dest).isSymbolicLink(), "copied, not linked");
      assert.match(readFileSync(join(dest, "VERSION"), "utf8"), /^\d+\.\d+\.\d+\+[0-9a-f]{7,}\n$/);
    }
  }
  // Copilot gets the Copilot-adapted copy where one exists, the Claude skill otherwise.
  assert.equal(readFileSync(join(f.home, ".copilot/skills/leadership-work/SKILL.md"), "utf8"),
    readFileSync(join(REPO_ROOT, ".github/skills/leadership-work/SKILL.md"), "utf8"));
  assert.equal(readFileSync(join(f.home, ".claude/skills/leadership-work/SKILL.md"), "utf8"),
    readFileSync(join(REPO_ROOT, "skills/leadership-work/SKILL.md"), "utf8"));
  assert.ok(!existsSync(join(f.home, "backups")), "no backup on first install");
  r = f.run();
  assert.equal(r.status, 0, r.stderr);
  const backups = readdirSync(join(f.home, "backups"));
  assert.equal(backups.length, skillNames.length, "one backup folder per skill");
  assert.ok(existsSync(join(f.home, "backups", backups[0], "claude")), "claude copy backed up");
  assert.match(r.stdout, /-> \d+\.\d+\.\d+\+/, "prints old -> new version");
  assert.match(r.stdout, /Claude Desktop \/ claude\.ai uploaded skills/, "re-upload reminder");
});

test("update-skills: link mode symlinks to the repo", () => {
  const f = updateFixture();
  const r = f.run("--link", "--claude");
  assert.equal(r.status, 0, r.stderr);
  for (const name of skillNames) {
    const dest = join(f.home, ".claude/skills", name);
    assert.ok(lstatSync(dest).isSymbolicLink(), name);
    assert.equal(readlinkSync(dest), join(f.root, "skills", name));
  }
  assert.ok(!existsSync(join(f.home, ".copilot")), "only the chosen target");
});

test("update-skills: refuses to run on a dirty repo", () => {
  const f = updateFixture();
  writeFileSync(join(f.root, "skills", "ticket-manager", "SKILL.md"), "edited\n");
  const r = f.run();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /uncommitted changes/);
  assert.ok(!existsSync(join(f.home, ".claude")), "nothing installed");
});

test("update-skills: --skill filter and --copilot-repo write only the chosen skill, without committing", () => {
  const f = updateFixture();
  const target = realpathSync(mkdtempSync(join(tmpdir(), "us-target-")));
  const r = f.run("--skill", "leadership-work", "--copilot-repo", target);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(target, ".github/skills/leadership-work/SKILL.md")));
  assert.ok(existsSync(join(target, ".github/prompts/leadership-work.prompt.md")));
  assert.ok(!existsSync(join(target, ".github/skills/ticket-manager")), "filtered out");
  assert.ok(!existsSync(join(f.home, ".claude")), "an explicit target replaces the defaults");
  assert.match(r.stdout, /git -C .* commit/, "prints the git commands instead of running them");
  assert.ok(!existsSync(join(target, ".git")), "did not touch git in the target");
  assert.notEqual(f.run("--skill", "nope", "--dry-run").status, 0, "unknown skill rejected");
});
