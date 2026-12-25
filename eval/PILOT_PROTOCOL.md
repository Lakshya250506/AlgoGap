# AlgoGap exploratory pilot protocol

This protocol describes a small, exploratory look at whether students who use AlgoGap can handle a *different* example of the same misconception afterwards. It is a way to collect careful descriptive evidence and to find problems in the product. It cannot show that AlgoGap improves learning. No results are included in this repository, and none should be written down before the pilot has actually been run.

## Pilot kit

- `eval/pilot/forms.md`: Form A and Form B for each of the five categories. They were drafted with AI assistance: **a person must review every question, answer key and rationale before use.**
- `eval/pilot/score-sheet.csv`: one row per participant and category, filled in by the scorer.
- `node scripts/analyze-pilot.js eval/pilot/score-sheet.csv export1.json export2.json ...`: joins the score sheet to the history exports and prints per-participant rows, n, the change groups and the median and range of the times. It skips and lists anything missing or invalid.

**The pilot's results are only counts for those participants.** They are not an estimate for any larger group, and the script runs no statistical tests.

## Three kinds of evidence (keep them apart)

| Layer | What it shows | Where it lives | What it does not show |
| --- | --- | --- | --- |
| Automated checks | The code behaves as specified: no early answer leakage, strict AI-reply checks, history rules, static rules | `npm run smoke`, `npm run benchmark:dry`, `node eval/benchmark.js --cached` | Whether the AI diagnoses real code well, or whether students learn |
| Model evaluation and manual audit | How often a live model agrees with labeled snippets, and whether its questions, options, hints and fixes are acceptable | `node eval/benchmark.js` (live), `--audit` checklist, blind split | Learning. The 30 snippets in `cases.js` were used while the prompt and static rules were developed, so treat all of them as development data |
| Human learning evidence | What a small group of students did and said | This protocol | Anything beyond that group |

Do not mix the layers in a report. In particular, the 12 snippets labeled `test` in `eval/data/cases.js` do not validate how well the static rules generalize, because those rules were written with all 30 snippets visible.

## Before you start

- **Consent and ethics.** Participation is voluntary, a student may stop at any time and withdraw their data, and no name is collected: use only the participant id. Ask the school or institution whether this activity needs approval. For participants under 18, get the permission your institution requires. Tell participants plainly what the app does with their code: the code they paste (and any optional problem text) is sent to Groq for AI analysis, and they must not paste anything private or personal. The five presets send nothing to the AI.
- **People.** A facilitator who explains the session and keeps time, and ideally a second person who scores the transfer questions without knowing which form the participant used first.
- **Materials.** Two parallel question forms (A and B) for each category you test, written in advance, not shown anywhere in AlgoGap, and not written by the student. Drafts are in eval/pilot/forms.md; review and correct them before use. Each form is a short C++ reasoning question with one correct answer and a short rationale. Forms A and B must target the same misconception with different code and a different surface (names, constants, data structure).
- **Environment.** A browser with the app running, and the facilitator's stopwatch or a form with start and end times.

## Procedure for one participant (about 30 to 40 minutes)

1. **Consent and setup (3 min).** Read the consent text, record the participant id (or let the app create one: it appears in the history export), and note the date.
2. **Baseline question (5 min).** Give form A (or B, counterbalanced: half of the participants start with A, half with B). The participant answers once, with no help and no AlgoGap. Record the answer and the time taken. Do not give feedback.
3. **AlgoGap learning session (15 to 20 min).** The participant works through one snippet in the same category using AlgoGap: a preset for the same misconception, or code chosen by the facilitator. They follow the flow shown on the page: diagnose, reason, practice, review. Do not coach. Note when they ask for help, and record when they start and finish.
4. **Transfer question (5 min).** Give the other form (B or A). It is a different example of the same misconception. The participant answers once, with no help. Record the answer and the time taken. This first answer is the transfer result. Optionally let them look at the rationale and answer again afterwards, and record that second answer separately.
5. **Export (1 min).** The participant presses "Export my history (JSON)" in the history section and gives the file to the facilitator. It contains no code, problem text or links.
6. **Feedback (5 min).** Ask the questions below and write the answers down in the participant's own words.

## What to record

