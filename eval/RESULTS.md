# Linking accuracy

Near-Miss Radar's main promise is that it puts separate reports of the same hazard into one risk story,
across workers, shifts and languages, **without mixing up different hazards**. This is measured on a labelled set of
100 reports from one construction site over 12 days (89 hazards, 11 non-hazards; Arabic 21, Urdu 16, English 47, Hindi 13, Bengali 3),
written the way workers write: short, informal, often without naming the place because the QR poster already says where they are.

The set deliberately includes the hard cases: different hazards in the same place (a shaking scaffold, reversing trucks and a loose ladder at Gate 4),
the same equipment in different places (scaffolds at Gate 4 and on Floor 3, forklifts in the warehouse and at the loading bay),
slip and fall hazards side by side, repeat reports from the same phone, and messages that aren't hazards at all.
The data is in [dataset.ts](dataset.ts) and the method in [evaluate.ts](evaluate.ts).

Three conditions, all run through the same pipeline code as production:

- **Real AI (production)**: the whole pipeline with the production model (Forge LLM, Claude) translating, classifying and making
  the borderline "same hazard?" calls. Its 139 answers were recorded once and are replayed from
  [llm-cassette.json](llm-cassette.json) on every test run, so anyone can reproduce these numbers without calling the model.
- **Linking rules**: each report gets a correct classification, and the borderline AI check always answers "separate",
  its most cautious answer. This isolates the rules that decide which reports belong together.
- **AI switched off**: no AI at all, so the multilingual keyword fallback classifies every report.
  This is the worst case (AI down or over its daily budget).

| Metric | Real AI (production) | Linking rules (correct classification, cautious AI check) | AI switched off |
|---|---|---|---|
| Linking precision (pairs of reports put together that really are the same hazard) | 100.0% | 100.0% | 92.2% |
| Linking recall (pairs of reports of the same hazard that were put together) | 95.7% | 100.0% | 65.8% |
| Risk stories mixing two different hazards | 0 | 0 | 1 |
| Multi-report hazards reproduced exactly as one risk story | 15 of 16 | 16 of 16 | 6 of 16 |
| Multi-report hazards split over several stories | 1 | 0 | 10 |
| Non-hazards kept out of risk stories | 11 of 11 | 11 of 11 | 0 of 11 |
| Hazards kept (not dropped as non-hazards) | 89 of 89 | 89 of 89 | 89 of 89 |
| Hazard category correct | 80.9% | 100.0% | 73.0% |
| Equipment / place object correct | 86.5% | 100.0% | 75.3% |
| Place read from the text (general poster) | 5 of 5 | 5 of 5 | 5 of 5 |
| Borderline pairs sent to the AI check | 39 | 29 | 0 |

With the AI switched off, the mixed stories were: *s-crane-light + crane-load + s-crane-wind*.

**How to read it.**

- **With the real AI, no two different hazards were ever put in one risk story** (100.0% precision), every non-hazard
  was kept out, and 95.7% of same-hazard pairs were linked. The AI check answered 39 borderline questions, mostly
  correctly refusing to merge different hazards in the same place (the Gate 4 scaffold and the ladder next to it, oil by the stairs and
  an open hole on the same floor).
- **What the evaluation found and fixed.** The first runs exposed three real problems, now fixed and guarded by this test:
  related equipment in the same place was linked automatically (5 mixed stories); the AI check was asked about the most dangerous
  nearby risks instead of the closest matches; and every "same hazard" answer was discarded because the model's explanation was
  longer than the code accepted. Recall with the real AI went from 81% to 95.7% with precision unchanged at 100%.
- With no AI at all, linking stays precise (92.2%) because two reports must share a place *and* name the same
  equipment; recall drops because keywords miss some phrasings. Nothing is thrown away offline: unclassified messages wait as
  low-level risks for a person to review, because dropping a real hazard is worse than showing a canteen complaint.

Run it: `EVAL_WRITE=1 npx vitest run eval` (the numbers are also checked on every test run).
