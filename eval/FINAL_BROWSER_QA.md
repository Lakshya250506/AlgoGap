# AlgoGap final browser QA

Manual checks to perform in a real browser before submission. **None of these has been performed yet.** Fill in "Actual result" and "Pass/Fail" only after doing the test yourself. Leave a test blank rather than guess. The automated checks (`npm run smoke`, `npm run benchmark:dry`, `npm run benchmark:cached`) do not replace these.

**Tester:** ____ **Date:** ____ **Browser and version:** ____ **OS:** ____ **Model shown by `GET /health`:** ____

**Common setup:**
- Run `npm start` in the project folder with a valid `GROQ_API_KEY` in your local `.env`. Never show `.env` on screen.
- Open `http://localhost:3000`. Open the browser developer tools (Console tab) and watch for errors throughout.
- To start from a clean history, click "Clear learning history". It keeps the participant id.

---

### QA-01 Desktop initial load
- **Preconditions:** Server running. Window at least 1280 px wide. Hard refresh (Ctrl+F5).
- **Actions:** Load the page. Read the top of the page down to the Analyze button.
- **Expected result:**
  - The step bar shows 1. Diagnose, 2. Reason, 3. Practice and 4. Review, with Diagnose marked current.
  - The "What happens to your code" box appears above the editor and says code goes to Groq, presets use stored text, history stays in this browser, C++ is never run, and results can be wrong.
  - Five preset buttons are shown.
  - The micro-drills show 10 cards.
  - The console shows no errors, and no "null" or "undefined" text appears anywhere.
- **Actual result:** ____
- **Pass/Fail:** ____

### QA-02 Mobile layout
- **Preconditions:** Developer tools device toolbar at 375 x 812, then at 768 x 1024.
- **Actions:** Scroll the whole page at each width. Open the optional problem fields. Load preset 1 and run it. Open the Reasoning Replay and step through it. Scroll the history.
- **Expected result:**
  - The page has no horizontal scrolling. Only code blocks and the replay table scroll sideways inside their own boxes.
  - Buttons are full-width or at least 44 px tall.
  - The Analyze bar stays reachable at the bottom on 375 px.
  - Step labels wrap cleanly, and the history bars and labels fit.
- **Actual result:** ____
- **Pass/Fail:** ____

### QA-03 Preset diagnosis
- **Preconditions:** Server running. The internet connection can be off for this test, apart from the Tailwind CDN.
- **Actions:** Click each of the five presets in turn and press "Analyze reasoning".
- **Expected result:**
  - The status line says the stored preset is loading. A diagnosis appears without an AI call.
  - Lines are highlighted, and the question has 3 options.
  - Before any answer: no category badge, no static warnings, no reasoning gap, no hint and no fixed code are visible. Only the note "The category and pattern checks appear after you answer" shows.
  - Preset 1 (binary search) also shows the Reasoning Replay.
- **Actual result:** ____
- **Pass/Fail:** ____

### QA-04 Custom Groq diagnosis
- **Preconditions:** Valid key in your local `.env`, and `GET /health` reports `groqConfigured: true`.
- **Actions:** Paste a short C++ snippet with a clear bug that is not a preset. Optionally add a constraint and a problem link. Press "Analyze reasoning".
- **Expected result:**
  - The status says the AI model is being asked. A diagnosis or a clear `needs_context` result appears within about 30 seconds.
  - If the AI reply was malformed twice, a clear "wrong format ... Try again" message appears and the code stays in the editor.
  - The response contains no hint, fixed code or reasoning gap before an answer.
  - The link is not opened by the app.
- **Actual result:** ____
- **Pass/Fail:** ____

### QA-05 Hint and reasoning workflow
- **Preconditions:** A fresh diagnosis on screen (preset or custom).
- **Actions:** Click "Show hint (a nudge, not the answer)". Then answer the question.
- **Expected result:**
  - The hint box appears. The full solution, fixed code and reasoning gap are still hidden.
  - The step bar shows Reason.
  - After a correct answer, the category badge, the static pattern checks and the reasoning gap appear.
- **Actual result:** ____
- **Pass/Fail:** ____

### QA-06 Independent solve
- **Preconditions:** A fresh diagnosis, no hint viewed.
- **Actions:** Pick the correct option first. If you pick a wrong one first, that is still allowed: at most one wrong answer before the correct one.
- **Expected result:**
  - The feedback says "Correct." and the correct option is marked.
  - A practice drill of the same category appears below.
  - The history row reads "Solved independently".
- **Actual result:** ____
- **Pass/Fail:** ____

### QA-07 Assisted solve
- **Preconditions:** A fresh diagnosis.
- **Actions:**
  - Case A: view the hint, then answer correctly.
  - Case B, on another fresh diagnosis: give two wrong answers without the hint, then answer correctly without opening the full solution.
- **Expected result:**
  - Both cases read "Solved with assistance" in history.
  - Case A also shows "(hint used)".
  - In case B, after the second miss the correct option is highlighted and the text says the solution is now available without confirmation.
- **Actual result:** ____
- **Pass/Fail:** ____

