#!/usr/bin/env python3
"""Lint and compile docs/formats/*.md.

Each page documents enums and structs as ```cpp blocks (see
the re-format-docs skill). This script:

  * checks the required H2 sections exist, in order;
  * checks every `### enum X` / `### struct X` heading has a
    `Source: <backtick>path:line<backtick>` that exists, and a ```cpp block defining X
    (enums with an explicit underlying type; fixed structs with `// size: N`);
  * compiles every ```cpp block of every page, in index order, after
    include/format_prelude.hpp with `clang++ -std=c++20 -fsyntax-only`;
  * turns offset comments (`u32 len; // 0x04 ...`) into
    static_assert(offsetof(...)) and `struct X { // size: 12` into
    static_assert(sizeof(X) == 12), so documented offsets are verified.

Usage (from the repo root): python <skill>/scripts/check_format_docs.py [docs/formats]
Exit status 0 = clean, 1 = problems found.
"""
from __future__ import annotations

import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path.cwd().resolve()
SKILL_DIR = Path(__file__).resolve().parent.parent
REQUIRED_H2 = [
    "Conventions",
    "Overview",
    "Enums",
    "Structures",
    "Worked example",
    "Implementation map",
    "Open questions",
]
SOURCE_RE = re.compile(r"Source:\s*`([^`:]+):(\d+)`")
OPEN_RE = re.compile(r"^\s*(?:(?:typedef\s+)?(struct|union)|enum(?:\s+class)?)\s+(\w+)\b[^;{]*\{(.*)$")
ANON_RE = re.compile(r"^\s*(struct|union)\s*\{")
MEMBER_RE = re.compile(
    r"^\s*[\w:<>]+\s+(\w+)\s*(?:\[[^\]]*\])?\s*;\s*//\s*(0x[0-9A-Fa-f]+)\b"
)
SIZE_RE = re.compile(r"//\s*size:\s*(0x[0-9A-Fa-f]+|\d+)\b")


def page_order(docs: Path) -> list[Path]:
    pages = {p.name: p for p in docs.glob("*.md") if p.name != "README.md"}
    order: list[Path] = []
    readme = docs / "README.md"
    if readme.is_file():
        for name in re.findall(r"\]\(([\w.-]+\.md)\)", readme.read_text(encoding="utf-8")):
            if name in pages and pages[name] not in order:
                order.append(pages[name])
    order += sorted(p for p in pages.values() if p not in order)
    return order


def cpp_blocks(lines: list[str]) -> list[tuple[int, list[str]]]:
    """(first content line number, 1-based; content lines) per ```cpp block."""
    out, i = [], 0
    while i < len(lines):
        if re.match(r"^```(cpp|c\+\+|c)\s*$", lines[i].strip()):
            start, body = i + 2, []
            i += 1
            while i < len(lines) and lines[i].strip() != "```":
                body.append(lines[i])
                i += 1
            out.append((start, body))
        i += 1
    return out


def asserts_for(block: list[str], start: int) -> list[tuple[int, str]]:
    """Generate (md line, static_assert) from offset/size comments."""
    out: list[tuple[int, str]] = []
    stack: list[dict] = []  # {name, is_struct, var_seen}
    for k, line in enumerate(block):
        ln = start + k
        code = line.split("//", 1)[0]
        m = OPEN_RE.match(line)
        if m:
            kind, name = m.group(1), m.group(2)
            is_struct = kind in ("struct", "union")
            qual = "::".join([f["name"] for f in stack if f["name"]] + [name])
            stack.append({"name": name, "struct": is_struct, "var": False, "depth": 1})
            sz = SIZE_RE.search(line)
            if is_struct and sz:
                out.append((ln, f"static_assert(sizeof({qual}) == {sz.group(1)}, \"{qual}: documented size\");"))
            # Braces closed on the same line (one-line definitions).
            if code.count("}") >= code.count("{"):
                stack.pop()
            continue
        if ANON_RE.match(line):
            stack.append({"name": None, "struct": True, "var": True, "depth": 1})
            continue
        if stack:
            if re.match(r"^\s*(VAR|ALIGN)\s*\(", line):
                stack[-1]["var"] = True
            mm = MEMBER_RE.match(line)
            top = stack[-1]
            if mm and top["struct"] and top["name"] and not top["var"]:
                qual = "::".join(f["name"] for f in stack if f["name"])
                out.append((ln, f"static_assert(offsetof({qual}, {mm.group(1)}) == {mm.group(2)}, \"{qual}::{mm.group(1)}: documented offset\");"))
            opens, closes = code.count("{"), code.count("}")
            top["depth"] += opens - closes
            while stack and stack[-1]["depth"] <= 0:
                carry = stack.pop()["depth"]
                if stack and carry < 0:
                    stack[-1]["depth"] += carry
    return out


