# Near-Miss Radar

[![CI](https://github.com/ahmedgamal985/near-miss-radar/actions/workflows/ci.yml/badge.svg)](https://github.com/ahmedgamal985/near-miss-radar/actions/workflows/ci.yml)

> Every serious accident sends warnings first. Near-Miss Radar makes sure someone finally listens.

Near-Miss Radar is an Atlassian Forge app for construction and factory safety teams. Frontline workers report hazards in seconds from a QR code, in any language, without an account. The app links scattered near-miss reports about the same hazard (across workers, shifts and languages) into one **risk story**, scores how dangerous it is getting, and turns it into a fix task that can't be closed without photo evidence. Everyone who reported it is told when it's fixed.

Built for **Codegeist 2026: Apps for Specialized Industries**.

## Highlights

- **Measured, not claimed.** A labelled set of 100 reports in five languages, full of hard cases, runs through the production pipeline on every test run, including **the real production model's recorded answers: 100% linking precision, 0 mixed-up risks, 95.7% recall, every non-hazard filtered out**. It also reports the rules alone (100% / 100%) and the worst case with no AI (92% precision). Results and method: [eval/RESULTS.md](eval/RESULTS.md).
- **The worker's language.** The QR report and status pages speak English, Arabic, Urdu, Hindi, Bengali, Nepali and Tagalog (picked from the phone, right-to-left where needed), and reports can be written in any language.
- **Works without signal.** A report made where there's no signal is kept on the phone and sent when the signal returns, never twice. The worker pages pass an automated WCAG 2.2 AA check (axe-core) in light and dark mode.
- **Grounded in safety practice.** Each feature maps to OSHA's Recommended Practices and ISO 45001 (anonymous near-miss reporting, removing language barriers, grouping incidents into trends, verified corrective action): [docs/STANDARDS.md](docs/STANDARDS.md).
- **A two-minute tour for first-time users** on the demo site, ticking itself off as you try each step.
- **Context from Teamwork Graph.** Each risk story shows related work in the safety space and in the spaces of linked teams, a **"Fixed here before"** warning when the hazard came back after a fix, the procedure to follow with its owner, and the people to involve. The fix task can be assigned in one click to whoever fixed it last time.
- **Proof, not promises.** A fix task can't close the risk without a photo; the risk story then shows the hazard as reported next to the photo of the fix.
- **The worker closes the loop.** The reporter's status page says "Fixed. Thank you." and, if the hazard is back, one tap on "Yes, it's still there" reopens the risk as a recurrence.
- **The real site plan.** Admins upload a plan image and place each zone; the Radar pins every zone's risk where it is.
- **Rovo agent and MCP server** with four read-only tools, filtered by the asking user's permissions, plus an open-source agent skill ([SKILL.md](skills/near-miss-radar/SKILL.md), [MIT](skills/near-miss-radar/LICENSE); the license covers the skill folder only).

## How it works

```
Worker scans QR at "Gate 4" ──> Report page (any language, photo, anonymous)
        │
        ▼
Jira Service Management request ──> Forge queue ──> Forge LLM analysis
                                                    (translate, classify, potential severity)
        │
        ▼
Linking engine: same place + same thing + recent ──> risk story
Risk score 0-100 with plain-language reasons ──> Radar (Jira global page)
        │
        ▼
"Close area and create fix task" ──> Jira task, linked to every report
Task Done + photo of the fix ──> risk resolved ──> every reporter is thanked
```

- **Linking is explainable.** Reports link on zone, object, hazard category and time window. Borderline pairs get a second opinion from the AI, which defaults to "separate" when unsure.
- **The score is explainable.** Every point comes from a visible factor: potential severity, independent reporters, multiple shifts, getting worse, accelerating, photo evidence, recurrence after a fix.
- **Rules decide, AI explains.** Fixed, tested rules decide linking and the score. The AI only translates and classifies, and is asked only about borderline matches.
- **The AI never decides alone.** It suggests; a safety lead acts. If the AI is unavailable, reports are still filed and classified with a multilingual keyword fallback and flagged "Needs review".

## Install (Jira admin, about 2 minutes)

1. **Install the app** on your Jira Cloud site (Jira and Jira Service Management are required).
2. **Open Near-Miss Radar** (*Apps > Near-Miss Radar*) and click **Set up for me**. As you (a Jira admin), it creates what the app needs, then loads a realistic week of demo reports in four languages:
   - a company-managed service space **"Site Safety"** (with a free key such as `SAFE`) that has the **Task** work type for fix tasks,
   - a **"Report a hazard"** request type for QR reports,
   - a **"Done"** resolution, if the site has none (new sites often don't, which blocks closing any work item).

   Nothing that already exists is changed, and running it again reuses the space it made.
3. **Check the setup** (*Settings*, top card). It confirms the service space, request type (including fields a QR report can't fill), Task work type, the Done resolution, the queue and AI health, and links to the exact Jira page to fix anything missing. Admins also see a banner on the Radar if something breaks later.
4. **Add the photo validator** (recommended): in the space's workflow for **Task**, edit the transition to *Done* and add the validator **"Near-Miss Radar photo of the fix"**. The app also enforces this itself: a fix task moved to Done without a photo leaves the risk open and gets an internal note.
5. **Optional: install on Confluence too** (same site) to publish the weekly safety report.
6. **Set up your real site** when you're ready (*Set up a site*: name, time zone, service space, request type, zones with the other names workers use, and shifts), then **print the QR posters** (*Settings > QR posters*) and put one at each zone.

Prefer your own space? Choose it under *Use a service space you already have*. It needs the Task work type, a "Done" resolution, and a request type with no required fields besides summary and description.

## Using it

| Who | Where | What |
|---|---|---|
| Worker | QR poster on site | Pick what they saw, add a photo or a few words in any language, send. Gets a tracking code to follow the fix. |
| Safety lead | *Apps > Near-Miss Radar > Radar* | Site plan and open risks, most dangerous first. Open a risk story to see the linked reports side by side, then create the fix task or dismiss it with a reason. |
| Everyone | *Shift briefing* | Printable "watch out for today" sheet for the start of each shift. |
| Safety lead | *Shift briefing > Publish weekly report to Confluence* | A Confluence page for the safety meeting: the week's numbers, open risks with evidence and actions, and what was fixed. Created as the user; no reporter names. |
| Anyone with Rovo | Rovo chat, agent **Safety Radar** | "What are the most dangerous risks on site right now?" Read-only answers with levels, report counts and recommended actions. |
| Any AI assistant | Atlassian MCP server (`rovo:mcp`) | Tools `get-top-risks`, `get-risk-story`, `get-risk-context`, `get-shift-briefing`. A site admin enables them under *Admin > Apps > Sites > Connected apps*; clients connect to `https://mcp.atlassian.com/forge/fada3ecb-b7bb-478c-b2a4-e582868ea4cb`. The open-source skill [`skills/near-miss-radar/SKILL.md`](skills/near-miss-radar/SKILL.md) teaches any agent when to call each tool and how to answer. |

## Privacy and security

- **Anonymous by default.** No name, phone number, IP address or location is stored for anonymous reports. Repeat reports from the same phone are recognised through a random per-site pseudonym, hashed so it can't be linked across sites or back to the phone.
- **Public report page hardening.** Per-site secret token in every QR link (timing-safe comparison, rotatable), strict input validation, size limits, bot honeypot, per-site rate limit, Content-Security-Policy, `no-referrer`, HTML escaping, and generic error messages.
- **No Atlassian account ids stored.** Signed-in reporters are counted through a per-site hash of their account id, and the risk history records that a person acted, not which account.
- **Data stays on Atlassian.** Storage is Forge SQL; AI runs on Forge LLMs. No external services.
- **Report text is untrusted.** The AI is called with a forced, schema-validated tool call and told to treat report text as data. AI output is never rendered as HTML.
- **Per-user permissions.** Viewing a site needs *Browse projects* on its space; acting on a risk needs *Edit work items*; settings, QR links and demo data need Jira admin.
- **Scopes, and why:** `read:jira-work`, `write:jira-work`, `read:jira-user`, `read:servicedesk-request`, `write:servicedesk-request` (reports and fix tasks), `storage:app`, Confluence `read:space`, `read:page`, `write:page` (weekly report, as the user), and `manage:jira-configuration` plus `read/write:requesttype:jira-service-management`, used **only** by *Set up for me*, **as the clicking user**, so only a Jira admin can create the space, request type and resolution. `manage:servicedesk-customer` lets setup add the app as a customer of the new service space, so QR reports are accepted. The per-object `read:graph:*` scopes (project, issue, issue status, user, team, page) read Teamwork Graph **as the user**, so the context only ever shows what that person can see.

## Development

```bash
npm install
npm run typecheck
npm test                       # 216 tests: engine, pipeline, intake security, permissions, concurrency, evaluation, agent skill
EVAL_WRITE=1 npx vitest run eval   # re-run the 100-report evaluation and rewrite eval/RESULTS.md
cd static/radar && npm install && npm run build
forge deploy -e development
forge install --site <your-site>.atlassian.net --product jira -e development
```

| Path | What |
|---|---|
| `src/core/` | Pure domain engine: text normalization, zones and shifts, linking, risk scoring, lifecycle |
| `src/backend/ai/` | Forge LLM analysis, adjudication, model fallback chain, offline fallback |
| `src/backend/pipeline/` | Report processing (idempotent, retry-safe) |
| `src/backend/intake/` | Public QR report page, submission validation, status page |
| `src/backend/actions/` | Fix tasks, resolution, reporter thank-you, dismissal |
| `src/backend/db/` | Forge SQL schema, repository (plus in-memory version for tests) |
| `src/backend/context/` | Teamwork Graph queries and risk context, starter procedures |
| `eval/` | Labelled 100-report evaluation set, runner and published results |
| `src/index.ts` | Forge entry points |
| `static/radar/` | Custom UI (React, Atlassian design tokens) |

## Known limits

- Forge LLMs read text only, so photos are evidence for people, not analysed by the AI.
- The public report page is a dynamic web trigger, so the app isn't eligible for the Runs on Atlassian badge, even though all data stays on Atlassian.
- Forge LLM usage is billed to the app developer.
