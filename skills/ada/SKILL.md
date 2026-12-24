---
name: ada
description: Use ADA (the Kitsuri-Studios disassembler and decompiler, command `libada_disasm`) to reverse-engineer a compiled program. Decompile an EXE, DLL, ELF, .so or Mach-O file to C, list its functions, strings, imports and xrefs, disassemble code, apply recovered names, structs, prototypes, symbols or a PDB, compare two builds, or script any of this. Use when the user mentions ADA the disassembler, libada, libada_disasm or adapy, or asks to decompile, disassemble or analyse a binary and ADA is available or no other tool was named. Not for the Ada programming language, accessibility law (ADA), or developing ADA itself.
---

# ADA: decompile and analyse binaries

The usual job is to open a program, find the functions that matter, decompile them, name what you learn, and decompile again until the code reads clearly. Do it with the ADA command line, `libada_disasm`. Decompiler output is a guess at the source, so check anything you report against the disassembly.

Everything here was run on ADA commit `7c946db` (2026-12-21), built on Windows with MinGW GCC, unless it says otherwise. If your build behaves differently, trust the build. Work on ADA itself is a different job: see `AGENTS.md`, `CONTRIBUTING.md` and `RULES.md` in its repo.

More detail, read when needed:
- `references/build.md`: building ADA, and fixing a build that cannot decompile.
- `references/decompiler-output.md`: how to read the output, known mistakes, per-platform results.
- `references/automation.md`: JSON batches, saved state, Python, MCP.

## 1. Find ADA and check the decompiler

If `local.md` exists next to this file, read it first: it says where ADA is on this machine. Otherwise look for `libada_disasm` (`.exe` on Windows) on `PATH`, in `$ADA_CLI`, and in the `build/` folder of any ADA checkout. If there is none, build it (`references/build.md`). Don't update or rebuild a checkout the user is working in; use a separate clone.

```sh
export PATH="/path/to/mingw64/bin:$PATH"                 # MinGW builds: its libstdc++ first, or the CLI exits 127 silently
ADA=/path/to/ADA/build/libada_disasm
export SLEIGHHOME=/path/to/ADA/build/ghidra_sleigh_home   # on Windows use C:/... form
export ADA_CLI="$ADA" ADA_LIBRARY=/path/to/ADA/build/ada.dll   # for adapy; libada.so on Linux
export ADA_SYMBOL_CACHE=/path/to/scratch/symbols          # optional: keep caches out of the profile
```

**Test it on a known function** before trusting anything. Take any address from the first command and pass it to the second:

```sh
"$ADA" --functions some.exe
"$ADA" --decompile 0x140001160 some.exe
```

| Result | Meaning |
|---|---|
| C code after `/* decompiled via Ghidra (...) */` | The decompiler works. |
| `language not available` | `SLEIGHHOME` is unset or wrong. |
| `decompiler worker crashed` on every function | Bad MinGW build, see `references/build.md`. |
| Exit 127 and no output (Windows) | A DLL is missing. Put the `bin` folder of the compiler that built ADA first on `PATH`. |
| `decompiler not built` | Rebuild with `--sleigh`. Until then only disassembly works. (message taken from the source) |

**Version:** there is no `--version`. Record `git -C <checkout> rev-parse HEAD`, and the SHA-256 of the executable if it may not match the checkout.

## 2. Identify the file first

```sh
"$ADA" --autopsy app.exe      # sha256, format, arch, entry, compiler, packer, libraries, sections
```

The type of application decides whether ADA is the right tool:

| Application | What to do | Basis |
|---|---|---|
| Native PE (EXE, DLL), x86-64 and x86 | Use ADA. | tested |
| ELF x86-64; `.so` for arm64 and arm32 | Use ADA. | tested |
| Mach-O arm64 | Use ADA. | tested on a dylib |
| Mach-O x86-64 | Use ADA for disassembly. Decompiled arguments are wrong (wrong calling convention). | tested |
| `.o` / `.obj` | Link it first (`-shared` is enough). ADA does not resolve relocations, so the C is garbage. | tested on ELF and Mach-O arm64 |
| .NET (`lang: C#/.NET`, `compiler: CLR`) | Use a .NET decompiler such as ILSpy. ADA only shows `_CorExeMain()`. An app's `.exe` can be a native launcher, so also check the `.dll` with the same name. | recognition tested |
| Android APK | It is a ZIP. Extract `classes*.dex` and `lib/<abi>/*.so`. Use ADA on the `.so` files and `jadx -d out app.apk` for the Java code. ADA can list DEX classes (`-C`) and disassemble methods, but not decompile them without its jadx bridge, which does not compile at this commit. | tested |
| Electron (`resources/app.asar`) | The program is JavaScript in the archive: unpack it with an asar tool. Use ADA only on native `.node` modules. | not tested |
| Go | ELF: names are recovered, but arguments and values are unreliable. PE: no names. | tested |
| Rust, C++ | Use ADA. Virtual calls stay as calls through a table slot. Rust names come from the PDB and are mangled: `--demangle <name>`. | tested |
| Packed (`packer:` is not `none`) | Unpack first; otherwise you decompile the unpacker. | not tested |

