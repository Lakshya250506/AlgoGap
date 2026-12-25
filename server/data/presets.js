'use strict';

/**
 * Five curated bug presets, one per misconception category.
 * `cached` is the precomputed diagnosis served instantly (no Groq call).
 * Option objects carry `correct` and `feedback`; these are stripped before
 * anything is sent to the client by /api/diagnose.
 *
 * `replayTrace` (binary search preset only) is the precomputed Reasoning
 * Replay trace. It is deterministic and was hand-verified for
 * nums = [1, 3, 5, 7], target = 7.
 */

const presets = [
  {
    id: 'binary_search_stall',
    title: 'Search in a sorted array',
    code: `int search(vector<int>& nums, int target) {
    int left = 0, right = nums.size() - 1;
    while (left < right) {
        int mid = (left + right) / 2;
        if (nums[mid] < target) left = mid;
        else right = mid;
    }
    return nums[left] == target ? left : -1;
}`,
    cached: {
      status: 'diagnosed',
      category: 'algorithmic_invariant_error',
      problemLines: [5],
      reasoningGap:
        'When nums[mid] is too small, mid has just been ruled out, but left = mid keeps it in the range. ' +
        'With two elements left, mid equals left, so the assignment changes nothing and the loop repeats forever.',
      socraticQuestion:
        'Suppose left = 2 and right = 3. What is mid, and what does `left = mid` do to the search range?',
      options: [
        { id: 'A', text: 'mid is 3, so left becomes 3 and the range shrinks to one element.', correct: false,
          feedback: 'Integer division truncates: (2 + 3) / 2 is 2, not 3.' },
        { id: 'B', text: 'mid is 2, so left stays 2 and the range never shrinks.', correct: true,
          feedback: 'Right. The state (left=2, right=3) repeats, so the loop never ends.' },
        { id: 'C', text: 'mid is 2.5, so the program rounds to the nearest index.', correct: false,
          feedback: 'Both operands are int, so the result is an int. There is no 2.5 and no rounding to nearest.' },
      ],
      clarifyingQuestion: null,
      hint:
        'Check what mid equals when the range has exactly two elements. After each branch, ask whether [left, right] is strictly smaller than before.',
      fixedCode: `int search(vector<int>& nums, int target) {
    int left = 0, right = (int)nums.size() - 1;
    while (left <= right) {
        int mid = left + (right - left) / 2;
        if (nums[mid] == target) return mid;
        if (nums[mid] < target) left = mid + 1;
        else right = mid - 1;
    }
    return -1;
}`,
      explanation:
        'Invariant: if the target exists, it is inside [left, right]. Once nums[mid] has been compared, mid is excluded, so move to mid + 1 or mid - 1. ' +
        'Every iteration then shrinks the range by at least one element. The version also computes mid as left + (right - left) / 2, which cannot overflow.',
    },
    replayTrace: {
      input: { nums: [1, 3, 5, 7], target: 7 },
      maxSteps: 5,
      capNote: 'Trace capped at 5 steps. The state (left=2, right=3) repeats forever, so the loop never exits.',
      steps: [
        { step: 1, left: 0, right: 3, mid: 1, compare: 'nums[1] = 3 < 7', action: 'left = mid',
          nextLeft: 1, nextRight: 3, changed: true,
          note: 'left moved from 0 to 1. The range shrank by one element.' },
        { step: 2, left: 1, right: 3, mid: 2, compare: 'nums[2] = 5 < 7', action: 'left = mid',
          nextLeft: 2, nextRight: 3, changed: true,
          note: 'left moved from 1 to 2. Still making progress.' },
        { step: 3, left: 2, right: 3, mid: 2, compare: 'nums[2] = 5 < 7', action: 'left = mid',
          nextLeft: 2, nextRight: 3, changed: false,
          note: 'STALL: mid equals left, so left = mid assigns 2 to a variable that already holds 2.' },
        { step: 4, left: 2, right: 3, mid: 2, compare: 'nums[2] = 5 < 7', action: 'left = mid',
          nextLeft: 2, nextRight: 3, changed: false,
          note: 'STALL: identical state to step 3.' },
        { step: 5, left: 2, right: 3, mid: 2, compare: 'nums[2] = 5 < 7', action: 'left = mid',
          nextLeft: 2, nextRight: 3, changed: false,
          note: 'STALL: identical state again. This never changes.' },
      ],
    },
  },

  {
    id: 'sum_off_by_one',
    title: 'Summing a vector',
    code: `int sumArray(const vector<int>& arr) {
    int total = 0;
    for (int i = 0; i <= arr.size(); i++) {
        total += arr[i];
    }
    return total;
}`,
    cached: {
      status: 'diagnosed',
      category: 'index_boundary_error',
      problemLines: [3],
      reasoningGap:
        'The loop uses <=, so the last iteration has i == arr.size(). Valid indices run from 0 to size() - 1, so arr[i] reads one element past the end.',
      socraticQuestion: 'If arr has 4 elements, which values of i are valid, and what is the last value the loop uses?',
      options: [
        { id: 'A', text: 'Valid: 0 to 3. The loop also uses i = 4, which is out of range.', correct: true,
          feedback: 'Right. A vector of size n has valid indices 0..n-1.' },
        { id: 'B', text: 'Valid: 1 to 4. The loop is fine because it starts at 0 and stops at 4.', correct: false,
          feedback: 'C++ containers are 0-indexed, so index 4 does not exist in a 4-element vector.' },
        { id: 'C', text: 'Valid: 0 to 4. The vector grows automatically when you read arr[4].', correct: false,
          feedback: 'operator[] never grows a vector. Reading past the end is undefined behavior.' },
      ],
      clarifyingQuestion: null,
      hint: 'Compare the last value of i that the loop condition allows with the largest valid index.',
      fixedCode: `int sumArray(const vector<int>& arr) {
    int total = 0;
    for (size_t i = 0; i < arr.size(); i++) {
        total += arr[i];
    }
    return total;
}`,
      explanation:
        'Use i < arr.size() for a 0-indexed container. The condition i <= arr.size() allows one extra iteration that reads arr[size()], which is undefined behavior.',
    },
  },

  {
    id: 'factorial_overflow',
    title: 'Computing factorials',
    code: `// Expected: factorial(20) == 2432902008176640000
int factorial(int n) {
    int result = 1;
    for (int i = 2; i <= n; i++) {
        result *= i;
    }
    return result;
}`,
    cached: {
      status: 'diagnosed',
      category: 'integer_overflow',
      problemLines: [3, 5],
      reasoningGap:
        'result is a 32-bit int, which tops out near 2.1 billion. 13! already exceeds that, and signed overflow is undefined behavior in C++.',
      socraticQuestion: 'The loop logic is correct for small n. What limits the largest n for which this function returns the right value?',
      options: [
        { id: 'A', text: 'The loop starts at 2 instead of 1.', correct: false,
          feedback: 'Multiplying by 1 changes nothing, so starting at 2 is fine.' },
        { id: 'B', text: 'The result no longer fits in an int, so the multiplication overflows.', correct: true,
          feedback: 'Right. An int cannot hold values above 2,147,483,647 (on typical platforms).' },
        { id: 'C', text: 'The loop uses <=, which runs one iteration too many.', correct: false,
          feedback: 'Factorial of n multiplies up to and including n, so <= is correct here.' },
      ],
      clarifyingQuestion: null,
      hint: 'Estimate how large 13! is and compare it with the maximum value an int can hold.',
      fixedCode: `unsigned long long factorial(int n) {
    unsigned long long result = 1;
    for (int i = 2; i <= n; i++) {
        result *= i;
    }
    return result;
}
// 20! fits in 64 bits. 21! does not, so guard n <= 20 if larger inputs are possible.`,
      explanation:
        'Widen the accumulator to a 64-bit type. Even then, 21! overflows 64 bits, so the valid input range must be stated or checked.',
    },
  },

  {
    id: 'fib_base_case',
    title: 'Recursive Fibonacci',
    code: `int fib(int n) {
    if (n == 0) return 0;
    return fib(n - 1) + fib(n - 2);
}`,
    cached: {
      status: 'diagnosed',
      category: 'base_case_error',
      problemLines: [2],
      reasoningGap:
        'fib(n - 2) can skip over 0. For n = 1 the call fib(-1) is made, which never equals 0, so the recursion keeps going until the stack overflows.',
      socraticQuestion: 'Trace fib(1). Which recursive calls does it make, and does either one hit the base case?',
      options: [
        { id: 'A', text: 'It calls fib(0) and fib(-1). fib(-1) never reaches the base case.', correct: true,
          feedback: 'Right. The recursion steps by 2 and by 1, so a single base case at n == 0 is not enough.' },
        { id: 'B', text: 'It calls only fib(0), which returns 0 correctly.', correct: false,
          feedback: 'The return statement makes two calls: fib(n - 1) and fib(n - 2).' },
        { id: 'C', text: 'It returns immediately because n is positive.', correct: false,
          feedback: 'Only n == 0 returns early. For n = 1 the function reaches the recursive return.' },
      ],
      clarifyingQuestion: null,
      hint: 'List every argument the recursion can reach from a small n, and check that each one ends in a base case.',
      fixedCode: `int fib(int n) {
    if (n <= 1) return n;
    return fib(n - 1) + fib(n - 2);
}`,
      explanation:
        'Each recursive step reduces n by 1 or 2, so both n == 0 and n == 1 need to be handled. Using n <= 1 also stops negative input from recursing forever.',
    },
  },

  {
    id: 'erase_in_loop',
    title: 'Removing even numbers',
    code: `void removeEvens(vector<int>& v) {
    for (auto it = v.begin(); it != v.end(); ++it) {
        if (*it % 2 == 0) {
            v.erase(it);
        }
    }
}`,
    cached: {
      status: 'diagnosed',
      category: 'mutation_during_iteration',
      problemLines: [4],
      reasoningGap:
        'v.erase(it) invalidates it. The loop then runs ++it and compares it with v.end() using an invalid iterator, which is undefined behavior. It also skips the element that shifted into the erased slot.',
      socraticQuestion: 'After v.erase(it), what does `it` refer to, and is it safe to use ++it on it?',
      options: [
        { id: 'A', text: 'It still points to the next element, so ++it is safe.', correct: false,
          feedback: 'The standard says iterators at or after the erased position are invalidated for vector.' },
        { id: 'B', text: 'It is invalidated. Only the iterator returned by erase is safe to use.', correct: true,
          feedback: 'Right. erase returns an iterator to the element after the erased one.' },
        { id: 'C', text: 'It points to the erased element, so the loop revisits it.', correct: false,
          feedback: 'The erased element is destroyed. Using the iterator is undefined behavior, not a revisit.' },
      ],
      clarifyingQuestion: null,
      hint: 'Look at what erase returns, and decide when ++it should and should not run.',
      fixedCode: `void removeEvens(vector<int>& v) {
    for (auto it = v.begin(); it != v.end(); ) {
        if (*it % 2 == 0) {
            it = v.erase(it);
        } else {
            ++it;
        }
    }
}
// Alternative: v.erase(remove_if(v.begin(), v.end(), [](int x){ return x % 2 == 0; }), v.end());`,
      explanation:
        'Assign the iterator returned by erase back to it, and advance only when nothing was erased. The erase-remove idiom does the same job in linear time.',
    },
  },
];

function normalizeCode(code) {
  return String(code)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n')
    .trim();
}

function findPresetByCode(code) {
  if (typeof code !== 'string') return null;
  const n = normalizeCode(code);
  return presets.find((p) => normalizeCode(p.code) === n) || null;
}

/** Client-safe preset list: no diagnosis, hint or fix. */
function publicPresets() {
  return presets.map((p) => ({
    id: p.id,
    title: p.title,
    code: p.code,
    replayTrace: p.replayTrace || null,
  }));
}

module.exports = { presets, findPresetByCode, publicPresets, normalizeCode };
