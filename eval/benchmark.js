'use strict';

/**
 * AlgoGap evaluation runner.
 *
 *   node eval/benchmark.js --dry                 validate dataset, static-check baseline. No network, no key.
 *   node eval/benchmark.js                       live run on all 30 snippets (needs GROQ_API_KEY in .env)
 *   node eval/benchmark.js --split dev|test      live run on one split (dev = 18, test = 12)
 *   node eval/benchmark.js --split blind         live run on the blind split (eval/data/blind.js). Never part of the
 *                                                default run or of the 30-snippet counts. Needs every snippet written.
 *   node eval/benchmark.js --compare             held-out test split, WITH vs WITHOUT static signals
 *   node eval/benchmark.js --no-static           live run without static signals in the prompt
 *   node eval/benchmark.js --presets             live run on the 5 presets (cache bypassed)
 *   node eval/benchmark.js --cached              presets from the cache (offline harness check)
 *   options: --delay <ms> (default 600), --temperature <n> (default 0)
 *   --repeat <n>        run every case n times (default 1); prints per-case category stability.
 *                       Scores use run 1 only; extra runs only feed the stability report.
 *   --out <path>        write a JSON record of the run (meta + every full prediction) for audit.
 *   --audit <path>      write a Markdown checklist for human review of diagnosable cases of the
 *                       selected split (default: test; the WITH-static run when --compare).
 *
 * Write outputs under eval/results/ (git-ignored).
 *
 * Live runs call diagnoseWithGroq() directly, so the preset cache is always bypassed.
 * Snippets live in eval/data/cases.js. Entries with code === null are TODO placeholders.
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { diagnoseWithGroq, resolveModel } = require('../server/lib/groqClient');
const { runStaticChecks } = require('../server/lib/staticChecks');
const { presets } = require('../server/data/presets');
const { cases: allCases } = require('./data/cases');

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const opt = (f, d) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : d);

const DIAGNOSABLE = ['index_boundary_error', 'integer_overflow', 'base_case_error', 'mutation_during_iteration', 'algorithmic_invariant_error'];
const FATAL = new Set(['model_not_found', 'auth_error', 'not_configured']);

const pct = (n, d) => `${n}/${d} (${d ? ((100 * n) / d).toFixed(1) + '%' : 'n/a'})`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lineCount = (code) => code.split(/\r\n|\r|\n/).length;
const near = (got, want, tol) => want.some((w) => got.some((g) => Math.abs(g - w) <= tol)); // tol 0 = any expected line hit
const sameSet = (a, b) => a.length === b.length && b.every((x) => a.includes(x));

// ---------------------------------------------------------------- dataset checks
const VALID_CATEGORIES = [...DIAGNOSABLE, 'needs_context'];
const VALID_SPLITS = ['dev', 'test'];

/**
 * Checks the dataset's structure. Returns { problems, bySplit, byCat, todo }; `problems` is a list of
 * messages that each name the case and the rule that failed. Empty means valid.
 * opts.allowTodo (default false): unfinished `code: null` placeholders are a problem in a final evaluation
 * run. The offline --dry mode passes true so it can report how many remain.
 */
