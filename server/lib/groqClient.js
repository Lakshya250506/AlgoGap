'use strict';

const { CATEGORIES } = require('../data/taxonomy');
const { SYSTEM_PROMPT, buildUserPrompt } = require('./prompts');
const { shuffleAndRelabel } = require('./shuffle');

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
// Groq retires models and restricts some to enterprise plans, so check https://console.groq.com/docs/models
// or run `npm run models` (lists what your key can use) if this ever returns a 404.
const DEFAULT_MODEL = 'openai/gpt-oss-120b';
const TIMEOUT_MS = 25000;

class GroqError extends Error {
  /** `code` is a stable machine-readable reason the UI and logs can use. */
  constructor(message, status = 502, code = 'upstream_error') {
    super(message);
    this.name = 'GroqError';
    this.status = status;
    this.code = code;
  }
}

/** GROQ_MODEL if set (trimmed, surrounding quotes removed), else the default. */
function resolveModel() {
  const raw = (process.env.GROQ_MODEL || '').trim().replace(/^["']|["']$/g, '').trim();
  return raw || DEFAULT_MODEL;
}

/** Remove the API key (if it somehow appears) from text that may be shown to a user. */
function redact(text) {
  const key = process.env.GROQ_API_KEY;
  let s = String(text || '');
  if (key) s = s.split(key).join('[redacted]');
  return s.slice(0, 200);
}

/** Turn a non-OK Groq HTTP response into an actionable GroqError. Never includes the key. */
async function httpError(res, model) {
  let apiCode = '';
  let apiMsg = '';
  try {
    const body = await res.json();
    apiCode = String((body.error && body.error.code) || '');
    apiMsg = redact(body.error && body.error.message);
  } catch (_) { /* no JSON body */ }

  const modelProblem = res.status === 404 || /model/i.test(apiCode) || (res.status === 400 && /model/i.test(apiMsg));
  if (modelProblem) {
    const next = model === DEFAULT_MODEL
      ? `This built-in default is not available to your API key. Run "npm run models" to list the models your key can use, then set GROQ_MODEL in .env to one of them.`
      : `Run "npm run models" to list the models your key can use, then set GROQ_MODEL in .env to one of them (or remove it to use the default "${DEFAULT_MODEL}").`;
    return new GroqError(
      `Groq does not recognize or allow the model "${model}" (HTTP ${res.status}${apiCode ? `, ${apiCode}` : ''}). ${next} ` +
      `Restart the server after editing .env.`,
      502, 'model_not_found');
  }
  if (res.status === 401 || res.status === 403) {
    return new GroqError(`Groq rejected the server's API key (HTTP ${res.status}). Check GROQ_API_KEY in .env.`, 502, 'auth_error');
  }
  if (res.status === 429) {
    const wait = res.headers.get('retry-after');
    return new GroqError(
      `Groq rate limit reached for model "${model}"${wait ? `. Retry in about ${wait}s` : '. Wait a minute and retry'}, or use a preset.`,
      429, 'rate_limited');
  }
  return new GroqError(`Groq returned HTTP ${res.status} for model "${model}"${apiMsg ? `: ${apiMsg}` : ''}.`, 502, 'upstream_error');
}
// Models sometimes fill an empty field with the word "null" (or None, N/A). That is not text to show a student.
const NULL_LIKE = /^(null|undefined|none|n\/a|nan)$/i;
const isStr = (v) => typeof v === 'string' && v.trim().length > 0 && !NULL_LIKE.test(v.trim());

// ---------------------------------------------------------------- reading the model's reply

/** Remove one wrapping markdown code fence (``` or ```json) from a string, if there is one. */
function stripCodeFence(s) {
  const m = /^```[A-Za-z0-9_+-]*[ \t]*\r?\n?([\s\S]*?)\r?\n?```$/.exec(s.trim());
  return m ? m[1] : s;
}

/** Index of the "}" that closes the "{" at `start`, ignoring braces inside JSON strings. -1 if it never closes. */
function matchingBrace(text, start) {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return -1;
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Parse a model reply into a JSON object. Accepts bare JSON, JSON inside a markdown code fence, and a
 * JSON object surrounded by prose (the first balanced {...} that parses). Throws a plain Error for anything
 * else: truncated JSON, no object, or a top-level array, string or number.
 */
function extractJsonObject(content) {
  if (typeof content !== 'string') throw new Error('reply is not text');
  const text = stripCodeFence(content.replace(/^\uFEFF/, '').trim()).trim();
  if (!text) throw new Error('reply is empty');

  let whole;
  let wholeParsed = false;
  try { whole = JSON.parse(text); wholeParsed = true; } catch (_) { /* fall through to extraction */ }
  if (wholeParsed) {
    if (isPlainObject(whole)) return whole;
    throw new Error('reply is valid JSON but not an object'); // never dig an object out of an array or a string
  }

  let from = 0;
  for (let tries = 0; tries < 20; tries++) {
    const start = text.indexOf('{', from);
    if (start === -1) break;
    const end = matchingBrace(text, start);
    // An opening brace that never closes means the reply was cut off. Do not salvage an object nested
    // inside it (for example one answer option): that would look like a valid but wrong reply.
    if (end === -1) break;
    try {
      const candidate = JSON.parse(text.slice(start, end + 1));
      if (isPlainObject(candidate)) return candidate;
    } catch (_) { /* prose such as "{x}" before the real object: continue after it */ }
    from = end + 1;
  }
  throw new Error('no complete JSON object found');
}

/** Trimmed text, or '' for missing, non-string, empty and null-like values. */
const cleanText = (v) => (isStr(v) ? v.trim() : '');

/** Fixed code: drop a wrapping code fence and surrounding blank lines, keep inner indentation. */
function cleanCode(v) {
  if (!isStr(v)) return '';
  return stripCodeFence(v).replace(/^\s*\n/, '').replace(/\s+$/, '');
}

/** A diagnosis that does not follow the required format. The message is safe to show a student. */
function invalid(reason) {
  const err = new GroqError(`The AI returned a diagnosis in the wrong format (${reason}). Nothing was shown. Try again.`, 502, 'invalid_diagnosis');
  err.reason = reason; // short and safe to repeat to the model in a format retry
  return err;
}

const MAX_PROBLEM_LINES = 3; // the system prompt says "at most 3"
const OPTION_COUNT = 3;      // the system prompt says "exactly 3"

/**
 * Validate the model output strictly and turn it into the internal diagnosis shape.
 * Nothing is repaired or guessed: a reply that breaks the format is an error, never a diagnosis with an
 * invented line number or a defaulted field.
 *
 *   status        exactly "diagnosed" or "needs_context" (surrounding spaces and letter case are ignored)
 *   category      in the taxonomy, and consistent with status (needs_context <=> needs_context)
 *   diagnosed     problemLines: 1 to 3 distinct integers inside the snippet
 *                 options: exactly 3 objects, non-empty text and feedback, boolean `correct`, exactly one true
 *                 reasoningGap, socraticQuestion, hint, fixedCode, explanation: non-empty text
 *   needs_context any fixed code, hint, question or options the model sent are dropped, not passed on
 */
function normalizeDiagnosis(raw, lineCount) {
  if (!isPlainObject(raw)) throw invalid('the reply is not a JSON object');
  const status = typeof raw.status === 'string' ? raw.status.trim().toLowerCase() : raw.status;
  if (status !== 'diagnosed' && status !== 'needs_context') throw invalid('status must be "diagnosed" or "needs_context"');
  const category = typeof raw.category === 'string' ? raw.category.trim().toLowerCase() : raw.category;
  if (!CATEGORIES.includes(category)) throw invalid('unknown category');
  if ((status === 'needs_context') !== (category === 'needs_context')) throw invalid('status and category disagree');

  if (status === 'needs_context') {
    return {
      status: 'needs_context',
      category: 'needs_context',
      problemLines: [],
      reasoningGap: cleanText(raw.reasoningGap),
      socraticQuestion: '',
      options: [],
      clarifyingQuestion: cleanText(raw.clarifyingQuestion) ||
        'Can you share the full function, the input you tried, and the result you expected?',
      hint: null,
      fixedCode: null,
      explanation: null,
    };
  }

  // problemLines: must name at least one real line. Nothing is dropped, deduplicated or defaulted.
  const lines = raw.problemLines;
  if (!Array.isArray(lines) || lines.length === 0) throw invalid('problemLines must list at least one line');
  if (lines.length > MAX_PROBLEM_LINES) throw invalid(`problemLines may list at most ${MAX_PROBLEM_LINES} lines`);
  if (!lines.every((n) => Number.isInteger(n) && n >= 1)) throw invalid('problemLines must be positive whole numbers');
  if (new Set(lines).size !== lines.length) throw invalid('problemLines has a repeated line');
  if (lines.some((n) => n > lineCount)) throw invalid('problemLines points outside your code');

  const opts = raw.options;
  if (!Array.isArray(opts) || opts.length !== OPTION_COUNT) throw invalid(`there must be exactly ${OPTION_COUNT} answer options`);
  if (!opts.every((o) => isPlainObject(o) && isStr(o.text))) throw invalid('every option needs text');
  if (!opts.every((o) => isStr(o.feedback))) throw invalid('every option needs feedback');
  if (!opts.every((o) => typeof o.correct === 'boolean')) throw invalid('every option needs a true or false "correct"');
  if (opts.filter((o) => o.correct).length !== 1) throw invalid('exactly one option must be correct');

  const reasoningGap = cleanText(raw.reasoningGap);
  const socraticQuestion = cleanText(raw.socraticQuestion);
  const hint = cleanText(raw.hint);
  const fixedCode = cleanCode(raw.fixedCode);
  const explanation = cleanText(raw.explanation);
  const missing = Object.entries({ reasoningGap, socraticQuestion, hint, fixedCode, explanation })
    .filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) throw invalid(`missing required fields: ${missing.join(', ')}`);

  const options = shuffleAndRelabel(opts.map((o) => ({
    text: o.text.trim(),
    correct: o.correct,
    feedback: o.feedback.trim(),
  })));

  return {
    status: 'diagnosed',
    category,
    problemLines: [...lines],
    reasoningGap,
    socraticQuestion,
    options,
    clarifyingQuestion: null,
    hint,
    fixedCode,
    explanation,
  };
}
function isConfigured() {
  return Boolean(process.env.GROQ_API_KEY);
}

/**
 * Chat request body. GPT-OSS models are reasoning models: reasoning tokens count against the completion
 * limit, so they get a larger limit, low reasoning effort, and no reasoning text in the response.
 */
function buildRequestBody(model, temperature, code, staticWarnings, problem, extraInstruction, formatNote) {
  const body = {
    model,
    temperature,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: buildUserPrompt(code, staticWarnings, problem) + (extraInstruction ? `\n\n${extraInstruction}.` : '') },
    ],
  };
  // Format retry: the same request plus one more user message saying what was wrong.
  if (formatNote) body.messages.push({ role: 'user', content: formatNote });
  if (/^openai\/gpt-oss/.test(model)) {
    body.max_completion_tokens = 4000;
    body.reasoning_effort = 'low';
    body.include_reasoning = false;
  } else {
    body.max_tokens = 1500;
  }
  return body;
}

