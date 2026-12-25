# Guide for the independent blind-set author

This guide is for the person who writes the blind evaluation snippets in `eval/data/blind.js`. You should be someone who did **not** write or tune AlgoGap's prompt (`server/lib/prompts.js`) or static rules (`server/lib/staticChecks.js`), and who has not looked at the model's output on any snippet you write. An AI assistant that helped develop AlgoGap is not a suitable author.

## Why this set exists

The 30 snippets in `eval/data/cases.js` are **development data**. They were written while the prompt and the static rules were being developed, and several static rules were written with all 30 visible. That includes the 12 marked `test`. Those 12 must not be described as an independent or held-out test. A result that says anything about how AlgoGap does on code it was not tuned on has to come from snippets written by someone outside that work, before anyone runs the model on them. That is this set.

## 1. The six categories

Use exactly one of these ids for each snippet.

| Category id | Use it when the defect is... |
| --- | --- |
| `index_boundary_error` | An index or bound is off by one or outside the valid range (for example `i <= v.size()`, `a[n]`, wrong loop bounds, a derived index that is not the intended one). |
| `integer_overflow` | A value exceeds its integer type's range under the stated constraints (for example `(lo + hi) / 2`, an `int` sum or product that grows too large). |
| `base_case_error` | A recursion base case is missing, unreachable for some allowed input, or returns the wrong thing. |
| `mutation_during_iteration` | A container (`vector`, `map`, `set`, `unordered_map`, ...) is modified while it is being iterated, invalidating iterators or skipping elements. |
| `algorithmic_invariant_error` | A loop or pointer invariant is broken or progress stalls (for example `lo = mid` that never shrinks the range, a two-pointer loop that moves the wrong pointer). |
| `needs_context` | The code is correct, or is cut off, or is not C++ data-structure or algorithm code, so no defect can be labeled. |

A type or compile error has no category of its own. If you include one, label it with the nearest misconception above and explain your choice in `note`. If you cannot decide, do not use that snippet.

## 2. Data structure

`eval/data/blind.js` currently holds 12 placeholders created with `todo(id, category)`: two for each of the five bug categories and two `needs_context`. Replace each `todo(...)` call with a full object. Keep the ids, or rename them, as long as every id starts with `blind-` and is unique. You may hold 0 to 30 cases in total.

```js
{
  id: 'blind-idx-1',               // unique, starts with "blind-", not used in cases.js
  split: 'blind',                  // always 'blind'
  category: 'index_boundary_error',// one of the six ids above
  expectedLines: [3],              // 1-based line numbers inside `code`; [] for needs_context
  note: 'why these lines are the defect, and any assumption you made',
  code: `int f(const vector<int>& v) {
    int i = v.size();
    return v[i];
}`,
},
```

Write the code inside a template literal (backticks). Do not put a backtick or `${` inside the snippet.

## 3. Line numbers

`expectedLines` are **1-based** line numbers counted inside the `code` string: the first line of the snippet is line 1. Blank lines and comment lines count. List each line once, in any order. A diagnosable snippet needs at least one line; a `needs_context` snippet needs none (`[]`). The benchmark compares the model's lines with yours exactly, by any overlap, and within plus or minus one line, so be precise.

## 4. Fix-locus policy

List the lines a minimal correct fix must change, where the faulty reasoning is written down. Do not list the line where the symptom first shows up.

- If one statement is the defect, list only that line. Example: `int j = s.size();` on line 3, used correctly as `s[j--]` on line 6, is labeled `[3]`.
- If the defect itself spans several lines (both loop bounds of a nested loop, two swapped branches), or two lines are equally valid places to fix it, list all of them and say why in `note`.
- For a too-narrow integer type, list the declaration of the value that overflows, plus any expression that needs its own cast. A return type that must be widened along with it is a follow-on, not listed.
- A line that is correct once the defect is fixed is not listed, even if it is where the program crashes.
- Follow-on edits that only restructure code around the fix (moving a `++it` after changing to `it = erase(it)`) do not count.

