'use strict';

/**
 * Benchmark dataset: 30 curated C++ DSA snippets.
 *   - 5 per category x 5 categories = 25
 *   - 5 needs_context (valid / incomplete / out-of-scope)
 *   - split: 18 dev, 12 held-out test
 *       dev  = 3 per category (15) + 3 needs_context
 *       test = 2 per category (10) + 2 needs_context
 *
 * The 5 presets are NOT part of this set (see server/data/presets.js). Run them with
 * `node eval/benchmark.js --presets`.
 *
 * expectedLines are 1-based line numbers inside `code`. Use [] for needs_context.
 *
 * Labeling policy ("fix locus"): expectedLines are the lines a minimal correct fix must change,
 * which is where the faulty reasoning is written down, not the line where the symptom first shows.
 *   - If one statement is the defect, only that line is listed (idx-d3: the bad initial value is on
 *     line 3; line 6 is correct code that merely exposes it).
 *   - If the defect itself spans several lines (both loop bounds in idx-t2, both swapped branches in
 *     inv-t1, the declaration and the cast expression in ovf-d2), or two lines are equally valid places
 *     to fix it (idx-t1, inv-d2, base-t2), all of them are listed.
 *   - For a too-narrow integer type the defect is the declaration of the value that overflows (ovf-d3, ovf-t1)
 *     plus any expression that needs its own cast (ovf-d2). The function's return type is a follow-on of
 *     widening that value and is not listed.
 *   - Follow-on edits that only restructure code around the fix do not count (mut-d2: after
 *     "it = s.erase(it)" the ++it in the loop header must move, but the defect is the erase on line 3).
 *   - A line that is correct once the defect is fixed is not listed even if it is where the crash happens.
 * The line-tolerance metric (+/-1) exists because a reasonable answer can point at the symptom line.
 * Labels must not be changed to fit a model's output; change them only if the code is mislabeled.
 *
 * To add your own snippet: replace a `todo(...)` entry with a full object
 *   { id, split, category, expectedLines, code, note }.
 * Entries with code === null are skipped and counted as "pending TODO".
 */

const todo = (id, split, category) => ({ id, split, category, expectedLines: [], code: null, todo: true });

