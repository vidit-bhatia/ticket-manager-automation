// Tests for scripts/update-skills.sh: they run it against a throwaway repo, release folder and HOME.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, readlinkSync, readdirSync, realpathSync } from "node:fs";

const REPO_ROOT = new URL("..", import.meta.url).pathname;
const tmp = (prefix) => realpathSync(mkdtempSync(join(tmpdir(), prefix)));
const read = (p) => readFileSync(p, "utf8");

const skillNames = readdirSync(join(REPO_ROOT, "skills")).filter((n) => existsSync(join(REPO_ROOT, "skills", n, "SKILL.md")));
// Skills with a Copilot skill folder; the others (ticket-manager) run on Copilot as an extension.
const copilotSkills = skillNames.filter((n) => existsSync(join(REPO_ROOT, ".github/skills", n, "SKILL.md")));

function runScript(script, cwd, home, args, extraEnv = {}) {
  return spawnSync("bash", [script, ...args], {
    cwd, encoding: "utf8",
    env: { ...process.env, HOME: home, SKILL_BACKUP_DIR: join(home, "backups"), ...extraEnv },
  });
}

// A throwaway git clone-like repo with this repo's skills, extension and scripts, plus an empty HOME.
function updateFixture() {
  const root = tmp("us-repo-");
  const home = tmp("us-home-");
  for (const p of ["skills", ".github/skills", ".github/prompts", ".github/extensions", "scripts/update-skills.sh", "scripts/sync-skills.sh", "package.json"]) {
    cpSync(join(REPO_ROOT, p), join(root, p), { recursive: true });
  }
  const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, stdio: "pipe" });
  git("init", "-q");
  execFileSync("bash", ["scripts/sync-skills.sh"], { cwd: root, stdio: "pipe" });
  git("add", "-A");
  git("commit", "-qm", "init");
  const run = (...args) => runScript("scripts/update-skills.sh", root, home, ["--no-pull", ...args]);
  return { root, home, run };
}

// A fake release folder laid out like the GitHub release assets, with SHA256SUMS.txt.
function fakeRelease(tag = "v9.9.9") {
  const dir = tmp("us-release-");
  for (const name of skillNames) {
    execFileSync("zip", ["-q", "-r", join(dir, `${name}-${tag}.skill.zip`), name], { cwd: join(REPO_ROOT, "skills") });
  }
  execFileSync("zip", ["-q", "-r", join(dir, `copilot-skills-${tag}.zip`), ".github/skills", ".github/prompts", ".github/extensions"], { cwd: REPO_ROOT });
  cpSync(join(REPO_ROOT, "scripts/update-skills.sh"), join(dir, "update-skills.sh"));
  const sums = execFileSync("shasum", ["-a", "256", ...readdirSync(dir)], { cwd: dir, encoding: "utf8" });
  writeFileSync(join(dir, "SHA256SUMS.txt"), sums);
  return dir;
}

// The installer downloaded on its own, outside any clone.
function standalone() {
  const dir = tmp("us-standalone-");
  cpSync(join(REPO_ROOT, "scripts/update-skills.sh"), join(dir, "update-skills.sh"));
  return { dir, home: tmp("us-home-") };
}

test("update-skills: dry run installs nothing", () => {
  const f = updateFixture();
  const r = f.run("--dry-run");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: nothing will be changed/);
  assert.ok(!existsSync(join(f.home, ".claude")) && !existsSync(join(f.home, ".copilot")), "no files in HOME");
});

