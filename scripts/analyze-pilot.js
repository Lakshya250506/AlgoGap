'use strict';

/**
 * Pilot analysis, plain Node, no dependencies.
 *   node scripts/analyze-pilot.js <score-sheet.csv> <export1.json> [export2.json ...]
 *
 * Joins each score-sheet row (eval/pilot/score-sheet.csv format) to the participant's history export
 * ("Pilot export" in README.md) by participantId, and prints counts for these participants only:
 * one line per participant row, then n, the change groups, and the median and range of the times.
 * No averages on their own, no statistical tests, no p-values.
 *
 * Rows and exports that are missing or invalid are skipped and listed. Only the documented export fields are read,
 * and nothing from an export is printed except counts: an export is never assumed to contain code or problem text.
 */

const fs = require('fs');
const path = require('path');

const CSV_COLUMNS = ['participantId', 'category', 'firstFormUsed', 'baselineFirstAttemptCorrect', 'baselineSeconds',
  'transferFirstAttemptCorrect', 'transferSeconds', 'transferEventualCorrect', 'sessionMinutes', 'scorer', 'notes'];
const CATEGORIES = ['index_boundary_error', 'integer_overflow', 'base_case_error', 'mutation_during_iteration', 'algorithmic_invariant_error'];
const OUTCOMES = ['independent', 'assisted', 'revealed', 'progress'];
const ID_PATTERN = /^[a-z0-9]{8}$/;

// ---------------------------------------------------------------- CSV

/** Minimal RFC 4180 parser: commas, double quotes, "" inside quotes, CRLF or LF. Returns rows of strings. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

const YES = new Set(['yes', 'y', 'true', '1', 'correct']);
const NO = new Set(['no', 'n', 'false', '0', 'incorrect']);
/** true / false, null for an empty cell, undefined for anything else. */
function parseBool(v) {
  const s = String(v || '').trim().toLowerCase();
  if (s === '') return null;
  if (YES.has(s)) return true;
  if (NO.has(s)) return false;
  return undefined;
}
/** A non-negative number, null for an empty cell, undefined for anything else. */
function parseNumber(v) {
  const s = String(v || '').trim();
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** Validated score-sheet rows. Returns { rows, problems }. */
function readScoreSheet(text) {
  const all = parseCsv(text);
  const problems = [];
  if (!all.length) return { rows: [], problems: ['score sheet is empty'] };
  const header = all[0].map((h) => h.trim());
  const missing = CSV_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length) return { rows: [], problems: [`score sheet header is missing: ${missing.join(', ')}`] };
  const col = (r, name) => r[header.indexOf(name)];
  const rows = [];
  all.slice(1).forEach((r, idx) => {
    const line = idx + 2;
    const id = String(col(r, 'participantId') || '').trim();
    const where = `score sheet line ${line}${id ? ` (${id})` : ''}`;
    const errs = [];
    if (!ID_PATTERN.test(id)) errs.push('participantId must be 8 characters a-z or 0-9');
    const category = String(col(r, 'category') || '').trim();
    if (!CATEGORIES.includes(category)) errs.push('unknown category');
    const form = String(col(r, 'firstFormUsed') || '').trim().toUpperCase();
    if (form !== 'A' && form !== 'B') errs.push('firstFormUsed must be A or B');
    const baseline = parseBool(col(r, 'baselineFirstAttemptCorrect'));
    const transfer = parseBool(col(r, 'transferFirstAttemptCorrect'));
    const eventual = parseBool(col(r, 'transferEventualCorrect'));
    if (baseline === undefined || baseline === null) errs.push('baselineFirstAttemptCorrect must be yes or no');
    if (transfer === undefined || transfer === null) errs.push('transferFirstAttemptCorrect must be yes or no');
    if (eventual === undefined) errs.push('transferEventualCorrect must be yes, no or empty');
    const baselineSeconds = parseNumber(col(r, 'baselineSeconds'));
    const transferSeconds = parseNumber(col(r, 'transferSeconds'));
    const sessionMinutes = parseNumber(col(r, 'sessionMinutes'));
    if (baselineSeconds === undefined) errs.push('baselineSeconds must be a number or empty');
    if (transferSeconds === undefined) errs.push('transferSeconds must be a number or empty');
    if (sessionMinutes === undefined) errs.push('sessionMinutes must be a number or empty');
    if (errs.length) { problems.push(`${where}: skipped (${errs.join('; ')})`); return; }
    rows.push({ line, participantId: id, category, firstFormUsed: form, baseline, transfer, eventual, baselineSeconds, transferSeconds, sessionMinutes });
  });
  return { rows, problems };
}

// ---------------------------------------------------------------- exports

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isNumOrNull = (v) => v === null || isNum(v);
const isBoolOrNull = (v) => v === null || typeof v === 'boolean';

