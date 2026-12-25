'use strict';

/** 10 multiple-choice micro-drills, 2 per category. Answers stay on the server. */
const drills = [
  // index_boundary_error
  {
    id: 'idx-1',
    category: 'index_boundary_error',
    prompt: 'v has 4 elements. What happens on the last iteration?',
    code: 'for (int i = 0; i <= v.size(); i++)\n    cout << v[i];',
    options: [
      { id: 'A', text: 'It prints v[3] and stops.' },
      { id: 'B', text: 'It prints 0 because the vector grows.' },
      { id: 'C', text: 'It reads v[4], one past the last valid index.' },
    ],
    correctOptionId: 'C',
    explanation: 'Valid indices are 0..3. With <=, i reaches 4 and v[4] is out of range (undefined behavior).',
  },
  {
    id: 'idx-2',
    category: 'index_boundary_error',
    prompt: 'Which statement writes outside the array?',
    code: 'int a[5];\nfor (int i = 1; i <= 5; i++)\n    a[i] = i;',
    options: [
      { id: 'A', text: 'a[5] = 5' },
      { id: 'B', text: 'a[1] = 1' },
      { id: 'C', text: 'a[0] is never written, which is the only problem.' },
    ],
    correctOptionId: 'A',
    explanation: 'An array of 5 has indices 0..4. a[5] is out of bounds. (a[0] is also left unset, which is a second mistake.)',
  },

  // integer_overflow
  {
    id: 'ovf-1',
    category: 'integer_overflow',
    prompt: 'l = 1500000000 and r = 2000000000 (both int). What goes wrong?',
    code: 'int mid = (l + r) / 2;',
    options: [
      { id: 'A', text: 'The division by 2 truncates, so mid is off by one.' },
      { id: 'B', text: 'l + r exceeds INT_MAX before the division happens.' },
      { id: 'C', text: 'Nothing. The result is stored in an int, which is large enough.' },
    ],
    correctOptionId: 'B',
    explanation: 'The sum 3.5 billion overflows a 32-bit int first. Use l + (r - l) / 2.',
  },
  {
    id: 'ovf-2',
    category: 'integer_overflow',
    prompt: 'On a platform with 32-bit int, which line stores 100000 * 100000 (10,000,000,000) correctly?',
    code: null,
    options: [
      { id: 'A', text: 'long long p = 100000 * 100000;' },
      { id: 'B', text: 'unsigned p = 100000 * 100000;' },
      { id: 'C', text: 'long long p = 100000LL * 100000;' },
    ],
    correctOptionId: 'C',
    explanation:
      'Both literals are int, so 100000 * 100000 is evaluated as a 32-bit int multiplication first. ' +
      '10,000,000,000 exceeds INT_MAX (2,147,483,647), so it overflows (undefined behavior for signed int) before the result is assigned. ' +
      'Widening the destination to long long or switching to unsigned does not help, because the multiplication has already happened. ' +
      'Make one operand long long before multiplying: 100000LL * 100000 or 1LL * 100000 * 100000.',
  },

  // base_case_error
  {
    id: 'base-1',
    category: 'base_case_error',
    prompt: 'What happens for sum(-1)?',
    code: 'int sum(int n) {\n    if (n == 0) return 0;\n    return n + sum(n - 1);\n}',
    options: [
      { id: 'A', text: 'n moves away from 0 forever, so the recursion overflows the stack.' },
      { id: 'B', text: 'It returns -1.' },
      { id: 'C', text: 'It returns 0 immediately.' },
    ],
    correctOptionId: 'A',
    explanation: 'n goes -1, -2, -3 and never equals 0. Guard with n <= 0 or validate the input.',
  },
  {
    id: 'base-2',
    category: 'base_case_error',
    prompt: 'What is missing from this function?',
    code: 'int power(int b, int e) {\n    return b * power(b, e - 1);\n}',
    options: [
      { id: 'A', text: 'A loop around the recursive call.' },
      { id: 'B', text: 'A stopping condition such as if (e == 0) return 1;' },
      { id: 'C', text: 'A second recursive call.' },
    ],
    correctOptionId: 'B',
    explanation: 'Every recursive call needs a path that returns without recursing. Without one, the calls never stop.',
  },

  // mutation_during_iteration
  {
    id: 'mut-1',
    category: 'mutation_during_iteration',
    prompt: 'Why is this loop unsafe?',
    code: 'for (int x : v)\n    if (x == 3) v.push_back(0);',
    options: [
      { id: 'A', text: 'x is a copy, so push_back is ignored.' },
      { id: 'B', text: 'Range-for cannot be used on a vector.' },
      { id: 'C', text: 'push_back can reallocate, invalidating the iterators the range-for uses.' },
    ],
    correctOptionId: 'C',
    explanation: 'A range-for holds begin/end iterators. Growing the vector can invalidate them, which is undefined behavior.',
  },
  {
    id: 'mut-2',
    category: 'mutation_during_iteration',
    prompt: 'What is the safe way to erase from a map inside this loop?',
    code: 'for (auto it = m.begin(); it != m.end(); ++it)\n    if (it->second == 0) m.erase(it);',
    options: [
      { id: 'A', text: 'Use it = m.erase(it) and only ++it when nothing was erased.' },
      { id: 'B', text: 'Call m.erase(it) and then ++it as written.' },
      { id: 'C', text: 'Call m.clear() after the loop.' },
    ],
    correctOptionId: 'A',
    explanation: 'erase invalidates the erased iterator and returns the next valid one. Use the returned value.',
  },

  // algorithmic_invariant_error
  {
    id: 'inv-1',
    category: 'algorithmic_invariant_error',
    prompt: 'l = 2, r = 3, and the code does l = mid. What happens?',
    code: 'while (l < r) {\n    int mid = (l + r) / 2;\n    if (a[mid] < x) l = mid;\n    else r = mid;\n}',
    options: [
      { id: 'A', text: 'mid = 3, so l becomes 3 and the loop ends.' },
      { id: 'B', text: 'mid = 2, so l stays 2 and the loop never ends.' },
      { id: 'C', text: 'mid = 2.5, so the loop continues with a fractional index.' },
    ],
    correctOptionId: 'B',
    explanation: '(2 + 3) / 2 is 2 in integer arithmetic. l = mid does not shrink the range. Use l = mid + 1.',
  },
  {
    id: 'inv-2',
    category: 'algorithmic_invariant_error',
    prompt: 'We want the first index where check(i) is true. Which invariant does r = mid - 1 break?',
    code: 'while (l < r) {\n    int mid = l + (r - l) / 2;\n    if (check(mid)) r = mid - 1;\n    else l = mid + 1;\n}',
    options: [
      { id: 'A', text: 'The array must be sorted in descending order.' },
      { id: 'B', text: 'l must always be less than mid.' },
      { id: 'C', text: 'The answer is always inside [l, r]. mid may be the answer, but it was discarded.' },
    ],
    correctOptionId: 'C',
    explanation: 'When check(mid) is true, mid might be the first true index. Keep it with r = mid.',
  },
];
function publicDrills() {
  return drills.map(({ id, category, prompt, code, options }) => ({ id, category, prompt, code, options }));
}

function findDrill(id) {
  return drills.find((d) => d.id === id) || null;
}

module.exports = { drills, publicDrills, findDrill };