/**
/** One model call, parsed and normalized. Throws GroqError. extraInstruction is appended to the user message. */
async function requestDiagnosis(code, staticWarnings, options, extraInstruction, formatNote) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new GroqError('GROQ_API_KEY is not set on the server. Presets still work.', 503, 'not_configured');

  const model = resolveModel();
  const temperature = typeof options.temperature === 'number' ? options.temperature : 0.1;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(GROQ_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(buildRequestBody(model, temperature, code, staticWarnings, options.problem || {}, extraInstruction, formatNote)),
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new GroqError(`Model "${model}" did not respond within ${TIMEOUT_MS / 1000}s. Try again, or use a preset.`, 504, 'timeout');
    }
    throw new GroqError('Could not reach api.groq.com. Check the server\'s internet connection.', 504, 'unreachable');
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) throw await httpError(res, model);

  let data;
  try {
    data = await res.json();
  } catch (_) {
    throw new GroqError(`Model "${model}" returned an unreadable response. Try again.`, 502, 'bad_output');
  }
  const choice = data && Array.isArray(data.choices) ? data.choices[0] : null;
  const content = choice && choice.message ? choice.message.content : null;
  // A reasoning model can spend its whole token budget thinking and stop before it writes the answer.
  const cutOff = Boolean(choice && choice.finish_reason === 'length');
  if (typeof content !== 'string' || !content.trim()) {
    throw new GroqError(cutOff
      ? `Model "${model}" ran out of output tokens before it wrote an answer. Try again.`
      : `Model "${model}" returned an empty answer. Try again.`, 502, 'bad_output');
  }
  let raw;
  try {
    raw = extractJsonObject(content);
  } catch (_) {
    throw new GroqError(cutOff
      ? `Model "${model}" ran out of output tokens and its JSON answer was cut off. Try again.`
      : `Model "${model}" returned an answer that is not a complete JSON object. Try again.`, 502, 'bad_output');
  }
  return normalizeDiagnosis(raw, String(code).split(/\r\n|\r|\n/).length);
}

