'use strict';

/**
 * Blind evaluation split. Not part of the 30-snippet dataset in cases.js: it is loaded only by
 * `node eval/benchmark.js --split blind` (and reported by --dry), and never by the default run.
 *
 * Rules for this file:
 *   - Write and label every snippet BEFORE any model run, and before looking at model output.
 *   - Do not use these snippets while writing or changing prompts or static rules.
 *   - Freeze the prompt and the static rules at a git tag first, then run this split.
 *
 * Same shape as cases.js: { id, split: 'blind', category, expectedLines, code, note }.
 *   - id starts with "blind-" and is unique (also against cases.js).
 *   - category is one of the six taxonomy ids; expectedLines are 1-based, positive, unique and inside the
 *     snippet; use [] for needs_context.
 *   - Labeling policy: see the "fix locus" policy at the top of cases.js.
 * The file may hold 0 to 30 cases. Entries with code: null are placeholders and are reported as pending.
 *
 * To fill one in, replace its todo(...) call with a full object, for example:
 *   {
 *     id: 'blind-idx-1', split: 'blind', category: 'index_boundary_error', expectedLines: [3],
 *     note: 'why this is the defect', code: `...`,
 *   },
 */

const todo = (id, category) => ({ id, split: 'blind', category, expectedLines: [], code: null, todo: true });

const blind = [
  todo('blind-idx-1', 'index_boundary_error'),      // TODO: paste your own snippet
  todo('blind-idx-2', 'index_boundary_error'),      // TODO: paste your own snippet
  todo('blind-ovf-1', 'integer_overflow'),          // TODO: paste your own snippet
  todo('blind-ovf-2', 'integer_overflow'),          // TODO: paste your own snippet
  todo('blind-base-1', 'base_case_error'),          // TODO: paste your own snippet
  todo('blind-base-2', 'base_case_error'),          // TODO: paste your own snippet
  todo('blind-mut-1', 'mutation_during_iteration'), // TODO: paste your own snippet
  todo('blind-mut-2', 'mutation_during_iteration'), // TODO: paste your own snippet
  todo('blind-inv-1', 'algorithmic_invariant_error'), // TODO: paste your own snippet
  todo('blind-inv-2', 'algorithmic_invariant_error'), // TODO: paste your own snippet
  todo('blind-nc-1', 'needs_context'),              // TODO: paste a valid, ambiguous, incomplete or out-of-scope snippet
  todo('blind-nc-2', 'needs_context'),              // TODO: paste a valid, ambiguous, incomplete or out-of-scope snippet
];

module.exports = { cases: blind };
