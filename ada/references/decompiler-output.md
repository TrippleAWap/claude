# Reading ADA's decompiler output

These notes come from comparing the output with the source of small test programs in C, C++, Go and Rust. ADA uses a modified Ghidra decompiler, so many terms are Ghidra's.

## Vocabulary

| You see | It means |
|---|---|
| `int4`, `uint2`, `int8` | Integers by size in **bytes**: `int8` is 64-bit. |
| `xunknown8`, `unkbyte3` | That many bytes of unknown type. |
| `a1`, `a2` / `v1`, `v2` | Parameters / locals. Numbers change between runs with different names, so don't cite them. |
| `fn_...`, `noret_...`, `g_...`, `s_...` | Unnamed function, function that doesn't return, global, string. |
| `a1[5]` with `int4 *a1` | Offset 5 * 4 = 0x14. Convert to bytes before writing a struct. |
| `0xfffffffe` as a result | Usually -2: an error code in a function whose type is unknown. |
| `0x6e69616d` in a local | Often text. Read the bytes backwards: "main". |
| `CONCAT35(x,y)` | Two values joined, 3 high bytes and 5 low bytes. Usually one array or string the decompiler split. |
| `in_FS_OFFSET` and `__stack_chk_fail` | Stack protector. Ignore it. |
| `j_puts` | A jump stub to `puts`. |
| `(**(code **)(*p + 0x10))(p)` | Virtual or callback call. Find the table with `--data --data-kind vtable`. |

## Known mistakes

- **Missing calculation.** When ADA guesses that a function returns `void`, the decompiler removes all code that only feeds the return value. Hashes, checksums and comparisons can vanish and leave an empty loop. The caller then compares a variable that is never set (`v2 != ...`). Use `--no-anal` for that function, or annotate its return type.
- **A local shown as a constant.** If a struct's address is passed to a function, ADA may still assume the old value afterwards. `s.flags` was printed as `0`. Check loads from `[rsp+..]` in the disassembly.
- **Missing arguments**, such as `die();` for `die("usage")`: the callee has no usable prototype. Annotate the callee.
- **Extra arguments on Windows** (`a3`, `a4` passed along): registers that happened to hold something. Annotate the callee.
- **`Could not recover jumptable`** on stderr is harmless when the C still contains a proper `switch`. If you see `(*(code *)(... + 0x...))()` instead, the switch was lost: decompile the function alone rather than with `--decompile-all`, or read the cases from `--cfg <address>`.
- **`do {} while (true)` and removed blocks** in an object file: relocations. Link it first.
- **`unaff_RSI`, `unaff_RDI` as arguments** in Mach-O x86-64: the wrong calling convention is used. Read arguments from the disassembly (`rdi`, `rsi`, `rdx`, `rcx`, `r8`, `r9`).
- **`cconv: sysv64` and `argc: 4`** in `headless` for Windows functions are wrong. Ignore both, and the `uint64_t a1..a4` prototypes in `--functions`.
- **Stack structs split into several locals.** Naming the type of the function that receives the struct usually joins them again.

## Quality by input, best first

1. ELF with DWARF: real prototypes and parameter names.
2. Any PE or ELF annotated with `scripts/annotate.py`.
3. PE with a PDB: function names, but no parameter types.
4. Stripped ELF, Mach-O arm64, arm `.so`: good structure and library names from imports.
5. Stripped, statically linked PE: good structure, but library functions have no names. Identify and annotate the common ones first.
6. Go: read the names and strings, not the arguments.
7. Object files and Mach-O x86-64: use the disassembly.

## Other output

- `--decompile-json <address>` prints `text`, `tokens`, `lines` and `warnings`. It is about 20 times larger than the C, so use it only for tools.
- `--decompile-style clean` prints `long long` rather than `int8` and drops some casts. The default, `faithful`, keeps the sizes visible.
- `--export-c file.c` writes all functions with type definitions in front.
- `--max-instructions N` gives up on functions larger than N instructions (exit 3 for a single one).