// ---------------------------------------------------------------- leak guard

const RETRY_INSTRUCTION = 'Do not include corrected code in the question, options or hint';
const collapse = (s) => String(s).replace(/\s+/g, ' ').trim();
// Lines that are only braces, parentheses, separators, "else" or "return" carry no solution.
const IGNORABLE_LINE = /^(?:else|return|[{}()[\];,\s])+$/;

/**
 * True when the question, the hint or any option text repeats a line of fixedCode that is not already in the
 * student's own code. Whitespace is collapsed before comparing, and lines shorter than 8 characters or made
 * only of braces, else or return are ignored.
 */
function leaksFixedCode(diag, originalCode) {
  if (!diag || diag.status !== 'diagnosed' || typeof diag.fixedCode !== 'string' || !diag.fixedCode.trim()) return false;
  const own = new Set(String(originalCode).split(/\r\n|\r|\n/).map(collapse).filter(Boolean));
  const fixLines = [...new Set(diag.fixedCode.split(/\r\n|\r|\n/).map(collapse))]
    .filter((l) => l.length >= 8 && !IGNORABLE_LINE.test(l) && !own.has(l));
  if (!fixLines.length) return false;
  const texts = [diag.socraticQuestion, diag.hint, ...(Array.isArray(diag.options) ? diag.options.map((o) => o.text) : [])]
    .filter((x) => typeof x === 'string')
    .map(collapse);
  return fixLines.some((line) => texts.some((text) => text.includes(line)));
}