/**
 * Checks an export against the documented format ("Pilot export" in README.md). Returns the reasons it is invalid,
 * or [] when it is valid. Older drill records ({ correct, ts }) are accepted. Unknown keys are ignored and never read.
 */
function validateExport(x) {
  const errs = [];
  if (!isObj(x)) return ['not a JSON object'];
  if (typeof x.participantId !== 'string' || !ID_PATTERN.test(x.participantId)) errs.push('participantId must be 8 characters a-z or 0-9');
  if (typeof x.exportedAt !== 'string' || Number.isNaN(Date.parse(x.exportedAt))) errs.push('exportedAt must be a date');
  if (!Array.isArray(x.sessions)) errs.push('sessions must be a list');
  else {
    x.sessions.forEach((s, i) => {
      const bad = [];
      if (!isObj(s)) { errs.push(`session ${i + 1} is not an object`); return; }
      if (typeof s.id !== 'string') bad.push('id');
      if (!isNum(s.ts)) bad.push('ts');
      if (!(s.category === null || CATEGORIES.includes(s.category))) bad.push('category');
      if (!isNum(s.attempts)) bad.push('attempts');
      if (!OUTCOMES.includes(s.outcome)) bad.push('outcome');
      for (const k of ['hintShown', 'fixShown', 'firstTry']) if (typeof s[k] !== 'boolean') bad.push(k);
      for (const k of ['reruns', 'priorAttempts']) if (!isNum(s[k])) bad.push(k);
      if (bad.length) errs.push(`session ${i + 1} has invalid ${bad.join(', ')}`);
    });
  }
  if (!isObj(x.drills)) errs.push('drills must be an object');
  else {
    for (const [id, d] of Object.entries(x.drills)) {
      if (!isObj(d)) { errs.push(`drill ${id} is not an object`); continue; }
      const current = typeof d.eventualCorrect === 'boolean';
      const legacy = !current && typeof d.correct === 'boolean';
      if (!current && !legacy) { errs.push(`drill ${id} has neither eventualCorrect nor correct`); continue; }
      if (current) {
        const bad = [];
        if (!isBoolOrNull(d.firstAttemptCorrect)) bad.push('firstAttemptCorrect');
        if (!(d.attemptCount === null || (Number.isInteger(d.attemptCount) && d.attemptCount > 0))) bad.push('attemptCount');
        if (!isNumOrNull(d.completedAt)) bad.push('completedAt');
        if (!isNumOrNull(d.ts)) bad.push('ts');
        if (bad.length) errs.push(`drill ${id} has invalid ${bad.join(', ')}`);
      }
    }
  }
  if (!Array.isArray(x.replays)) errs.push('replays must be a list');
  return errs;
}

/** Only the counts this report uses, read from known fields. */
function summarizeExport(x) {
  const outcomes = Object.fromEntries(OUTCOMES.map((o) => [o, 0]));
  for (const s of x.sessions) outcomes[s.outcome] += 1;
  let firstKnown = 0;
  let firstCorrect = 0;
  let firstUnknown = 0;
  let eventual = 0;
  const drills = Object.values(x.drills);
  for (const d of drills) {
    const first = typeof d.eventualCorrect === 'boolean' ? d.firstAttemptCorrect : null;
    if (first === null || first === undefined) firstUnknown += 1;
    else { firstKnown += 1; if (first) firstCorrect += 1; }
    if (typeof d.eventualCorrect === 'boolean' ? d.eventualCorrect : d.correct) eventual += 1;
  }
  return { sessions: x.sessions.length, outcomes, drills: drills.length, firstKnown, firstCorrect, firstUnknown, eventual };
}

/** Reads and validates export files. Returns { byId, problems }. Duplicate ids are a problem, not merged. */
function readExports(files) {
  const byId = new Map();
  const problems = [];
  const seen = new Map();
  for (const file of files) {
    const name = path.basename(file);
    let data;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { problems.push(`export ${name}: skipped (missing or not valid JSON)`); continue; }
    const errs = validateExport(data);
    if (errs.length) { problems.push(`export ${name}: skipped (does not match the export format: ${errs.slice(0, 4).join('; ')}${errs.length > 4 ? '; ...' : ''})`); continue; }
    if (seen.has(data.participantId)) {
      problems.push(`export ${name}: skipped (participant ${data.participantId} already came from ${seen.get(data.participantId)})`);
      continue;
    }
    seen.set(data.participantId, name);
    byId.set(data.participantId, summarizeExport(data));
  }
  return { byId, problems };
}

// ---------------------------------------------------------------- report

function changeLabel(baseline, transfer) {
  if (!baseline && transfer) return 'incorrect->correct';
  if (baseline && !transfer) return 'correct->incorrect';
  return 'same';
}

