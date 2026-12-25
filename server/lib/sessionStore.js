'use strict';

const crypto = require('crypto');

const TTL_MS = 30 * 60 * 1000;
const MAX_ENTRIES = 2000;

/** In-memory diagnosis records with a TTL. Lost on restart by design. */
const store = new Map();

function create(record) {
  if (store.size >= MAX_ENTRIES) {
    // Drop the oldest entry (Maps iterate in insertion order).
    store.delete(store.keys().next().value);
  }
  const id = crypto.randomUUID();
  store.set(id, { ...record, id, expiresAt: Date.now() + TTL_MS });
  return store.get(id);
}

function get(id) {
  if (typeof id !== 'string') return null;
  const rec = store.get(id);
  if (!rec) return null;
  if (rec.expiresAt < Date.now()) {
    store.delete(id);
    return null;
  }
  rec.expiresAt = Date.now() + TTL_MS; // sliding expiry
  return rec;
}

/**
 * Route helper. Returns { rec } or { error: { status, body } }.
 * `code` lets the UI offer a one-click re-run instead of a raw error.
 */
function lookup(id) {
  if (typeof id !== 'string' || !id) {
    return { error: { status: 400, body: { error: 'This analysis has no session. Run the analysis again.', code: 'missing_diagnosis' } } };
  }
  const rec = get(id);
  if (!rec) {
    return { error: { status: 404, body: { error: 'This analysis session expired (the server keeps sessions for 30 minutes and forgets them on restart). Re-run the analysis to continue.', code: 'session_expired' } } };
  }
  return { rec };
}

/**
 * Outcome of a session at the moment the question is solved. Three facts are tracked separately
 * on the record and must not be conflated:
 *   hintViewed    the hint was actually served by /api/reveal (level "hint")
 *   fixUnlocked   the fix became available (2 wrong answers, hint viewed, solved, or give-up asked)
 *   fixRevealed   the fix (corrected code and explanation) was actually served
 *
 *   revealed     the fix was actually served before the question was solved (set by /api/reveal)
 *   assisted     solved after viewing the hint, or after 2 wrong answers, without the fix being served
 *   independent  solved with neither a hint nor 2 misses (one wrong answer is still independent)
 * An outcome that is already set is never overwritten, so a fix opened after solving keeps the solve outcome.
 */
function outcomeOnSolve(rec) {
  if (rec.outcome) return rec.outcome;
  if (rec.fixRevealed) return 'revealed';
  if (rec.hintViewed || rec.wrongAttempts >= 2) return 'assisted';
  return 'independent';
}

function sweep() {
  const now = Date.now();
  for (const [id, rec] of store) if (rec.expiresAt < now) store.delete(id);
}

const timer = setInterval(sweep, 60 * 1000);
timer.unref();

module.exports = { create, get, lookup, outcomeOnSolve, sweep, TTL_MS, _store: store };