def check_page(path: Path) -> list[str]:
    errs: list[str] = []
    lines = path.read_text(encoding="utf-8").splitlines()
    rel = path.relative_to(ROOT).as_posix()

    h2 = [l[3:].strip() for l in lines if l.startswith("## ")]
    pos = -1
    for want in REQUIRED_H2:
        idx = next((i for i, h in enumerate(h2) if h.lower().startswith(want.lower())), None)
        if idx is None:
            errs.append(f"{rel}: missing section '## {want}'")
        elif idx < pos:
            errs.append(f"{rel}: section '## {want}' out of order")
        else:
            pos = idx

    i = 0
    while i < len(lines):
        m = re.match(r"^### (enum|struct) (\w+)", lines[i])
        if not m:
            i += 1
            continue
        kind, name = m.groups()
        where = f"{rel}:{i + 1} {kind} {name}"
        j = i + 1
        while j < len(lines) and not lines[j].startswith("#"):
            j += 1
        section = "\n".join(lines[i + 1 : j])

        srcs = SOURCE_RE.findall(section)
        if not srcs:
            errs.append(f"{where}: no 'Source: `path:line`'")
        for p, ln in srcs:
            f = ROOT / p
            if not f.is_file():
                errs.append(f"{where}: source file not found: {p}")
            else:
                n = sum(1 for _ in f.open(encoding="utf-8", errors="replace"))
                if int(ln) > n:
                    errs.append(f"{where}: {p}:{ln} past end of file ({n} lines)")

        code = "\n".join("\n".join(b) for _, b in cpp_blocks(lines[i + 1 : j]))
        if kind == "enum":
            if not re.search(rf"\benum\s+(class\s+)?{name}\s*:\s*\w+", code):
                errs.append(f"{where}: no ```cpp `enum class {name} : <type>` definition")
        else:
            dm = re.search(rf"^\s*(struct|union)\s+{name}\b[^;\n]*\{{(.*)$", code, re.M)
            if not dm:
                errs.append(f"{where}: no ```cpp `struct {name} {{` definition")
            else:
                body_start = dm.end()
                body = code[body_start:]
                # Fixed-size structs must state their size.
                depth, end = 1, len(body)
                for idx, ch in enumerate(body):
                    depth += ch == "{"
                    depth -= ch == "}"
                    if depth == 0:
                        end = idx
                        break
                if not re.search(r"\b(VAR|ALIGN)\s*\(", body[:end]) and not SIZE_RE.search(dm.group(0)):
                    errs.append(f"{where}: fixed-size struct needs `// size: N` on its opening line")
        i = j
    return errs


def compile_all(pages: list[Path], prelude: Path) -> list[str]:
    clang = shutil.which("clang++") or shutil.which("clang")
    if not clang:
        return ["clang++ not found: cannot compile the ```cpp blocks"]
    tu = [f'#include "{prelude.as_posix()}"']
    asserts: list[str] = []
    for p in pages:
        rel = p.relative_to(ROOT).as_posix()
        lines = p.read_text(encoding="utf-8").splitlines()
        for start, body in cpp_blocks(lines):
            tu.append(f'#line {start} "{rel}"')
            tu.extend(body)
            for ln, a in asserts_for(body, start):
                asserts.append(f'#line {ln} "{rel}"')
                asserts.append(a)
    src = "\n".join(tu + asserts) + "\n"
    r = subprocess.run(
        [clang, "-x", "c++", "-std=c++20", "-fsyntax-only", "-ferror-limit=0",
         "-Wno-pragma-pack", "-Wno-unused-value", "-"],
        input=src.encode("utf-8"), capture_output=True, timeout=120,
    )
    if r.returncode == 0:
        return []
    stderr = r.stderr.decode("utf-8", "replace")
    return [l for l in stderr.splitlines() if ": error:" in l] or [stderr.strip()]


def main() -> int:
    docs = ROOT / (sys.argv[1] if len(sys.argv) > 1 else "docs/formats")
    pages = page_order(docs)
    if not pages:
        print(f"no format docs under {docs}")
        return 1
    prelude = docs / "include" / "format_prelude.hpp"
    if not prelude.is_file():
        prelude = SKILL_DIR / "include" / "format_prelude.hpp"
    errs: list[str] = []
    for p in pages:
        errs += check_page(p)
    errs += compile_all(pages, prelude)
    for e in errs:
        print(e)
    print(f"{len(pages)} files, {len(errs)} problems")
    return 1 if errs else 0


if __name__ == "__main__":
    sys.exit(main())
