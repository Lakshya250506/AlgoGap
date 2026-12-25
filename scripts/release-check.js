'use strict';

/**
 * Release check, plain Node, no dependencies.
 *   npm run release-check            fail on secrets in files and on a weak .gitignore; warn about the rest
 *   npm run release-check -- --strict  also fail when a .env file is present in the folder
 *
 * It never opens .env. Secret matches are reported by file path and line number only, never the matched text.
 */

const fs = require('fs');
const path = require('path');

const KEY_PATTERN = /gsk_[A-Za-z0-9]{20,}/;
const SKIP_DIRS = new Set(['node_modules', '.git']);
const MAX_FILE_BYTES = 5 * 1024 * 1024; // larger files are reported as not scanned
const GITIGNORE_REQUIRED = [
  { label: 'node_modules/', accept: ['node_modules/', 'node_modules', '/node_modules/', '/node_modules'] },
  { label: '.env', accept: ['.env', '/.env'] },
  { label: 'eval/results/', accept: ['eval/results/', 'eval/results', '/eval/results/', '/eval/results'] },
];

/** All files under root, skipping node_modules and .git. Paths are relative, with forward slashes. */
function listFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name));
      } else if (entry.isFile()) {
        out.push(path.relative(root, path.join(dir, entry.name)).split(path.sep).join('/'));
      }
    }
  };
  walk(root);
  return out.sort();
}

/** Line numbers (1-based) where the key pattern appears. The text itself is never returned. */
function keyLines(text) {
  const lines = [];
  text.split(/\r\n|\r|\n/).forEach((line, i) => { if (KEY_PATTERN.test(line)) lines.push(i + 1); });
  return lines;
}

/** Pending blind cases, read through the dataset loader (not from console output). */
function blindPending(root) {
  const file = path.join(root, 'eval', 'data', 'blind.js');
  if (!fs.existsSync(file)) return { found: false };
  try {
    delete require.cache[require.resolve(file)];
    const cases = require(file).cases;
    if (!Array.isArray(cases)) return { found: true, error: 'eval/data/blind.js does not export a cases array' };
    const pending = cases.filter((c) => c && c.code === null).length;
    return { found: true, total: cases.length, pending, written: cases.length - pending };
  } catch (_) {
    return { found: true, error: 'eval/data/blind.js could not be loaded' };
  }
}

/** Runs every check against `root`. Returns { failures, warnings } as lists of messages. Prints nothing. */
function runChecks(root, opts = {}) {
  const strict = opts.strict === true;
  const failures = [];
  const warnings = [];

  // 1. Key-like text in any file except the top-level .env (which is never opened).
  for (const rel of listFiles(root)) {
    if (rel === '.env') continue;
    const full = path.join(root, rel);
    let size = 0;
    try { size = fs.statSync(full).size; } catch (_) { continue; }
    if (size > MAX_FILE_BYTES) { warnings.push(`${rel}: larger than 5 MB, not scanned for keys`); continue; }
    let text;
    try { text = fs.readFileSync(full, 'utf8'); } catch (_) { warnings.push(`${rel}: could not be read, not scanned for keys`); continue; }
    for (const n of keyLines(text)) failures.push(`${rel}:${n}: looks like a Groq API key`);
    if (/\.(zip|gz|tgz|7z|rar)$/i.test(rel)) warnings.push(`${rel}: an archive inside the project; its contents are not scanned`);
  }

  // 2. .env present (never opened).
  if (fs.existsSync(path.join(root, '.env'))) {
    const msg = '.env is present. Exclude .env from any zip or upload';
    if (strict) failures.push(msg + ' (--strict)');
    else warnings.push(msg);
  }

  // 3. .gitignore entries.
  const gi = path.join(root, '.gitignore');
  if (!fs.existsSync(gi)) {
    failures.push('.gitignore is missing (it must list node_modules/, .env and eval/results/)');
  } else {
    const lines = fs.readFileSync(gi, 'utf8').split(/\r\n|\r|\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    for (const req of GITIGNORE_REQUIRED) {
      if (!req.accept.some((a) => lines.includes(a))) failures.push(`.gitignore has no entry for ${req.label}`);
    }
  }

  // 4. Warnings only.
  if (!fs.existsSync(path.join(root, '.git'))) warnings.push('not a git repository: run git init and check `git ls-files` before the first commit');
  if (fs.existsSync(path.join(root, 'node_modules'))) warnings.push('node_modules exists: leave it out of any zip or upload');
  const blind = blindPending(root);
  if (!blind.found) warnings.push('eval/data/blind.js not found');
  else if (blind.error) warnings.push(blind.error);
  else if (blind.pending > 0) warnings.push(`blind split: ${blind.written} written, ${blind.pending} pending (write and label them before any --split blind run)`);

  return { failures, warnings };
}

function main() {
  const strict = process.argv.includes('--strict');
  const root = path.resolve(__dirname, '..');
  const result = runChecks(root, { strict });
  console.log(formatReport(result, { strict }).join('\n'));
  if (result.failures.length) process.exit(1);
}

/** Which group a message belongs to. */
function groupOf(msg) {
  if (/not a git repository/.test(msg)) return 'git';
  if (/blind split|blind\.js/.test(msg)) return 'blind';
  return 'packaging';
}

/**
 * Report lines. Failures are security/config problems. Warnings are split by kind, and the
 * manual items this script cannot verify are always listed. Exit code 0 is NOT release readiness.
 */
function formatReport({ failures, warnings }, opts = {}) {
  const out = [`Release check${opts.strict ? ' (--strict)' : ''}`, ''];
  const section = (title, items, tag) => {
    out.push(`${title}: ${items.length ? items.length : 'none'}`);
    for (const m of items) out.push(`  ${tag}  ${m}`);
    out.push('');
  };
  section('SECURITY FAILURES (key-like text, .gitignore gaps; these block packaging)', failures, 'FAIL');
  section('PACKAGING WARNINGS (not failures; fix when building the archive)', warnings.filter((w) => groupOf(w) === 'packaging'), 'WARN');
  const git = warnings.filter((w) => groupOf(w) === 'git');
  out.push(`GIT REPOSITORY: ${git.length ? 'MISSING' : 'present'}`);
  for (const m of git) out.push(`  WARN  ${m}`);
  out.push('');
  const blind = warnings.filter((w) => groupOf(w) === 'blind');
  out.push(`INDEPENDENT BLIND EVALUATION: ${blind.length ? 'PENDING' : 'blind cases are written (independent labelling is still not verified by this script)'}`);
  for (const m of blind) out.push(`  WARN  ${m}`);
  out.push('');
  out.push('BROWSER TESTS: NOT VERIFIED by this script. Run the 16 procedures in eval/FINAL_BROWSER_QA.md by hand and record only what was performed.');
  out.push('');
  if (failures.length) {
    out.push(`${failures.length} security failure(s). Fix them before packaging. Rotate any key that was found.`);
  } else {
    out.push('Exit code 0 only means no security failures were found. It does NOT mean the project is release-ready.');
    const open = [];
    if (git.length) open.push('git repository missing');
    if (blind.length) open.push('independent blind evaluation pending');
    open.push('browser tests outstanding');
    if (warnings.some((w) => groupOf(w) === 'packaging')) open.push('packaging warnings');
    out.push(`Still open: ${open.join('; ')}.`);
  }
  return out;
}

if (require.main === module) main();

module.exports = { runChecks, formatReport, listFiles, keyLines, KEY_PATTERN };
