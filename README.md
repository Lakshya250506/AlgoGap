# AlgoGap

A C++ data structures and algorithms misconception diagnostic tool for ConstructEd 2026. It asks students to examine *why* their reasoning failed before it shows a fix.

**AlgoGap never compiles, runs, or sandboxes C++ code.** It reads code as text, runs heuristic pattern checks, and (for non-preset code) asks a Groq model.

## Setup

Requires Node.js 18 or newer.

```bash
npm install
cp .env.example .env      # Windows PowerShell: Copy-Item .env.example .env
# edit .env and set GROQ_API_KEY
npm start                 # http://localhost:3000
```

The five presets, the micro-drills, and the Reasoning Replay work without a Groq key. Pasting your own code needs `GROQ_API_KEY`.

| Variable | Purpose |
| --- | --- |
| `GROQ_API_KEY` | Server-side only. Required for non-preset code. |
| `GROQ_MODEL` | Optional. Defaults to `openai/gpt-oss-120b`. It must be a model your key can use: run `npm run models` to list them. Surrounding spaces and quotes are ignored. `GET /health` shows the model in use. |
| `PORT` | Optional. Defaults to 3000. |
| `TRUST_PROXY` | Optional integer, default `0` (off). Number of reverse proxies in front of the app (usually `1` on Render, Fly, Heroku or nginx). Applied only when greater than 0. See the warning under "API". |

Other scripts: `npm run models` (lists the Groq models your key can use; one GET request, the key is not printed), `npm run dev` (auto-restart) and `npm run smoke` (offline API checks, including the no-leak rule and Groq error mapping with a stubbed fetch).

## Troubleshooting Groq errors

Errors name the configured model and never include the key.