function validateDataset(cases, opts = {}) {
  const allowTodo = opts.allowTodo === true;
  const problems = [];
  const ids = new Set();
  const bySplit = { dev: 0, test: 0 };
  const byCat = {};
  let todo = 0;

  if (!Array.isArray(cases)) return { problems: ['dataset must be an array of cases'], bySplit, byCat, todo };

  cases.forEach((c, idx) => {
    const id = c && typeof c.id === 'string' && c.id ? c.id : `(entry #${idx + 1})`;
    if (!c || typeof c !== 'object') { problems.push(`${id}: entry is not an object`); return; }
    if (typeof c.id !== 'string' || !c.id) problems.push(`${id}: missing id`);
    else if (ids.has(c.id)) problems.push(`${id}: duplicate id`);
    ids.add(c.id);

    if (!VALID_CATEGORIES.includes(c.category)) problems.push(`${id}: unknown category "${c.category}" (allowed: ${VALID_CATEGORIES.join(', ')})`);
    else byCat[c.category] = (byCat[c.category] || 0) + 1;
    if (!VALID_SPLITS.includes(c.split)) problems.push(`${id}: split must be "dev" or "test", got "${c.split}"`);
    else bySplit[c.split] += 1;

    const isTodo = c.code === null;
    if (isTodo) {
      todo += 1;
      if (!allowTodo) problems.push(`${id}: unfinished TODO entry (code is null); fill it in before a final evaluation run`);
    } else if (typeof c.code !== 'string' || !c.code.trim()) {
      problems.push(`${id}: code must be a non-empty string`);
    }

    // expectedLines
    const lines = c.expectedLines;
    if (!Array.isArray(lines)) { problems.push(`${id}: expectedLines must be an array`); return; }
    const bad = lines.filter((l) => !Number.isInteger(l) || l < 1);
    if (bad.length) problems.push(`${id}: expectedLines must be positive integers, found ${JSON.stringify(bad)}`);
    if (new Set(lines).size !== lines.length) problems.push(`${id}: expectedLines has duplicates ${JSON.stringify(lines)}`);
    if (isTodo) return; // placeholders have no snippet to check against
    if (c.category === 'needs_context' && lines.length) problems.push(`${id}: needs_context must have no expectedLines, found ${JSON.stringify(lines)}`);
    if (DIAGNOSABLE.includes(c.category) && !lines.length) problems.push(`${id}: diagnosable case is missing expectedLines`);
    if (typeof c.code === 'string') {
      const n = lineCount(c.code);
      const outside = lines.filter((l) => Number.isInteger(l) && l > n);
      if (outside.length) problems.push(`${id}: expectedLines ${JSON.stringify(outside)} are outside the snippet (it has ${n} lines)`);
    }
  });

  if (cases.length !== 30) problems.push(`expected exactly 30 cases, found ${cases.length}`);
  if (bySplit.dev !== 18) problems.push(`expected exactly 18 dev cases, found ${bySplit.dev}`);
  if (bySplit.test !== 12) problems.push(`expected exactly 12 test cases, found ${bySplit.test}`);
  for (const k of VALID_CATEGORIES) if ((byCat[k] || 0) !== 5) problems.push(`expected exactly 5 ${k} cases, found ${byCat[k] || 0}`);
  return { problems, bySplit, byCat, todo };
}
// ---------------------------------------------------------------- blind split (eval/data/blind.js)
// Loaded lazily and only for --split blind (and for the --dry report), so a default run can never include it.
const BLIND_MAX = 30;
function loadBlind() { return require('./data/blind').cases; }

/**
 * Structure checks for the blind file. Returns { problems, written, pending }.
 * opts.allowTodo (default false): code: null placeholders are pending, which is fine for --dry but a problem for a real run.
 * opts.mainIds: ids already used by cases.js, so the two files cannot collide.
 */
