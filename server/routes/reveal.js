'use strict';

const express = require('express');
const sessionStore = require('../lib/sessionStore');

const router = express.Router();

/**
 * Progressive reveal. The only place hint / fixedCode leave the server.
 *
 * - level "hint": always allowed.
 * - level "fix": allowed after the hint was revealed, after solving, after 2 incorrect answers
 *   (auto unlock, friction rather than a hard lock), or when the student explicitly asks with `giveUp: true`
 *   (the "Show full explanation and corrected code" escape hatch).
 */
router.post('/reveal', (req, res) => {
  const { diagnosisId, level, giveUp } = req.body || {};
  const { rec, error } = sessionStore.lookup(diagnosisId);
  if (error) return res.status(error.status).json(error.body);
  if (rec.status !== 'diagnosed') return res.status(400).json({ error: 'Nothing to reveal for this diagnosis.' });

  if (level === 'hint') {
    // A hint is not a solution: it never sets fixRevealed or the 'revealed' outcome. An empty hint (blanked by the
    // leak guard) was not viewed, so it does not count as assistance.
    if (rec.hint) rec.hintViewed = true;
    return res.json({ diagnosisId, level, hint: rec.hint });
  }

  if (level === 'fix') {
    const escape = giveUp === true;
    if (!rec.hintViewed && !rec.fixUnlocked && !rec.solved && !escape) {
      return res.status(403).json({ error: 'Reveal the hint first, or choose the full explanation.', code: 'hint_required' });
    }
    if (escape) rec.escapeHatchUsed = true;
    const alreadyRevealed = rec.fixRevealed === true; // repeated request: same content, nothing new recorded
    rec.fixRevealed = true;
    // The fix is being served now, so it is actually disclosed. Before solving that means 'revealed'.
    // If the question was already solved, the earlier solve outcome stays.
    if (!rec.outcome) rec.outcome = 'revealed';
    rec.fixUnlocked = true;
    return res.json({
      diagnosisId, level, alreadyRevealed,
      outcome: rec.outcome,
      hint: rec.hint,
      category: rec.category,
      staticWarnings: rec.staticWarnings,
      reasoningGap: rec.reasoningGap,
      correctOptionId: rec.options.find((o) => o.correct).id,
      fixedCode: rec.fixedCode,
      explanation: rec.explanation,
    });
  }

  res.status(400).json({ error: 'level must be "hint" or "fix".' });
});

module.exports = router;