test("update-skills: copy mode installs Claude skills and Copilot skills, writes VERSION, backs up on rerun", () => {
  const f = updateFixture();
  let r = f.run();
  assert.equal(r.status, 0, r.stderr);
  for (const name of skillNames) {
    const dest = join(f.home, ".claude/skills", name);
    assert.equal(read(join(dest, "SKILL.md")), read(join(REPO_ROOT, "skills", name, "SKILL.md")), `claude ${name}`);
    assert.ok(!lstatSync(dest).isSymbolicLink(), "copied, not linked");
    assert.match(read(join(dest, "VERSION")), /^\d+\.\d+\.\d+\+[0-9a-f]{7,}\n$/);
  }
  for (const name of copilotSkills) {
    assert.equal(read(join(f.home, ".copilot/skills", name, "SKILL.md")), read(join(REPO_ROOT, ".github/skills", name, "SKILL.md")), `copilot ${name}`);
  }
  // ticket-manager is a Copilot extension: never install the Claude SKILL.md as a Copilot skill.
  assert.ok(!existsSync(join(f.home, ".copilot/skills/ticket-manager")), "no Claude skill copied into Copilot");
  assert.match(r.stdout, /\[copilot-user\] ticket-manager: skipped/);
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
  const target = tmp("us-target-");
  let r = f.run("--skill", "leadership-work", "--copilot-repo", target);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(target, ".github/skills/leadership-work/SKILL.md")));
  assert.ok(existsSync(join(target, ".github/prompts/leadership-work.prompt.md")));
  assert.ok(!existsSync(join(target, ".github/extensions")), "filtered out");
  assert.ok(!existsSync(join(f.home, ".claude")), "an explicit target replaces the defaults");
  assert.match(r.stdout, /git -C .* commit/, "prints the git commands instead of running them");
  assert.ok(!existsSync(join(target, ".git")), "did not touch git in the target");
  // ticket-manager goes to a repo as the Copilot extension, not as a skill.
  r = f.run("--skill", "ticket-manager", "--copilot-repo", target);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(join(target, ".github/extensions/ticket-manager-automation/lib.mjs")),
    read(join(REPO_ROOT, ".github/extensions/ticket-manager-automation/lib.mjs")));
  assert.ok(!existsSync(join(target, ".github/skills/ticket-manager")), "no Claude SKILL.md as a Copilot skill");
  assert.notEqual(f.run("--skill", "nope", "--dry-run").status, 0, "unknown skill rejected");
});

test("update-skills: standalone script installs from a release with verified checksums", () => {
  const s = standalone();
  const rel = fakeRelease("v9.9.9");
  const target = tmp("us-target-");
  const r = runScript(join(s.dir, "update-skills.sh"), s.dir, s.home, ["--copilot-repo", target, "--claude", "--copilot-user"],
    { UPDATE_SKILLS_RELEASE_DIR: rel });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /Checksums verified/);
  for (const name of skillNames) {
    assert.equal(read(join(s.home, ".claude/skills", name, "SKILL.md")), read(join(REPO_ROOT, "skills", name, "SKILL.md")));
    assert.equal(read(join(s.home, ".claude/skills", name, "VERSION")), "v9.9.9\n");
  }
  for (const name of copilotSkills) assert.ok(existsSync(join(s.home, ".copilot/skills", name, "SKILL.md")));
  assert.ok(existsSync(join(target, ".github/extensions/ticket-manager-automation/extension.mjs")), "extension from the release bundle");
  assert.doesNotMatch(r.stdout, /package-claude-skill/, "no clone-only hints when standalone");
});

test("update-skills: standalone refuses --from repo and --link, and a tampered release", () => {
  const s = standalone();
  const script = join(s.dir, "update-skills.sh");
  for (const args of [["--from", "repo"], ["--link"]]) {
    const r = runScript(script, s.dir, s.home, args);
    assert.notEqual(r.status, 0, args.join(" "));
    assert.match(r.stderr, /not inside one/);
  }
  const rel = fakeRelease("v9.9.9");
  writeFileSync(join(rel, "update-skills.sh"), "tampered\n");
  const r = runScript(script, s.dir, s.home, [], { UPDATE_SKILLS_RELEASE_DIR: rel });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /checksum verification failed/);
  assert.ok(!existsSync(join(s.home, ".claude")), "nothing installed");
});