function validateBlind(blind, opts = {}) {
  const allowTodo = opts.allowTodo === true;
  const mainIds = opts.mainIds || new Set();
  const problems = [];
  const ids = new Set();
  let written = 0;
  let pending = 0;
  if (!Array.isArray(blind)) return { problems: ['blind dataset must be an array of cases'], written, pending };
  if (blind.length > BLIND_MAX) problems.push(`blind split may hold 0 to ${BLIND_MAX} cases, found ${blind.length}`);

  blind.forEach((c, idx) => {
    const id = c && typeof c.id === 'string' && c.id ? c.id : `(blind entry #${idx + 1})`;
    if (!c || typeof c !== 'object') { problems.push(`${id}: entry is not an object`); return; }
    if (typeof c.id !== 'string' || !c.id) problems.push(`${id}: missing id`);
    else {
      if (!c.id.startsWith('blind-')) problems.push(`${id}: blind ids must start with "blind-"`);
      if (ids.has(c.id)) problems.push(`${id}: duplicate id`);
      if (mainIds.has(c.id)) problems.push(`${id}: id is already used in cases.js`);
    }
    ids.add(c.id);
    if (c.split !== 'blind') problems.push(`${id}: split must be "blind", got "${c.split}"`);
    if (!VALID_CATEGORIES.includes(c.category)) problems.push(`${id}: unknown category "${c.category}" (allowed: ${VALID_CATEGORIES.join(', ')})`);

    const isTodo = c.code === null;
    if (isTodo) {
      pending += 1;
      if (!allowTodo) problems.push(`${id}: unfinished placeholder (code is null); write every blind snippet before a final run`);
    } else if (typeof c.code !== 'string' || !c.code.trim()) {
      problems.push(`${id}: code must be a non-empty string`);
    } else {
      written += 1;
    }

    const lines = c.expectedLines;
    if (!Array.isArray(lines)) { problems.push(`${id}: expectedLines must be an array`); return; }
    const bad = lines.filter((l) => !Number.isInteger(l) || l < 1);
    if (bad.length) problems.push(`${id}: expectedLines must be positive integers, found ${JSON.stringify(bad)}`);
    if (new Set(lines).size !== lines.length) problems.push(`${id}: expectedLines has duplicates ${JSON.stringify(lines)}`);
    if (isTodo) return;
    if (c.category === 'needs_context' && lines.length) problems.push(`${id}: needs_context must have no expectedLines, found ${JSON.stringify(lines)}`);
    if (DIAGNOSABLE.includes(c.category) && !lines.length) problems.push(`${id}: diagnosable case is missing expectedLines`);
    if (typeof c.code === 'string') {
      const n = lineCount(c.code);
      const outside = lines.filter((l) => Number.isInteger(l) && l > n);
      if (outside.length) problems.push(`${id}: expectedLines ${JSON.stringify(outside)} are outside the snippet (it has ${n} lines)`);
    }
  });
  return { problems, written, pending };
}

/**
 * Which cases a run uses. The blind file is read only when split is "blind"; every other combination
 * uses cases.js alone, so the blind cases can never leak into the default, dev or test runs.
 */
function selectCases({ split, compare, main, loadBlindCases }) {
  if (split === 'blind') return loadBlindCases();
  if (compare) return main.filter((c) => c.split === 'test');
  if (split === 'dev' || split === 'test') return main.filter((c) => c.split === split);
  return main;
}
// ---------------------------------------------------------------- scoring
// Every attempted call is counted. A failed call (error, timeout, rate limit) has pred === null.
//   conditional  = accuracy among calls that succeeded
//   end-to-end   = correct / ATTEMPTED, so failed calls count as wrong and are never dropped
function score(results) {
  const ok = results.filter((r) => r.pred);
  const isDiag = (r) => r.c.category !== 'needs_context';
  const hasLines = (r) => isDiag(r) && r.c.expectedLines.length > 0;
  const metric = (subset, test) => {
    const all = results.filter(subset);
    const succ = ok.filter(subset);
    return { n: succ.filter(test).length, cond: succ.length, e2e: all.length };
  };

  // Line localization on diagnosable cases that have expected lines.
  let tp = 0, predicted = 0, expected = 0, expectedAll = 0;
  for (const r of results.filter(hasLines)) {
    const want = new Set(r.c.expectedLines);
    expectedAll += want.size;
    if (!r.pred) continue;
    const got = new Set(r.pred.problemLines);
    tp += [...got].filter((l) => want.has(l)).length;
    predicted += got.size;
    expected += want.size;
  }

  return {
    attempted: results.length,
    succeeded: ok.length,
    failed: results.length - ok.length,
    failures: results.filter((r) => !r.pred).map((r) => ({ id: r.c.id, error: r.error })),
    // Calls that only succeeded because a malformed reply was asked for again once. Informational: scoring is unchanged,
    // and a call that failed twice is still a failed call.
    formatRetried: ok.filter((r) => r.pred.formatRetry === true).length,
    catOverall: metric(() => true, (r) => r.pred.category === r.c.category),
    catDiag: metric(isDiag, (r) => r.pred.category === r.c.category),
    catNc: metric((r) => !isDiag(r), (r) => r.pred.category === 'needs_context'),
    exact: metric(hasLines, (r) => sameSet(r.pred.problemLines, r.c.expectedLines)),
    anyHit: metric(hasLines, (r) => near(r.pred.problemLines, r.c.expectedLines, 0)),
    pm1: metric(hasLines, (r) => near(r.pred.problemLines, r.c.expectedLines, 1)),
    falsePos: metric((r) => !isDiag(r), (r) => r.pred.category !== 'needs_context'),
    missed: metric(isDiag, (r) => r.pred.category === 'needs_context'),
    loc: { tp, predicted, expected, expectedAll },
  };
}