**Check that the output makes sense.** For a file it doesn't recognise as a program, `--functions` prints a hex dump and still exits 0.

## 3. Find the functions that matter

`F` is the file. Save big listings to a file and search that, because `--functions` on a small static EXE is already 545 lines.

```sh
"$ADA" --functions F > funcs.txt                         # address, size, name, guessed prototype
"$ADA" --data --data-kind cstr --data-xrefs F            # strings in use, then "from" addresses for each
"$ADA" --data --data-kind wstr --data-xrefs F            # UTF-16 strings, common in Windows programs
"$ADA" --callgraph F > calls.txt                         # caller -> callee, by name
"$ADA" --search "44 59 45 4b" F                          # bytes, ? is a wildcard; little-endian
"$ADA" headless -c '{"cmd":"strings","filter":"key"}' F  # plain and UTF-16
"$ADA" headless -c '{"cmd":"imports","filter":"Debug"}' F
"$ADA" headless -c '{"cmd":"xrefs","to":"0x14001fdac"}' F # who uses this string, import or function
"$ADA" headless -c '{"cmd":"symbols"}' F                 # includes DLL exports, marked "sym."
```

Good ways in, best first:
- **Strings.** Find an error message or format string, get its xrefs, and look up which function in `funcs.txt` contains the `from` address (the last one that starts at or below it).
- **Imports.** Do the same with the address of an API that does the thing you care about (files, network, crypto, `IsDebuggerPresent`).
- **Exports** for a DLL or `.so`.
- **Entry point.** The entry in `--autopsy` is the C runtime's startup, not `main`. Follow its calls, or start from a string `main` uses.

For more than a few lookups use one `headless` batch: it analyses once and answers everything (`references/automation.md`). Its `function` command lists callers and callees.

**Use the `headless` xrefs, not `--xrefs`.** `--xrefs` only knows calls and jumps. For a string or a Windows import it says `no xrefs found`, although the code uses it.

**Addresses** are virtual addresses, image base included. For a report, RVA = address minus `baddr` from `--autopsy`.

## 4. Decompile

```sh
"$ADA" --decompile 0x140001160 F > dispatch.c            # one function
"$ADA" --function  0x140001160 F                         # its disassembly
"$ADA" --decompile-all all.c --jobs 6 F                  # every function into one file
"$ADA" --no-anal --decompile 0x140001160 F               # second opinion, see below
```

- **Pass the exact start address** from `--functions`. An address inside a function is decompiled as if it began there, without a warning. A name works too, unless several functions share it (`is ambiguous`, exit 2).
- **Every command analyses the file again.** Nothing is kept between runs.
- **Decompile important functions a second time with `--no-anal`.** The normal run trusts the prototypes ADA guessed (shown by `--functions`), and they are often wrong. If it guessed `void`, the decompiler deletes everything that only computes the return value, without a warning: in one test a whole hash function became an empty loop. `--no-anal` skips the guess and showed the hash. It is also faster (6 s instead of 46 s on a 3.9 MB EXE), but you lose names, inlined strings, PDB and DWARF.
- **`--decompile-all` is for searching, single `--decompile` for reading.** On PE files the bulk output loses switches and string literals that the single command shows. It exits 0 even when functions failed, so read the last line on stderr: `1877 functions, 1874 decompiled, 3 failed`.
- **Exit codes:** 2 means the name was not found or is ambiguous, 3 means decompiling failed. The reason is on stderr.
- **Random crash (exit 139) with a PDB:** add `--no-isolate`. It failed in 23 of 60 runs without the flag and in none of 35 with it.

## 5. Improve the output

This makes the biggest difference. Real names, structs and prototypes turn `a1[5] = a1[5] | 0x10` into `s->flags = s->flags | 0x10`, and correct callers as well.

**Use existing symbols first.**
- **PDB:** `--symbol-path <folder> --no-symbol-download` makes the PDB in that folder available. Without it `--functions` ignores a PDB lying next to the file. Names come through; parameter types don't.
- **DWARF** in the file is used automatically and gives real prototypes.
- `--symbol-download` and a `srv*` path contact a symbol server. Ask before using them on a private binary.
- **An older or symbolised build of the same program:** `--port-from old.exe --port-out names.json new.exe` matches functions and gives each a confidence score. Copy the good names and prototypes into `notes.h` (below).

**Then add your own**, with the script in this skill. Write what you worked out as plain C, with the address of each item:

```c
/* notes.h */
struct packet  { unsigned int magic; unsigned short kind, len; unsigned char body[56]; };
struct session { int id; char name[16]; unsigned int flags; int (*on_msg)(const struct packet *); };

ADA_FUNC(0x1400010d0) int check_key(const char *key);
ADA_FUNC(0x140001160) int dispatch(struct session *s, const struct packet *p);
ADA_DATA(0x140025b48) int packet_count;
```

```sh
python <skill>/scripts/annotate.py app.exe notes.h -o app.ada.exe
"$ADA" --decompile dispatch app.ada.exe
```

Before and after, real output:

```c
xunknown8 fn_0000000140001160(int4 *a1,int4 *a2,uint64_t a3,uint32_t a4)
  if (*a2 == 0x4b455944) { switch ((int2)a2[1]) { case 0: a1[5] = 0; ...

int dispatch(session *s,packet *p)
  if (p->magic == 0x4b455944) { switch (p->kind) { case 0: s->flags = 0; ...
```

- **Why a script:** ADA's own ways of adding names don't reach the decompiler. Renames made in `headless`, Python or MCP don't show up in `--decompile`, and `--type-lib` only changes `--functions`, although `--help` says otherwise. ADA does read symbols and DWARF from the file, so the script puts your notes there.
- **`notes.h` is your project file.** Keep it, grow it, and always regenerate from the original binary. The script never changes the original.
- **The copy is only for reading.** An annotated EXE no longer starts, its hash differs, and bytes for a report must come from the original.
- **Name library functions too** (`puts`, `strlen`, `memcpy`). In a statically linked program, this clears up many callers at once.
- **Give every struct and union a tag and use it as `struct item`**, not through a `typedef` or without a name. ADA rejects a struct that contains a typedef'd or unnamed one, and its fields stay pointer arithmetic. After decompiling, read stderr: `2 structures installed, 0 rejected` is what you want, and `structure X not installed` names the one to rewrite.
- **Use fixed-size types** (`#include <stdint.h>` works, other system headers may not). Write Windows `wchar_t` as `uint16_t`. Check struct offsets against the disassembly.
- It works on PE and ELF (x86, x86-64, arm32, arm64 were tested). It needs LLVM (`clang`, `ld.lld`, `llvm-objcopy`), plus GNU `objcopy` for PE. It refuses files that already have DWARF.

Repeat: decompile, name what is now obvious, regenerate, and decompile the callers.

## 6. Check it against the disassembly

The control flow is usually right. Values, types and argument lists are where it goes wrong, sometimes without any warning. In another test `printf("...", g_seen, s.flags)` was decompiled as `printf("...", g_seen, 0)`, because ADA missed that a callee had changed `s`. It happened even with full DWARF, and annotating the callee did not fix it.

Before you rely on a line, look at `--function <address>` and check:
- **A `void` function, an empty loop, or a caller that tests a variable nobody set**: the return value was lost. Compare with `--no-anal`, then annotate the function with its real return type.
- **A constant argument or return value**: is it really loaded as a constant, or from memory?
- **Struct offsets and field sizes**: does `[rcx+14h]` match your field?
- **Extra parameters**: PE functions often get unused `a3` and `a4`. Look at what the callers set.
- **`fn_...()` with no arguments, `unaff_*`, `in_*`, `CONCAT..`, `do {} while (true)`, `Could not recover jumptable`**: the decompiler lost track. `references/decompiler-output.md` explains each.

If the result decides something important, test the idea: rewrite the function and compare results with known inputs, or get a second opinion from Ghidra, IDA or `objdump`. ADA's decompiler is based on Ghidra, so agreement with Ghidra is weak evidence and the disassembly is better.

Don't run an unknown binary to check it unless the user agreed and it is isolated.

## 7. Large files

Measured on a desktop PC; use it for the order of size only.

| File | Command | Time | Output |
|---|---|---|---|
| 157 KB EXE, 545 functions | `--decompile` one | 5.6 s | |
| same | `--decompile-all --jobs 6` | 28 s | 572 KB |
| 3.9 MB EXE, 4816 functions | `--functions` | 31 s | 475 KB |
| same | `--decompile` one | 46 s | |
| same | `--decompile-all --jobs 6` | stopped after 9 min with 3349 done | 8.6 MB so far |

- Send output to files and read only the parts you need. Never print a full decompile into the conversation.
- Start with strings, imports and `--no-anal --decompile`. Run `--decompile-all` in the background, once, and search the result. Memory reached about 1 GB in the run above.
- If you stop ADA early, also stop its `ada_decomp_worker` process. It kept running after the CLI was killed.
- For many questions, save the analysis once with `state_save` and reload it (`references/automation.md`). The decompiler can't use a saved state.
- ADA's changelog gives 8.34 GiB peak memory for a program with 596,693 functions (not tested here). Check free memory before opening something that size.

## 8. When to use something other than the CLI

- **`headless` (JSON)**: many lookups on one file, or output for a script. It cannot decompile.
- **Python (`adapy`)**: logic over functions, xrefs and strings, such as "every function that uses this string and calls that import". It cannot decompile either.
- **MCP server**: when a client already has it set up, or for a long interactive session on a big file, since the file stays open. Its `decompile` runs the CLI, so section 5 still applies.

## 9. Report

Give the reader enough to check each claim:
- **File:** name and SHA-256 of the original. **Tool:** ADA commit.
- **Location:** module and RVA for each finding, such as `keyd.exe+0x1160`. Addresses change between builds, and names you made up mean nothing to others.
- **Evidence:** the few instructions or the string that prove it, not only decompiled C.
- **Certainty:** say what you confirmed in the disassembly, what is only decompiler output, and what you guessed. Mark names as yours or from symbols.
- Include `notes.h` if the user may continue the work.