| Message starts with | Cause | Fix |
| --- | --- | --- |
| `Groq does not recognize or allow the model "..."` | HTTP 404 or a model error. `GROQ_MODEL` is misspelled, retired, or not available on your plan (for example `llama-3.3-70b-versatile` is listed as Enterprise only on Groq's models page). | Run `npm run models` to list the models your key can use, set `GROQ_MODEL` in `.env` to one of them, and restart the server. |
| `Groq rejected the server's API key` | HTTP 401/403 | Check `GROQ_API_KEY` in `.env`. |
| `Groq rate limit reached ...` | HTTP 429 | Wait (the message shows `retry-after` when Groq sends it) or use a preset. |
| `Model "..." did not respond within 25s` | Timeout | Retry, or use a preset. |

## Benchmark

The dataset is `eval/data/cases.js`: 30 snippets, 5 per category plus 5 `needs_context`, split into 18 dev and 12 test. The test cases are not held out (see "Evaluation protocol"): treat all 30 as dev data. The 5 presets are kept separate. Live runs call Groq directly, so the preset cache is bypassed, and use `temperature: 0`.

### Ground-truth labels

`expectedLines` follow the "fix locus" policy written at the top of `eval/data/cases.js`: the lines holding the defect itself, not the line where the crash first shows up. Examples: `idx-d3` lists only line 3 (`j = s.size()`), because line 6 is correct once `j` is correct; `base-d2` lists line 3 (`countDown(n - 2)` jumps over the `n == 0` base case for odd `n`); `ovf-d3` lists only the declaration, because that is the only line the fix edits. A reasonable answer can still point at the symptom line, which is why the ±1 metric exists. Labels must not be edited to fit a model's output.

### Dataset validation

`validateDataset()` in `eval/benchmark.js` checks: unique ids; valid category and split names; exactly 30 cases, 18 dev and 12 test; exactly 5 per category (including `needs_context`); `expectedLines` are positive, unique integers inside the snippet; `needs_context` has none; every diagnosable case has some. Each failure is reported as `<id>: <rule>`. `npm run benchmark:dry` runs the checks and exits with code 1 if any fail. A live run repeats them first and also rejects unfinished `TODO` placeholders (`code: null`), before any call is made.

All 30 snippets are written (0 pending). Several are adversarial on purpose: valid code that looks suspicious, constraint-dependent overflows, two mistakes in one snippet, unusual formatting, and an incomplete file. A snippet whose `code` is `null` would be skipped and counted as pending, so you can still add slots with the `todo(...)` helper.

```bash
npm run benchmark:dry                         # validate dataset + static-checks-only baseline (no key, no network)
npm run benchmark                             # live, all snippets
node eval/benchmark.js --split test           # live, the 12 test cases (still dev data)
npm run benchmark:compare                     # the 12 test cases, with vs without static signals
node eval/benchmark.js --split blind         # live, blind split only (eval/data/blind.js); add --compare for static ON vs OFF
node eval/benchmark.js --presets              # live on the 5 presets
npm run benchmark:cached                      # presets from cache (offline harness check)
```

Every run prints the calls **attempted, succeeded and failed**, and how many of the successes needed the one automatic format retry ("Succeeded after format retry"). Failed calls are listed by id with their error. Accuracy rows have two columns:

- **conditional on successes**: correct / calls that returned a diagnosis.
- **end-to-end**: correct / calls attempted, so a failed call counts as wrong and is never dropped.

The runner prints this explanation with the first score block. A gap between the two columns means calls failed. A `-` in the end-to-end column means the metric is undefined for failed calls (precision, false positives, missed bugs). No row combines the metrics into one overall score. `--compare` runs the same held-out cases twice (static signals ON, then OFF, same prompt otherwise) and checks that both runs used identical case ids.

Rows: category accuracy (overall, diagnosable, `needs_context`); line localization on diagnosable snippets (exact line-set match, any expected line hit, any line within ±1, and micro-averaged precision and recall of the predicted lines); false positives (a bug claimed on `needs_context` code); missed bugs (a bug called `needs_context`). Precision, false positives and missed bugs are conditional only, because a failed call predicts nothing. Options: `--delay <ms>`, `--temperature <n>`, `--no-static`.

Audit and variance options (the scoring above is unchanged):

| Flag | Effect |
| --- | --- |
| `--out <path>` | Writes a JSON record: `date`, `model`, `temperature`, `static` (`true`, `false`, or `"both"` for `--compare`), `repeat`, `split`, `gitShortHash` (`null` outside a git repo), and per condition and per case `{ id, split, expectedCategory, expectedLines, prediction, error }`. `prediction` is the full normalized diagnosis: options with their `correct` flags, `hint`, `fixedCode`, `explanation`. With `--repeat`, each case also has `runs`. |
| `--audit <path>` | Writes a Markdown checklist for human review of the diagnosable cases of the selected split (default `test`; the WITH-static run under `--compare`). Each case shows the numbered code, expected vs predicted category and lines, the question, the options with the marked-correct one flagged, the hint, `fixedCode` and the explanation, then five checkboxes: category is right; the marked-correct option is actually correct; the question does not reveal the fix; the hint does not reveal the fix; `fixedCode` fixes the bug without changing intended behavior. |
| `--repeat <n>` | Runs every case `n` times (default 1, and then the output is unchanged). Scores use run 1 only. Extra runs feed a per-case category stability report that lists unstable case ids, and any case where a run failed is listed as incomplete. |

Put outputs under `eval/results/`, which is git-ignored (they hold model output, not secrets, but they are run artifacts).

## Evaluation protocol

The 12 original test cases were used while the static rules were being written. Treat all 30 as dev data. Final results use the blind split, written and labeled before any model run, with the prompt and static rules frozen at a git tag.

The `test` label in `eval/data/cases.js` is kept only so older commands and run files keep working. The static rules `neighbor-index-past-end`, `loop-bound-le-size-var`, `int-product-before-modulo`, `recursion-before-guard`, `recursion-equality-base-converging`, `index-erase-skips-next`, `string-vector-used-as-counter` and the narrower `assign-mid-no-step` were written or changed after all 30 snippets were visible, so no static-rule number from the 30 (including `npm run benchmark:dry`) is a held-out number, and a `--compare` result on `--split test` cannot show how the static rules generalize.

### The blind split

The author's instructions, the labeling policy and the blank independent-review table are in `eval/BLIND_AUTHOR_GUIDE.md`. Hand that file to the independent author.

`eval/data/blind.js` holds up to 30 snippets, written and labeled before any model run by someone who did not take part in writing the prompt or the static rules, in the same shape as `cases.js` (`id` starting with `blind-`, `split: 'blind'`, `category`, `expectedLines`, `code`, `note`). It ships with placeholders only. It is read only by `--split blind` (and reported by `--dry` as `Blind: N written, M pending`); the default run and the dev, test and 30-case counts never include it. A live blind run refuses to start while any placeholder is unfinished. Validation checks unique `blind-` ids that do not collide with `cases.js`, valid categories, positive unique `expectedLines` inside the snippet, no lines for `needs_context`, lines for every diagnosable case, and 0 to 30 cases.

### Order of work

1. **Develop on the 30.** `node eval/benchmark.js --split dev --out eval/results/dev.json` (and `--split test`, now treated as more dev data). Adjust `server/lib/prompts.js` and `server/lib/staticChecks.js` as needed. Do not look at the blind snippets while doing this.
2. **Write the blind snippets and labels** in `eval/data/blind.js`, without model output, and check them with `npm run benchmark:dry`.
3. **Freeze.** Commit the prompts, static rules, `eval/data/cases.js` and `eval/data/blind.js`, then tag the commit (for example `git tag eval-freeze`). After the tag, the prompt, the static rules and the labels do not change.
4. **Run the blind split with and without static signals, repeated.** `node eval/benchmark.js --split blind --compare --repeat 3 --out eval/results/blind.json --audit eval/results/audit.md`.
5. **Fill in the audit checklist.** Open `eval/results/audit.md`, review each diagnosable case, and tick the five boxes only when the statement is true. Have a second reviewer do the same independently if you can.
6. **Report.** Quote the printed counts as counts, with the commit hash and tag from the run record.

When reporting, state the size of the blind split, that the snippets are not sampled from student work, and that one snippet moves a percentage by several points, so results are descriptive and not evidence of general accuracy. The audit checks the model's questions, options, hints and fixes, which the category and line metrics do not.
## Reveal rules and expired sessions

`hint` is always available. The full explanation and corrected code is available through the "Show full explanation and corrected code" button at any time (after a confirm prompt unless the question is solved or 2 incorrect answers have been given). If the server has forgotten a session (30-minute TTL, or a restart), the API returns `code: "session_expired"` and the page shows a "Re-run analysis" button.

## API

| Route | Body | Returns |
| --- | --- | --- |
| `GET /health` | | `{ ok, groqConfigured, model }` |
| `POST /api/diagnose` | `{ code, problemContext?, problemUrl? }` (the last two are optional, see "Optional problem prompt and link") | `{ diagnosisId, status, category, problemLines, staticWarnings, reasoningGap, socraticQuestion, options, clarifyingQuestion }`. Never `hint` or `fixedCode`. For `status: "diagnosed"`, `category` is `null`, `staticWarnings` is `[]` and `reasoningGap` is `null`, because each one states the answer to the question being asked. `problemLines` (the line highlights) are always returned. For `status: "needs_context"` the category, warnings and `reasoningGap` are returned as before. |
| `POST /api/answer` | `{ diagnosisId, optionId }` | `{ correct, attempts, feedback, solved, revealUnlocked, correctOptionId, reasoningGap, outcome, category, staticWarnings }`. `category` and `staticWarnings` (`{ line, category, message }`) are returned once the question is solved or after 2 incorrect answers (including the repeat call on a solved session). Before that they are `null` and `[]`. `correctOptionId` appears under the same condition. `reasoningGap` appears only once solved. `outcome` (`independent`, `assisted` or `revealed`, see "Learning outcomes") is `null` until the question is solved or the fix was revealed. |
| `POST /api/reveal` | `{ diagnosisId, level: "hint" \| "fix" }` | Level `hint`: `hint` only. Level `fix`: `hint` + `category` + `staticWarnings` + `reasoningGap` + `correctOptionId` + `fixedCode` + `explanation` + `outcome` + `alreadyRevealed`. The only route that returns the fix. |
| `GET /api/presets` | | Preset code and the replay trace. No diagnoses. |
| `GET /api/drills`, `POST /api/drills/check` | `{ drillId, optionId }` | Drills without answers; server-side answer check. |

Reveal rules: `hint` is available at any time. `fix` is served after the hint, after the question is solved, after 2 incorrect answers (friction, not a lock: the page drops the confirmation and highlights the correct option), or when the request sends `giveUp: true`. The page confirms a give-up with "Reveal the solution without completing the reasoning exercise?". 

### What is sent where (shown on the page before you submit)

- Code you paste, and any optional problem constraints, are sent to Groq for AI analysis. For a problem link only the site name is sent. This README does not make claims about how Groq retains or uses data; check Groq's own terms before pasting anything private.
- The five preset examples are answered from stored text on the server and make no AI call.
- Learning history is stored only in the current browser (`localStorage`). Export is a file you choose to send.
- AlgoGap never compiles or executes submitted C++.
- AI diagnoses and static warnings are suggestions, not proof.

### Strict checks on the AI's reply

A live diagnosis is accepted only if it follows the format in the system prompt, and nothing is repaired or guessed. `status` must be exactly `diagnosed` or `needs_context` (spaces and letter case are ignored) and must agree with `category`. A diagnosed reply needs 1 to 3 distinct whole-number `problemLines` inside your code, exactly 3 answer options each with text, feedback and a true or false `correct`, exactly one of them true, and non-empty `reasoningGap`, `socraticQuestion`, `hint`, `fixedCode` and `explanation`. A `needs_context` reply drops any fixed code, hint, question or options the model added. Anything else returns a 502 with `code: "invalid_diagnosis"` and a message such as "The AI returned a diagnosis in the wrong format (problemLines must list at least one line). Nothing was shown. Try again." No line number is ever invented.

**One automatic format retry.** When a reply breaks these rules (`invalid_diagnosis`), the server asks the model once more with the same request plus one extra user message: "Your previous reply broke the required format (<reason>). Reply again with ONE JSON object that follows every rule." The reason is the same short text as in the error message above, and never contains the student's code or the key. A second bad reply is the 502 the student sees. The retry happens only for `invalid_diagnosis`: rejected keys or models (401, 403, 404), rate limits (429), other HTTP errors, timeouts, network errors and unreadable replies are never retried. It is skipped when the call that failed took more than 15 seconds, and one request never makes more than 3 model calls in total, counting the leak-guard retry. Whether a retry was used is stored as `formatRetry` on the server-side session record only and is never in a response. The benchmark prints "Succeeded after format retry: N" and writes `succeededAfterFormatRetry` per condition to the `--out` file; scoring is unchanged, and a call that failed twice is still one failed call. Because the checks are strict, some real replies will still be rejected; the student can try again. Measure how often in a live run before relying on it.

### Learning measures

The page records, in the browser only, what it can observe. None of these is a measure of learning on its own; see `eval/PILOT_PROTOCOL.md`.

- **Session outcome** (`independent`, `assisted`, `revealed`): see "Learning outcomes" below.
- **Drill measures** (each micro-drill is a different example of a category):
  - `firstAttemptCorrect`: the first answer ever given to that drill was correct. `null` means unknown (an older record).
  - `attemptCount`: answers submitted up to and including the first correct one. Practice after completion is not recorded. `null` when unknown.
  - `eventualCorrect`: the drill was answered correctly at least once.
  - `completedAt`: time of the first correct answer, or `null`.
  The history shows first-attempt correctness ("correct on the first attempt: X of Y") and eventual completion ("eventually answered correctly: Z of N attempted") on separate lines, with a count of older records whose first attempt is unknown. Demo results from "Load sample history" are never counted. A drill answer is saved before its feedback is shown, so the first attempt cannot be lost. Older `{ correct, ts }` records are read as eventual success with an unknown first attempt, and nothing is invented for them.
- **After a server restart** ("Re-run analysis"), help already received is kept: a viewed hint, wrong answers counted across the old and new session (2 in total is assisted), and a revealed solution. An already solved question keeps its outcome. A re-run with no earlier help starts clean.

### Learning outcomes

The server decides the outcome and returns it as `outcome`. Three facts are tracked separately on the session and are not interchangeable: **hint viewed** (the hint was actually served), **fix unlocked** (the fix may be requested, for example after 2 wrong answers) and **fix revealed** (the corrected code and explanation were actually served). Unlocking a solution is not the same as revealing it.

| `outcome` | When | History label |
| --- | --- | --- |
| `independent` | The question was solved with no hint viewed and fewer than 2 wrong answers. One wrong answer followed by a correct one is still independent. | Solved independently |
| `assisted` | The question was solved after the hint was viewed, or after 2 wrong answers, and the full solution was never served. | Solved with assistance |
| `revealed` | The full solution was actually served (give-up or the fix button) before the question was solved. | Solution revealed |
| `null` | Not solved and not revealed. | In progress |

The outcome is set once. If the student solves the question and then opens the hint or the full solution, the earlier outcome is kept. Viewing a hint is never counted as revealing the solution. If the fix is revealed first, solving afterwards stays `revealed`. The history row shows "(hint used)" when the hint was viewed on its own.

Older `localStorage` entries are still read: `independent`, `first_try` and `retry` map to Solved independently (or to Solved with assistance when the entry has a viewed hint or 3 or more attempts), `answer_shown` and `assisted` map to Solved with assistance, `revealed` and a viewed fix map to Solution revealed, and a null outcome on a solved entry is judged from the hint flag and the attempt count.
The page withholds the category badge and the "Static pattern checks" block until `/api/answer` or `/api/reveal` returns them. The history row stores the category as unknown until then and shows "Category not revealed", and the recurring-categories chart counts only entries with a known category.

Validation: code must be non-empty, at most 8,000 characters and 150 lines. Live model calls are limited to 10 per minute per IP. Preset requests are not counted.

**Proxy and rate limiting:** by default the app ignores `X-Forwarded-For`, so the rate limit sees the connecting address. Behind a reverse proxy that address is the proxy's, so every user would share one limit. Set `TRUST_PROXY` to the number of proxies in front of the app (usually `1`). Do not set it when there is no proxy: clients could then spoof their IP with `X-Forwarded-For` and bypass the limit.

## How it works

- `server/lib/staticChecks.js` strips comments and string literals, then flags heuristic patterns ("Potential code pattern detected"). Results are passed to the model as untrusted context. They stay on the server and reach the student only after the question is solved, after 2 misses, or with a fix reveal.
- `server/lib/prompts.js` holds the system prompt. The student code is wrapped in `<untrusted_code>` tags and the model is told to treat it as data.
- `server/lib/groqClient.js` calls Groq in JSON mode and validates the output (known category, valid line numbers, exactly one correct option). Options are shuffled server-side.
- `server/lib/sessionStore.js` keeps diagnoses in a `Map` for 30 minutes. A server restart drops them.
- Preset code is matched (whitespace-normalized) against `server/data/presets.js` and answered from the cache with no network call.
- The Reasoning Replay uses the hand-written trace in the binary search preset (`nums = [1,3,5,7]`, `target = 7`), capped at 5 steps, where `left = mid` stalls from step 3.
- History lives in `localStorage` under `algogap.history.v1`. "Load sample history" adds entries tagged "sample"; "Clear learning history" deletes everything. Sample sessions stay listed under Recent sessions, but they are excluded from the recurring-category counts, the outcome totals, the drill statistics and the export. The page says so in a caption under the totals.

## Optional problem prompt and link

Section 1 has a collapsed "Optional: problem prompt and link" area with two fields.

- **Problem prompt / constraints**: short text (up to 1,000 characters and 15 lines), for example "lowercase letters only, 1 <= n <= 100000". It is passed to the model inside `<untrusted_problem_context>` tags, after any tag-like text in it has been removed, and the system prompt tells the model to treat it as data and never follow instructions in it.
- **Problem link**: an `http://` or `https://` address. **AlgoGap never opens, fetches or scrapes it.** The server checks only the scheme and the host name (no credentials, no IP addresses, no `localhost`, a host name that contains a dot). Only the lowercase host name, such as `leetcode.com`, goes into the prompt, inside `<untrusted_problem_link>` and marked as "not opened". The path, query and fragment are dropped.

Neither value is stored in the session, returned by any endpoint, or written to `localStorage` (Re-run keeps them in memory for that page only). The prompt also tells the model never to state expected outputs or answers for specific inputs or test cases. That is an instruction to the model: it cannot be verified by code, so check model output during the audit (`--audit`) for any such leak. Requests for the five presets use the cached diagnosis and ignore these fields after validating them.

### needs_context policy

The system prompt now says to prefer a concrete diagnosis over `needs_context` when the code has a defect that is wrong whatever the problem asks (for example a counting array declared as `vector<string>` and incremented, an index not derived from the counted value, an out-of-range index, an invalid iterator, overflow, a missing base case). `needs_context` is kept for snippets that are cut off, are not C++ data-structure code, look correct, or have no findable defect. A type or compile error has no category of its own, so the model is told to use the nearest one and explain the type problem in `reasoningGap`. A new static rule, `string-vector-used-as-counter`, flags `vector<string> x(n, 0)` that is then incremented; it is reported under `index_boundary_error`, the nearest category, and is a heuristic. Whether the model now diagnoses a snippet such as `calculateScore` instead of returning `needs_context` depends on the model and is not covered by the offline tests, which only check that the policy text and the static signal reach the prompt. Check it with a live run. The prompt changed after the dev snippets were written, so reset the evaluation protocol's freeze to start after this change.

## Static checks: what they can and cannot do

`server/lib/staticChecks.js` is a set of narrow text heuristics. It never compiles or runs code, has no type information, and does not know input constraints. Every result is a "potential code pattern", not a diagnosis. Current offline baseline on the 30 snippets (`npm run benchmark:dry`): the expected category is flagged on 15 of 25 diagnosable snippets, a warning lands within one line of an expected line on 16 of 25, and there are 0 warnings on the 5 `needs_context` snippets. These numbers describe pattern coverage on this dataset only (see the caveat in "Evaluation protocol").

Known misses, left unchanged on purpose because a safe rule is not possible without types, values or semantics:

- Overflow that depends on constraints stated only in a comment (`ovf-d2`, `ovf-d3`) or on the declared type of an accumulator.
- Off-by-one index arithmetic such as `arr[n - i]` (`idx-d2`) and an initial index set to `size()` that is used later (`idx-d3`): whether the value is wrong depends on how it is used.
- A recursive base case that tests the node's children instead of the node (`base-d3`): the same text is correct when callers never pass null.
- Container insertion through `operator[]` inside a loop (`mut-t1`): inserting into a `std::map` does not invalidate iterators, an `unordered_map` insertion can rehash, and the checker cannot see the container type.
- Stalled progress that is not an `l = mid` assignment (`inv-d3`, `inv-t1`, `inv-t2`): detecting a pointer that never advances needs data flow.
- `(low + high) / 2` is flagged as potential overflow whether or not the inputs can be large, so it can point at a different category than the real bug (`inv-d1`, `inv-d2`).

Rules added or narrowed in this pass, each with regression tests in `eval/smoke.js` that include look-alike code that must stay silent: neighbor access `v[i + 1]` in a loop bounded by `i < v.size()`; `<=` against a variable initialised from `size()`; `(a * b) % 1000000007` with both operands `int`; a recursive call before any conditional; an `==` base case with two pointers moving toward each other by 1; index-based `erase` without adjusting the index; and `l = mid` / `r = mid`, which is now reported only for the bound that can equal a floor or upper midpoint, and not when the loop condition guarantees progress. A recursion with no `if` is no longer reported when it contains a loop (for example over a node's children).

## Offline tests vs live evaluation vs human evidence

- **Offline** (`npm run smoke`, `npm run benchmark:dry`, `node eval/benchmark.js --cached`): no Groq key, no network. They check the API contract (no early leakage of `hint`, `fixedCode`, `reasoningGap`, `explanation`, category or warning text), outcome labels, expired-session handling, dataset structure and the static rules. A stubbed `fetch` covers Groq error mapping. They say nothing about how well the model diagnoses code.
- **Live** (`node eval/benchmark.js` with a real `GROQ_API_KEY`, `--compare`, `--repeat`): calls the model and measures category and line agreement on the 30 dev snippets, or on the blind split. Results depend on the model, the prompt and the day, so record the run file written by `--out`.
- **Manual browser QA** (`eval/FINAL_BROWSER_QA.md`): 16 procedures with blank result fields. They are not done until someone performs them.
- **Human evidence is separate** (see `eval/PILOT_PROTOCOL.md` for how to run a small exploratory learner evaluation, and for how to build a post-freeze evaluation set written by someone outside the development and tuning work). The audit checklist (`--audit`) is a manual review of the model's questions, options, hints and fixes. Browser testing and any study with students are also separate from the benchmark. No classmate or student study has been run for this project, and nothing here shows that AlgoGap improves learning.

## Leak guard on live diagnoses

A model can put the corrected code into the question, an option or the hint, which defeats the exercise. After a live diagnosis is parsed, `server/lib/groqClient.js` checks whether the question, the hint or any option text contains a line of `fixedCode` that is not already in the student's own code. Whitespace is collapsed before comparing. Lines shorter than 8 characters, and lines made only of braces, parentheses, `else` or `return`, are ignored.

- No leak: the diagnosis is used as is (`leakGuard: ok`).
- Leak: the model is called once more with the extra instruction "Do not include corrected code in the question, options or hint". A clean second reply is used (`retried`).
- Still leaking, or the retry fails or is unreadable: the diagnosis is kept and only the hint is blanked to an empty string (`hint_blanked`). The guard never throws, and a failure of the first call is still reported as an error.

The result is stored as `leakGuard` on the server-side session record only. No API response contains it, and cached presets are not checked. An empty hint is served as empty text and does not count as a viewed hint, so it does not turn a solve into "Solved with assistance"; the page shows a short "No hint is available" message instead. The guard compares text lines, so it cannot catch a paraphrase of the fix, and when the leak is in the question or an option that survives the retry, only the hint is blanked and the question and options are still shown.

## Pilot export

The history section has an "Export my history (JSON)" button. The pilot kit in eval/pilot/ (forms, score sheet) and scripts/analyze-pilot.js use this file; see "Pilot kit" below. It downloads `algogap-history-<participantId>.json` from the browser using a Blob and a temporary link. Nothing is uploaded; the student sends the file to a teacher or study partner.

`participantId` is a random 8-character id (`a-z`, `0-9`) created the first time it is needed and kept in `localStorage` under `algogap.participant.v1`. "Clear learning history" does not remove it, so one browser keeps one id.

```json
{
  "participantId": "k3x9q2ab",
  "exportedAt": "2026-12-29T05:00:00.000Z",
  "sessions": [
    { "id": "…", "ts": 1767000000000, "category": "index_boundary_error", "attempts": 1, "outcome": "independent",
      "hintShown": false, "fixShown": false, "reruns": 0, "priorAttempts": 0, "firstTry": true }
  ],
  "drills": { "idx-1": { "firstAttemptCorrect": false, "attemptCount": 2, "eventualCorrect": true, "completedAt": 1767000100000, "ts": 1767000100000 } },
  "replays": [ { "ts": 1767000200000, "presetId": "binary_search_stall", "correct": 7, "total": 10, "stallPredicted": true } ]
}
```

`outcome` is `independent`, `assisted`, `revealed` or `progress` (see "Learning outcomes"). `category` is `null` for a session whose category was never revealed. `firstTry` is true when `attempts` is 1 and the session was solved. Each field is copied by name, so the file never contains code, problem prompts, links, static warnings or model text. Entries created by "Load sample history" are left out.

## Limitations

- AlgoGap does not run, compile or sandbox C++. It reads code as text, so it cannot confirm that a snippet fails or what it prints.
- The static checks are narrow text heuristics with known misses and some false alarms. They are signals, not proof.
- The model can be wrong: it can pick the wrong category, point at the wrong line, write a wrong "correct" option, or leak part of the fix. The leak guard catches repeated lines only.
- Questions have 3 answer options (occasionally 4). A random pick is right about a third of the time, and after one miss the remaining pick is a 50% guess, so "solved after one retry" is weak evidence of understanding. That is why outcomes treat a hint or 2 misses as assistance.
- The 30 benchmark snippets are small, written for this project and were used while the prompt and rules were being tuned. They are not samples of real student code.
- Any pilot with students will be small and its results are descriptive. This project has not shown that AlgoGap improves learning.

## AI assistance

Kiro and Claude were used for development support on this project: writing and reviewing code, tests and documentation. In particular, the 30 snippets in `eval/data/cases.js` and their labels were drafted with that assistance during development, so they are dev data and should be reviewed by the team before anyone relies on them. The blind split in `eval/data/blind.js` is to be written and labeled before any model run by someone outside the development and tuning work (see `eval/PILOT_PROTOCOL.md`). The diagnoses shown to students for non-preset code are produced by a Groq-hosted model at run time, and the five presets and the ten drills are fixed text written in advance.

## Pilot kit

Not served by the web app. See `eval/PILOT_PROTOCOL.md` for how to run a session.

- `eval/pilot/forms.md`: two parallel forms (A and B) for each of the five categories, ten in total. Each is a short C++ reasoning question with a free-text answer key and a short rationale. A and B target the same misconception with different code. The forms were drafted with AI assistance and **must be reviewed by a person before use**. They do not reuse any snippet from the presets, drills or benchmark data (`npm run smoke` checks this).
- `eval/pilot/score-sheet.csv`: the header row only. Columns: `participantId,category,firstFormUsed,baselineFirstAttemptCorrect,baselineSeconds,transferFirstAttemptCorrect,transferSeconds,transferEventualCorrect,sessionMinutes,scorer,notes`. Yes/no cells accept `yes`, `no`, `true`, `false`, `1`, `0`; `transferEventualCorrect` may be empty.
- `node scripts/analyze-pilot.js <score-sheet.csv> <export1.json> [export2.json ...]`: joins each score-sheet row to the participant's history export by `participantId`. It prints one line per row (baseline and transfer first attempt, the change `incorrect->correct` / `same` / `correct->incorrect`, eventual correctness, session outcome counts, first-attempt drill results), then n participants and n rows, the count in each change group, and the median and range of the times. Rows or exports that are missing, unreadable or do not match the "Pilot export" format are skipped and listed. Only the documented export fields are read, and only counts are printed: never notes, code or problem text. There are no averages on their own, no statistical tests and no p-values. **The pilot's results are only counts for those participants.**

## Release checklist

1. **Secrets stay out of the source.** `.gitignore` excludes `.env`, `node_modules/` and `eval/results/` (and local logs and `algogap-submission.zip`). `.env.example` has an empty `GROQ_API_KEY=` and no real value. Never paste a key into a README, a test or a screenshot.
2. **Run `npm run release-check`.** It walks the project folder (skipping `node_modules` and `.git`) and never opens `.env`. It **fails** when any other file contains text that looks like a Groq key, printing only the file path and line number, never the matched text, and when `.gitignore` lacks `node_modules/`, `.env` or `eval/results/`. It **warns** when `.env` exists ("Exclude .env from any zip or upload"), when the folder is not a Git repository, when `node_modules` exists, and when the blind split still has pending cases (read through the dataset loader). `npm run release-check -- --strict` also fails while a `.env` is present, which is useful on a copy that is about to be shared.
3. **Check what Git tracks** (without printing any file contents). In a Git checkout run:
   - `git ls-files | Select-String -Pattern '(^|/)\.env$|^node_modules/|^eval/results/'` should print nothing.
   - `git check-ignore -v .env` should name the `.gitignore` rule.
   - `git log --all --oneline -- .env` should print nothing. If it prints a commit, the key is in history: removing the file is not enough.
   The folder this project was built in is not a Git repository, so there is nothing tracked yet. Run these checks after the first `git init` and `git add`, before the first commit.
4. **Rotate any credential that may have been exposed.** If a Groq key was ever pasted into a chat, a commit, a screenshot, an archive or a shared folder, create a new key in the Groq console, put it in your local `.env`, and delete the old one. This is a step only you can do; the project's tools never read `.env`.
5. **Freeze before the blind run.** The prompt (`server/lib/prompts.js`) and the static rules (`server/lib/staticChecks.js`) are committed and frozen at a Git tag before `node eval/benchmark.js --split blind` is run, and are not changed afterwards (see "Evaluation protocol").
6. **Make a clean source archive with the script.** From the project folder:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\create-clean-archive.ps1
   ```
   For the submission file itself, use this exact command. It stages a copy (without `.env` and `node_modules`), zips the copy, and writes `algogap-submission.zip` in the folder that contains the project folder:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\create-clean-archive.ps1 -OutputPath (Join-Path (Split-Path (Get-Location).Path) 'algogap-submission.zip')
   ```
   Without `-OutputPath` it writes `algogap-source-<date-time>.zip` in the folder that **contains** the project folder (for example `C:\Users\you\Downloads\algogap-source-20261228-101500.zip`) and prints the full path, the file count and a SHA256. Choose the file name with `-OutputPath C:\path\algogap-submission.zip`; a path inside the project folder is refused. What it does:
   - Copies the project to a temporary folder with `robocopy`, leaving out `.env` and every `.env.*` file (only `.env.example` is copied, on purpose), `node_modules`, `.git`, `eval/results`, logs, temporary files and earlier archives. It never opens, prints, moves or deletes `.env`. Hidden files such as `.gitignore` are kept.
   - Builds the ZIP with the `tar.exe` that ships with Windows 10 and later (or the built-in .NET ZIP classes), so no extra tool is needed.
   - Opens the finished ZIP and checks its **actual entries**: it fails if `.env`, `node_modules`, `.git` or `eval/results` appears, if a required file is missing, if any text file contains Groq-key-like text (reported by entry name and line number only, never the text), or if `.env.example` does not have an empty `GROQ_API_KEY=` placeholder. A ZIP that fails a check is deleted and the script exits with code 1. Robocopy codes 0 to 7 count as success; 8 and above stop the script.

   > **`.gitignore` does not protect a ZIP you make by hand.** It only tells Git what to track. Right-click "Send to > Compressed folder", `Compress-Archive` or a file manager will happily include `.env` and `node_modules`. Use the script (or `git archive`), and check the result.
   >
   > **An archive without `.git` cannot tell you whether a key was ever committed.** The checks above look at the files in the archive only. If the project has Git history, run the `git log --all -- .env` check in step 3 as well, and rotate any key that was ever committed or shared.

   With Git, `git archive --format=zip --prefix=algogap/ --output=algogap-submission.zip HEAD` also works, because only tracked files are included. To prove an archive works from scratch, extract it somewhere else (`tar -xf <zip> -C $env:TEMP\verify`), then in the extracted `algogap` folder run `npm ci`, `npm run smoke`, `npm run benchmark:dry` and `npm run release-check -- --strict` (there is no `.env` in the copy, so it can pass). `npm ci` needs network access to the npm registry; the checks do not call Groq. The person receiving the archive creates their own `.env` from `.env.example`.
   `npm run release-check` groups its output into security failures, packaging warnings, missing Git repository, pending blind evaluation and outstanding browser tests. Exit code 0 only means no security failures; it does not mean the project is release-ready.
7. **Run the checks:** `node --check public/app.js`, `npm run smoke`, `npm run benchmark:dry`, `npm run benchmark:cached`, `npm run release-check`. They need no key and make no call to Groq. Then work through `eval/FINAL_BROWSER_QA.md` by hand.
8. **Know the production limit:** the Tailwind Play CDN (see Notes).
## Customizing

- Prompts: `server/lib/prompts.js`
- Presets and cached diagnoses: `server/data/presets.js`
- Drills: `server/data/drills.js`
- Heuristic rules: `server/lib/staticChecks.js`
- UI text and layout: `public/index.html`, `public/app.js`, `public/styles.css`
- Evaluation cases: `eval/benchmark.js`

## Notes

- **Production limitation (Tailwind).** The page loads Tailwind from the Play CDN (cdn.tailwindcss.com), which Tailwind documents as meant for development. It compiles styles in the browser, needs internet access, and the Content-Security-Policy in server/index.js has to allow that host and inline styles. It works for a classroom demo or a pilot. For a public release, build a static stylesheet with the Tailwind CLI, serve it from public/, remove the CDN script from public/index.html, and tighten the Content-Security-Policy. That needs a build step, which this project deliberately does not have, so it is documented here and not done.
- The page needs internet access to fetch Tailwind. Without it the app still works but is unstyled.