| Item | Definition |
| --- | --- |
| Baseline first-attempt correct | The first answer to the baseline question is correct (yes or no) |
| Transfer first-attempt correct | The first answer to the transfer question, given before any feedback, is correct (yes or no) |
| Transfer eventual correct | Correct after seeing the rationale and trying again (yes or no, only if you allow a second try) |
| Time to answer | Seconds from the question being shown to the first answer, for baseline and for transfer |
| Session completion time | Minutes from the start to the end of the AlgoGap session |
| Outcome | From the export: `independent`, `assisted`, `revealed` or `progress` for each session |
| Hint and solution use | `hintShown` and `fixShown` from the export |
| Drill results | `firstAttemptCorrect`, `attemptCount`, `eventualCorrect`, `completedAt` per drill. `null` first attempt means unknown, and demo data is excluded from the export |
| Problems | Anything that broke, confused the participant, or looked wrong in the AI's output |

"First-attempt correctness" and "eventual correctness" are always reported separately. A student who needs several tries has not shown the same thing as a student who gets it right at once.

## Qualitative feedback questions

1. What did you think the bug was before using AlgoGap, and after?
2. Which step helped you most: the highlighted lines, the question, the hint, the practice example, or the history? Which was least useful?
3. Was anything in the AI's question, options or hint wrong or confusing? What?
4. Did you feel you were guided to think, or were you handed the answer? When?
5. Would you use it again, and for what?

## Analysis

Enter each participant's results in eval/pilot/score-sheet.csv (copy it first), then run 
ode scripts/analyze-pilot.js <your copy of the sheet> <export files>. Check every skipped row it lists. The script prints the per-participant rows and the counts described below; add the qualitative themes yourself.

- Report counts for every participant. Do not report only an average.
- For each participant show baseline and transfer first-attempt correctness side by side, then summarize how many participants changed from incorrect to correct, stayed the same, or changed from correct to incorrect.
- Report eventual correctness and completion times separately, with the median and the range.
- Quote qualitative feedback and group it by theme. Keep a list of product problems found.
- State the number of participants next to every result.

## Limits you must state

- **Sample size.** A pilot of roughly 6 to 12 students cannot support significance tests or general claims.
- **No control group.** Any change from baseline to transfer could come from practice, from the question being easier, from remembering the baseline, or from the facilitator. Counterbalancing the forms reduces the item-difficulty problem but does not remove the others.
- **Selection.** Volunteers are not a sample of all students.
- **One session.** Nothing is known about retention after a day or a week.
- **AI variability.** The same code can get a different diagnosis on another day or with another model. Record the model name shown by `GET /health` and the date.
- **Consent.** Without proper consent and approval the data cannot be used.

## Separate post-freeze evaluation set (for the model, not for students)

Give the author `eval/BLIND_AUTHOR_GUIDE.md`: it has the data format, the labeling policy and the review table.

The 30 snippets in `eval/data/cases.js` are development data. For a model evaluation that can be reported, build a separate set that follows these rules:

1. **Author.** The snippets and labels are written by someone who did not take part in writing the prompt or the static rules, and who has not seen their output. An AI assistant that helped develop the project is not a suitable author either.
2. **Content.** Up to 30 snippets in `eval/data/blind.js`, in the same shape as `cases.js`, about 5 per category plus a few `needs_context` cases (valid, incomplete or outside C++ data structures). They must not copy the development snippets, presets or drills. Use the labeling policy at the top of `cases.js` ("fix locus") for `expectedLines`.
3. **Independent labels.** A second person labels each snippet independently (category and lines) without seeing the first labels. Disagreements are listed and resolved by discussion, and the list is kept.
4. **Before any model run.** Nobody runs the model on these snippets, and nobody changes the prompt or the static rules after reading them. Check the file with `npm run benchmark:dry` (it prints `Blind: N written, M pending`).
5. **Freeze.** Commit the prompt, the static rules and both data files, and tag the commit.
6. **One run.** `node eval/benchmark.js --split blind --compare --repeat 3 --out eval/results/blind.json --audit eval/results/audit.md`. Report the printed counts, including failed calls, together with the tag and the model name. Do not rerun after seeing the result and then report only the better run.
7. **Audit.** A person other than the author fills in the audit checklist for the model's questions, options, hints and fixes.

Report these results as a model evaluation on a small, author-written set. They say nothing about learning.

## Report template

Fill this in only after the pilot has been run. Leave nothing here as an estimate.

- Date, place, facilitator, number of participants: ____
- Model name and date of the AI analysis: ____
- Consent and approval: ____
- Per participant: baseline first attempt ____, transfer first attempt ____, transfer eventual ____, times ____, outcome ____, hint or solution used ____
- Summary counts (with n stated): ____
- Themes in student feedback: ____
- Product problems found: ____
- What this pilot cannot show: ____
