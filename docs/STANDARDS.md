# Grounded in safety practice

Near-Miss Radar was designed around what occupational safety guidance already asks of a near-miss
program. This page maps each recommendation to the part of the app that carries it out. It is an
alignment, not a certification: the app gives a safety team the tools; the program around it is theirs.

## What a near miss is

ISO 45001:2018 defines an *incident* as an occurrence arising out of or in the course of work that could
or does result in injury and ill health, and notes that an incident with no injury, but with the potential
for one, may be called a "near-miss", "near-hit" or "close call" (clause 3.35, notes 1 and 2; quoted in the
[ERA terminology collection](https://www.era.europa.eu/era-railway-terminology-collection/incident/term_1/sms_safety_culture_human_and_organisational_factor)).
That is exactly what workers report through Near-Miss Radar.

## Recommendation by recommendation

| Recommendation | Source | How Near-Miss Radar carries it out |
|---|---|---|
| Establish a process for workers to report close calls/near misses and hazards, and respond to reports promptly. | OSHA Recommended Practices, [Worker Participation](https://www.osha.gov/safety-management/worker-participation) | A QR poster in every zone opens a 30-second report page; no app or account, and no signal needed: a report made offline is kept on the phone and sent when the signal returns. The worker gets a tracking code and a status page that shows every step: received, under review, being fixed, fixed. |
| Include an option for anonymous reporting to reduce fear of reprisal. | OSHA, [Worker Participation](https://www.osha.gov/safety-management/worker-participation) | Reports are anonymous by default. No name, phone number, IP address or location is stored; repeat reports from one phone are recognised only through a hashed per-site pseudonym. |
| Avoid language barriers that aren't accounted for in the reporting system. | OSHA, [Reporting Safety and Health Concerns](https://www.osha.gov/sites/default/files/2_Reporting_Safety_And_Health_Concerns.pdf) | The report and status pages speak English, Arabic, Urdu, Hindi, Bengali, Nepali and Tagalog (picked from the phone, right-to-left where needed). Workers can write in any language; the AI translates for the safety team and keeps the original. |
| Identify and remove obstacles to worker participation, such as language or literacy difficulties. | ISO 45001 clause 5.4, as summarised by [NQA](https://www.nqa.com/en-gb/resources/blog/may-2018/worker-consultation-and-participation) | Picture tiles for the hazard type, a photo instead of typing, and the worker's own language. Reporting takes under a minute, on the shift, from the place where the hazard is. |
| Investigate close calls/near misses to determine the underlying hazards and their causes. | OSHA, [Hazard Identification and Assessment](https://www.osha.gov/safety-management/hazard-identification) | Each risk story puts every linked report side by side, with the original words, an English translation, the shift and the photo, plus Teamwork Graph context: related work, "Fixed here before" when the hazard came back, the procedure and the people to involve. |
| Group similar incidents and identify trends in hazards reported. | OSHA, [Hazard Identification and Assessment](https://www.osha.gov/safety-management/hazard-identification) | The linking engine groups reports of the same hazard across workers, shifts and languages into one risk story (100% precision, 95.7% recall with the production AI on a labelled 100-report set: [eval/RESULTS.md](../eval/RESULTS.md)). The Radar shows where hazards cluster on the site plan. |
| Determine the severity and likelihood of incidents for each hazard, and use them to prioritise corrective actions. | OSHA, [Hazard Identification and Assessment](https://www.osha.gov/safety-management/hazard-identification) | A 0 to 100 risk score built only from visible reasons: potential severity, independent reporters, shifts, getting worse, accelerating, photo evidence, recurrence. Open risks are listed most dangerous first. |
| Document inspections so you can later verify that hazardous conditions are corrected. | OSHA, [Hazard Identification and Assessment](https://www.osha.gov/safety-management/hazard-identification) | A fix task can't resolve a risk without a photo of the fix; the story shows the hazard as reported next to the photo of the fix, and a history of every change. |
| Investigate incidents and determine corrective actions with the participation of workers. | ISO 45001 clause 10.2 (with consultation under 5.4) | Every reporter is told when the fix is done, and one tap on "Yes, it's still there" reopens the risk as a recurrence, anonymously. |
| Check how many near misses occurred and how many were reported. | OSHA, [Reporting Safety and Health Concerns](https://www.osha.gov/sites/default/files/2_Reporting_Safety_And_Health_Concerns.pdf) | The Radar counts reports this week, open high risks, hazards fixed and median time to fix; the weekly Confluence report carries the numbers to the safety meeting. |
| Workers should not experience retaliation for reporting. | OSHA, [Worker Participation](https://www.osha.gov/safety-management/worker-participation) | Anonymity is enforced in the data model: QR-only facts (anonymity, photo, pseudonym) are trusted only from Forge SQL, never from editable Jira fields, and reporter names never appear in the weekly report. |

## Why it matters

Near misses are the cheapest lessons a site will ever get. Frank Bird's classic study of 1.75 million
accidents across 297 companies found roughly 600 near misses for every serious injury
([Professional Safety](https://www.dnv.com/energy/services/international-sustainability-rating-system/tribute-to-frank-bird/)),
and falls, slips and trips caused 39% of the 1,075 US construction deaths in 2023
([BLS](https://www.bls.gov/news.release/archives/cfoi_12192024.htm)). The guidance above exists so those
warnings are heard; Near-Miss Radar makes following it the easy path.
