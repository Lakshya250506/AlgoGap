'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const { runStaticChecks } = require('../lib/staticChecks');
const { diagnoseWithGroq } = require('../lib/groqClient');
const sessionStore = require('../lib/sessionStore');
const { parseProblemInput } = require('../lib/problemInput');
const { shuffleAndRelabel } = require('../lib/shuffle');
const { findPresetByCode, publicPresets } = require('../data/presets');

const router = express.Router();

const MAX_CHARS = 8000;
const MAX_LINES = 150;

function validateCode(code) {
  if (typeof code !== 'string' || code.trim().length === 0) return 'Paste some C++ code first.';
  if (code.length > MAX_CHARS) return `Code is too long (max ${MAX_CHARS} characters).`;
  if (code.split(/\r\n|\r|\n/).length > MAX_LINES) return `Code has too many lines (max ${MAX_LINES}).`;
  return null;
}

// Live model calls are limited. Preset (cached) requests are not counted.
const diagnoseLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => Boolean(findPresetByCode(req.body && req.body.code)),
  message: { error: 'Too many analysis requests. Wait a minute or use a preset.' },
});

router.get('/presets', (_req, res) => {
  res.json({ presets: publicPresets() });
});

router.post('/diagnose', diagnoseLimiter, async (req, res) => {
  const code = req.body && req.body.code;
  const problem = validateCode(code);
  if (problem) return res.status(400).json({ error: problem });

  // Optional problem text and link: validated here, used only in the model prompt, never stored or echoed.
  const extra = parseProblemInput(req.body);
  if (extra.error) return res.status(400).json({ error: extra.error });

  const staticWarnings = runStaticChecks(code);
  const preset = findPresetByCode(code);

  let result;
  try {
    result = preset ? structuredClone(preset.cached) : await diagnoseWithGroq(code, staticWarnings, { problem: { context: extra.context, host: extra.host } });
  } catch (err) {
    return res.status(err.status || 502).json({ error: err.message || 'Diagnosis failed.', code: err.code || 'diagnosis_failed' });
  }

  // Cached preset options get a fresh order each time so the correct answer is not stuck in one slot.
  const options = preset ? shuffleAndRelabel(result.options) : result.options;

  const warningsOut = staticWarnings.map(({ line, category, message }) => ({ line, category, message }));

  const record = sessionStore.create({
    source: preset ? 'preset' : 'groq',
    status: result.status,
    category: result.category,
    problemLines: result.problemLines,
    // Real category and static warnings stay server-side until the student answers or reveals.
    staticWarnings: warningsOut,
    options, // includes `correct` and `feedback`: server-side only
    reasoningGap: result.reasoningGap, // withheld until solved or revealed
    hint: result.hint,
    fixedCode: result.fixedCode,
    explanation: result.explanation,
    attempts: 0,
    wrongAttempts: 0,
    triedOptionIds: [],
    solved: false,
    hintViewed: false, // hint actually served
    fixUnlocked: false, // fix may be requested without further steps
    fixRevealed: false, // fix actually served
    outcome: null,
    leakGuard: result.leakGuard || null, // 'ok' | 'retried' | 'hint_blanked' for live diagnoses; server-side only, never in a response
    formatRetry: result.formatRetry === true, // a malformed model reply was asked for again once; server-side only, never in a response
  });

  // Whitelist the response. For diagnosed code, hint, fixedCode, reasoningGap, category and the static
  // warning text must not appear: category and warning text state the answer to the question being asked.
  const diagnosed = result.status === 'diagnosed';
  res.json({
    diagnosisId: record.id,
    status: result.status,
    category: diagnosed ? null : result.category,
    problemLines: result.problemLines,
    staticWarnings: diagnosed ? [] : warningsOut,
    // reasoningGap reveals the answer, so it is only sent for needs_context (no bug is being hidden).
    reasoningGap: result.status === 'needs_context' ? (result.reasoningGap || null) : null, // never an empty string
    socraticQuestion: result.socraticQuestion,
    options: options.map(({ id, text }) => ({ id, text })),
    clarifyingQuestion: result.clarifyingQuestion || null,
  });
});

module.exports = router;
