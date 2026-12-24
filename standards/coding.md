# Coding standards

Applies whenever you write, change or review source code. Not for prose, configuration-only edits or generated files.

Code should read clearly without comments, and do no more work than the task needs. Correct first, then clear, then fast; most of the time all three agree.

**Precedence:** the user's request, then the repo's own rules (`CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`, linters), then the surrounding code's style, then this file. One exception: a blanket "doc comment on every exported symbol" rule does not override section 1. Follow it only where a linter or CI fails without it. If a repo bans comments, ban them.

**Scope:** apply this to the code you write or change. Don't restyle, strip comments from, or optimize code you weren't asked to touch; mention it instead.

## 1. Code instead of comments

Before writing a comment, try to make it unnecessary:

| You want to explain | Do this instead |
|---|---|
| what a value is | name it: `d` → `retryDelay` |
| what a number means | a named constant: `if n > 1400` → `if n > maxUDPPayload` |
| what a condition checks | a named boolean or function: `isExpired(token)` |
| what the next block does | extract a function named after it, if that name says more than its body |
| a unit or format | put it in the type (`time.Duration`, `TimeSpan`) or the name (`timeoutMs`) |
| what `true` means at a call | an enum, named argument or two functions |
| which states are valid | a type that can't hold the invalid ones (enum, sum type, non-null) |
| an assumption | an assertion or an early return, which is checked |
| how to use it | a test or example that runs |

Never write comments that restate the code, narrate steps (`// now loop over users`), label sections (`// ---- helpers ----`), describe your edit (`// fixed`, `// changed from X`), or keep old code. Delete the ones your change makes stale.

**Keep a comment only for what code cannot say**, in one or two lines:

- why: a constraint, a workaround (with the bug link), a rejected obvious alternative
- a safety or ordering rule: lock order, ownership, why an `unsafe` block is sound
- where a non-obvious number or algorithm comes from (spec section, paper)
- the measured reason for code that is odd because it is fast
- a contract callers can't see in the signature (who frees it, thread safety, which errors): on that function only, not on every export
- directives and license headers the tools need

```go
// Bad: a comment carries the meaning.
// check if user can edit: owner or admin, and not locked
if (u.ID == d.OwnerID || u.Role == 2) && d.LockedAt == nil {

// Good: the names carry it.
if canEdit(user, doc) {
```

## 2. Structure

- One function, one job, one level of detail. Length isn't the test; needing to scroll back is.
- Handle errors and edge cases first and return; keep the main path unindented.
- Don't extract a one-use helper whose name says no more than its body. Don't add an interface, option, layer or generic with only one user.
- Duplicate twice before abstracting; share immediately when the copies must stay in agreement.
- Keep scope small: declare near use, unexported by default, immutable unless it changes. No hidden global state.
- Names: domain words, no filler (`data`, `info`, `manager`, `helper`). Short names are fine in short scopes.
- Validate at the boundary (input, network, file), then trust the types inside. Never swallow an error.
- Delete dead code.

## 3. Fast by default

These cost no clarity, so always do them:

- **Know the size.** Decide what `n` can be. No accidental O(n²): no linear search, `insert(0)`, string `+=` or full re-sort inside a loop over the same data. Use a set or map for repeated lookups; for a handful of items a plain array scan is simpler and usually faster.
- **Don't repeat work.** Move loop-invariant work out (regex compile, parsing, length of an unchanged string). One pass instead of several, unless a second pass avoids holding data that grows with the input. Stop early.
- **Batch the slow things.** Syscalls, queries and round trips dominate: buffered I/O, one query instead of one per row, independent requests concurrently with a limit.
- **Allocate once.** Reserve capacity when the size is known; reuse a buffer inside a loop; build strings with a builder.
- **Don't copy.** Pass views or references (slice, span, `string_view`, `&str`) for read-only data; move instead of clone.
- **Stream.** Don't load a whole file or result set when you handle one item at a time.
- **Bound memory.** Every cache, queue and buffer needs a limit. When an exact answer needs memory that grows with the input, keep only what the answer uses and tell the user what it grows with. Check every size read from input before allocating. Don't keep a small slice of a huge buffer alive.
- **Lay out data for its use.** Contiguous arrays over pointer-linked nodes; order fields to avoid padding in types stored in bulk; smallest type that safely fits.
- **Release** files, handles, goroutines, timers and subscriptions with the language's scoped cleanup.

## 4. Faster design first, low-level tricks only when measured

**Design:** when one approach is materially faster or lighter than another, take it up front even if it is harder to write, prototypes included. That covers the algorithm, data structures, data layout, streaming and batching. Reason from the sizes, as in section 3; no benchmark needed unless the winner isn't obvious.

**Low-level tricks:** pooling, SIMD, unsafe, bit tricks, manual unrolling, extra caches and extra threads need a profile or benchmark showing they matter:

1. Measure a realistic input: time **and** allocations or peak memory.
2. Fix the biggest cost, algorithm first, then allocations and I/O, then instructions.
3. Check that the output is identical, and measure again.
4. Keep it only if the gain is worth the extra code. Hide it behind a clearly named function and leave one line saying why.

Speed against memory: say which one you traded and why. Default to the lower memory use unless the path is hot. Never trade away correctness, bounds checks or security.

Never claim something is faster without having run it. "Avoids one allocation per row" is a fact you can read from code; "3x faster" needs numbers.

## 5. Language notes

Before a substantial change, read only your language's section of `~/.claude/standards/languages.md` (search for its `## ` heading): the traps where the natural-looking code is the slow or unclear one.

## 6. Before you finish

Reread your diff once:

1. Could any comment you added be replaced by a name, type or test? Replace it.
2. Would a newcomer understand each function from its name and signature?
3. For each loop: what is `n`, what does one iteration allocate, does it do I/O?
4. Is anything unbounded, copied or computed twice?
5. Is there any abstraction with one user, or anything the task didn't ask for? Remove it.
6. Formatter, linter and tests run.

In the report, mention performance only when you made a real trade-off or measured something.