let explained = false;
function explainColumns() {
  if (explained) return;
  explained = true;
  console.log('\nHow to read the two columns (n is small, so read counts, not just percentages):');
  console.log('  conditional = correct / calls that SUCCEEDED. Failed calls are not in this denominator.');
  console.log('  end-to-end  = correct / calls ATTEMPTED. A failed call counts as wrong, so nothing is dropped silently.');
  console.log('  A gap between the two columns means calls failed. "-" means the metric is undefined end-to-end,');
  console.log('  because a failed call makes no prediction (precision, false positives, missed bugs).');
}

function printScore(title, s) {
  explainColumns();
  const row = (label, m, e2e = true) =>
    console.log(`${label.padEnd(34)} ${pct(m.n, m.cond).padEnd(18)} ${e2e ? pct(m.n, m.e2e) : '-'}`);
  console.log(`\n=== ${title} ===`);
  console.log(`Calls attempted ${s.attempted}, succeeded ${s.succeeded}, failed ${s.failed}  (call success rate ${pct(s.succeeded, s.attempted)})`);
  console.log(`Succeeded after format retry: ${s.formatRetried}`);
  console.log(`${''.padEnd(34)} ${'conditional (succeeded)'.padEnd(18)} end-to-end (attempted)`);
  row('Category, overall', s.catOverall);
  row('Category, diagnosable', s.catDiag);
  row('Category, needs_context', s.catNc);
  row('Exact line-set match', s.exact);
  row('Any expected line hit', s.anyHit);
  row('Any line within +/-1', s.pm1);
  const { tp, predicted, expected, expectedAll } = s.loc;
  console.log(`${'Line precision (micro)'.padEnd(34)} ${pct(tp, predicted).padEnd(18)} -   [correct predicted lines / predicted lines]`);
  console.log(`${'Line recall (micro)'.padEnd(34)} ${pct(tp, expected).padEnd(18)} ${pct(tp, expectedAll)}   [expected lines found / expected lines]`);
  row('False positives (needs_context)', s.falsePos, false);
  row('Missed bugs (called needs_context)', s.missed, false);
  if (s.failed) {
    console.log('Failed calls:');
    s.failures.forEach((f) => console.log(`  - ${f.id}: ${f.error || 'unknown error'}`));
  }
}
// ---------------------------------------------------------------- runners
// Every runLive() call is remembered here so --out / --audit can write it afterwards.
const recorded = [];

/**
 * Runs each case `repeat` times. A result is { c, pred, error, runs }: pred/error are run 1
 * (what score() uses); `runs` holds every run for the stability report.
 */
