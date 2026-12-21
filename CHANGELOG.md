# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `TICKET_MANAGER_SPEED` setting for tickets per run per day (#5).

## [1.1.0] - 2026-12-20

### Added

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
