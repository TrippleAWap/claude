# Claude skills

Personal [Claude Code skills](https://docs.claude.com/en/docs/claude-code/skills). Each folder is one skill (`<name>/SKILL.md` plus its scripts).

| Skill | What it does |
|---|---|
| [ada](ada/SKILL.md) | Decompiles and analyses programs (EXE, DLL, ELF, .so, Mach-O) with the ADA command line: find the functions that matter, decompile, check against the disassembly. `scripts/annotate.py` puts your names, prototypes and structs into a copy of the file so the decompiled C uses them. Needs a built ADA, plus LLVM and GNU objcopy for the script. |
| [mockup-sheet](mockup-sheet/SKILL.md) | Builds HTML mockups of a UI in several variants, screenshots them with headless Chrome/Edge, and lays them out on one labelled contact-sheet PNG. Needs Node 22+ and Chrome, Edge or Chromium. |
| [re-format-docs](re-format-docs/SKILL.md) | Writes reverse-engineered binary formats, protocols and memory layouts as plain C++ headers of complete structs: fixed layouts packed with offset comments and `static_assert`s, variable data as `std::vector`/`std::string`/`std::optional` members with the encoding in comments. Special cases (pointers/vtables, unions, versioned layouts, opcode protocols and WebSocket channels, HTTP/JSON APIs, state machines, checksums) in `references/cases.md`. Compile-time checks of real example bytes, a C core for Ghidra, evidence tags, and `scripts/sample-check.mjs` to run every sample through the layout. On request, a single-file docs site from the headers (`references/site.md`, `assets/site-template.html`, `scripts/site-check.mjs`, `scripts/export-check.mjs`). |
| [research](research/SKILL.md) | Finds the best way and the standard practice for a technical task: compares options on speed, memory, deps and safety with labelled numbers, runs benchmarks, brainstorms untested approaches, uses unbiased subagents. Chat answer, plus a saved report for big questions. |

## Install

All skills, for every project (clone into your personal skills folder):

```sh
git clone https://github.com/TrippleAWap/claude-skills ~/.claude/skills
```

If `~/.claude/skills` already exists, clone elsewhere and copy the skill folders you want into it.

One skill: copy its folder to `~/.claude/skills/<name>/` (all projects) or `<project>/.claude/skills/<name>/` (one project). Start a new Claude Code session to pick it up.