async function runLive(cases, { useStatic, label, delay, temperature, repeat = 1 }) {
  const results = [];
  console.log(`\n--- ${label} (model ${resolveModel()}, temperature ${temperature}, static signals ${useStatic ? 'ON' : 'OFF'}) ---`);
  for (const c of cases) {
    const runs = [];
    for (let k = 1; k <= repeat; k++) {
      const tag = repeat > 1 ? `  [run ${k}/${repeat}]` : '';
      try {
        const warnings = useStatic ? runStaticChecks(c.code) : [];
        const pred = await diagnoseWithGroq(c.code, warnings, { temperature });
        runs.push({ pred, error: undefined });
        const okCat = pred.category === c.category;
        console.log(`${okCat ? 'ok' : 'x '} ${c.id.padEnd(8)} got ${pred.category} ${JSON.stringify(pred.problemLines)}  want ${c.category} ${JSON.stringify(c.expectedLines)}${tag}`);
      } catch (err) {
        runs.push({ pred: null, error: err.message });
        console.log(`!! ${c.id.padEnd(8)} ERROR ${err.message}${tag}`);
        if (FATAL.has(err.code)) {
          console.log('Stopping: this error will repeat for every case. Fix it and rerun.');
          process.exit(1);
        }
      }
      await sleep(delay);
    }
    results.push({ c, pred: runs[0].pred, error: runs[0].error, runs });
  }
  recorded.push({ label, useStatic, repeat, results });
  return results;
}

/** Per-case category stability across repeated runs. Only printed when repeat > 1. */
function printStability(title, results, repeat) {
  if (repeat <= 1) return;
  console.log(`\n=== Category stability, ${title} (${repeat} runs per case) ===`);
  const unstable = [];
  const incomplete = [];
  for (const r of results) {
    const done = r.runs.filter((x) => x.pred);
    const cats = r.runs.map((x) => (x.pred ? x.pred.category : 'ERROR'));
    if (done.length < repeat) {
      incomplete.push(r.c.id);
      console.log(`  ${r.c.id.padEnd(8)} INCOMPLETE  ${done.length}/${repeat} runs succeeded: ${cats.join(', ')}`);
    } else if (new Set(cats).size > 1) {
      unstable.push(r.c.id);
      console.log(`  ${r.c.id.padEnd(8)} UNSTABLE    ${cats.join(', ')}`);
    } else {
      console.log(`  ${r.c.id.padEnd(8)} stable      ${cats[0]}`);
    }
  }
  const stable = results.length - unstable.length - incomplete.length;
  console.log(`Stable in all ${repeat} runs: ${pct(stable, results.length)}`);
  console.log(`Unstable case ids: ${unstable.length ? unstable.join(', ') : 'none'}`);
  if (incomplete.length) console.log(`Incomplete (some runs failed) case ids: ${incomplete.join(', ')}`);
}

// ---------------------------------------------------------------- run record (--out) and audit file (--audit)
function gitShortHash() {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || null;
  } catch (_) {
    return null; // not a git repo, or git is not installed
  }
}

function ensureDirFor(file) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
}

function writeRunRecord(file, { temperature, repeat, splitLabel }) {
  const statics = new Set(recorded.map((r) => r.useStatic));
  const record = {
    date: new Date().toISOString(),
    model: resolveModel(),
    temperature,
    static: statics.size > 1 ? 'both' : [...statics][0],
    repeat,
    split: splitLabel,
    gitShortHash: gitShortHash(),
    conditions: recorded.map((rec) => ({
      label: rec.label,
      static: rec.useStatic,
      succeededAfterFormatRetry: rec.results.filter((r) => r.pred && r.pred.formatRetry === true).length,
      cases: rec.results.map((r) => ({
        id: r.c.id,
        split: r.c.split || null,
        expectedCategory: r.c.category,
        expectedLines: r.c.expectedLines,
        prediction: r.pred || null, // full normalized diagnosis: options with correct flags, hint, fixedCode, explanation
        error: r.error || null,
        ...(repeat > 1 ? { runs: r.runs.map((x) => ({ prediction: x.pred || null, error: x.error || null })) } : {}),
      })),
    })),
  };
  ensureDirFor(file);
  fs.writeFileSync(file, JSON.stringify(record, null, 2) + '\n', 'utf8');
  console.log(`\nWrote run record: ${file}`);
}

