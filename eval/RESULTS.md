# Linking accuracy

Near-Miss Radar's main promise is that it puts separate reports of the same hazard into one risk story,
across workers, shifts and languages, **without mixing up different hazards**. This is measured on a labelled set of
100 reports from one construction site over 12 days (89 hazards, 11 non-hazards; Arabic 21, Urdu 16, English 47, Hindi 13, Bengali 3),
written the way workers write: short, informal, often without naming the place because the QR poster already says where they are.

The set deliberately includes the hard cases: different hazards in the same place (a shaking scaffold, reversing trucks and a loose ladder at Gate 4),
the same equipment in different places (scaffolds at Gate 4 and on Floor 3, forklifts in the warehouse and at the loading bay),
slip and fall hazards side by side, repeat reports from the same phone, and messages that aren't hazards at all.
The data is in [dataset.ts](dataset.ts) and the method in [evaluate.ts](evaluate.ts).

Two honest conditions, run through the same pipeline code as production:

- **Linking rules**: each report gets a correct classification (the AI's job), and the borderline "same hazard?" AI check
  always answers "separate", its most cautious answer. This isolates the rules that decide which reports belong together.
- **AI switched off**: the whole pipeline with no AI at all, so the multilingual keyword fallback classifies every report.
  This is the worst case (AI down or over its daily budget).

| Metric | Linking rules (correct classification, cautious AI check) | Whole pipeline with the AI switched off |
|---|---|---|
| Linking precision (pairs of reports put together that really are the same hazard) | 100.0% | 92.2% |
| Linking recall (pairs of reports of the same hazard that were put together) | 100.0% | 65.8% |
| Risk stories mixing two different hazards | 0 | 1 |
| Multi-report hazards reproduced exactly as one risk story | 16 of 16 | 6 of 16 |
| Multi-report hazards split over several stories | 0 | 10 |
| Non-hazards kept out of risk stories | 11 of 11 | 0 of 11 |
| Hazards kept (not dropped as non-hazards) | 89 of 89 | 89 of 89 |
| Hazard category correct | 100.0% | 73.0% |
| Equipment / place object correct | 100.0% | 75.3% |
| Place read from the text (general poster) | 5 of 5 | 5 of 5 |
| Borderline pairs sent to the AI check | 29 | 0 |

With the AI switched off, the mixed stories were: *s-crane-light + crane-load + s-crane-wind*.

**How to read it.**

- With a correct classification, the rules reproduced every hazard exactly and never mixed two hazards. 29 borderline pairs
  (related equipment in the same place, such as the Gate 4 scaffold and the ladder next to it) went to the AI check instead of being
  linked automatically, and its cautious "separate" answer kept them apart.
- With no AI at all, linking stays precise (92.2%) because two reports must share a place *and* name the same
  equipment before they are linked; recall drops because the keywords miss some phrasings, so those reports wait as separate risks.
- Offline, nothing is thrown away: a message the keywords can't classify is kept as a low-level risk for a person to review,
  because dropping a real hazard is worse than showing a canteen complaint. With a correct classification, all non-hazards were kept out.

Run it: `EVAL_WRITE=1 npx vitest run eval` (the numbers are also checked on every test run).
