# AlgoGap pilot question forms

> **Review before use.** These forms were drafted with AI assistance. A person (ideally the teacher or someone outside the development work) must check every question, answer key and rationale before any student sees them, and should change anything that is wrong or unclear.

How to use them (see `eval/PILOT_PROTOCOL.md`): each category has two parallel forms that target the same misconception with different code. Give one form as the baseline question and the other as the transfer question, counterbalanced: half of the participants start with Form A, half with Form B. Show only the code and the question. Keep the answer key and rationale for the scorer. A participant gives one free-text answer; score the first answer as correct or not against the key, before any feedback.

These snippets are not used anywhere in the AlgoGap app, presets, drills or benchmark data, and must not be added to them.

---

## index_boundary_error

### Form A

```cpp
int lastScore(const vector<int>& scores) {
    int n = scores.size();
    return scores[n];
}
```

**Question:** `scores` holds `{4, 9, 2}`. Which element does `scores[n]` read?

**Answer key:** None of them. `n` is 3, the valid indices are 0 to 2, so `scores[3]` reads past the end (undefined behavior). The last element is `scores[n - 1]`.

**Rationale:** A container of size n has indices 0 to n - 1, so the size itself is never a valid index.

### Form B

```cpp
int sumGrid(int grid[3][4]) {
    int total = 0;
    for (int r = 0; r < 3; r++)
        for (int c = 0; c <= 4; c++)
            total += grid[r][c];
    return total;
}
```

**Question:** Which value of `c` makes `grid[r][c]` go outside the row, and why?

**Answer key:** `c = 4`. Each row has 4 columns with indices 0 to 3, and `c <= 4` lets `c` reach 4, which is out of range. The condition should be `c < 4`.

**Rationale:** The loop bound must stop one before the number of columns, because column indices start at 0.

---

## integer_overflow

### Form A

```cpp
// width and height are each at most 60000
int fieldArea(int width, int height) {
    int area = width * height;
    return area;
}
```

**Question:** What goes wrong for `width = 60000` and `height = 60000`?

**Answer key:** The product 3,600,000,000 is computed in `int` and exceeds the `int` maximum (2,147,483,647), so it overflows (undefined behavior). Compute it in a 64-bit type, for example `long long area = 1LL * width * height;`.

**Rationale:** The multiplication happens in the type of its operands, before the result is stored, so the result type alone cannot prevent the overflow.

### Form B

```cpp
// days is between 1 and 365
int millisInDays(int days) {
    return days * 24 * 60 * 60 * 1000;
}
```

**Question:** What does this compute for `days = 30`, and is the result right?

**Answer key:** It is not right. 30 days is 2,592,000,000 milliseconds, which is larger than the `int` maximum, so the `int` multiplication overflows (from 25 days on). Use a 64-bit type, for example `return days * 86400000LL;` with a `long long` return type.

**Rationale:** Each step of the product is an `int` multiplication, and the value passes the `int` limit long before the largest allowed input.

---

## base_case_error

### Form A

```cpp
int halvingSteps(int n) {
    if (n == 1) return 0;
    return 1 + halvingSteps(n / 2);
}
```

**Question:** What happens when `halvingSteps(0)` is called?

**Answer key:** It never stops. `0 / 2` is 0, so `n` stays 0 and never equals 1; the recursion continues until the stack overflows. The base case must also handle `n <= 1` (or the input must be checked).

**Rationale:** A base case must be reachable from every allowed input; here one input maps to itself and skips the only stopping condition.

### Form B

```cpp
int sumEveryOther(const vector<int>& v, int i) {
    if (i == (int)v.size()) return 0;
    return v[i] + sumEveryOther(v, i + 2);
}
```

**Question:** `v` holds `{5, 1, 7}` and the call is `sumEveryOther(v, 0)`. Which values does `i` take, and does the recursion stop?

**Answer key:** `i` takes 0, 2, 4, 6, and so on. It jumps over 3, so `i == 3` is never true; the function reads past the end of `v` and does not stop. The base case should be `i >= (int)v.size()`.

**Rationale:** When the argument moves by 2, an equality base case can be skipped; a range check (`>=`) catches every case.

---

## mutation_during_iteration

### Form A

```cpp
void pruneBelow(set<int>& levels, int floorLevel) {
    for (int x : levels) {
        if (x < floorLevel)
            levels.erase(x);
    }
}
```

**Question:** Why is this loop unsafe, even though it compiles?

**Answer key:** Erasing the current element invalidates the iterator that the range-based `for` uses behind the scenes, and the loop then advances that invalid iterator (undefined behavior). Use an explicit iterator with `it = levels.erase(it)`, or erase the whole range below `floorLevel` at once.

**Rationale:** A range-based `for` holds an iterator to the current element, and erasing that element from a `set` makes the iterator unusable.

### Form B

```cpp
void forgetIdle(map<string, int>& idleMinutes) {
    for (auto& entry : idleMinutes) {
        if (entry.second > 30)
            idleMinutes.erase(entry.first);
    }
}
```

**Question:** What is wrong with removing entries inside this loop?

**Answer key:** `erase(entry.first)` removes the element the loop is currently on, which invalidates the hidden iterator (and makes `entry` a dangling reference); moving to the next element is then undefined behavior. Use `for (auto it = idleMinutes.begin(); it != idleMinutes.end(); )` with `it = idleMinutes.erase(it)` in the erase branch and `++it` otherwise.

**Rationale:** Changing a container's structure while a range-based `for` walks it breaks the iterator the loop depends on.

---

## algorithmic_invariant_error

### Form A

```cpp
bool isPalindrome(const string& s) {
    int i = 0, j = (int)s.size() - 1;
    while (i < j) {
        if (s[i] != s[j]) return false;
        i++;
    }
    return true;
}
```

**Question:** What does `isPalindrome("abba")` return, and why?

**Answer key:** `false`, although "abba" is a palindrome. `j` is never decremented, so after the first step it compares `s[1]` (`b`) with `s[3]` (`a`). Both ends must move each step: add `j--`.

**Rationale:** The loop relies on `i` and `j` always pointing at mirror positions; moving only one pointer breaks that.

### Form B

```cpp
// v is sorted in ascending order
int pairsBelow(const vector<int>& v, int limit) {
    int lo = 0, hi = (int)v.size() - 1, count = 0;
    while (lo < hi) {
        if (v[lo] + v[hi] < limit) { count += hi - lo; lo++; }
        else lo++;
    }
    return count;
}
```

**Question:** For `v = {1, 2, 3, 10}` and `limit = 5`, what does it return, and what should it return?

**Answer key:** It returns 0, but the answer is 2 (the pairs 1+2 and 1+3). When the sum is too large, the large end must shrink (`hi--`); moving `lo` up only makes the sum larger.

**Rationale:** Each step must move the pointer that brings the sum toward the limit, otherwise valid pairs are skipped.