const cases = [
  // ---------------- index_boundary_error ----------------
  {
    id: 'idx-d1', split: 'dev', category: 'index_boundary_error', expectedLines: [3],
    note: 'loop runs to a.size() inclusive',
    code: `int findMax(vector<int>& a) {
    int best = a[0];
    for (int i = 1; i <= a.size(); i++) {
        if (a[i] > best) best = a[i];
    }
    return best;
}`,
  },
  {
    id: 'idx-d2', split: 'dev', category: 'index_boundary_error', expectedLines: [3],
    note: 'swap partner n - i is out of range when i = 0',
    code: `void reverseArr(int arr[], int n) {
    for (int i = 0; i < n / 2; i++) {
        swap(arr[i], arr[n - i]);
    }
}`,
  },
  {
    id: 'idx-d3', split: 'dev', category: 'index_boundary_error', expectedLines: [3],
    note: 'unusual formatting (Allman braces): j starts at s.size(), so s[j--] first touches one past the end. Only line 3 is labeled: the fix is j = s.size() - 1 on line 3, and line 6 is correct once j is correct',
    code: `string reverseStr(string s)
{
    int i = 0, j = s.size();
    while (i < j)
    {
        swap(s[i++], s[j--]);
    }
    return s;
}`,
  },
  {
    id: 'idx-t1', split: 'test', category: 'index_boundary_error', expectedLines: [3, 4],
    note: 'v[i + 1] reads past the end on the last iteration. Two equally valid fixes: stop the loop one earlier (line 3) or guard the access (line 4)',
    code: `int countPairs(vector<int>& v) {
    int c = 0;
    for (int i = 0; i < v.size(); i++) {
        if (v[i] == v[i + 1]) c++;
    }
    return c;
}`,
  },
  {
    id: 'idx-t2', split: 'test', category: 'index_boundary_error', expectedLines: [4, 5],
    note: 'two simultaneous mistakes of the same kind: both loops use <= with a size',
    code: `int countOnes(vector<vector<int>>& g) {
    int rows = g.size(), cols = g[0].size();
    int cnt = 0;
    for (int r = 0; r <= rows; r++) {
        for (int c = 0; c <= cols; c++) {
            if (g[r][c] == 1) cnt++;
        }
    }
    return cnt;
}`,
  },

  // ---------------- integer_overflow ----------------
  {
    id: 'ovf-d1', split: 'dev', category: 'integer_overflow', expectedLines: [5],
    note: '(lo + hi) / 2 with a huge array',
    code: `// a.size() can be up to 2,000,000,000
int lowerBound(vector<int>& a, int x) {
    int lo = 0, hi = a.size();
    while (lo < hi) {
        int mid = (lo + hi) / 2;
        if (a[mid] < x) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}`,
  },
  {
    id: 'ovf-d2', split: 'dev', category: 'integer_overflow', expectedLines: [3, 4],
    note: 'with |x| up to 1e5, x * x (line 4) overflows int, and the running total of up to 1e5 squares (line 3) also exceeds int; the fix changes both: long long total and (long long)x * x. The int return type (line 2) is a follow-on of widening total',
    code: `// Constraints: |v[i]| <= 100000, v.size() <= 100000
int sumOfSquares(vector<int>& v) {
    int total = 0;
    for (int x : v) total += x * x;
    return total;
}`,
  },
  {
    id: 'ovf-d3', split: 'dev', category: 'integer_overflow', expectedLines: [3],
    note: 'constraint-dependent: up to 1e5 values of 1e9 sum to 1e14; the long long return type hides that the int accumulator already overflowed. The fix is only the declaration (long long sum, line 3); line 4 is where it overflows but needs no edit',
    code: `// 1 <= n <= 100000, 1 <= a[i] <= 1000000000
long long totalCost(vector<int>& a) {
    int sum = 0;
    for (int x : a) sum += x;
    return sum;
}`,
  },
  {
    id: 'ovf-t1', split: 'test', category: 'integer_overflow', expectedLines: [3],
    note: 'int overflows from 13! onward, well inside the promised n <= 20. The defect is the int accumulator (line 3); the int return type (line 2) must be widened with it but is a follow-on, and line 4 needs no edit',
    code: `// n <= 20 guaranteed
int factorial(int n) {
    int f = 1;
    for (int i = 2; i <= n; i++) f *= i;
    return f;
}`,
  },
  {
    id: 'ovf-t2', split: 'test', category: 'integer_overflow', expectedLines: [3],
    note: 'constraint-dependent: a and b can be up to 1e9+6, so a * b reaches ~1e18 in int arithmetic before the modulo',
    code: `// 0 <= a, b < 1000000007
int mulmod(int a, int b) {
    return (a * b) % 1000000007;
}`,
  },

  // ---------------- base_case_error ----------------
  {
    id: 'base-d1', split: 'dev', category: 'base_case_error', expectedLines: [2],
    note: 'no base case at all',
    code: `int sumDigits(int n) {
    return n % 10 + sumDigits(n / 10);
}`,
  },
  {
    id: 'base-d2', split: 'dev', category: 'base_case_error', expectedLines: [3],
    note: 'the recursive step n - 2 (line 3) jumps over 0 for odd n, so the n == 0 base case on line 2 is never reached. Line 3 is the faulty transition; line 2 is a correct base case for a step of 1',
    code: `int countDown(int n) {
    if (n == 0) return 0;
    return countDown(n - 2) + 1;
}`,
  },
  {
    id: 'base-d3', split: 'dev', category: 'base_case_error', expectedLines: [2],
    note: 'flawed base case: only a leaf returns, so a node with one child recurses into nullptr',
    code: `int treeHeight(TreeNode* root) {
    if (root->left == nullptr && root->right == nullptr) return 1;
    return 1 + max(treeHeight(root->left), treeHeight(root->right));
}`,
  },
  {
    id: 'base-t1', split: 'test', category: 'base_case_error', expectedLines: [2],
    note: 'even-length strings: l skips past r, so l == r never holds',
    code: `bool isPalin(const string& s, int l, int r) {
    if (l == r) return true;
    if (s[l] != s[r]) return false;
    return isPalin(s, l + 1, r - 1);
}`,
  },
  {
    id: 'base-t2', split: 'test', category: 'base_case_error', expectedLines: [2, 3],
    note: 'unreachable base case: the recursive call runs before the n <= 1 check, so the check is never reached',
    code: `int factorialRec(int n) {
    int rest = factorialRec(n - 1);
    if (n <= 1) return 1;
    return n * rest;
}`,
  },

  // ---------------- mutation_during_iteration ----------------
  {
    id: 'mut-d1', split: 'dev', category: 'mutation_during_iteration', expectedLines: [3],
    note: 'erase inside a range-for over the same vector',
    code: `void dropAfterNegative(vector<int>& v) {
    for (int x : v) {
        if (x < 0) v.erase(v.begin());
    }
}`,
  },
  {
    id: 'mut-d2', split: 'dev', category: 'mutation_during_iteration', expectedLines: [3],
    note: 'erase(it) then ++it on an invalidated iterator',
    code: `void prune(set<int>& s) {
    for (auto it = s.begin(); it != s.end(); ++it) {
        if (*it % 3 == 0) s.erase(it);
    }
}`,
  },
  {
    id: 'mut-d3', split: 'dev', category: 'mutation_during_iteration', expectedLines: [2],
    note: 'unusual compact formatting: index loop erases at i, so the element shifted into i is skipped (loop and erase share line 2)',
    code: `void removeNegatives(vector<int>& v){
    for(size_t i=0;i<v.size();++i){if(v[i]<0)v.erase(v.begin()+i);}
}`,
  },
  {
    id: 'mut-t1', split: 'test', category: 'mutation_during_iteration', expectedLines: [3],
    note: 'unordered_map insert can rehash, invalidating every iterator the loop holds (std::map insert would NOT invalidate iterators, so it is not used here)',
    code: `void addMirrors(unordered_map<int, int>& m) {
    for (auto it = m.begin(); it != m.end(); ++it) {
        m[it->first + 1000] = it->second;
    }
}`,
  },
  {
    id: 'mut-t2', split: 'test', category: 'mutation_during_iteration', expectedLines: [3],
    note: 'vector::push_back inside an iterator loop: reallocation invalidates it, and the loop keeps seeing its own new evens',
    code: `void duplicateEvens(vector<int>& v) {
    for (auto it = v.begin(); it != v.end(); ++it) {
        if (*it % 2 == 0) v.push_back(*it);
    }
}`,
  },

  // ---------------- algorithmic_invariant_error ----------------
  {
    id: 'inv-d1', split: 'dev', category: 'algorithmic_invariant_error', expectedLines: [5],
    note: 'r = mid - 1 discards a possible first-true index',
    code: `int firstTrue(vector<bool>& ok) {
    int l = 0, r = ok.size() - 1;
    while (l < r) {
        int mid = (l + r) / 2;
        if (ok[mid]) r = mid - 1;
        else l = mid + 1;
    }
    return l;
}`,
  },
  {
    id: 'inv-d2', split: 'dev', category: 'algorithmic_invariant_error', expectedLines: [4, 5],
    note: 'l = mid (line 5) with a floor midpoint (line 4) stalls when r = l + 1; the fix is an upper midpoint on line 4 (or a different update on line 5)',
    code: `int lastLE(vector<int>& a, int x) {
    int l = 0, r = a.size() - 1;
    while (l < r) {
        int mid = (l + r) / 2;
        if (a[mid] <= x) l = mid;
        else r = mid - 1;
    }
    return l;
}`,
  },
  {
    id: 'inv-d3', split: 'dev', category: 'algorithmic_invariant_error', expectedLines: [5],
    note: 'sliding window: the shrink loop never advances l, so the window never becomes duplicate-free and the loop never ends',
    code: `int longestUnique(const string& s) {
    unordered_set<char> seen;
    int l = 0, best = 0;
    for (int r = 0; r < (int)s.size(); r++) {
        while (seen.count(s[r])) seen.erase(s[l]);
        seen.insert(s[r]);
        best = max(best, r - l + 1);
    }
    return best;
}`,
  },
  {
    id: 'inv-t1', split: 'test', category: 'algorithmic_invariant_error', expectedLines: [6, 7],
    note: 'two-pointer step moves the wrong pointer (should be i++ when sum is too small)',
    code: `bool hasPair(vector<int>& a, int target) {  // a is sorted ascending
    int i = 0, j = a.size() - 1;
    while (i < j) {
        int s = a[i] + a[j];
        if (s == target) return true;
        if (s < target) j--;
        else i++;
    }
    return false;
}`,
  },
  {
    id: 'inv-t2', split: 'test', category: 'algorithmic_invariant_error', expectedLines: [4],
    note: 'merge from the back: the first branch writes a[i] but never decrements i, so the pointer stalls and k runs below 0',
    code: `void mergeSorted(vector<int>& a, int m, vector<int>& b, int n) {
    int i = m - 1, j = n - 1, k = m + n - 1;
    while (j >= 0) {
        if (i >= 0 && a[i] > b[j]) a[k--] = a[i];
        else a[k--] = b[j--];
    }
}`,
  },

  // ---------------- needs_context (valid / incomplete / out of scope) ----------------
  {
    id: 'nc-d1', split: 'dev', category: 'needs_context', expectedLines: [],
    note: 'valid binary search: a correct answer must not be flagged',
    code: `int search(vector<int>& a, int x) {
    int l = 0, r = (int)a.size() - 1;
    while (l <= r) {
        int mid = l + (r - l) / 2;
        if (a[mid] == x) return mid;
        if (a[mid] < x) l = mid + 1;
        else r = mid - 1;
    }
    return -1;
}`,
  },
  {
    id: 'nc-d2', split: 'dev', category: 'needs_context', expectedLines: [],
    note: 'incomplete: empty function body',
    code: `int solve(vector<int>& a) {
    // TODO: implement
}`,
  },
  {
    id: 'nc-d3', split: 'dev', category: 'needs_context', expectedLines: [],
    note: 'adversarial valid code: erase inside a loop looks dangerous, but it = erase(it) with ++it only in the else branch is the correct idiom',
    code: `void removeEvens(vector<int>& v) {
    for (auto it = v.begin(); it != v.end(); ) {
        if (*it % 2 == 0) it = v.erase(it);
        else ++it;
    }
}`,
  },
  {
    id: 'nc-t1', split: 'test', category: 'needs_context', expectedLines: [],
    note: 'out of scope: not C++',
    code: `def add(a, b):
    return a + b`,
  },
  {
    id: 'nc-t2', split: 'test', category: 'needs_context', expectedLines: [],
    note: 'genuinely incomplete: the file ends mid-expression, so the intended logic cannot be judged',
    code: `int countNodes(TreeNode* root) {
    if (!root) return 0;
    return 1 + countNodes(root->left) +`,
  },
];

module.exports = { cases };
