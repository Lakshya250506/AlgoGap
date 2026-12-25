'use strict';

const express = require('express');
const sessionStore = require('../lib/sessionStore');
const { publicDrills, findDrill } = require('../data/drills');

const router = express.Router();

const AUTO_UNLOCK_AFTER = 2; // incorrect attempts

/**
 * The category and the static pattern checks state the answer to the question, so they are
 * withheld until the student has solved it or missed twice (the same point where the correct
 * option is highlighted).
 */
function findingsFor(rec) {
  if (rec.solved || rec.wrongAttempts >= AUTO_UNLOCK_AFTER) {
    return { category: rec.category, staticWarnings: rec.staticWarnings };
  }
  return { category: null, staticWarnings: [] };
}

router.post('/answer', (req, res) => {
  const { diagnosisId, optionId } = req.body || {};
  const { rec, error } = sessionStore.lookup(diagnosisId);
  if (error) return res.status(error.status).json(error.body);
  if (rec.status !== 'diagnosed') return res.status(400).json({ error: 'This diagnosis has no question to answer.' });

  const option = rec.options.find((o) => o.id === optionId);
  if (!option) return res.status(400).json({ error: 'Unknown option.' });

  if (rec.solved) {
    return res.json({
      diagnosisId, correct: option.correct, attempts: rec.attempts, feedback: option.feedback,
      solved: true, revealUnlocked: rec.fixUnlocked, correctOptionId: rec.options.find((o) => o.correct).id,
      reasoningGap: rec.reasoningGap,
      outcome: rec.outcome,
      ...findingsFor(rec),
    });
  }

  if (!rec.triedOptionIds.includes(option.id)) {
    rec.triedOptionIds.push(option.id);
    rec.attempts += 1;
    if (option.correct) {
      rec.solved = true;
      rec.outcome = sessionStore.outcomeOnSolve(rec); // independent | assisted | revealed (see sessionStore)
    } else {
      rec.wrongAttempts += 1;
    }
  }

  const autoUnlocked = rec.wrongAttempts >= AUTO_UNLOCK_AFTER;
  if (autoUnlocked) rec.fixUnlocked = true; // unlocked is not revealed: the fix is served only by /api/reveal

  res.json({
    diagnosisId,
    correct: option.correct,
    attempts: rec.attempts,
    feedback: option.feedback,
    solved: rec.solved,
    revealUnlocked: autoUnlocked, // true: /api/reveal will serve hint and fix without asking in order
    correctOptionId: rec.solved || autoUnlocked ? rec.options.find((o) => o.correct).id : null,
    // Mastery reveals the reasoning gap. Auto-unlock does not; the student must still ask for the solution.
    reasoningGap: rec.solved ? rec.reasoningGap : null,
    outcome: rec.outcome || null,
    ...findingsFor(rec),
  });
});
// Micro-drills: answers are checked server-side so the page source does not contain them.
router.get('/drills', (_req, res) => {
  res.json({ drills: publicDrills() });
});

router.post('/drills/check', (req, res) => {
  const { drillId, optionId } = req.body || {};
  const drill = findDrill(drillId);
  if (!drill) return res.status(404).json({ error: 'Unknown drill.' });
  if (!drill.options.some((o) => o.id === optionId)) return res.status(400).json({ error: 'Unknown option.' });
  const correct = drill.correctOptionId === optionId;
  res.json({ drillId, correct, correctOptionId: correct ? drill.correctOptionId : null, explanation: drill.explanation });
});

module.exports = router;