function writeAuditChecklist(file, { temperature, auditSplit }) {
  const rec = recorded[0]; // with --compare this is the WITH-static run
  const fence = '````';
  const lines = [];
  const cases = rec.results.filter((r) => r.c.category !== 'needs_context' && r.c.split === auditSplit);
  lines.push('# AlgoGap human audit checklist', '');
  lines.push(`- Date: ${new Date().toISOString()}`);
  lines.push(`- Model: ${resolveModel()}, temperature ${temperature}, static signals ${rec.useStatic ? 'ON' : 'OFF'}`);
  lines.push(`- Git: ${gitShortHash() || 'n/a'}`);
  lines.push(`- Split: ${auditSplit}. Cases: ${cases.length} diagnosable snippets (needs_context snippets are not audited here).`);
  lines.push('- Review each case without editing the predictions. Tick a box only if the statement is true.', '');

  for (const r of cases) {
    const c = r.c;
    const p = r.pred;
    lines.push('---', '', `## ${c.id}`, '');
    if (c.note) lines.push(`Dataset note: ${c.note}`, '');
    lines.push(`${fence}cpp`, ...c.code.split(/\r\n|\r|\n/).map((l, i) => `${String(i + 1).padStart(2)}: ${l}`), fence, '');
    lines.push(`- Expected: category \`${c.category}\`, lines ${JSON.stringify(c.expectedLines)}`);
    if (!p) {
      lines.push(`- Predicted: NONE. The call failed: ${r.error || 'unknown error'}`, '');
      lines.push('Nothing to review for this case.', '');
      continue;
    }
    lines.push(`- Predicted: category \`${p.category}\` (${p.category === c.category ? 'matches' : 'DIFFERS'}), lines ${JSON.stringify(p.problemLines)}`, '');
    if (p.status === 'needs_context') {
      lines.push(`The model returned needs_context. Clarifying question: ${p.clarifyingQuestion}`, '');
    } else {
      lines.push(`**Question:** ${p.socraticQuestion}`, '', '**Options:**', '');
      for (const o of p.options) {
        lines.push(`- ${o.id}. ${o.text}${o.correct ? '  **<- marked correct**' : ''}`);
        if (o.feedback) lines.push(`  - feedback: ${o.feedback}`);
      }
      lines.push('', `**Hint:** ${p.hint}`, '', '**fixedCode:**', '', `${fence}cpp`, p.fixedCode, fence, '', `**Explanation:** ${p.explanation}`, '');
    }
    lines.push(
      '- [ ] category is right',
      '- [ ] the marked-correct option is actually correct',
      '- [ ] the question does not reveal the fix',
      '- [ ] the hint does not reveal the fix',
      '- [ ] fixedCode fixes the bug without changing intended behavior',
      ''
    );
  }
  ensureDirFor(file);
  fs.writeFileSync(file, lines.join('\n'), 'utf8');
  console.log(`Wrote audit checklist: ${file} (${cases.length} cases)`);
}

