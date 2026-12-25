'use strict';

/**
 * Deterministic heuristic pre-check. It never compiles or runs code.
 * Every result is a *potential* pattern, never proof of a bug.
 */

const PREFIX = 'Potential code pattern detected: ';

/** Replace comments and string/char literals with spaces. Length and newlines are preserved. */
function stripCommentsAndStrings(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  const keepNl = (c) => (c === '\n' || c === '\r' ? c : ' ');
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') { out += src[i] === '\r' ? '\r' : ' '; i++; }
    } else if (c === '/' && d === '*') {
      out += '  '; i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { out += keepNl(src[i]); i++; }
      if (i < n) { out += '  '; i += 2; }
    } else if (c === '"' || c === "'") {
      if (c === "'" && i > 0 && /[0-9a-fA-F]/.test(src[i - 1]) && /[0-9a-fA-F]/.test(d || '')) {
        out += c; i++; // digit separator such as 1'000'000
        continue;
      }
      out += c; i++;
      while (i < n && src[i] !== c && src[i] !== '\n') {
        if (src[i] === '\\' && i + 1 < n && src[i + 1] !== '\n') { out += '  '; i += 2; continue; }
        out += ' '; i++;
      }
      if (src[i] === c) { out += c; i++; }
    } else {
      out += c; i++;
    }
  }
  return out;
}

function lineOf(text, idx) {
  let line = 1;
  for (let k = 0; k < idx && k < text.length; k++) if (text[k] === '\n') line++;
  return line;
}

/** Index of the bracket matching the opener at openIdx, or -1. */
function findMatching(text, openIdx) {
  const open = text[openIdx];
  const close = { '(': ')', '{': '}', '[': ']' }[open];
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === open) depth++;
    else if (text[i] === close && --depth === 0) return i;
  }
  return -1;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Body text and start index of the statement after a loop/function header ending at `closeIdx`. */
function bodyAfter(text, closeIdx) {
  let i = closeIdx + 1;
  while (i < text.length && /\s/.test(text[i])) i++;
  if (text[i] === '{') {
    const end = findMatching(text, i);
    return end === -1 ? null : { start: i + 1, text: text.slice(i + 1, end) };
  }
  const end = text.indexOf(';', i);
  return end === -1 ? null : { start: i, text: text.slice(i, end + 1) };
}

