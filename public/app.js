(() => {
  'use strict';

  // ---------- Constants ----------
  const LABELS = {
    index_boundary_error: 'Index / boundary error',
    integer_overflow: 'Integer overflow',
    base_case_error: 'Base case error',
    mutation_during_iteration: 'Mutation during iteration',
    algorithmic_invariant_error: 'Algorithmic invariant error',
    needs_context: 'Needs context',
  };
  const CATEGORY_KEYS = Object.keys(LABELS).filter((k) => k !== 'needs_context');
  const STORE_KEY = 'algogap.history.v1';
  const REPLAY_PRESET_ID = 'binary_search_stall';
  const MAX_CHARS = 8000;
  const MAX_LINES = 150;
  const CONFIRM_GIVE_UP = 'Reveal the solution without completing the reasoning exercise?';

  const $ = (id) => document.getElementById(id);
  const state = { presets: [], drills: [], activePresetId: null, diagnosis: null, replay: null, analyzing: false };

  // ---------- DOM helper (text only, no innerHTML) ----------
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return e;
  }
  // 44px minimum touch targets; full width on phones.
  const BTN = 'min-h-[44px] w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100 disabled:opacity-50 sm:w-auto';
  const BTN_PRIMARY = 'min-h-[44px] w-full rounded bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50 sm:w-auto';
  const OPT = 'opt-btn block min-h-[44px] w-full rounded border border-slate-300 bg-white px-3 py-2 text-left text-sm hover:bg-slate-100';

  function focusEl(el) { if (el) el.focus(); }

  // Element.append() and replaceChildren() turn a null argument into the text "null". h() already skips null,
  // but direct calls with optional children must go through these two helpers.
  const cleanKids = (kids) => kids.flat(Infinity).filter((k) => k != null && k !== false);
  function setKids(el, ...kids) { el.replaceChildren(...cleanKids(kids)); }
  function addKids(el, ...kids) { el.append(...cleanKids(kids)); }

  // Text from the server (or a model) can be null, undefined, empty, or the literal word "null".
  // Never put those in the page: normalize with textOrEmpty and hide elements that end up empty.
  const NULL_LIKE = /^(null|undefined|none|n\/a|nan)$/i;
  function textOrEmpty(v) {
    if (typeof v !== 'string') return '';
    const s = v.trim();
    return !s || NULL_LIKE.test(s) ? '' : s;
  }
  /** An element holding the text, or null (which h() skips) when there is no usable text. */
  function renderOptionalText(tag, props, value, prefix) {
    const text = textOrEmpty(value);
    return text ? h(tag, props, prefix ? [prefix, text] : text) : null;
  }

  // ---------- API ----------
  async function api(path, body) {
    const res = await fetch(path, body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : undefined);
    let data = {};
    try { data = await res.json(); } catch (_) { /* non-JSON error body */ }
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status}).`);
      err.code = data.code || '';
      err.status = res.status;
      throw err;
    }
    return data;
  }

  // ---------- localStorage history ----------
  function emptyHistory() { return { sessions: [], drills: {}, replays: [] }; }
  function loadHistory() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_KEY));
      if (raw && Array.isArray(raw.sessions) && Array.isArray(raw.replays) && raw.drills) return raw;
    } catch (_) { /* corrupted or unavailable */ }
    return emptyHistory();
  }
  function saveHistory(hist) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(hist)); } catch (_) { /* storage full or blocked */ }
  }
  /* history-logic-start */
  // Pure functions (no DOM, no storage) so the rules can be tested on their own. See eval/smoke.js.

  // Outcome order, from least to most help. Within one history entry an outcome never moves toward "less help".
  const OUTCOME_RANK = { independent: 0, assisted: 1, revealed: 2 };

  /**
   * Merge a freshly created server session into the history entry being re-run after session_expired.
   * Help already received is carried over, because the new session knows nothing about the old one:
   *   - a viewed hint (carriedAssist),
   *   - wrong answers (carriedWrong), so 2 misses before a restart still count as assisted afterwards,
   *   - a revealed solution (outcome stays "revealed"),
   *   - an already solved question keeps its outcome and stays solved.
   * A re-run with no earlier help starts clean (outcome null), so a new independent attempt is never "revealed".
   */
  function mergeRerun(prev, newId, newCategory) {
    const wasSolved = Boolean(prev.solved);
    // wrongAttempts is stored from this version on. Older entries: while unsolved, every attempt was a miss.
    const wrongNow = Number.isInteger(prev.wrongAttempts) ? prev.wrongAttempts : (wasSolved ? 0 : (prev.attempts || 0));
    prev.priorAttempts = (prev.priorAttempts || 0) + (prev.attempts || 0);
    prev.reruns = (prev.reruns || 0) + 1;
    prev.carriedWrong = (prev.carriedWrong || 0) + wrongNow;
    prev.carriedAssist = Boolean(prev.carriedAssist || prev.hintShown);
    prev.id = newId;
    prev.category = newCategory || prev.category || null; // null until the server reveals it
    prev.attempts = 0;
    prev.wrongAttempts = 0;
    prev.solved = wasSolved;
    prev.ov = 2; // from here on the outcome comes from the new server session
    if (!wasSolved) prev.outcome = (prev.outcome === 'revealed' || prev.fixShown) ? 'revealed' : null; // a viewed solution stays viewed
    return prev;
  }

  /** Apply a patch from the current session to a history entry. Returns the entry. */
  function applySessionPatch(s, patch) {
    const p = { ...patch };
    if (p.outcome == null) delete p.outcome;
    if (p.outcome) {
      // Help from before a restart: a hint, or 2 misses in total across the old and the new session.
      const wrong = (s.carriedWrong || 0) + (Number.isInteger(p.wrongAttempts) ? p.wrongAttempts : (s.wrongAttempts || 0));
      if (p.outcome === 'independent' && (s.carriedAssist || wrong >= 2)) p.outcome = 'assisted';
      // Never improve an outcome (assisted -> independent) and never change a revealed one.
      const have = OUTCOME_RANK[s.outcome];
      if (have !== undefined && OUTCOME_RANK[p.outcome] < have) delete p.outcome;
    }
    // Only a known category is stored; null means "not revealed yet".
    if (!p.category) delete p.category;
    return Object.assign(s, p);
  }

  /**
   * Micro-drill record, current shape:
   *   firstAttemptCorrect  true / false, or null when unknown (records from older versions)
   *   attemptCount         answers submitted up to and including the first correct one, or null when unknown
   *   eventualCorrect      the drill has been answered correctly at least once
   *   completedAt          time of the first correct answer, or null
   * Older records were { correct, ts }: they map to eventualCorrect = correct with the first attempt unknown.
   * Nothing is invented for them.
   */
  function normalizeDrill(v) {
    if (!v || typeof v !== 'object') return null;
    const ts = Number.isFinite(v.ts) ? v.ts : null;
    const isNew = typeof v.eventualCorrect === 'boolean';
    const eventualCorrect = isNew ? v.eventualCorrect : Boolean(v.correct);
    return {
      firstAttemptCorrect: isNew && typeof v.firstAttemptCorrect === 'boolean' ? v.firstAttemptCorrect : null,
      attemptCount: isNew && Number.isInteger(v.attemptCount) && v.attemptCount > 0 ? v.attemptCount : null,
      eventualCorrect,
      completedAt: Number.isFinite(v.completedAt) ? v.completedAt : (!isNew && eventualCorrect ? ts : null),
      ts,
      sample: Boolean(v.sample),
    };
  }

  /**
   * The record after one more answer to a drill. Call it with the server's verdict BEFORE showing feedback.
   *   - The first answer ever fixes firstAttemptCorrect; it is never changed later.
   *   - Every answer up to the first correct one counts in attemptCount. Later practice on a completed drill is
   *     not recorded, so the numbers describe learning and not repetition.
   *   - Demo (sample) records are replaced, never merged: they are not student performance.
   *   - A record from an older version keeps its unknown first attempt and its unknown count.
   */
  function applyDrillAttempt(prevRaw, correct, now) {
    const prev = normalizeDrill(prevRaw);
    if (!prev || prev.sample) {
      return { firstAttemptCorrect: correct, attemptCount: 1, eventualCorrect: correct, completedAt: correct ? now : null, ts: now };
    }
    if (prev.eventualCorrect) { // completed: keep exactly what was recorded
      return { firstAttemptCorrect: prev.firstAttemptCorrect, attemptCount: prev.attemptCount, eventualCorrect: true, completedAt: prev.completedAt, ts: prev.ts };
    }
    return {
      firstAttemptCorrect: prev.firstAttemptCorrect,
      attemptCount: prev.attemptCount === null ? null : prev.attemptCount + 1,
      eventualCorrect: correct,
      completedAt: correct ? now : null,
      ts: now,
    };
  }

  /** Counts over real (non-sample) drill records. `knownIds` limits it to drills that exist. */
  function drillStats(drills, knownIds) {
    const stats = { attempted: 0, firstKnown: 0, firstCorrect: 0, firstUnknown: 0, eventual: 0 };
    for (const [id, raw] of Object.entries(drills || {})) {
      if (knownIds && !knownIds.has(id)) continue;
      const d = normalizeDrill(raw);
      if (!d || d.sample) continue;
      stats.attempted += 1;
      if (d.firstAttemptCorrect === null) stats.firstUnknown += 1;
      else { stats.firstKnown += 1; if (d.firstAttemptCorrect) stats.firstCorrect += 1; }
      if (d.eventualCorrect) stats.eventual += 1;
    }
    return stats;
  }

  /**
   * Completed micro-drills per category: real (non-sample) drills answered correctly at least once, counted under
   * the category the drill belongs to. `drillList` is the server's drill list ({ id, category }). These counts are
   * practice only. They never feed session outcomes (independent / assisted / revealed).
   */
  function drillCountsByCategory(drills, drillList) {
    const counts = {};
    const seen = new Set(); // a drill counts once, even if the list repeats it
    for (const dr of drillList || []) {
      if (!dr || seen.has(dr.id)) continue;
      seen.add(dr.id);
      const rec = normalizeDrill((drills || {})[dr.id]);
      if (rec && !rec.sample && rec.eventualCorrect) counts[dr.category] = (counts[dr.category] || 0) + 1;
    }
    return counts;
  }

  /**
   * Widths (in percent of the track) of the two segments of one category bar. Every category is drawn against the
   * same `max`, the largest sessions + drills total over all categories, so bars can be compared. Bad or negative
   * input counts as 0, and the two segments together never exceed 100%.
   */
  function barWidths(sessions, drills, max) {
    const clean = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
    const s = clean(sessions);
    const d = clean(drills);
    const scale = Math.max(clean(max), s + d, 1);
    return { session: (s / scale) * 100, drill: (d / scale) * 100 };
  }

  /** "2 sessions · 1 drill" (or with another separator, e.g. " and " for screen readers). */
  function categoryTally(sessions, drills, separator = ' \u00b7 ') {
    return `${sessions} session${sessions === 1 ? '' : 's'}${separator}${drills} drill${drills === 1 ? '' : 's'}`;
  }

  /** Demo (sample) entries are shown for preview only. They never count toward learning totals. */
  function isRealEntry(x) {
    return Boolean(x) && !x.sample;
  }

  /** Category and outcome totals over real (non-sample) sessions only. */
  function sessionTotals(sessions, categoryKeys, outcomes) {
    const categoryCounts = Object.fromEntries(categoryKeys.map((k) => [k, 0]));
    const outcomeCounts = Object.fromEntries(outcomes.map((o) => [o, 0]));
    for (const s of Array.isArray(sessions) ? sessions : []) {
      if (!isRealEntry(s)) continue;
      // Only entries whose category the server has revealed are counted.
      if (typeof s.category === 'string' && s.category in categoryCounts) categoryCounts[s.category] += 1;
      const o = outcomeOf(s);
      if (o in outcomeCounts) outcomeCounts[o] += 1;
    }
    return { categoryCounts, outcomeCounts };
  }
  /* history-logic-end */

  function updateSession(id, patch) {
    const hist = loadHistory();
    const s = hist.sessions.find((x) => x.id === id);
    if (s) {
      applySessionPatch(s, patch);
      saveHistory(hist);
      renderHistory();
    }
  }
  const OUTCOMES = ['independent', 'assisted', 'revealed'];

  /**
   * independent / assisted / revealed / progress.
   *  independent  solved with no hint and fewer than 2 misses
   *  assisted     solved after viewing the hint, or after 2 misses, without the full solution being shown
   *  revealed     the full solution was actually shown before the question was solved
   * Entries saved by this version carry `ov: 2` and `outcome` is trusted as stored (it comes from the server).
   * Older entries (no `ov`) are read leniently: the old names first_try / retry / answer_shown / independent
   * are mapped, a viewed fix becomes revealed, and a solved entry with no outcome is judged from hintShown and attempts.
   */
  function outcomeOf(s) {
    const o = s.outcome;
    if (o === 'revealed') return 'revealed';
    if (s.ov === 2) {
      if (o === 'independent' || o === 'assisted') return o;
      return s.fixShown ? 'revealed' : (s.solved ? 'independent' : 'progress');
    }
    // Legacy entries.
    if (o === 'answer_shown' || o === 'assisted') return 'assisted';
    if (o === 'independent' || o === 'first_try' || o === 'retry') {
      return (s.hintShown || (s.attempts || 0) >= 3) ? 'assisted' : 'independent';
    }
    if (s.fixShown) return 'revealed';
    if (s.solved) return (s.hintShown || (s.attempts || 0) >= 3) ? 'assisted' : 'independent';
    return 'progress';
  }
  const DEMO_CAPTION = 'Demo entries are displayed for preview but are excluded from learning totals and exports.';
  const OUTCOME_TEXT = {
    independent: 'Solved independently',
    assisted: 'Solved with assistance',
    revealed: 'Solution revealed',
    progress: 'In progress',
  };
  const OUTCOME_CLASS = {
    independent: 'bg-green-50 text-green-900 border-green-300',
    assisted: 'bg-amber-50 text-amber-900 border-amber-300',
    revealed: 'bg-orange-50 text-orange-900 border-orange-300',
    progress: 'bg-slate-100 text-slate-700 border-slate-300',
  };

  function sampleHistory() {
    const day = 86400000;
    const now = Date.now();
    // Consistent with the rules: assisted = hint viewed or 2+ misses; revealed = fix shown; hint flag is separate.
    const mk = (i, category, outcome, attempts, hint) => ({
      id: 'sample-' + i, ts: now - (7 - i) * day, category, presetId: null, attempts, ov: 2,
      solved: outcome !== 'revealed', outcome, hintShown: hint, fixShown: outcome === 'revealed', sample: true,
    });
    return {
      sessions: [
        mk(1, 'index_boundary_error', 'independent', 1, false),
        mk(2, 'algorithmic_invariant_error', 'revealed', 2, false),
        mk(3, 'algorithmic_invariant_error', 'assisted', 2, true),
        mk(4, 'integer_overflow', 'independent', 2, false),
        mk(5, 'mutation_during_iteration', 'revealed', 1, true),
        mk(6, 'base_case_error', 'assisted', 3, false),
      ],
      drills: {
        'idx-1': { firstAttemptCorrect: true, attemptCount: 1, eventualCorrect: true, completedAt: now - 5 * day, ts: now - 5 * day, sample: true },
        'ovf-1': { firstAttemptCorrect: false, attemptCount: 2, eventualCorrect: true, completedAt: now - 4 * day, ts: now - 4 * day, sample: true },
        'inv-1': { firstAttemptCorrect: false, attemptCount: 1, eventualCorrect: false, completedAt: null, ts: now - 2 * day, sample: true },
        'mut-2': { firstAttemptCorrect: true, attemptCount: 1, eventualCorrect: true, completedAt: now - day, ts: now - day, sample: true },
      },
      replays: [{ ts: now - 3 * day, presetId: REPLAY_PRESET_ID, correct: 7, total: 10, stallPredicted: true, sample: true }],
    };
  }
  // ---------- Pilot export ----------
  const PARTICIPANT_KEY = 'algogap.participant.v1';

  /** Random 8-character id, created once and kept in localStorage. "Clear learning history" never removes it. */
  function getParticipantId() {
    try {
      const saved = localStorage.getItem(PARTICIPANT_KEY);
      if (saved && /^[a-z0-9]{8}$/.test(saved)) return saved;
    } catch (_) { /* storage blocked: a fresh id is made each time */ }
    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
    const bytes = new Uint8Array(8);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    const id = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
    try { localStorage.setItem(PARTICIPANT_KEY, id); } catch (_) { /* ignore */ }
    return id;
  }

  /* export-format-start */
  /**
   * The pilot export. Every field is copied by name, so nothing else in localStorage can reach the file:
   * no code, no problem text, no links. Demo entries from "Load sample history" are left out.
   */
  function buildExport(hist, participantId, exportedAt) {
    const num = (v) => (Number.isFinite(v) ? v : 0);
    const real = (x) => Boolean(x) && !x.sample;
    return {
      participantId,
      exportedAt,
      sessions: hist.sessions.filter(real).map((s) => ({
        id: String(s.id),
        ts: num(s.ts),
        category: typeof s.category === 'string' ? s.category : null,
        attempts: num(s.attempts),
        outcome: outcomeOf(s),
        hintShown: Boolean(s.hintShown),
        fixShown: Boolean(s.fixShown),
        reruns: num(s.reruns),
        priorAttempts: num(s.priorAttempts),
        firstTry: num(s.attempts) === 1 && Boolean(s.solved),
      })),
      drills: Object.fromEntries(Object.entries(hist.drills).filter(([, v]) => real(v) && normalizeDrill(v))
        .map(([id, v]) => { const d = normalizeDrill(v); return [id, { firstAttemptCorrect: d.firstAttemptCorrect, attemptCount: d.attemptCount, eventualCorrect: d.eventualCorrect, completedAt: d.completedAt, ts: d.ts }]; })),
      replays: hist.replays.filter(real).map((r) => ({
        ts: num(r.ts),
        presetId: typeof r.presetId === 'string' ? r.presetId : null,
        correct: num(r.correct),
        total: num(r.total),
        stallPredicted: Boolean(r.stallPredicted),
      })),
    };
  }
  /* export-format-end */

  function exportHistory() {
    const id = getParticipantId();
    const data = buildExport(loadHistory(), id, new Date().toISOString());
    const name = `algogap-history-${id}.json`;
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' }));
    const link = h('a', { href: url, download: name, class: 'hidden' });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const note = $('export-status');
    if (note) note.textContent = `Saved ${name} with ${data.sessions.length} session${data.sessions.length === 1 ? '' : 's'}. Your participant id is ${id}.`;
  }

  // ---------- Input / presets ----------
  const codeEl = $('code');
  const problemCtxEl = $('problem-context');
  const problemUrlEl = $('problem-url');
  const MAX_PROBLEM_CHARS = 1000;
  const MAX_PROBLEM_LINES = 15;

  function updateCounter() {
    const v = codeEl.value;
    const lines = v.length ? v.split(/\r\n|\r|\n/).length : 0;
    $('counter').textContent = `${v.length}/${MAX_CHARS} characters, ${lines}/${MAX_LINES} lines`;
  }

  function normalize(s) {
    return s.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').trim();
  }
  function presetIdFor(code) {
    const m = state.presets.find((p) => normalize(p.code) === normalize(code));
    return m ? m.id : null;
  }

  function syncActivePreset() {
    state.activePresetId = presetIdFor(codeEl.value);
    document.querySelectorAll('[data-preset]').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.preset === state.activePresetId)));
    renderReplayPanel();
  }

  function renderPresetButtons() {
    setKids($('presets'), 
      ...state.presets.map((p, i) =>
        h('button', {
          type: 'button', class: BTN + ' text-left aria-pressed:bg-slate-200', 'data-preset': p.id, 'aria-pressed': 'false',
          onclick: () => { codeEl.value = p.code; problemCtxEl.value = ''; problemUrlEl.value = ''; updateProblemCounter(); updateCounter(); syncActivePreset(); clearResult(); },
        }, `${i + 1}. ${p.title}`))
    );
  }

  function updateProblemCounter() {
    const n = problemCtxEl.value.length;
    $('problem-counter').textContent = n ? `${n}/${MAX_PROBLEM_CHARS} characters` : '';
  }

  /** An error about the optional fields: open the section so the student can see the field. */
  function showProblemError(msg) {
    $('problem-details').open = true;
    showInputError(msg);
  }

  function showInputError(msg) {
    const el = $('input-error');
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
  }

  function clearResult() {
    state.diagnosis = null;
    $('result').classList.add('hidden');
    setKids($('result-body'), );
    showInputError('');
  }

  // ---------- Diagnosis ----------
  /**
   * opts.replaceSessionId: when re-running after an expired session, merge into that
   * history entry instead of adding a duplicate.
   */
  async function analyze(codeOverride, opts) {
    if (state.analyzing) return; // double-click guard
    showInputError('');
    const code = typeof codeOverride === 'string' ? codeOverride : codeEl.value;
    const replaceId = opts && opts.replaceSessionId;
    // Optional problem details. Kept in memory only: they are never written to localStorage.
    const problem = (opts && opts.problem) || { context: problemCtxEl.value.trim(), url: problemUrlEl.value.trim() };
    if (problem.context.length > MAX_PROBLEM_CHARS) return showProblemError(`Problem prompt is too long (max ${MAX_PROBLEM_CHARS} characters).`);
    if (problem.context.split(/\r\n|\r|\n/).length > MAX_PROBLEM_LINES) return showProblemError(`Problem prompt has too many lines (max ${MAX_PROBLEM_LINES}).`);
    if (problem.url) {
      let parsed = null;
      try { parsed = new URL(problem.url); } catch (_) { /* reported below */ }
      if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
        return showProblemError('Problem link must be a full address starting with https:// (it is not opened or scraped).');
      }
    }    if (!code.trim()) return showInputError('Paste some C++ code first.');
    if (code.length > MAX_CHARS) return showInputError(`Code is too long (max ${MAX_CHARS} characters).`);
    if (code.split(/\r\n|\r|\n/).length > MAX_LINES) return showInputError(`Code has too many lines (max ${MAX_LINES}).`);

    state.analyzing = true;
    const btn = $('analyze');
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.textContent = 'Analyzing...';
    setStep('diagnose');
    // Say what is happening: a preset is stored text, anything else waits for the AI model.
    $('status').textContent = presetIdFor(code)
      ? 'Loading the stored preset...'
      : 'Asking the AI model. This can take up to 30 seconds. Your code stays in the editor.';
    try {
      const body = { code };
      if (problem.context) body.problemContext = problem.context;
      if (problem.url) body.problemUrl = problem.url;
      const d = await api('/api/diagnose', body);
      state.diagnosis = {
        ...d, code, presetId: presetIdFor(code), problemInput: problem, // in memory only, used for Re-run
        reasoningGap: textOrEmpty(d.reasoningGap) || null,
        clarifyingQuestion: textOrEmpty(d.clarifyingQuestion) || null,
        socraticQuestion: textOrEmpty(d.socraticQuestion),
        staticWarnings: Array.isArray(d.staticWarnings) ? d.staticWarnings : [],
        problemLines: Array.isArray(d.problemLines) ? d.problemLines : [],
        options: Array.isArray(d.options) ? d.options : [],
        answered: {}, solved: false, hint: null, fix: null, unlocked: false, revealed: false,
        correctOptionId: null, outcome: null, busy: false, revealing: false, expired: false, revealError: '',
      };
      recordSession(d, state.diagnosis.presetId, replaceId);
      renderResult();
      renderHistory();
    } catch (err) {
      // Keep the code in the editor and say what to do next.
      showInputError(err.message + (!err.status || err.status >= 429 ? ' Your code is still in the editor. You can try again, or load a preset.' : ''));
    } finally {
      state.analyzing = false;
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      btn.textContent = 'Analyze reasoning';
      $('status').textContent = '';
    }
  }

  /** Add a history entry, or merge into the one being re-run (no duplicates after session_expired). */
  function recordSession(d, presetId, replaceId) {
    const hist = loadHistory();
    const prev = replaceId ? hist.sessions.find((s) => s.id === replaceId) : null;
    if (prev) {
      mergeRerun(prev, d.diagnosisId, d.category);
    } else {
      hist.sessions.push({
        id: d.diagnosisId, ts: Date.now(), category: d.category, presetId,
        attempts: 0, solved: false, outcome: null, hintShown: false, fixShown: false, ov: 2,
      });
    }
    saveHistory(hist);
  }

  function codeListing(code, flagged) {
    const flags = new Set(flagged);
    return h('div', { class: 'code-block rounded border border-slate-200 bg-slate-50 py-2', tabindex: '0', role: 'region', 'aria-label': 'Your code with flagged lines highlighted' },
      code.split(/\r\n|\r|\n/).map((line, i) =>
        h('div', { class: 'code-line' + (flags.has(i + 1) ? ' flag' : '') },
          h('span', { class: 'ln' }, i + 1), h('span', { class: 'src' }, line || ' '))));
  }

  function renderResult() {
    const d = state.diagnosis;
    const body = $('result-body');
    setKids(body, );
    $('result').classList.remove('hidden');

    if (d.status === 'needs_context') {
      addKids(body, 
        h('span', { class: 'inline-block rounded bg-slate-200 px-2 py-0.5 text-sm' }, LABELS.needs_context),
        renderOptionalText('p', { class: 'text-sm' }, d.reasoningGap),
        h('p', { class: 'font-medium' }, textOrEmpty(d.clarifyingQuestion) ||
          'Can you share the full function, the input you tried, and the result you expected?'),
        staticWarningsBlock(d),
        h('p', { class: 'text-sm text-slate-600' }, 'Add the missing context in the editor and analyze again.')
      );
      focusEl($('result-title'));
      return;
    }

    // Category and pattern-check text state the answer, so they wait until the student answers (renderFindings).
    addKids(body, 
      h('p', { class: 'text-sm text-slate-600' },
        d.problemLines.length ? `Look at line${d.problemLines.length > 1 ? 's' : ''} ${d.problemLines.join(', ')}` : 'No specific line identified'),
      codeListing(d.code, d.problemLines),
      h('div', { class: 'rounded border border-slate-200 p-3 sm:p-4' },
        h('p', { class: 'mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500' }, 'Your turn'),
        h('p', { id: 'question', class: 'mb-3 font-medium' }, d.socraticQuestion),
        h('div', { id: 'options', class: 'space-y-2', role: 'group', 'aria-labelledby': 'question' }, d.options.map(optionButton)),
        h('p', { id: 'feedback', class: 'mt-3 text-sm', role: 'status', tabindex: '-1' })),
      h('div', { id: 'findings-box', class: 'space-y-2' }),
      h('div', { id: 'gap-box' }),
      h('div', { id: 'session-notice', role: 'alert' }),
      h('div', { id: 'reveal-box', class: 'space-y-3' }),
      h('div', { id: 'practice-box' })
    );
    paintOptions();
    renderFindings();
    renderGap();
    renderReveal();
    renderPractice();
    setStep('reason');
    focusEl($('result-title'));
  }

  function staticWarningsBlock(d) {
    if (!d.staticWarnings.length) return null;
    return h('div', null,
      h('h3', { class: 'text-sm font-semibold' }, 'Static pattern checks'),
      h('p', { class: 'text-xs text-slate-500' }, 'Heuristics only. A pattern is not proof of a bug.'),
      h('ul', { class: 'mt-1 list-disc space-y-1 pl-5 text-sm' },
        d.staticWarnings.map((w) => {
          const msg = textOrEmpty(w && w.message);
          return h('li', null, `Line ${w.line}${msg ? ': ' + msg : ''}`);
        })));
  }

  // ---------- Question and answers ----------
  function optionButton(o) {
    return h('button', {
      type: 'button', 'data-opt': o.id, class: OPT,
      onclick: () => submitAnswer(o.id),
    }, h('strong', null, o.id + '. '), o.text, h('span', { class: 'tag' }));
  }

  /** Single place that decides how each option looks and whether it is clickable. */
  function paintOptions() {
    const d = state.diagnosis;
    if (!d) return;
    document.querySelectorAll('[data-opt]').forEach((btn) => {
      const id = btn.dataset.opt;
      const st = d.answered[id];
      const showCorrect = d.correctOptionId === id && (d.solved || d.unlocked || d.revealed);
      btn.className = OPT + (st === 'wrong' ? ' drill-wrong' : '') + (st === 'right' || showCorrect ? ' drill-right' : '');
      btn.disabled = Boolean(d.busy || d.expired || d.revealed || d.solved || st === 'wrong');
      const tag = btn.querySelector('.tag');
      if (tag) tag.textContent = showCorrect ? ' (correct answer)' : st === 'wrong' ? ' (not this one)' : '';
    });
  }

  function wrongCount(d) { return Object.values(d.answered).filter((v) => v === 'wrong').length; }

  async function submitAnswer(optionId) {
    const d = state.diagnosis;
    if (!d || d.busy || d.solved || d.revealed || d.expired || d.answered[optionId]) return;
    d.busy = true;
    paintOptions();
    const fb = $('feedback');
    try {
      const r = await api('/api/answer', { diagnosisId: d.diagnosisId, optionId });
      d.answered[optionId] = r.correct ? 'right' : 'wrong';
      d.solved = r.solved;
      if (r.revealUnlocked) d.unlocked = true;
      if (r.correctOptionId) d.correctOptionId = r.correctOptionId;
      if (textOrEmpty(r.reasoningGap)) d.reasoningGap = textOrEmpty(r.reasoningGap);
      if (r.category) { d.category = r.category; d.staticWarnings = r.staticWarnings || []; }
      if (r.outcome) d.outcome = r.outcome; // decided by the server

      let msg = [r.correct ? 'Correct.' : 'Not quite.', textOrEmpty(r.feedback)].filter(Boolean).join(' ');
      if (r.solved) msg += ' Next: a different example of this category is below, to check the idea transfers.';
      if (!r.correct && d.unlocked) {
        msg += ' You have tried twice, so the correct answer is highlighted and the full solution is available without a confirmation step. You can also keep trying.';
      }
      fb.textContent = msg;
      updateSession(d.diagnosisId, { attempts: r.attempts, wrongAttempts: wrongCount(d), solved: r.solved, outcome: d.outcome, category: r.category });
    } catch (err) {
      if (!handleExpired(err)) fb.textContent = err.message;
    } finally {
      d.busy = false;
      paintOptions();
      renderFindings();
      renderGap();
      renderReveal();
      renderPractice();
      // Keep keyboard users oriented: next open option, else the feedback or the gap box.
      const next = document.querySelector('[data-opt]:not([disabled])');
      if (d.solved) focusEl($('gap-title') || fb);
      else focusEl(next || fb);
    }
  }

  /** Category badge and static pattern checks, shown only once the server has released them. */
  function renderFindings() {
    const d = state.diagnosis;
    const box = $('findings-box');
    if (!box || !d || d.status !== 'diagnosed') return;
    if (!d.category) {
      setKids(box, h('p', { class: 'text-xs text-slate-500' }, 'The category and pattern checks appear after you answer.'));
      return;
    }
    setKids(box, 
      h('div', { class: 'flex flex-wrap items-center gap-2' },
        h('span', { class: 'rounded bg-slate-800 px-2 py-0.5 text-sm text-white' }, LABELS[d.category] || d.category)),
      staticWarningsBlock(d));
  }

  function renderGap() {
    const d = state.diagnosis;
    const box = $('gap-box');
    if (!box || !d) return;
    if (!d.reasoningGap) { setKids(box, ); return; }
    setKids(box, 
      h('div', { class: 'rounded border border-slate-200 bg-slate-50 p-3 sm:p-4' },
        h('h3', { id: 'gap-title', tabindex: '-1', class: 'mb-1 text-sm font-semibold' }, 'Reasoning gap'),
        h('p', { class: 'text-sm' }, d.reasoningGap)));
  }

  // ---------- Hint, give up, reveal ----------
  /**
   * If the server no longer knows this diagnosis (TTL passed or server restarted),
   * show a notice with a one-click re-run instead of a raw error. Returns true if handled.
   */
  function handleExpired(err) {
    if (!err || (err.code !== 'session_expired' && err.code !== 'missing_diagnosis')) return false;
    const d = state.diagnosis;
    const box = $('session-notice');
    if (!box || !d) return false;
    d.expired = true;
    const rerun = h('button', { type: 'button', class: BTN_PRIMARY, onclick: (ev) => {
      ev.currentTarget.disabled = true;
      analyze(d.code, { replaceSessionId: d.diagnosisId, problem: d.problemInput });
    } }, 'Re-run analysis');
    setKids(box, 
      h('div', { class: 'rounded border border-amber-400 bg-amber-50 p-3 text-sm' },
        h('p', { class: 'mb-3' }, 'This analysis session expired (the server may have restarted). Your code is still here.'),
        rerun));
    paintOptions();
    renderReveal();
    focusEl(rerun);
    return true;
  }

  function renderReveal() {
    const d = state.diagnosis;
    const box = $('reveal-box');
    if (!box || !d || d.status !== 'diagnosed') return;
    const locked = d.revealing || d.expired;
    const frictionOnly = d.unlocked && !d.fix;
    setKids(box, 
      h('div', { class: 'flex flex-col gap-2 sm:flex-row sm:flex-wrap' },
        h('button', { type: 'button', class: BTN, disabled: locked || Boolean(d.hint) || Boolean(d.fix), onclick: () => reveal('hint') }, 'Show hint (a nudge, not the answer)'),
        h('button', { type: 'button', id: 'show-full', class: BTN, disabled: locked || Boolean(d.fix), onclick: onGiveUp },
          'Show full explanation and corrected code')),
      !d.fix ? h('p', { class: 'text-xs text-slate-500' },
        frictionOnly
          ? 'You have used 2 tries, so the solution is available without a confirmation step. You can keep trying instead.'
          : 'Try the question first. A hint is a nudge toward where to look. The full solution shows the corrected code and the explanation, and is recorded as "Solution revealed".') : null,
      textOrEmpty(d.hint)
        ? h('div', { id: 'hint-box', tabindex: '-1', class: 'rounded border border-slate-200 bg-slate-50 p-3 text-sm' }, h('strong', null, 'Hint: '), textOrEmpty(d.hint))
        : null,
      d.fix ? h('div', { class: 'space-y-2 rounded border border-slate-200 p-3 sm:p-4' },
        h('h3', { id: 'fix-title', tabindex: '-1', class: 'text-sm font-semibold' }, 'Solution revealed: corrected code'),
        renderOptionalText('pre', { class: 'code-block rounded border border-slate-200 bg-slate-50 p-3' }, d.fix.fixedCode),
        renderOptionalText('p', { class: 'text-sm' }, d.fix.explanation)) : null,
      renderOptionalText('p', { class: 'text-sm text-red-700', role: 'alert' }, d.revealError)
    );
  }

  function onGiveUp() {
    const d = state.diagnosis;
    if (!d || d.revealing || d.fix) return;
    const needsConfirm = !(d.solved || d.unlocked);
    if (needsConfirm && !confirm(CONFIRM_GIVE_UP)) return;
    reveal('fix', needsConfirm);
  }

  async function reveal(level, giveUp) {
    const d = state.diagnosis;
    if (!d || d.revealing || d.expired) return; // double-click guard
    if ((level === 'hint' && d.hint) || (level === 'fix' && d.fix)) return;
    d.revealing = true;
    d.revealError = '';
    renderReveal();
    let focusId = null;
    try {
      const r = await api('/api/reveal', { diagnosisId: d.diagnosisId, level, giveUp: giveUp === true });
      if (level === 'hint') {
        d.hint = textOrEmpty(r.hint) || null;
        if (d.hint) {
          updateSession(d.diagnosisId, { hintShown: true });
          focusId = 'hint-box';
        } else {
          d.revealError = 'No hint is available for this question. Try the options, or show the full explanation.';
        }
      } else {
        // The fix payload also carries the hint text, but the hint was not shown on its own: do not set d.hint
        // or hintShown here, so a revealed solution is never counted as "hint used".
        d.fix = r;
        d.revealed = true;
        d.reasoningGap = textOrEmpty(r.reasoningGap) || d.reasoningGap || null;
        d.correctOptionId = r.correctOptionId;
        if (r.category) { d.category = r.category; d.staticWarnings = r.staticWarnings || []; }
        d.outcome = r.outcome || d.outcome || 'revealed'; // if solved earlier, the server keeps that outcome
        updateSession(d.diagnosisId, { fixShown: true, outcome: d.outcome, category: r.category });
        focusId = 'fix-title';
      }
    } catch (err) {
      if (!handleExpired(err)) d.revealError = err.message;
    } finally {
      d.revealing = false;
      paintOptions();
      renderFindings();
      renderGap();
      renderReveal();
      renderPractice();
      if (focusId) focusEl($(focusId));
    }
  }

  // ---------- Micro-drill after solve / reveal ----------
  function renderPractice() {
    const d = state.diagnosis;
    const box = $('practice-box');
    if (!box || !d || d.status !== 'diagnosed') return;
    if (!(d.solved || d.revealed)) { setKids(box, ); delete box.dataset.built; return; }
    if (box.dataset.built === d.diagnosisId) return; // keep an answered card as it is
    const hist = loadHistory();
    const pool = state.drills.filter((x) => x.category === d.category);
    const notDone = (x) => { const r = normalizeDrill(hist.drills[x.id]); return !r || r.sample || !r.eventualCorrect; };
    const drill = pool.find(notDone) || pool[0];
    if (!drill) { setKids(box, ); return; }
    box.dataset.built = d.diagnosisId;
    setStep('practice');
    setKids(box, 
      h('h3', { class: 'mb-2 text-sm font-semibold' }, 'Practice: a different example of this category'),
      buildDrillCard(drill, hist));
  }

  // ---------- Reasoning Replay (precomputed, deterministic) ----------
  function replayPreset() { return state.presets.find((p) => p.id === REPLAY_PRESET_ID); }

  function renderReplayPanel() {
    const panel = $('replay');
    const rp = replayPreset();
    const show = state.activePresetId === REPLAY_PRESET_ID && rp && rp.replayTrace;
    panel.classList.toggle('hidden', !show);
    if (!show) { state.replay = null; return; }
    if (!state.replay) state.replay = { i: 0, phase: 'predictMid', correct: 0, total: 0, stallPredicted: false, saved: false };
    renderReplay(false);
  }

  function traceTable(trace, r) {
    const shown = r.i >= trace.steps.length ? trace.steps.length : (r.phase === 'shown' ? r.i + 1 : r.i);
    if (shown === 0) return null;
    const th = (t) => h('th', { scope: 'col', class: 'font-medium' }, t);
    return h('div', { class: 'trace-wrap mt-4 rounded border border-slate-200', tabindex: '0', role: 'region', 'aria-label': 'Replay trace table' },
      h('table', { class: 'trace-table font-mono text-xs sm:text-sm' },
        h('thead', { class: 'bg-slate-100' }, h('tr', null, ['Step', 'left', 'right', 'mid', 'Action', 'new left', 'new right', 'Progress'].map(th))),
        h('tbody', null, trace.steps.slice(0, shown).map((s) =>
          h('tr', { class: s.changed ? '' : 'stall' },
            h('td', null, s.step), h('td', null, s.left), h('td', null, s.right), h('td', null, s.mid),
            h('td', null, s.action), h('td', null, s.nextLeft), h('td', null, s.nextRight),
            h('td', null, s.changed ? 'yes' : 'STALL'))))));
  }

  function renderReplay(focusIt) {
    const trace = replayPreset().replayTrace;
    const r = state.replay;
    const body = $('replay-body');
    const done = r.i >= trace.steps.length;

    const header = h('p', { class: 'mb-3 text-sm text-slate-600 tnum' },
      `Input: nums = [${trace.input.nums.join(', ')}], target = ${trace.input.target}. Score so far: ${r.correct}/${r.total}.`);

    if (done) {
      if (!r.saved) {
        r.saved = true;
        const hist = loadHistory();
        hist.replays.push({ ts: Date.now(), presetId: REPLAY_PRESET_ID, correct: r.correct, total: r.total, stallPredicted: r.stallPredicted });
        saveHistory(hist);
        renderHistory();
      }
      const restart = h('button', { type: 'button', class: BTN, onclick: () => { state.replay = null; renderReplayPanel(); } }, 'Restart replay');
      setKids(body, header,
        h('p', { class: 'mb-2 text-sm' }, trace.capNote),
        h('p', { class: 'mb-3 text-sm font-medium' }, `You predicted ${r.correct} of ${r.total} correctly. ` +
          (r.stallPredicted ? 'You spotted the stall.' : 'The stall is the point: left = mid does not move past a checked index.')),
        restart, traceTable(trace, r));
      if (focusIt) focusEl(restart);
      return;
    }

    const s = trace.steps[r.i];
    const parts = [header,
      h('div', { class: 'mb-3 flex flex-wrap gap-x-4 gap-y-1 font-mono text-sm tnum' },
        h('span', null, `step ${s.step}/${trace.steps.length}`), h('span', null, `left = ${s.left}`), h('span', null, `right = ${s.right}`))];
    let focusTarget = null;

    if (r.phase === 'predictMid') {
      const input = h('input', {
        type: 'number', id: 'mid-guess', inputmode: 'numeric', required: true,
        class: 'min-h-[44px] w-full rounded border border-slate-300 px-3 py-2 font-mono text-base sm:w-28', 'aria-label': 'Predicted mid',
      });
      focusTarget = input;
      parts.push(
        h('p', { class: 'mb-2 text-sm' }, 'The code computes mid = (left + right) / 2 with int arithmetic. What is mid?'),
        h('form', { class: 'flex flex-col gap-2 sm:flex-row sm:items-center', novalidate: true, onsubmit: (ev) => {
          ev.preventDefault();
          if (input.value === '') { input.focus(); return; }
          r.total += 1;
          r.midGuess = Number(input.value);
          r.midRight = r.midGuess === s.mid;
          if (r.midRight) r.correct += 1;
          r.phase = 'predictChange';
          renderReplay(true);
        } }, input, h('button', { type: 'submit', class: BTN_PRIMARY }, 'Check')));
    } else {
      parts.push(
        h('p', { class: 'mb-1 text-sm' },
          r.midRight ? `Correct: mid = ${s.mid}.` : `You said ${r.midGuess}. mid = ${s.mid} (integer division truncates).`),
        h('p', { class: 'mb-2 overflow-x-auto font-mono text-sm tnum whitespace-pre' }, `${s.compare}  ->  ${s.action}`));
      if (r.phase === 'predictChange') {
        const btns = ['Yes, it changes', 'No, same state'].map((label, idx) =>
          h('button', { type: 'button', class: BTN, onclick: () => {
            const sayChanged = idx === 0;
            r.total += 1;
            r.changeRight = sayChanged === s.changed;
            if (r.changeRight) r.correct += 1;
            if (!s.changed && !sayChanged) r.stallPredicted = true;
            r.phase = 'shown';
            renderReplay(true);
          } }, label));
        focusTarget = btns[0];
        parts.push(
          h('p', { class: 'mb-2 text-sm' }, 'After this step, will left or right have a different value than before?'),
          h('div', { class: 'flex flex-col gap-2 sm:flex-row' }, btns));
      } else {
        const next = h('button', { type: 'button', class: BTN_PRIMARY, onclick: () => { r.i += 1; r.phase = 'predictMid'; renderReplay(true); } },
          r.i === trace.steps.length - 1 ? 'Finish' : 'Next step');
        focusTarget = next;
        parts.push(
          h('p', { class: 'mb-1 text-sm' }, r.changeRight ? 'Your prediction was right.' : 'Your prediction was wrong.'),
          h('p', { class: 'mb-3 rounded border p-2 text-sm ' + (s.changed ? 'border-slate-200 bg-slate-50' : 'border-amber-500 bg-amber-50') }, s.note),
          next);
      }
    }
    parts.push(traceTable(trace, r));
    setKids(body, ...parts);
    if (focusIt) focusEl(focusTarget);
  }

  // ---------- Drills ----------
  function updateDrillProgress() {
    if (!state.drills.length) return;
    const hist = loadHistory();
    const stats = drillStats(hist.drills, new Set(state.drills.map((d) => d.id)));
    const sampleCount = Object.values(hist.drills).filter((v) => v && v.sample).length;
    const el = $('drill-progress');
    if (el) {
      el.textContent = `Answered correctly at least once: ${stats.eventual} of ${state.drills.length}. Two drills per category.` +
        (sampleCount ? ' Demo (sample) results are not counted.' : '');
    }
  }

  /** One sentence about an earlier result for this drill, without claiming what is not known. */
  function earlierDrillText(raw) {
    const d = normalizeDrill(raw);
    if (!d) return '';
    if (d.sample) return 'Demo result (sample data), not counted.';
    const first = d.firstAttemptCorrect === true ? 'correct on the first attempt'
      : d.firstAttemptCorrect === false ? 'not correct on the first attempt' : 'first attempt not recorded';
    return `Earlier result: ${first}${d.eventualCorrect ? ', answered correctly later' : ', not yet answered correctly'}.`;
  }

  function buildDrillCard(dr, hist) {
    const prev = hist.drills[dr.id];
    const fb = h('p', { class: 'drill-feedback mt-3 text-sm', role: 'status', 'aria-live': 'polite', tabindex: '-1' },
      prev ? `${prev.correct ? 'Answered correctly' : 'Attempted'} earlier${prev.sample ? ' (sample data)' : ''}.` : '');
    const optionBtns = [];
    let busy = false;

    const check = async (btn, optionId) => {
      if (!btn || btn.disabled || busy) return;
      busy = true;
      optionBtns.forEach((b) => { b.disabled = true; });
      let correct = false;
      try {
        const r = await api('/api/drills/check', { drillId: dr.id, optionId });
        correct = r.correct;
        // Record this answer first, before any feedback is shown, so the first attempt can never be lost.
        const hh = loadHistory();
        hh.drills[dr.id] = applyDrillAttempt(hh.drills[dr.id], r.correct, Date.now());
        saveHistory(hh);
        btn.classList.add(r.correct ? 'drill-right' : 'drill-wrong');
        fb.textContent = [r.correct ? 'Correct.' : 'Not quite.', textOrEmpty(r.explanation)].filter(Boolean).join(' ');
        if (!r.correct) optionBtns.forEach((b) => { if (b !== btn) b.disabled = false; });
        renderHistory();
        updateDrillProgress();
        if (r.correct) setStep('review');
      } catch (err) {
        optionBtns.forEach((b) => { b.disabled = false; });
        fb.textContent = err.message;
      } finally {
        busy = false;
        focusEl(correct ? fb : (optionBtns.find((b) => !b.disabled) || fb));
      }
    };

    dr.options.forEach((o) => {
      const btn = h('button', { type: 'button', class: OPT }, h('strong', null, o.id + '. '), o.text);
      // Capture the button itself: ev.currentTarget is null once an await has run.
      btn.addEventListener('click', () => check(btn, o.id));
      optionBtns.push(btn);
    });

    return h('div', { class: 'drill-card rounded border border-slate-200 p-3 sm:p-4' },
      h('p', { class: 'mb-1 text-xs uppercase tracking-wide text-slate-500' }, LABELS[dr.category]),
      h('p', { class: 'mb-2 text-sm font-medium' }, dr.prompt),
      dr.code ? h('pre', { class: 'code-block mb-2 rounded border border-slate-200 bg-slate-50 p-2' }, dr.code) : null,
      h('div', { class: 'space-y-2' }, optionBtns),
      fb);
  }

  function renderDrills() {
    const box = $('drills');
    if (!box) return;
    const hist = loadHistory();
    setKids(box, ...state.drills.map((dr) => buildDrillCard(dr, hist)));
    updateDrillProgress();
  }

  // ---------- History ----------

  function renderHistory() {
    const hist = loadHistory();
    // Demo (sample) sessions are listed below but excluded from these totals.
    const totals = sessionTotals(hist.sessions, CATEGORY_KEYS, OUTCOMES);
    const counts = totals.categoryCounts;
    // Practice from micro-drills, kept apart from sessions: it widens the bar but never touches outcome counts.
    const drillCounts = drillCountsByCategory(hist.drills, state.drills);
    const max = Math.max(1, ...CATEGORY_KEYS.map((k) => counts[k] + (drillCounts[k] || 0)));
    const dstats = drillStats(hist.drills, new Set(state.drills.map((d) => d.id)));
    const outcomeCounts = totals.outcomeCounts;

    const left = h('div', { class: 'min-w-0' },
      h('h3', { id: 'recurring-title', class: 'mb-2 text-sm font-semibold' }, 'Recurring categories'),
      // The legend comes before the bars and is attached to the group, so it is read with them.
      h('p', { id: 'recurring-legend', class: 'mb-2 text-xs text-slate-600' },
        h('span', { class: 'legend-swatch bar-fill', 'aria-hidden': 'true' }), ' Solid: diagnosed sessions. ',
        h('span', { class: 'legend-swatch bar-fill-drill', 'aria-hidden': 'true' }), ' Striped: completed micro-drills (practice). ',
        'Learning outcomes below come from diagnosed sessions only; drills never change them.'),
      h('div', { class: 'space-y-2', role: 'group', 'aria-labelledby': 'recurring-title', 'aria-describedby': 'recurring-legend' }, CATEGORY_KEYS.map((k) => {
        const d = drillCounts[k] || 0;
        const w = barWidths(counts[k], d, max);
        return h('div', null,
          h('div', { class: 'flex items-baseline justify-between gap-3 text-xs' },
            h('span', { class: 'min-w-0 break-words' }, LABELS[k]),
            h('span', { class: 'tnum flex-none', 'aria-hidden': 'true' }, categoryTally(counts[k], d))),
          h('div', { class: 'bar-track', role: 'img', 'aria-label': `${LABELS[k]}: ${categoryTally(counts[k], d, ' and ')}` },
            h('div', { class: 'bar-fill', style: `width:${w.session}%` }),
            h('div', { class: 'bar-fill-drill', style: `width:${w.drill}%` })));
      })),
      h('p', { class: 'mt-3 text-sm tnum' }, OUTCOMES.map((o) => `${OUTCOME_TEXT[o]}: ${outcomeCounts[o]}`).join('. ') + '.'),
      h('p', { id: 'demo-caption', class: 'mt-1 text-xs text-slate-600' }, DEMO_CAPTION),
      h('h3', { class: 'mb-1 mt-3 text-sm font-semibold' }, 'Micro-drills (a different example of the same idea)'),
      dstats.attempted
        ? h('ul', { class: 'list-disc space-y-1 pl-5 text-sm' },
            h('li', { class: 'tnum' }, dstats.firstKnown
              ? `Correct on the first attempt: ${dstats.firstCorrect} of ${dstats.firstKnown}`
              : 'Correct on the first attempt: no first attempts recorded yet'),
            dstats.firstUnknown ? h('li', { class: 'tnum' }, `First attempt unknown (older records): ${dstats.firstUnknown}`) : null,
            h('li', { class: 'tnum' }, `Eventually answered correctly: ${dstats.eventual} of ${dstats.attempted} attempted`))
        : h('p', { class: 'text-sm text-slate-500' }, 'No drills attempted yet. Demo (sample) results are never counted here.'),
      h('h3', { class: 'mb-1 mt-3 text-sm font-semibold' }, 'Reasoning Replay results'),
      hist.replays.length
        ? h('ul', { class: 'list-disc space-y-1 pl-5 text-sm' }, hist.replays.slice(-5).reverse().map((r) =>
            h('li', { class: 'tnum' }, `${new Date(r.ts).toLocaleDateString()}: ${r.correct}/${r.total} correct, stall ${r.stallPredicted ? 'spotted' : 'missed'}${r.sample ? ' (sample)' : ''}`)))
        : h('p', { class: 'text-sm text-slate-500' }, 'None yet. Load the binary search preset to try one.'));

    const right = h('div', { class: 'min-w-0' },
      h('h3', { class: 'mb-2 text-sm font-semibold' }, 'Recent sessions'),
      hist.sessions.length
        ? h('ul', { class: 'space-y-2' }, hist.sessions.slice(-8).reverse().map((s) => {
            const o = outcomeOf(s);
            const attempts = (s.priorAttempts || 0) + (s.attempts || 0);
            return h('li', { class: 'history-card rounded border border-slate-200 p-2 text-sm' },
              h('div', { class: 'flex flex-wrap items-center gap-x-2 gap-y-1' },
                h('span', { class: 'font-medium' }, LABELS[s.category] || 'Category not revealed'),
                h('span', { class: 'rounded border px-1.5 text-xs ' + OUTCOME_CLASS[o] }, OUTCOME_TEXT[o]),
                s.sample ? h('span', { class: 'rounded bg-slate-200 px-1.5 text-xs' }, 'sample') : null),
              h('div', { class: 'tnum text-xs text-slate-600' },
                `${new Date(s.ts).toLocaleDateString()} | ${attempts} attempt${attempts === 1 ? '' : 's'}` +
                (s.hintShown ? ' | (hint used)' : '') + (s.reruns ? ` | re-run ${s.reruns}x` : '')));
          }))
        : h('p', { class: 'text-sm text-slate-500' }, 'No sessions yet.'));

    setKids($('history-body'), left, right);
    updateDrillProgress();
  }

  // ---------- Wire-up ----------
  $('analyze').addEventListener('click', () => analyze());
  codeEl.addEventListener('input', () => { updateCounter(); syncActivePreset(); });
  problemCtxEl.addEventListener('input', updateProblemCounter);

  $('export-history').addEventListener('click', exportHistory);

  $('clear-history').addEventListener('click', () => {
    if (!confirm('Clear all learning history stored in this browser?')) return;
    try { localStorage.removeItem(STORE_KEY); } catch (_) { /* ignore */ }
    renderHistory();
    renderDrills();
  });

  $('load-sample').addEventListener('click', () => {
    const hist = loadHistory();
    const sample = sampleHistory();
    hist.sessions = hist.sessions.filter((s) => !s.sample).concat(sample.sessions);
    hist.replays = hist.replays.filter((r) => !r.sample).concat(sample.replays);
    for (const [id, v] of Object.entries(sample.drills)) if (!hist.drills[id]) hist.drills[id] = v;
    saveHistory(hist);
    renderHistory();
    renderDrills();
  });

  // Back/forward and bfcache: the browser may restore the page (and the textarea) from a
  // snapshot. Re-sync derived UI. A stale diagnosis recovers through the 404 re-run notice.
  window.addEventListener('pageshow', (ev) => {
    if (!ev.persisted) return;
    updateCounter();
    syncActivePreset();
    renderHistory();
    updateDrillProgress();
  });

  /** Mark the current step of DIAGNOSE > REASON > PRACTICE > REVIEW. Purely visual, plus aria-current for screen readers. */
  function setStep(name) {
    document.querySelectorAll('[data-step]').forEach((li) => {
      if (li.dataset.step === name) li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    });
  }

  async function init() {
    setStep('diagnose');
    updateCounter();
    renderHistory();
    try {
      const [p, d] = await Promise.all([api('/api/presets'), api('/api/drills')]);
      state.presets = p.presets;
      state.drills = d.drills;
      renderPresetButtons();
      renderDrills();
      renderHistory();
      syncActivePreset(); // textarea may have been restored by the browser
    } catch (err) {
      showInputError('Could not load presets: ' + err.message);
    }
  }
  init();
})();
