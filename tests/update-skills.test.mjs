// Tests for scripts/update-skills.sh: they run it against a throwaway repo and HOME.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";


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