// ---------------------------------------------------------------- retries (format and leak guard)

const MAX_MODEL_CALLS = 3;            // for one request, counting the format retry and the leak-guard retry
const FORMAT_RETRY_MAX_MS = 15000;    // no format retry when the call that failed already took longer than this

const formatRetryNote = (reason) =>
  `Your previous reply broke the required format (${reason}). Reply again with ONE JSON object that follows every rule.`;

/**
 * One model call, plus at most one format retry for the whole request.
 * The retry happens only for the 'invalid_diagnosis' error (a reply that arrived but broke the format). Rate limits,
 * rejected keys or models, timeouts, network errors and unreadable replies are never retried here. It is also skipped
 * when the call budget is used up or when the failed call was already slow.
 */
async function callWithFormatRetry(code, staticWarnings, options, extraInstruction, budget) {
  const started = Date.now();
  budget.calls += 1;
  try {
    return await requestDiagnosis(code, staticWarnings, options, extraInstruction, null);
  } catch (err) {
    const tookMs = Date.now() - started;
    const retryable = err instanceof GroqError && err.code === 'invalid_diagnosis' && typeof err.reason === 'string';
    if (!retryable || budget.formatRetries >= 1 || budget.calls >= MAX_MODEL_CALLS || tookMs > FORMAT_RETRY_MAX_MS) throw err;
    budget.formatRetries += 1;
    budget.calls += 1;
    return requestDiagnosis(code, staticWarnings, options, extraInstruction, formatRetryNote(err.reason)); // may throw again
  }
}

/**
 * options.problem: optional { context, host } from problemInput.js (untrusted; the link itself is never fetched).
 * options.temperature: sampling temperature (default 0.1; the benchmark passes 0).
 *
 * Format retry: a reply that breaks the required format ('invalid_diagnosis') is asked for again once, with a note
 * saying what was wrong. A second bad reply is the error the student sees.
 * Leak guard: a diagnosed reply whose question, hint or options contain corrected code is asked for again once
 * with an extra instruction. If it still leaks, the hint is blanked and the diagnosis is kept. The guard never throws.
 * At most 3 model calls are made for one request in total.
 *
 * The result carries `leakGuard` ('ok' | 'retried' | 'hint_blanked') and `formatRetry` (true when a format retry was
 * used) for the server-side record only: the API routes must not copy either into a response.
 */
async function diagnoseWithGroq(code, staticWarnings, options = {}) {
  const budget = { calls: 0, formatRetries: 0 };
  const done = (diag, leakGuard) => ({ ...diag, leakGuard, formatRetry: budget.formatRetries > 0 });

  const first = await callWithFormatRetry(code, staticWarnings, options, null, budget);
  if (!leaksFixedCode(first, code)) return done(first, 'ok');

  let second = null;
  if (budget.calls < MAX_MODEL_CALLS) {
    try {
      second = await callWithFormatRetry(code, staticWarnings, options, RETRY_INSTRUCTION, budget);
    } catch (_) { /* a failed retry must not turn a usable diagnosis into an error */ }
  }
  if (second && !leaksFixedCode(second, code)) return done(second, 'retried');
  return done({ ...(second && second.status === 'diagnosed' ? second : first), hint: '' }, 'hint_blanked');
}

module.exports = { diagnoseWithGroq, leaksFixedCode, MAX_MODEL_CALLS, FORMAT_RETRY_MAX_MS, RETRY_INSTRUCTION, normalizeDiagnosis, extractJsonObject, isConfigured, resolveModel, GroqError, DEFAULT_MODEL };
