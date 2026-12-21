---
description: Run leadership and management work (reports, status updates, briefs, analyses) through Prompt, Plan, Execute.
agent: agent
---

Use the `leadership-work` skill in `.github/skills/leadership-work/SKILL.md` for this task. First resolve the project (Stage 0: explicit name, schedule binding, match against `leadership-projects.yml`, then current workspace; stop and report if it is ambiguous or unreachable). Then follow its three stages in order: write the structured prompt, show the prompt and plan, then execute and deliver. Ask questions only when a missing detail would materially change the result.

Project (optional): ${input:project:Project name from leadership-projects.yml, or leave blank to auto-detect}

Task: ${input:task:Describe the report, update, brief or analysis you need}
