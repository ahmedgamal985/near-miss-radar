# Security notes

## Threat model in one paragraph

The only unauthenticated surface is the QR report page (a Forge web trigger). Anyone holding a printed QR
link can submit reports for that site, so the page treats every input as hostile: per-site secret token
(timing-safe, rotatable), strict schema validation, size limits, honeypot, per-phone and per-site rate limits,
image magic-byte checks, wiki-markup neutralisation, CSP and `no-referrer`. Inside Jira, every resolver checks
the **current user's** Jira permissions (`asUser`), never the app's.

## Trust boundaries

| Data | Trusted from | Not trusted from |
|---|---|---|
| Who reported a QR report, when, zone, text, anonymity | Forge SQL record written by the intake | The `near-miss-radar.intake` Jira issue property (any editor can write it) |
| Hazard classification | Forge LLM output **after** schema validation (enums, ranges, length caps) | Free model text |
| Who may view or act | Jira `mypermissions` as the user | Client payloads |

## Permissions

| Action | Requires |
|---|---|
| See a site's radar and briefing | Browse projects on the site's space |
| Read a risk story (raw report text) | Browse + Edit work items |
| Start a fix | Browse + Edit + Create work items |
| Dismiss a high risk | Browse + Edit + Administer project |
| Settings, QR links, token rotation, demo data | Jira admin |
| Rovo agent answers | Only sites whose space the asking user can browse |

## Privacy

Anonymous reports store no name, IP, phone number or location. Repeat reports from one phone are recognised
through `sha256(siteToken + randomDeviceId)`, which can't be linked across sites or back to the device. Logs
carry ids, counts and error messages only. Reports are deleted when their Jira issue is deleted and purged
12 months after their risk is closed.

## Cost and abuse limits

Per phone 5 reports / 10 min, per site 200 / 10 min, status page 600 / 10 min, Forge LLM 2,000 calls per day
per install (over budget, reports are still filed and classified offline), at most 3 AI "same hazard?" checks
per report, saved analysis reused on retry.

## Dependency audit (2026-11-21)

`npm audit` reports advisories only in Atlassian's own packages:

- `prosemirror-view` (paste XSS), via `@forge/bridge` → `@atlaskit/adf-schema`: **not shipped**. The production
  UI bundle contains no ProseMirror code (verified by searching `static/radar/build`), and the app has no rich
  text editor. npm's suggested fix downgrades `@forge/bridge` to 5.x, which we decline.
- `minimatch` / `glob` (ReDoS, traversal), via `@forge/api` → `@forge/manifest`: build tooling that runs with
  fixed patterns; no user input reaches it. Not in the UI bundle.

## Reviews

Two independent adversarial reviews (2026-11-21). All findings of the first were fixed and covered by tests
(`test/backend.resolvers.test.ts`, `test/backend.intake.test.ts`, `test/backend.pipeline.test.ts`).

Second review and code-quality review (2026-11-21), all fixed:

- **Markup injection**: worker text and names never go into Jira wiki markup. The request is created with a
  fixed description and the real text is written as an ADF document (plain text nodes). Names keep only
  letters and simple punctuation.
- **Anonymity**: the Jira issue property now carries only site, zone, hint, tracking code and channel. Device
  hashes, photo flags and names live only in the app database.
- **Rate limits are atomic**: slots are claimed with KVS `FAIL_IF_EXISTS`, so concurrent requests cannot
  exceed a limit. Limits are checked only after a report is fully validated, so junk cannot lock a site out.
  The limiter fails open: a storage outage never blocks a safety report.
- **No duplicate reports**: each form load sends a random submission id; a resend within a day returns the
  same tracking code. The id is bound to the phone.
- **AI cost**: the daily budget is charged per call (analysis and each adjudication), adjudication is capped
  at 3 candidates per report, and stored text is capped at 20,000 characters. Report summaries sent for
  adjudication are sanitized and wrapped so they cannot act as instructions.
- **Scoring cannot be gamed by several phones**: QR reports from different phones within 60 minutes count
  as one independent reporter.
- **Robustness**: a crash between saving a risk and linking its report is repaired on retry; deleted fix
  tasks put the risk back to open; stuck reports are re-queued hourly; data older than 365 days is purged;
  open risks are never hidden by history limits.
- **Interface**: stale responses are ignored when switching sites, a removed site shows a clear message,
  the QR page handles offline errors in every browser and non-JSON responses, the photo picker is
  keyboard-accessible, and Send waits for photo compression.

Covered by `test/backend.review-fixes.test.ts` plus the suites above (144 tests).