function forLoops(text) {
  const loops = [];
  const re = /\bfor\s*\(/g;
  let m;
  while ((m = re.exec(text))) {
    const open = m.index + m[0].length - 1;
    const close = findMatching(text, open);
    if (close === -1) continue;
    loops.push({
      index: m.index,
      header: text.slice(open + 1, close),
      body: bodyAfter(text, close),
    });
  }
  return loops;
}

// ---- Individual checks -------------------------------------------------

function checkLoopBounds(text, add) {
  // Variables initialised straight from a container size: "int rows = g.size(), cols = g[0].size();".
  // "- 1" or other arithmetic after size() is deliberately not matched.
  const sizeVars = new Set();
  const decl = /(?:\b(?:int|long|size_t|unsigned|auto)\s+|,\s*)(\w+)\s*=\s*[\w.\[\]>-]*\.\s*(?:size|length)\s*\(\s*\)\s*(?=[,;)])/g;
  let d;
  while ((d = decl.exec(text))) sizeVars.add(d[1]);

  for (const loop of forLoops(text)) {
    const parts = loop.header.split(';');
    if (parts.length < 3) continue;
    const cond = parts[1];
    if (/<=\s*[\w.\->\[\]]*\.\s*(?:size|length)\s*\(\s*\)/.test(cond) || /<=\s*(?:strlen|sizeof)\s*\(/.test(cond)) {
      add('loop-bound-le-size', 'index_boundary_error', lineOf(text, loop.index),
        'loop condition uses <= with a container size or length (valid indices end at size() - 1).');
    } else {
      const le = /<=\s*(\w+)\s*(?:$|&&|\|\|)/.exec(cond);
      if (le && sizeVars.has(le[1])) {
        add('loop-bound-le-size-var', 'index_boundary_error', lineOf(text, loop.index),
          `loop condition uses <= with "${le[1]}", which was set from a container size (valid indices end at size() - 1).`);
      }
    }

    // v[i + 1] inside "for (...; i < v.size(); ...)": on the last iteration i + 1 == v.size().
    // Not reported when the body compares i + 1 with something or the loop stops at size() - 1.
    const lt = /^\s*(\w+)\s*<\s*([\w.\[\]>-]+?)\s*\.\s*size\s*\(\s*\)\s*$/.exec(cond);
    if (lt && loop.body) {
      const i = lt[1];
      const X = lt[2];
      const guard = new RegExp('\\b' + i + '\\s*\\+\\s*1\\s*(?:<|<=|!=|==)');
      const access = new RegExp(escapeRe(X) + '\\s*\\[\\s*' + i + '\\s*\\+\\s*1\\s*\\]');
      const hit = access.exec(loop.body.text);
      if (hit && !guard.test(loop.body.text)) {
        add('neighbor-index-past-end', 'index_boundary_error', lineOf(text, loop.body.start + hit.index),
          `"${X}[${i} + 1]" is read in a loop that runs while ${i} < ${X}.size(), so the last iteration reads one past the end.`);
      }
    }
  }
}

function checkOverflow(text, add) {
  const mid = /\(\s*(?:l|lo|low|left|start|begin)\w*\s*\+\s*(?:r|hi|high|right|end)\w*\s*\)\s*\/\s*2\b/gi;
  let m;
  while ((m = mid.exec(text))) {
    add('midpoint-sum', 'integer_overflow', lineOf(text, m.index),
      'midpoint computed as (low + high) / 2, where the sum can exceed the int range.');
  }
  const decl = /\bint\s+(\w+)\s*=\s*1\s*;/g;
  while ((m = decl.exec(text))) {
    const mul = new RegExp('\\b' + escapeRe(m[1]) + '\\s*\\*=', 'g');
    mul.lastIndex = decl.lastIndex;
    const hit = mul.exec(text);
    if (hit) {
      add('int-accumulating-product', 'integer_overflow', lineOf(text, hit.index),
        `int variable "${m[1]}" is repeatedly multiplied, and products grow past the int range quickly.`);
    }
  }
  // (a * b) % 1000000007 with both operands declared int: operands below the modulus can approach 1e9,
  // and the product is computed in int before the modulo.
  const mulmod = /\(\s*([A-Za-z_]\w*)\s*\*\s*([A-Za-z_]\w*)\s*\)\s*%\s*(?:1000000007|1000000009|998244353)\b/g;
  const isInt = (id) => new RegExp('\\bint\\s+(?:\\w+\\s*,\\s*)*' + escapeRe(id) + '\\b').test(text);
  while ((m = mulmod.exec(text))) {
    if (isInt(m[1]) && isInt(m[2])) {
      add('int-product-before-modulo', 'integer_overflow', lineOf(text, m.index),
        `"(${m[1]} * ${m[2]}) % modulus" multiplies two int values before the modulo, and the product can reach about 10^18.`);
    }
  }
}

/**
 * vector<string> counts(26, 0) that is then incremented. A std::string element cannot be counted with ++
 * (and filling strings with 0 means constructing them from a null pointer), so a counting array needs an
 * integer element type. The C++ type system has no category of its own in the taxonomy; this is reported under
 * index_boundary_error, the nearest one (counting arrays are indexed by a derived position), as a heuristic.
 */
function checkCounterArrayType(text, add) {
  const decl = /\bvector\s*<\s*(?:std\s*::\s*)?string\s*>\s+(\w+)\s*\(\s*[^,()]+,\s*0\s*\)/g;
  let m;
  while ((m = decl.exec(text))) {
    const name = escapeRe(m[1]);
    const inc = new RegExp('\\+\\+\\s*' + name + '\\s*\\[|\\b' + name + '\\s*\\[[^\\]]*\\]\\s*(?:\\+\\+|\\+=\\s*\\d)').exec(text.slice(decl.lastIndex));
    const at = inc ? decl.lastIndex + inc.index : m.index;
    add('string-vector-used-as-counter', 'index_boundary_error', lineOf(text, at),
      inc
        ? `"${m[1]}" is a vector<string> filled with 0 and then incremented; a string cannot be counted with ++, so a counting array needs an integer element type.`
        : `"${m[1]}" is a vector<string> filled with 0, which builds strings from a null pointer; a counting array needs an integer element type.`);
  }
}
// A recursive call that comes before the first conditional can never be skipped.
const COND_TOKEN = /\bif\b|\bfor\b|\bwhile\b|\bswitch\b|\bdo\b|\?|&&|\|\|/;

function checkRecursion(text, add) {
  const fn = /\b(?:int|long long|long|void|bool|double|float|auto|string|unsigned|size_t)\s*[&*]?\s+(\w+)\s*\(([^)]*)\)\s*(?:const\s*)?\{/g;
  let m;
  while ((m = fn.exec(text))) {
    const name = m[1];
    if (['if', 'for', 'while', 'switch'].includes(name)) continue;
    const open = m.index + m[0].length - 1;
    const close = findMatching(text, open);
    if (close === -1) continue;
    const body = text.slice(open + 1, close);
    const selfCall = new RegExp('\\b' + escapeRe(name) + '\\s*\\(');
    const firstCall = selfCall.exec(body);
    if (!firstCall) continue;
    const line = lineOf(text, m.index);
    // A loop (for example over a node's children) also ends the recursion when it has nothing to iterate over.
    if (!COND_TOKEN.test(body)) {
      add('recursion-no-guard', 'base_case_error', line,
        `function "${name}" calls itself but has no visible conditional guard.`);
      continue;
    }

    const firstCond = body.search(COND_TOKEN);
    if (firstCond !== -1 && firstCall.index < firstCond) {
      add('recursion-before-guard', 'base_case_error', lineOf(text, open + 1 + firstCall.index),
        `function "${name}" makes a recursive call before any conditional, so every call recurses and a later base case is never reached.`);
    }

    const step2 = new RegExp('\\b' + escapeRe(name) + '\\s*\\(\\s*\\w+\\s*-\\s*2\\s*\\)').exec(body);
    if (step2 && !/(==|<=|<|>|>=|!=)\s*[12]\b|\b[12]\s*(==|<=|<|>|>=)/.test(body)) {
      // Reported on the recursive call, which is the transition that can jump over the base case.
      add('recursion-step-2-single-base', 'base_case_error', lineOf(text, open + 1 + step2.index),
        `function "${name}" recurses with n - 2 but no base case mentions 1 or 2, so some inputs may skip the base case.`);
    }

    // Two pointers moving toward each other by 1 each step (l + 1, r - 1) close the gap by 2, so a base case
    // of "l == r" is skipped whenever the gap is odd. A relational base case (l >= r) avoids this.
    const eq = /\bif\s*\(\s*([A-Za-z_]\w*)\s*==\s*([A-Za-z_]\w*)\s*\)/.exec(body);
    if (eq && eq[1] !== eq[2]) {
      const a = escapeRe(eq[1]);
      const b = escapeRe(eq[2]);
      const n = escapeRe(name);
      const converges = new RegExp(n + '\\s*\\([^;]*\\b' + a + '\\s*\\+\\s*1\\b[^;]*\\b' + b + '\\s*-\\s*1\\b').test(body) ||
        new RegExp(n + '\\s*\\([^;]*\\b' + b + '\\s*-\\s*1\\b[^;]*\\b' + a + '\\s*\\+\\s*1\\b').test(body);
      const relational = new RegExp('\\b' + a + '\\s*(?:<=|>=|<|>)\\s*' + b + '\\b|\\b' + b + '\\s*(?:<=|>=|<|>)\\s*' + a + '\\b').test(body);
      if (converges && !relational) {
        add('recursion-equality-base-converging', 'base_case_error', lineOf(text, open + 1 + eq.index),
          `base case "${eq[1]} == ${eq[2]}" while the recursion moves both by 1 toward each other (${eq[1]} + 1, ${eq[2]} - 1), so an odd gap skips it.`);
      }
    }
  }
}

const MUTATORS = 'erase|insert|push_back|emplace_back|emplace|pop_back|clear|push_front|pop_front|resize';

function checkMutation(text, add) {
  for (const loop of forLoops(text)) {
    if (!loop.body) continue;

    // for (i = 0; i < v.size(); ++i) { ... v.erase(v.begin() + i) ... } without adjusting i:
    // the element that shifts into slot i is skipped.
    const parts = loop.header.split(';');
    if (parts.length >= 3) {
      const lt = /^\s*(\w+)\s*<\s*([\w.\[\]>-]+?)\s*\.\s*size\s*\(\s*\)\s*$/.exec(parts[1]);
      if (lt) {
        const i = lt[1];
        const X = escapeRe(lt[2]);
        const erase = new RegExp('\\b' + X + '\\s*\\.\\s*erase\\s*\\(\\s*' + X + '\\s*\\.\\s*begin\\s*\\(\\s*\\)\\s*\\+\\s*' + i + '\\s*\\)').exec(loop.body.text);
        const adjusts = new RegExp('--\\s*' + i + '\\b|\\b' + i + '\\s*--|\\b' + i + '\\s*-=\\s*1\\b|\\b' + i + '\\s*=\\s*' + i + '\\s*-\\s*1\\b|\\bbreak\\b|\\breturn\\b');
        if (erase && !adjusts.test(loop.body.text)) {
          add('index-erase-skips-next', 'mutation_during_iteration', lineOf(text, loop.body.start + erase.index),
            `"${lt[2]}.erase(...)" at index ${i} shifts the next element into slot ${i}, and the loop then advances ${i}, skipping it.`);
        }
      }
    }

    let container = null;
    if (!loop.header.includes(';') && loop.header.includes(':')) {
      const c = loop.header.slice(loop.header.lastIndexOf(':') + 1).trim();
      if (/^[A-Za-z_][\w.\->]*$/.test(c)) container = c;
    } else {
      const b = /([A-Za-z_][\w.\->]*)\s*\.\s*c?begin\s*\(/.exec(loop.header);
      if (b) container = b[1];
    }
    if (!container) continue;
    const re = new RegExp('(^|[^\\w.])' + escapeRe(container) + '\\s*\\.\\s*(' + MUTATORS + ')\\s*\\(', 'g');
    let m;
    while ((m = re.exec(loop.body.text))) {
      const before = loop.body.text.slice(0, m.index + m[1].length).trimEnd();
      if (before.endsWith('=') && m[2] === 'erase') continue; // it = c.erase(it) idiom
      add('mutate-while-iterating', 'mutation_during_iteration',
        lineOf(text, loop.body.start + m.index + m[1].length),
        `"${container}.${m[2]}(...)" is called inside a loop that iterates over "${container}".`);
    }
  }
}

const LEFT_BOUNDS = 'l|lo|low|left|lft|start|begin';
const RIGHT_BOUNDS = 'r|hi|high|right|rgt|end';

/**
 * A bound assigned mid (not mid +/- 1) stalls when mid equals that bound. With a lower (floor) midpoint
 * mid == l whenever r == l + 1, so "l = mid" is the risky assignment and "r = mid" is fine. With an upper
 * midpoint ((l + r + 1) / 2) it is the other way round. Loops whose condition already contains +/- 1
 * (for example "while (r - l > 1)") are skipped, and so are loops where mid's definition is not visible.
 */
function checkStall(text, add) {
  const re = /\b(?:while|for)\s*\(/g;
  let m;
  while ((m = re.exec(text))) {
    const open = m.index + m[0].length - 1;
    const close = findMatching(text, open);
    if (close === -1) continue;
    // Condition shapes such as l + 1 < r, r - 1 > l, r - l > 1 or r - l >= 2 keep mid strictly between the bounds.
    if (/[-+]\s*1\b|\b\w+\s*-\s*\w+\s*(?:>\s*1|>=\s*2)\b/.test(text.slice(open + 1, close))) continue;
    const body = bodyAfter(text, close);
    if (!body) continue;
    const def = /\b(?:mid|m)\s*=(?!=)\s*([^;]+);/.exec(body.text);
    if (!def) continue;
    const upper = /\+\s*1\s*\)\s*\/\s*2/.test(def[1]);
    const assign = new RegExp('\\b(?:' + (upper ? RIGHT_BOUNDS : LEFT_BOUNDS) + ')\\s*=\\s*(?:mid|m)\\s*;', 'g');
    let a;
    while ((a = assign.exec(body.text))) {
      add('assign-mid-no-step', 'algorithmic_invariant_error', lineOf(text, body.start + a.index),
        upper
          ? 'the right bound is assigned an upper midpoint directly. When mid equals that bound, the range may not shrink.'
          : 'the left bound is assigned a lower midpoint directly. When mid equals that bound, the range may not shrink.');
    }
  }
}
// ---- Public API --------------------------------------------------------

function runStaticChecks(code) {
  const text = stripCommentsAndStrings(String(code));
  const found = new Map();
  const add = (ruleId, category, line, detail) => {
    const key = ruleId + ':' + line;
    if (!found.has(key)) found.set(key, { ruleId, category, line, message: PREFIX + detail });
  };
  checkLoopBounds(text, add);
  checkOverflow(text, add);
  checkRecursion(text, add);
  checkMutation(text, add);
  checkStall(text, add);
  checkCounterArrayType(text, add);
  return [...found.values()].sort((a, b) => a.line - b.line || a.ruleId.localeCompare(b.ruleId));
}

module.exports = { runStaticChecks, stripCommentsAndStrings };
