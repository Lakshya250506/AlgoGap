'use strict';

/**
 * Optional problem details sent with a diagnosis request.
 *
 *   problemContext  short text: the problem's rules or constraints, pasted by the student
 *   problemUrl      a link to the problem. It is NEVER fetched, opened or scraped. Only the scheme and the
 *                   host are validated, and only the host name reaches the model prompt.
 *
 * Both are untrusted. Neither is stored in the session or returned to the client.
 */

const MAX_CONTEXT_CHARS = 1000;
const MAX_CONTEXT_LINES = 15;
const MAX_URL_CHARS = 300;

/** Returns { context, host } (each may be null) or { error } with a message safe to show the student. */
function parseProblemInput(body) {
  const b = body || {};
  let context = null;
  let host = null;

  if (b.problemContext !== undefined && b.problemContext !== null) {
    if (typeof b.problemContext !== 'string') return { error: 'Problem prompt must be text.' };
    // Drop control characters other than tab and newline, then trim.
    const text = b.problemContext.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
    if (text.length > MAX_CONTEXT_CHARS) return { error: `Problem prompt is too long (max ${MAX_CONTEXT_CHARS} characters).` };
    if (text.split(/\r\n|\r|\n/).length > MAX_CONTEXT_LINES) return { error: `Problem prompt has too many lines (max ${MAX_CONTEXT_LINES}).` };
    context = text || null;
  }

  if (b.problemUrl !== undefined && b.problemUrl !== null) {
    if (typeof b.problemUrl !== 'string') return { error: 'Problem link must be text.' };
    const raw = b.problemUrl.trim();
    if (raw) {
      if (raw.length > MAX_URL_CHARS) return { error: `Problem link is too long (max ${MAX_URL_CHARS} characters).` };
      let url;
      try { url = new URL(raw); } catch (_) { return { error: 'Problem link must be a full address such as https://example.com/problem.' }; }
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return { error: 'Problem link must start with http:// or https://.' };
      if (url.username || url.password) return { error: 'Problem link must not contain a user name or password.' };
      const hostname = url.hostname.toLowerCase();
      const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':') || hostname.startsWith('[');
      if (!hostname || !hostname.includes('.') || isIp || hostname.length > 253 || !/^[a-z0-9.-]+$/.test(hostname)) {
        return { error: 'Problem link must use a normal website name (no IP address or local address).' };
      }
      host = hostname;
    }
  }

  return { context, host };
}

module.exports = { parseProblemInput, MAX_CONTEXT_CHARS, MAX_CONTEXT_LINES, MAX_URL_CHARS };