function median(values) {
  const v = [...values].sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}
const spread = (values, unit) => {
  if (!values.length) return `no values (n = 0)`;
  return `median ${median(values)} ${unit}, range ${Math.min(...values)} to ${Math.max(...values)} ${unit} (n = ${values.length})`;
};
const yn = (b) => (b === true ? 'yes' : b === false ? 'no' : '-');

/** Builds the report lines and the counts. Pure: no printing, no files. */
function analyze(csvText, exportsById, exportProblems = []) {
  const { rows, problems: rowProblems } = readScoreSheet(csvText);
  const skipped = [...rowProblems, ...exportProblems];
  const used = [];
  for (const row of rows) {
    const exp = exportsById.get(row.participantId);
    if (!exp) { skipped.push(`score sheet line ${row.line} (${row.participantId}): skipped (no valid export for this participant)`); continue; }
    used.push({ ...row, exp, change: changeLabel(row.baseline, row.transfer) });
  }
  const rowIds = new Set(rows.map((r) => r.participantId));
  for (const id of exportsById.keys()) if (!rowIds.has(id)) skipped.push(`export for ${id}: not used (no valid score-sheet row)`);

  const lines = [];
  lines.push('AlgoGap pilot: counts for these participants only. Not a test of significance, and not evidence beyond this group.');
  lines.push('');
  lines.push('participant  category                     form  baseline  transfer  change              eventual  sessions(ind/ast/rev/prog)  drills first-attempt correct');
  for (const u of used) {
    const o = u.exp.outcomes;
    const drillText = u.exp.firstKnown
      ? `${u.exp.firstCorrect} of ${u.exp.firstKnown}${u.exp.firstUnknown ? ` (+${u.exp.firstUnknown} unknown)` : ''}`
      : (u.exp.drills ? `unknown for ${u.exp.firstUnknown}` : 'no drills');
    lines.push([
      u.participantId.padEnd(11), u.category.padEnd(28), u.firstFormUsed.padEnd(5), yn(u.baseline).padEnd(9), yn(u.transfer).padEnd(9),
      u.change.padEnd(19), yn(u.eventual).padEnd(9), `${o.independent}/${o.assisted}/${o.revealed}/${o.progress}`.padEnd(27), drillText,
    ].join(' '));
  }
  const participants = new Set(used.map((u) => u.participantId));
  const groups = { 'incorrect->correct': 0, same: 0, 'correct->incorrect': 0 };
  for (const u of used) groups[u.change] += 1;
  const sameCorrect = used.filter((u) => u.change === 'same' && u.transfer).length;
  const num = (k) => used.map((u) => u[k]).filter((v) => typeof v === 'number');
  lines.push('');
  lines.push(`n participants: ${participants.size}   n rows: ${used.length}`);
  lines.push(`Baseline -> transfer, first attempt: incorrect->correct ${groups['incorrect->correct']}, same ${groups.same} (correct both times ${sameCorrect}, incorrect both times ${groups.same - sameCorrect}), correct->incorrect ${groups['correct->incorrect']}  (of ${used.length} rows)`);
  lines.push(`Transfer eventually correct: ${used.filter((u) => u.eventual === true).length} yes, ${used.filter((u) => u.eventual === false).length} no, ${used.filter((u) => u.eventual === null).length} not recorded  (of ${used.length} rows)`);
  lines.push(`Baseline seconds: ${spread(num('baselineSeconds'), 's')}`);
  lines.push(`Transfer seconds: ${spread(num('transferSeconds'), 's')}`);
  lines.push(`Session minutes:  ${spread(num('sessionMinutes'), 'min')}`);
  lines.push('');
  lines.push(skipped.length ? `Skipped or not used (${skipped.length}):` : 'Skipped or not used: none');
  for (const s of skipped) lines.push(`  - ${s}`);
  return { lines, used, skipped, groups, participants: participants.size };
}

function main(argv) {
  const [csvFile, ...exportFiles] = argv;
  if (!csvFile || !exportFiles.length) {
    console.error('Usage: node scripts/analyze-pilot.js <score-sheet.csv> <export1.json> [export2.json ...]');
    process.exit(1);
  }
  let csvText;
  try { csvText = fs.readFileSync(csvFile, 'utf8'); } catch (_) {
    console.error(`Could not read the score sheet ${path.basename(csvFile)}.`);
    process.exit(1);
  }
  const { byId, problems } = readExports(exportFiles);
  const { lines } = analyze(csvText, byId, problems);
  console.log(lines.join('\n'));
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { parseCsv, readScoreSheet, validateExport, summarizeExport, readExports, analyze, changeLabel, median, CSV_COLUMNS };