## 5. Writing good snippets

- **Valid C++.** Apart from the labeled defect, the snippet should compile in a normal C++17 setting, given the usual headers and `using namespace std;`.
- **One clear defect** for each diagnosable snippet, unless you deliberately include two in the same category and label both.
- **State constraints** in a comment when the bug depends on them (for example `// n <= 100000, values up to 1e9`). Without a constraint, an overflow is not clearly a bug.
- **Short.** About 4 to 20 lines. The app accepts at most 150 lines.
- **Challenging but fair.** Good blind cases include:
  - valid code that looks suspicious (`needs_context`)
  - a bug that only appears under the stated constraints
  - unusual formatting or naming
  - a defect several lines away from where it is used
  - a genuinely truncated snippet (`needs_context`)
- **Unambiguous.** A second competent reader should reach the same category and lines without talking to you. If two categories fit equally well, rewrite or drop the snippet.
- **Varied.** Do not write all snippets of one category in the same style.

## 6. Do not copy existing material

Do not copy or lightly edit anything from:
- `server/data/presets.js` (the five presets)
- `server/data/drills.js` (the ten drills)
- `eval/data/cases.js` (the 30 development snippets)
- `eval/pilot/forms.md` (the pilot forms)

The model, prompt and static rules were shaped with that material in view, so a copy would not test anything new. `npm run smoke` checks the pilot forms for exact copies, but it cannot catch near copies, so that is up to you. Do not use well-known textbook or contest snippets verbatim either.

## 7. Write first, before any model output

Write and label every snippet **before** anyone runs AlgoGap or any AI model on it, and do not paste your snippets into AlgoGap or any AI tool while writing. If you see a model's answer first, your labels may drift toward it, and the result no longer measures the model against an independent judgment. If this happens by accident, note it and replace that snippet.

## 8. Independent second reviewer

A second person who also took no part in the prompt and rule work labels every snippet independently. They see only the `code` (not your category, lines or note) and write down a category and lines. This shows how clear the snippets are and gives a check on your labels.

## 9. Recording disagreements

Fill in the table below, one row per case. "Agreement" is `yes` when both the category and the line set match, `category only` when only the category matches, and `no` otherwise. For each disagreement, discuss and record the outcome in "Resolution": keep the author's label, change it (say to what), or drop the snippet. Never change a label after the model has been run. Keep this table with the evaluation records; it is part of the result.

| Case ID | Author category | Reviewer category | Author lines | Reviewer lines | Agreement | Resolution | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| | | | | | | | |
| | | | | | | | |
| | | | | | | | |
| | | | | | | | |
| | | | | | | | |
| | | | | | | | |
| | | | | | | | |
| | | | | | | | |
| | | | | | | | |
| | | | | | | | |
| | | | | | | | |
| | | | | | | | |

## 10. Validate the completed set

From the project folder:

```bash
npm run benchmark:dry
```

It prints `Blind: N written, M pending` and a `PROBLEM (blind): ...` line for anything wrong:
- duplicate or badly prefixed ids, or an id already used in `cases.js`
- a split other than `blind`, or an unknown category
- `expectedLines` that are not positive whole numbers, are repeated, or fall outside the snippet
- a `needs_context` case with lines, or a diagnosable case without them
- more than 30 cases

The command exits with code 1 while any problem remains. When it reports `M pending` as 0 and no problems, the set is complete. A live `--split blind` run refuses to start while any placeholder is unfilled.

## After you hand it over

The project team then commits the prompt, the static rules and both data files, tags the commit (for example `git tag eval-freeze`), and runs the blind split **once**:

`node eval/benchmark.js --split blind --compare --repeat 3 --out eval/results/blind.json --audit eval/results/audit.md`

**From the moment independently written snippets exist, the prompt and the static rules must not change.** If they change, the blind result no longer describes the frozen version, and a new independent set is needed. Results are reported as counts, including failed calls, with the tag and the model name, as a model evaluation on a small author-written set. They say nothing about student learning.