### QA-08 Full solution reveal
- **Preconditions:** A fresh diagnosis, unanswered.
- **Actions:** Click "Show full explanation and corrected code" and accept the confirmation. Then click the correct option if it is still offered.
- **Expected result:**
  - The corrected code, the explanation, the reasoning gap and the category appear.
  - The options are locked with the correct one marked.
  - History reads "Solution revealed" with no "(hint used)", and it stays "Solution revealed".
- **Actual result:** ____
- **Pass/Fail:** ____

### QA-09 Give-up confirmation
- **Preconditions:** A fresh diagnosis, unanswered.
- **Actions:** Click "Show full explanation and corrected code" and press Cancel in the dialog. Then double-click the button quickly and accept.
- **Expected result:**
  - The dialog text is "Reveal the solution without completing the reasoning exercise?"
  - Cancel reveals nothing.
  - A double click produces a single reveal with no duplicated content or errors.
- **Actual result:** ____
- **Pass/Fail:** ____

### QA-10 Server restart and re-run
- **Preconditions:** A diagnosis on screen.
  - Case A: no answers yet.
  - Case B: two wrong answers given, no hint.
- **Actions:** Stop the server (Ctrl+C) and start it again. Click an option (or the hint button). When the amber "session expired" notice appears, click "Re-run analysis". In case B, answer correctly.
- **Expected result:**
  - The notice appears instead of a raw error, and Re-run brings back a fresh question for the same code.
  - History still has one row for this code, with no duplicate. The row shows the re-run count.
  - Case B ends as "Solved with assistance", not "Solved independently".
- **Actual result:** ____
- **Pass/Fail:** ____

### QA-11 Micro-drill first-attempt and eventual correctness
- **Preconditions:** Clear history first. The drills section is visible.
- **Actions:**
  - Drill X: answer wrong, then right.
  - Drill Y: answer right at once.
  - Drill X again: answer it again.
- **Expected result:**
  - The feedback appears after each answer.
  - History shows "Correct on the first attempt: 1 of 2" and "Eventually answered correctly: 2 of 2 attempted".
  - Answering drill X again changes neither number.
  - The drill progress line counts 2.
- **Actual result:** ____
- **Pass/Fail:** ____

### QA-12 Completed-drill recurring-category bars
- **Preconditions:** QA-11 done. Note the three outcome counts first.
- **Actions:** Look at "Recurring categories". Complete one more drill in a category that has no sessions.
- **Expected result:**
  - Each row reads "N sessions · M drills", with "1 session" and "1 drill" in the singular.
  - The new drill adds a striped segment and changes only that row's drill count.
  - The solid segment and the three outcome counts do not change.
  - The longest row fills the track, and no segment overflows.
  - A row with no activity shows an empty track.
  - The legend above the bars explains solid and striped in words.
- **Actual result:** ____
- **Pass/Fail:** ____

### QA-13 Sample history exclusion
- **Preconditions:** QA-11 done.
- **Actions:** Click "Load sample history (demo data)". Then click "Export my history (JSON)" and open the file.
- **Expected result:**
  - Sample sessions are tagged "sample".
  - Drill first-attempt and eventual counts, the drill progress line and the striped drill segments do not include demo drills. The text says demo results are not counted.
  - The export contains no entries created by "Load sample history".
- **Actual result:** ____
- **Pass/Fail:** ____

### QA-14 Local history persistence after refresh
- **Preconditions:** Some sessions and drills in history.
- **Actions:** Refresh (F5). Then close the tab and reopen the page. Then use the browser Back and Forward buttons after leaving the page.
- **Expected result:**
  - The history rows, outcome labels, drill counts and bars are the same as before.
  - The editor and the step bar are usable.
  - The console shows no errors.
- **Actual result:** ____
- **Pass/Fail:** ____

### QA-15 Export and clear-history behavior
- **Preconditions:** Some history. Note the participant id shown after exporting.
- **Actions:** Click "Export my history (JSON)". Open the file. Click "Clear learning history" and confirm. Export again.
- **Expected result:**
  - The file is named `algogap-history-<8 characters>.json`, and the status line names it.
  - The file contains only `participantId`, `exportedAt`, `sessions`, `drills` and `replays`. It has no code, problem text or links.
  - After clearing, history is empty, but the second export uses the same participant id.
- **Actual result:** ____
- **Pass/Fail:** ____

### QA-16 Keyboard navigation and screen-reader labels
- **Preconditions:** Use the keyboard only. Turn on a screen reader (NVDA, Narrator or VoiceOver) for the second half.
- **Actions:** Tab from the top: skip link, presets, editor, optional fields, Analyze. Run a preset. Answer with Enter or Space. Use the hint and reveal buttons. Do the replay with Enter in the number field. Answer a drill. Reach the history buttons. With the screen reader on, move through the recurring-category bars and the step bar.
- **Expected result:**
  - Every control can be reached and used, and the focus outline is always visible.
  - Focus moves sensibly after answering and revealing.
  - The screen reader reads each bar as "<category>: N sessions and M drills", reads the legend with the bar group, announces feedback text, and announces the current step.
- **Actual result:** ____
- **Pass/Fail:** ____

---

**Summary:**
- Tests passed: ____ of 16
- Tests failed (ids): ____
- Issues found: ____
