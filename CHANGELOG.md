# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `create-feature-pr` Copilot tool and the `feature-pr-created` label. Create the label in each target repository.
- `scripts/update-skills.sh` (`npm run update-skills`) to install or update both skills for Claude Code and GitHub Copilot, with backups, a `VERSION` file, `--dry-run` and `--link`.
- Standalone install from a release: `update-skills.sh` is attached to each release and covered by `SHA256SUMS.txt`, and outside a clone it downloads and verifies the release without cloning the repository.
- The Copilot bundle (`copilot-skills-vX.Y.Z.zip`) now includes the ticket-manager extension, installed per repository with `--copilot-repo`.

### Changed

- The README leads with installing from a release. Developing and deploying from a local clone, and cutting releases, moved to `CONTRIBUTING.md`.
- **Breaking:** ticket-manager builds each ticket on a feature branch, `gstack/ticket-{issue}-feature`, on both Claude and Copilot. The test PR (tests must fail) and then the implementation PR (the same tests must pass) merge into it, and one feature PR goes to the default branch. Finish tickets already in progress before updating: PRs merged straight into the default branch do not pass the new gates.
- Copilot: `create-test-pr` and `create-impl-pr` require `testCommand`, and `merge-and-deploy` accepts only feature PRs.
- `scripts/stage3-deploy.sh` accepts only feature PRs and reads the ticket number from the branch name instead of the PR number.

### Removed

- `manifest.json`. Nothing loaded it and it was not in the release bundle; `extension.mjs` is the source of truth for the Copilot tools.

## [1.1.0] - 2026-12-20

### Added

- `TICKET_MANAGER_SPEED` setting for tickets per run per day (#5).
- `leadership-work` skill for Claude (`skills/leadership-work/`) and GitHub Copilot (`.github/skills/leadership-work/`, `.github/prompts/leadership-work.prompt.md`), running Prompt → Plan → Execute.
- Stage 0 project resolution for `leadership-work`, with a `leadership-projects.yml` registry, schedule bindings, and a stop-and-report rule for unattended runs.
- `npm run package:leadership-skill` and versioned release ZIPs for both Claude skills and the Copilot skills.
- CI workflow (`npm test` on pull requests and pushes to `main`) and a tag-driven release workflow with SHA-256 checksums.
- `scripts/release.sh` to bump the version and roll the changelog.
- Parity tests that keep the Claude and Copilot versions of each skill in step.

### Changed

- Relicensed under the Apache License 2.0 (previously MIT), with a `NOTICE` file.
- README rewritten as the single guide to installing, configuring and running both skills.
- `skills/ticket-manager/` is the single source of truth, synced to `.claude/skills/`.
- The Copilot extension now matches the Claude skill's gates, and both auto-detect E2E and deploy setup.
- Node.js 18 or later is required.

## [1.0.0] - 2026-11-22

### Added

- Initial ticket-manager workflow: Claude skill, GitHub Copilot extension, stage scripts and documentation.

[Unreleased]: https://github.com/vidit-bhatia/ticket-manager-automation/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/vidit-bhatia/ticket-manager-automation/releases/tag/v1.1.0
[1.0.0]: https://github.com/vidit-bhatia/ticket-manager-automation/commits/main
