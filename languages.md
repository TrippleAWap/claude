# Language notes

Read only the section you need. Check the project's language version before using a newer feature.

- [Go](#go) · [C](#c) · [C++](#c-1) · [C#](#c-2) · [Rust](#rust) · [Python](#python) · [JavaScript / TypeScript](#javascript--typescript)

## Go

- No doc comment that only repeats an exported name (`// GetUser gets the user.`). When a linter forces one, make it one sentence that adds something.
- `make([]T, 0, n)` and `make(map[K]V, n)` when `n` is known. `strings.Builder` with `Grow`, or `strings.Join`, not `+=`.
- `m[string(b)]` lookups on a `[]byte` don't allocate; storing the key does.
- `s[i:j]` keeps the whole backing array alive: `slices.Clone` or `strings.Clone` small parts you store.
- `for _, v := range bigStructs` copies each element: index instead when the struct is large.
- Pass small structs by value. A pointer "to save a copy" can move the value to the heap.
- `strconv` over `fmt.Sprintf` in hot paths. Wrap files and sockets in `bufio`, and check the `Flush` error.
- `defer` runs at function end, not loop end: put the loop body in a function.
- Every goroutine needs a way to stop (context, closed channel) and an owner who waits for it. Limit fan-out.
- `sync.Pool` only after a profile; reset items, and don't pool buffers that grew huge.
- Measure: `go test -bench X -benchmem`, `-cpuprofile`, `-memprofile`; `go build -gcflags=-m` shows what escapes.

## C

- `static` for everything file-local; `const` on read-only pointers; `enum` instead of `#define` groups.
- Pass `ptr, len` together. Put ownership in names (`_create`/`_destroy`, `_borrow`).
- One `cleanup:` label per function for releasing several resources.
- Check multiplication overflow before `malloc(n * size)`, or use `calloc`. Keep the old pointer until `realloc` succeeds.
- Grow arrays geometrically (×1.5 or ×2), not by a constant.
- `strlen` in a loop condition and repeated `strcat` are O(n²): keep the length or the end pointer.
- Read unaligned or typed data out of bytes with `memcpy`, which compiles to a plain load.
- Many small objects with one lifetime: one arena or one array instead of many `malloc`s.
- Measure with optimization on; run tests under `-fsanitize=address,undefined`.

## C++

- RAII for every resource; `unique_ptr` by default, `shared_ptr` only for truly shared ownership (its count is atomic).
- `std::string_view` and `std::span` for read-only parameters, never stored beyond the owner's life. A `string_view` has no terminating null.
- Take by value and `std::move` when you keep it; `const T&` when you only read something large.
- `reserve` before filling a vector of known size. Don't call `reserve(size() + 1)` in a loop: it can defeat geometric growth.
- Mark move constructors `noexcept`, or a growing `std::vector` copies instead.
- `return std::move(local);` blocks copy elision: write `return local;`.
- `for (const auto& x : xs)`. Plain `auto` copies. Naming the wrong `std::pair` type for a map element copies too.
- `std::vector` first; `unordered_map` for lookup; `std::map` only for ordering; `std::list` almost never.
- `'\n'`, not `std::endl`, which flushes.
- `enum class`, `std::optional`, `std::variant`, `[[nodiscard]]` and `constexpr` replace many comments.
- `std::function` may allocate and can't be inlined easily: use a template parameter in hot code.

## C#

- `using` declarations for anything disposable. Nullable reference types on, and no `!` to silence them.
- `ReadOnlySpan<char>`/`AsSpan` instead of `Substring` when parsing. `StringBuilder` in loops.
- `StringComparison.Ordinal` for identifiers, paths and protocol text: correct as well as faster.
- `new List<T>(n)`, `new Dictionary<K,V>(n)`; `TryGetValue` instead of `ContainsKey` plus an index.
- LINQ is fine in ordinary code. In hot paths it allocates enumerators and closures: use a loop. Don't enumerate an `IEnumerable` twice.
- `readonly record struct` for small values. A struct used as a key without `IEquatable<T>` is boxed and compared slowly.
- `async` all the way: no `.Result` or `.Wait()`. Pass `CancellationToken`. `Task.WhenAll` for independent work.
- `ArrayPool<T>` for large temporary buffers, only when measured: the array may be longer than asked, and must be returned.
- Unsubscribe events: the publisher keeps the subscriber alive.
- Measure: BenchmarkDotNet with `[MemoryDiagnoser]`, Release build.

## Rust

- Parameters: `&str`, `&[T]`, `impl AsRef<Path>`, not `&String` or `&Vec<T>`. Take ownership only if you keep it.
- `.clone()` to satisfy the borrow checker is a hint to change ownership or scope.
- Iterator chains avoid intermediate `Vec`s and often bounds checks; don't `collect()` just to iterate again.
- `Vec::with_capacity`, `String::with_capacity`; the `entry` API instead of a lookup plus an insert.
- `File` is unbuffered: wrap it in `BufReader`/`BufWriter`, and `flush()` to see write errors. Lock stdout once for many lines.
- `lines()` allocates a `String` per line; `read_line` into one cleared buffer doesn't.
- Newtypes and enums carry meaning. `?` with a typed error; `expect("why it can't fail")` instead of `unwrap()`.
- Every `unsafe` block gets a `// SAFETY:` comment: that one is required.
- Measure in `--release` with `criterion` or a profiler.

## Python

- Type hints on function signatures, `@dataclass(slots=True)` for records, `Enum` for states, keyword-only flags (`*, dry_run=False`).
- `set`/`dict` for membership. `collections.deque` for queues: `list.pop(0)` is O(n).
- `"".join(parts)`; comprehensions over `append` loops when they stay on one readable line.
- Generators and iterating the file object for large data, not `read()` or `readlines()`.
- Push loops over numbers into `sum`, `sorted(key=...)`, `itertools`, or NumPy if the project already has it.
- `with` for every resource. No mutable default arguments. No bare `except:`.
- `functools.lru_cache` needs a `maxsize`, and on methods it keeps `self` alive.
- CPU-bound work: processes. Waiting on I/O: threads or `asyncio`.
- Measure: `python -m cProfile -s cumtime`, `timeit`, `tracemalloc`.

## JavaScript / TypeScript

- `const` by default, `===`, no `any` (use `unknown` and narrow). Union types with a tag instead of several booleans.
- An options object when a call would have two or more bare booleans or optional arguments.
- `Set`/`Map` for lookups: `includes`/`find` inside a loop is O(n²).
- `[...acc, x]` or `{...acc}` inside `reduce` is O(n²): push into a local array.
- `Promise.all` for independent work, with a limit for large lists. `await` in a loop is serial: use it only when order matters.
- `shift()` can be O(n) on big arrays: keep a head index.
- Stream large files and responses. Typed arrays for bulk numbers.
- Clear intervals and remove listeners (`AbortController` handles several at once).
- DOM: group reads, then writes. Mixing them forces layout each time.
- Measure: DevTools Performance and Memory, `node --cpu-prof`.
