# Near-Miss Radar: Privacy Policy

_Last updated: December 5, 2026_

Near-Miss Radar is an Atlassian Forge app that helps safety teams collect and act on near-miss and hazard reports in Jira Service Management. This policy explains what data the app handles and why.

## Where data lives

Near-Miss Radar runs entirely on Atlassian Forge. All data is stored in Atlassian-hosted Forge storage (Forge SQL and Forge key-value storage) for the Atlassian site where the app is installed, and in that site's Jira. AI analysis uses Atlassian-hosted Forge LLMs. The app does not send data to any server operated by us or by any other third party.

## What the app stores

- **Hazard reports:** the report text, hazard type, zone, time, an optional photo (stored as a Jira attachment), the AI analysis (English translation, category, potential severity) and a tracking code.
- **Reporter information:**
  - Anonymous QR reports (the default): no name, phone number, email, IP address or location is stored. A random per-device pseudonym, hashed with a per-site secret, is stored so repeat reports from the same phone can be recognised. It cannot be linked back to the phone or across sites.
  - Named QR reports: the name the reporter chose to type.
  - Reports filed through the Jira Service Management portal: a pseudonym of the reporter's Atlassian account ID, hashed with a per-site secret, used only to count how many different people reported a hazard. The account ID itself is not stored by the app.
- **Risk stories:** links between reports, risk scores, status and history. The history records that a person acted (for example, started a fix), not which account; Jira's own history keeps that.
- **Site settings:** site name, time zone, zones and their alternative names, shifts, and a secret token used in QR links.
- **Abuse protection:** short-lived counters for rate limiting and duplicate-submission protection (automatically deleted after at most one day).

## Why

The data is used only to provide the app's features: linking related reports into risk stories, scoring risks, creating fix tasks, briefing shifts, and telling reporters when a hazard they reported has been fixed.

## Retention and deletion

Reports that are not part of an open risk, and closed risks, are deleted automatically after 365 days. A Jira administrator can remove the demo site and all of its data from the app's settings. Uninstalling the app removes its Forge-hosted data in line with Atlassian's Forge data retention policies. Reports also exist as Jira Service Management requests, which are managed by the site's own Jira retention settings.

## Access

Viewing a site's risks requires permission to browse its Jira space. Acting on risks requires permission to edit work items. Settings and QR links require Jira administrator permission. The Rovo agent only returns data from sites the asking user can see.

## Contact

Questions about privacy: see the support contact on the app's installation page.