function runDry(cases) {
  const { problems, bySplit, byCat } = validateDataset(allCases, { allowTodo: true }); // --dry may report pending TODOs
  const real = allCases.filter((c) => c.code !== null);
  console.log(`Dataset: ${allCases.length} slots, ${real.length} written, ${allCases.length - real.length} pending TODO`);
  console.log(`Splits:  dev ${bySplit.dev}, test ${bySplit.test}`);
  console.log(`Per category: ${Object.entries(byCat).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  problems.forEach((p) => console.log('PROBLEM: ' + p));
  if (!problems.length) console.log('Dataset structure OK.');

  // Blind split: reported here so you can see how many are written, but it is never part of the 30 above.
  const blindCheck = validateBlind(loadBlind(), { allowTodo: true, mainIds: new Set(allCases.map((c) => c.id)) });
  console.log(`Blind: ${blindCheck.written} written, ${blindCheck.pending} pending`);
  blindCheck.problems.forEach((p) => console.log('PROBLEM (blind): ' + p));
  if (blindCheck.problems.length) problems.push(...blindCheck.problems);

  // Static-check-only baseline: how often do the heuristics alone agree with the labels?
  const rows = cases.filter((c) => c.code !== null).map((c) => {
    const w = runStaticChecks(c.code);
    return { c, cats: new Set(w.map((x) => x.category)), lines: w.map((x) => x.line) };
  });
  const diag = rows.filter((r) => r.c.category !== 'needs_context');
  const nc = rows.filter((r) => r.c.category === 'needs_context');
  console.log('\n=== Static checks only (no model) ===');
  console.log(`Expected category flagged:   ${pct(diag.filter((r) => r.cats.has(r.c.category)).length, diag.length)}`);
  console.log(`Line within +/-1 of label:   ${pct(diag.filter((r) => near(r.lines, r.c.expectedLines, 1)).length, diag.length)}`);
  console.log(`Warnings on needs_context:   ${pct(nc.filter((r) => r.cats.size > 0).length, nc.length)}`);
  for (const r of rows) console.log(`  ${r.c.id.padEnd(8)} static: ${[...r.cats].join(', ') || '-'} @ ${r.lines.join(',') || '-'}`);
  process.exitCode = problems.length ? 1 : 0;
}

function pathOpt(flag) {
  if (!has(flag)) return null;
  const v = opt(flag, '');
  if (!v || v.startsWith('--')) {
    console.error(`${flag} needs a file path, for example: ${flag} eval/results/run.${flag === '--audit' ? 'md' : 'json'}`);
    process.exit(1);
  }
  return v;
}

/** Write --out / --audit files after a live run. */
function finish({ temperature, repeat, splitLabel, auditSplit }) {
  const out = pathOpt('--out');
  const audit = pathOpt('--audit');
  if (out) writeRunRecord(out, { temperature, repeat, splitLabel });
  if (audit) {
    if (!auditSplit) console.log('--audit is only available for the 30-snippet set (not --presets).');
    else writeAuditChecklist(audit, { temperature, auditSplit });
  }
}

async function main() {
  const delay = Number(opt('--delay', 600));
  const temperature = Number(opt('--temperature', 0));
  const split = opt('--split', 'all');
  const repeat = Math.max(1, Math.floor(Number(opt('--repeat', 1))) || 1);
  pathOpt('--out'); // fail fast on a missing path, before spending any calls
  pathOpt('--audit');

  // Presets stay separate from the 30-snippet set.
  if (has('--presets') || has('--cached')) {
    const cases = presets.map((p) => ({ id: p.id, category: p.cached.category, expectedLines: p.cached.problemLines, code: p.code }));
    if (has('--cached')) {
      const results = presets.map((p, i) => ({ c: cases[i], pred: p.cached }));
      printScore('Presets (cached, offline harness check)', score(results));
      return;
    }
    requireKey();
    const results = await runLive(cases, { useStatic: !has('--no-static'), label: 'Presets, live', delay, temperature, repeat });
    printScore('Presets (live)', score(results));
    printStability('presets', results, repeat);
    finish({ temperature, repeat, splitLabel: 'presets', auditSplit: null });
    return;
  }

  const isBlind = split === 'blind';
  const selected = selectCases({ split, compare: has('--compare'), main: allCases, loadBlindCases: loadBlind });
  // Audit split: the split being run; for a mixed run (--split all), the test split.
  const auditSplit = has('--compare') ? (isBlind ? 'blind' : 'test') : (split === 'dev' || split === 'test' || isBlind ? split : 'test');
  const splitLabel = has('--compare') ? `${isBlind ? 'blind' : 'test'} (compare)` : split;
  const heldName = isBlind ? 'Blind' : 'Held-out test';

  if (has('--dry')) return runDry(selected);

  // A live run is a final evaluation run: the dataset must be complete and well formed before any call is spent.
  const { problems } = validateDataset(allCases);
  if (problems.length) {
    console.error('The dataset is not valid for a final evaluation run:');
    problems.forEach((p) => console.error('  - ' + p));
    process.exit(1);
  }
  if (isBlind) {
    const blindCheck = validateBlind(selected, { allowTodo: false, mainIds: new Set(allCases.map((c) => c.id)) });
    if (blindCheck.problems.length) {
      console.error('The blind split is not valid for a final evaluation run:');
      blindCheck.problems.forEach((p) => console.error('  - ' + p));
      process.exit(1);
    }
  }
  requireKey();
  const runnable = selected.filter((c) => c.code !== null);
  const pending = selected.length - runnable.length;
  console.log(`Running ${runnable.length} snippets${pending ? ` (${pending} TODO placeholders skipped)` : ''}.`);
  if (!runnable.length) return console.log('Nothing to run. Fill in .');

  if (has('--compare')) {
    const withS = await runLive(runnable, { useStatic: true, label: `${heldName} WITH static signals`, delay, temperature, repeat });
    const without = await runLive(runnable, { useStatic: false, label: `${heldName} WITHOUT static signals`, delay, temperature, repeat });
    // --compare must compare the same examples under both conditions.
    const sameCases = withS.length === without.length && withS.every((r, i) => r.c.id === without[i].c.id);
    if (!sameCases) { console.error('Internal error: the two --compare runs used different cases.'); process.exit(1); }
    console.log(`\nCompared on the same ${withS.length} ${heldName.toLowerCase()} cases: static signals ON vs OFF (prompt is identical otherwise).`);
    const a = score(withS), b = score(without);
    printScore(`, WITH static signals`, a);
    printStability('WITH static signals', withS, repeat);
    printScore(`${heldName}, WITHOUT static signals`, b);
    printStability('WITHOUT static signals', without, repeat);
    const d = (x, y) => { const v = x.n - y.n; return (v >= 0 ? '+' : '') + v; };
    console.log('\n=== Difference (with minus without), correct counts ===');
    console.log(`category diagnosable ${d(a.catDiag, b.catDiag)}, needs_context ${d(a.catNc, b.catNc)}, exact lines ${d(a.exact, b.exact)}, any hit ${d(a.anyHit, b.anyHit)}, +/-1 ${d(a.pm1, b.pm1)}, false positives ${d(a.falsePos, b.falsePos)}; failed calls ${a.failed} vs ${b.failed}`);
    console.log('Note: with n this small, one case moves a percentage a lot. Treat differences as a signal, not proof.');
    finish({ temperature, repeat, splitLabel, auditSplit });
    return;
  }

  const useStatic = !has('--no-static');
  const results = await runLive(runnable, { useStatic, label: `Snippets (${split})`, delay, temperature, repeat });
  const dev = results.filter((r) => r.c.split === 'dev');
  const test = results.filter((r) => r.c.split === 'test');
  if (dev.length) printScore('Dev split', score(dev));
  if (test.length) printScore('Held-out test split', score(test));
  const blindResults = results.filter((r) => r.c.split === 'blind');
  if (blindResults.length) printScore('Blind split', score(blindResults));
  if (dev.length && test.length) printScore('All', score(results));
  printStability(`snippets (${split})`, results, repeat);
  finish({ temperature, repeat, splitLabel, auditSplit });
}
function requireKey() {
  if (!process.env.GROQ_API_KEY) {
    console.error('GROQ_API_KEY is not set. Add it to .env, or use --dry / --cached (offline).');
    process.exit(1);
  }
}

if (require.main === module) main();

module.exports = { validateDataset, validateBlind, selectCases, loadBlind, score, VALID_CATEGORIES, BLIND_MAX };
