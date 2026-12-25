'use strict';

// Fixed misconception taxonomy. Keep in sync with public/app.js LABELS.
const CATEGORIES = [
  'index_boundary_error',
  'integer_overflow',
  'base_case_error',
  'mutation_during_iteration',
  'algorithmic_invariant_error',
  'needs_context',
];

const CATEGORY_DESCRIPTIONS = {
  index_boundary_error: 'Index/bound/off-by-one mistake (e.g. i <= arr.size(), wrong loop bounds).',
  integer_overflow: 'Integer overflow (e.g. (l + r) / 2, or an int sum/product that exceeds its range).',
  base_case_error: 'Missing, unreachable, or flawed recursion base case.',
  mutation_during_iteration: 'Modifying a container (vector, map, set, ...) while iterating over it.',
  algorithmic_invariant_error: 'Broken loop/pointer/search invariant or stalled progress (e.g. l = mid / r = mid getting stuck).',
  needs_context: 'Code is valid, incomplete, ambiguous, or outside C++ DSA.',
};

module.exports = { CATEGORIES, CATEGORY_DESCRIPTIONS };
