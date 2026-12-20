---
name: leadership-work
description: "Run general-purpose leadership and management work (reports, status updates, briefs, analyses, decks, memos): resolve the right project, write a precise prompt, plan, then execute and deliver. Safe for scheduled runs."
---

# Leadership Work

Use this skill for non-code work done for leadership and management: status reports, weekly or monthly updates, analyses, briefs, decision memos, board or review decks, meeting prep, summaries of long threads or documents, and similar.

Every task first resolves its project (Stage 0), then runs through three stages in order: **Prompt → Plan → Execute**. Do not skip a stage, even for small tasks; for small tasks each stage can be a few lines.

## Stage 0: Resolve the project

Before Stage 1, work out which project this task belongs to and switch to it. Do this on every run, and treat it as mandatory when the run is unattended (a schedule, cron, trigger, or GitHub Action) because nobody is there to correct a wrong guess.

A *project* is the context the work belongs to: its working folder or repository, its sources, its default audience, and where its deliverables go. Projects are listed in a registry file, `leadership-projects.yml`, looked up in this order: the path in `LEADERSHIP_WORK_PROJECTS`, the current workspace root, then `~/.config/leadership-work/projects.yml`. See `references/projects.example.yml` for the format.

Resolve the project in this order and stop at the first match:

1. **Explicit**: a project named in the task or the schedule's prompt (for example `project: catalog-quality`), or in `LEADERSHIP_WORK_PROJECT`.
2. **Schedule binding**: the registry entry whose `schedules` list names this schedule or trigger.
3. **Match**: compare the task text with each project's `name`, `aliases` and `keywords`. Accept a match only when exactly one project matches clearly.
4. **Current workspace**: the project whose `path` or `repo` is the current folder or repository.

Then:

- **One project found**: switch to it. Change to its `path` (or check out its `repo`), load its `sources`, `audience`, `output` and `style` as defaults for Stage 1, and state the project and how it was chosen at the top of the Stage 1 output, for example `Project: catalog-quality (from schedule binding)`.
- **No match or more than one**: in an interactive run, ask the user which project, listing the candidates. In an unattended run, do not guess and do not execute. Write a short "needs project" note to the run's output (the default `output` location from the registry, else the run log) listing the candidates and the reason, and stop.
- **Project found but not reachable** (folder missing, repo not cloned, connector not available): stop and report what is missing instead of running in the wrong place.

Never fall back silently to whatever folder or repository the run happened to start in.

## Stage 1: Turn the task into a prompt

Rewrite the user's request as a structured prompt. Fill each field from the request, the conversation, connected sources and memory. Mark anything you inferred as `(assumed)`.

```
GOAL: What this work must achieve, in one sentence. Include the decision or action it should drive.
AUDIENCE: Who reads it (e.g. CEO, leadership team, board, partner, own team) and what they care about.
DELIVERABLE: Format (doc, deck, sheet, email draft, chat message), length, and where it goes.
SOURCES: Where facts come from (named files, Drive/Docs/Sheets, Jira/Confluence, Gmail threads, Calendar, data the user pasted, web). Note the time window.
SCOPE: What is in and what is out.
TONE AND STYLE: E.g. crisp and executive, data-first, neutral, persuasive. Follow any house style or brand guidelines that exist.
CONSTRAINTS: Deadline, confidentiality, numbers that must match an official source, things not to mention.
SUCCESS CRITERIA: 3 to 5 checks the finished work must pass (e.g. "leads with the recommendation", "every number has a source", "fits on one page").
OPEN QUESTIONS: Only items that block good work.
```

### When to ask the user

Ask only when a missing detail would change the result materially and cannot be found or reasonably assumed. Typical blockers: the audience is unknown and changes the content, the deliverable format is unclear and expensive to redo, or the required source data is not reachable.

- Batch every blocking question into one message. Never ask one question at a time.
- For anything else, pick a sensible default, mark it `(assumed)`, and keep going.
- Defaults when unstated: audience = the user's leadership; format = a concise document with an executive summary first; length = as short as the content allows; tone = crisp and factual; time window = since the last update of the same kind, else the last 7 days for status work.

## Stage 2: Plan

From the prompt, write a short plan:

1. **Outline**: the sections or slides of the deliverable, each with one line on what it says. Put the conclusion or recommendation first (pyramid principle).
2. **Source pulls**: each source to read and what to extract from it.
3. **Analysis steps**: calculations, comparisons, trend checks, or synthesis needed.
4. **Tools and skills**: which connectors and skills you will use (see "Routing" below).
5. **Checks**: how you will verify the success criteria before delivery.
6. **Risks**: data gaps, sensitive content, or assumptions that could mislead.

Show the prompt and the plan to the user together in a compact form, then **continue straight into execution** unless one of these is true, in which case stop and wait for approval:

- The user asked to review the plan first.
- Executing would send, post, share, or publish anything outside the conversation.
- The deliverable makes a recommendation with significant money, people, or reputational impact and key assumptions are unconfirmed.

## Stage 3: Execute and deliver

1. **Gather**: pull from the sources in the plan. Quote or note where each fact came from. If a source is unreachable, say so and continue with what you have rather than guessing.
2. **Analyze**: do the calculations and synthesis. Show the method for any derived number.
3. **Draft**: write the deliverable following the outline. Lead with the answer, then support. Use plain language, short sentences, and specific numbers with dates. Prefer tables for comparisons and status; use charts only when they make a trend clearer.
4. **Self-review** against the success criteria from Stage 1, and fix what fails. Also check:
   - Every number and claim is traceable to a source or clearly labeled as an estimate.
   - No invented data, quotes, names, or dates.
   - Assumptions and data gaps are listed, briefly, at the end.
   - The audience can act on it: decisions needed and owners are explicit.
5. **Deliver** in the requested format and place. Give a 2 to 3 line summary with the link or file, the key takeaway, and any open items. Never send email, post to chat, or share a document with others without explicit approval; create drafts instead.

## Routing

Use the best tool for the deliverable and the sources, when available:

- Documents and memos: Google Docs, Claude Docs, or the `docx` skill when Word is requested.
- Decks: the `pptx` skill, Google Slides, or Gamma when asked.
- Spreadsheets and data tables: Google Sheets or the `xlsx` skill; data analysis via `data:analyze` style methods.
- Sources: Google Drive/Docs/Sheets, Gmail, Google Calendar, Jira and Confluence, uploaded files, and web search for external facts.
- Specialized skills, when they clearly fit, may run Stage 3 under this skill's prompt and plan: status reports (`operations:status-report`), stakeholder updates (`product-management:stakeholder-update`), competitive briefs, metrics reviews, risk assessments, and brand-styled collateral.

## Output template for Stage 1 and 2 (shown to the user)

```
Project: … (how it was chosen)
**Prompt**
Goal: …
Audience: …
Deliverable: …
Sources: …
Success criteria: …
Assumed: …

**Plan**
1. …
2. …

Proceeding now. (Or: "Waiting for your go-ahead because …")
```

## Rules

- One task per run. If the request contains several unrelated deliverables, split them and run the stages for each.
- Do not claim you read a source, ran an analysis, or sent something unless the tool result shows it.
- Keep confidential material inside the intended audience; flag anything that looks sensitive.
- If the user corrects the prompt or plan, update it and re-run only the affected steps.
