#!/usr/bin/env python3
"""Put your names, prototypes and structs into a COPY of a PE or ELF file, so
that `libada_disasm --decompile` uses them.

    python annotate.py target.exe notes.h -o target.ada.exe

notes.h is ordinary C. Types go in as usual; mark what you identified with the
address ADA printed for it:

    struct packet { unsigned magic; unsigned short kind, len; };
    ADA_FUNC(0x140001160) int dispatch(struct session *s, const struct packet *p);
    ADA_DATA(0x140025b48) int packet_count;

ADA reads symbols and DWARF from the image itself. This compiles the notes into
DWARF at those addresses with clang, and adds the DWARF and a symbol per
function to the copy. The copy is for analysis only: do not run or ship it.

Needs clang, ld.lld and llvm-objcopy (LLVM), plus GNU objcopy for PE files.
"""
import argparse
import re
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

DEBUG_SECTIONS = (".debug_info", ".debug_abbrev", ".debug_str", ".debug_line")
PE_TRIPLES = {0x8664: "x86_64-pc-windows-elf", 0x14C: "i686-pc-windows-elf"}
ELF_TRIPLES = {
    62: "x86_64-linux-gnu",
    3: "i686-linux-gnu",
    183: "aarch64-linux-gnu",
    40: "arm-linux-gnueabi",
}
FUNC = re.compile(r"ADA_FUNC\(\s*(0x[0-9a-fA-F]+)\s*\)\s*([^;{]*?\b([A-Za-z_]\w*)\s*\([^;{]*\))\s*;", re.S)
DATA = re.compile(r"ADA_DATA\(\s*(0x[0-9a-fA-F]+)\s*\)\s*([^;=]*?\b([A-Za-z_]\w*)\s*(?:\[[^;]*\])?)\s*;", re.S)


TYPE = re.compile(r"\b(typedef\s+)?(struct|union)\b([^{};()]*)\{")
COMMENT = re.compile(r"/\*.*?\*/|//[^\n]*", re.S)


def order_types(text):
    """Make DWARF list the types in the order the notes define them.

    clang lists a type when something first refers to it, so an outer struct comes
    before the struct inside it. ADA then rejects the inner one ("structure item
    not installed") and its fields stay pointer arithmetic. One discarded variable
    after each definition fixes the order, on the same line to keep line numbers.
    """
    plain = COMMENT.sub(lambda m: re.sub(r"[^\n]", " ", m[0]), text)
    out, done, pos = [], 0, 0
    while m := TYPE.search(plain, pos):
        depth, i = 1, m.end()
        while depth and i < len(plain):
            depth += {"{": 1, "}": -1}.get(plain[i], 0)
            i += 1
        end = plain.find(";", i)
        if depth or end < 0:
            break
        tag = re.search(r"([A-Za-z_]\w*)\s*$", m[3])
        alias = re.fullmatch(r"\s*([A-Za-z_]\w*)\s*", plain[i:end]) if m[1] else None
        name = f"{m[2]} {tag[1]}" if tag else alias and alias[1]
        pos = end + 1
        if name:
            out += [text[done:pos], f' static {name} ada_order_{pos} __attribute__((used, section(".ada_order")));']
            done = pos
    return "".join(out) + text[done:]


def run(tool, *args):
    exe = shutil.which(tool)
    if not exe:
        sys.exit(f"error: {tool} is not on PATH")
    done = subprocess.run([exe, *map(str, args)], capture_output=True, text=True)
    if done.returncode:
        sys.exit(f"error: {tool} failed:\n{done.stderr.strip()}")


def read_pe(d):
    pe = struct.unpack_from("<I", d, 0x3C)[0]
    if d[pe:pe + 4] != b"PE\0\0":
        sys.exit("error: not a PE file")
    machine, count = struct.unpack_from("<HH", d, pe + 4)
    symtab, symcount = struct.unpack_from("<II", d, pe + 12)
    opt_size = struct.unpack_from("<H", d, pe + 20)[0]
    opt = pe + 24
    wide = struct.unpack_from("<H", d, opt)[0] == 0x20B
    base = struct.unpack_from("<Q", d, opt + 24)[0] if wide else struct.unpack_from("<I", d, opt + 28)[0]
    sections = []
    for i in range(count):
        at = opt + opt_size + i * 40
        size, rva = struct.unpack_from("<II", d, at + 8)
        name = d[at:at + 8].rstrip(b"\0").decode("latin-1")
        if name[:1] == "/" and name[1:].isdigit():  # long name, kept in the string table
            start = symtab + symcount * 18 + int(name[1:])
            name = d[start:d.index(b"\0", start)].decode("latin-1")
        sections.append((name, base + rva, size))
    return PE_TRIPLES.get(machine), sections


def read_elf(d):
    wide = d[4] == 2
    if d[5] != 1:
        sys.exit("error: big-endian ELF is not supported")
    machine = struct.unpack_from("<H", d, 18)[0]
    if struct.unpack_from("<H", d, 16)[0] == 1:
        sys.exit("error: relocatable object; link it first, ADA does not resolve its relocations")
    shoff = struct.unpack_from("<Q", d, 40)[0] if wide else struct.unpack_from("<I", d, 32)[0]
    entsize, count, strndx = struct.unpack_from("<HHH", d, 58 if wide else 46)
    raw = []
    for i in range(count):
        at = shoff + i * entsize
        if wide:
            name, _, _, addr, off, size = struct.unpack_from("<IIQQQQ", d, at)
        else:
            name, _, _, addr, off, size = struct.unpack_from("<IIIIII", d, at)
        raw.append((name, addr, off, size))
    if not raw:
        sys.exit("error: the file has no section headers")
    names = raw[strndx][2]
    sections = []
    for name, addr, _, size in raw:
        end = d.index(b"\0", names + name)
        sections.append((d[names + name:end].decode("latin-1"), addr, size))
    return ELF_TRIPLES.get(machine), sections


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("image", type=Path)
    ap.add_argument("notes", type=Path)
    ap.add_argument("-o", "--output", type=Path, required=True)
    args = ap.parse_args()
    if args.output.resolve() == args.image.resolve():
        sys.exit("error: the output must be a new file")

    data = args.image.read_bytes()
    if data[:2] == b"MZ":
        is_pe, (triple, sections) = True, read_pe(data)
    elif data[:4] == b"\x7fELF":
        is_pe, (triple, sections) = False, read_elf(data)
    else:
        sys.exit("error: only PE and ELF files are supported")
    if not triple:
        sys.exit("error: unsupported architecture")
    has_dwarf = any(name.startswith((".debug_info", ".zdebug_info")) for name, _, _ in sections)
    if has_dwarf:
        sys.exit("error: the file already has DWARF; annotate the original file, not an annotated copy")

    text = order_types(args.notes.read_text(encoding="utf-8"))
    placed, symbols = [], []

    def section_of(addr, name):
        for sect, start, size in sections:
            if start and start <= addr < start + size:
                return sect, addr - start
        sys.exit(f"error: {name} at {addr:#x} is in no section of the image")

    def func(m):
        addr, decl, name = int(m[1], 16), m[2], m[3]
        sect, offset = section_of(addr, name)
        placed.append((f".text.ada{len(placed)}", addr))
        symbols.append(f"{name}={sect}:{offset:#x},function,global")
        return f'__attribute__((used,noinline,section("{placed[-1][0]}"))) {decl} {{ __builtin_trap(); }}'

    def var(m):
        addr, decl, name = int(m[1], 16), m[2], m[3]
        sect, offset = section_of(addr, name)
        symbols.append(f"{name}={sect}:{offset:#x},object,global")
        placed.append((f".data.ada{len(placed)}", addr))
        return f'__attribute__((used,section("{placed[-1][0]}"))) {decl};'

    source = DATA.sub(var, FUNC.sub(func, text))
    left = re.search(r"^\s*ADA_(FUNC|DATA)\b.*", source, re.M)
    if left:
        sys.exit(f"error: cannot parse: {left[0].strip()}")
    if not placed:
        sys.exit("error: no ADA_FUNC or ADA_DATA lines in the notes")
    if len({addr for _, addr in placed}) != len(placed):
        sys.exit("error: two notes use the same address")

    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        (tmp / "notes.c").write_text(f'#line 1 "{args.notes.name}"\n{source}', encoding="utf-8")
        places = "\n".join(f"{s} {a:#x} : {{ *({s}) }}" for s, a in sorted(placed, key=lambda p: p[1]))
        discard = "/DISCARD/ : { *(.eh_frame*) *(.ARM.*) *(.comment) *(.note*) *(.ada_order) }"
        (tmp / "notes.ld").write_text(f"SECTIONS {{\n{places}\n{discard}\n}}\n")
        run("clang", f"--target={triple}", "-g", "-gdwarf-4", "-O1", "-w", "-ffreestanding",
            f"-I{args.notes.resolve().parent}", "-c", tmp / "notes.c", "-o", tmp / "notes.o")
        run("ld.lld", "--noinhibit-exec", "--no-check-sections", "-e", "0",
            "-T", tmp / "notes.ld", tmp / "notes.o", "-o", tmp / "notes.elf")

        extra = []
        # A PE section needs an address of its own past the end of the image.
        spare = (max(start + size for _, start, size in sections) + 0xFFFF) & ~0xFFFF
        for name in DEBUG_SECTIONS:
            blob = tmp / name.strip(".")
            run("llvm-objcopy", f"--dump-section={name}={blob}", tmp / "notes.elf", tmp / "unused.elf")
            extra.append(f"--add-section={name}={blob}")
            if is_pe:
                extra += ["--change-section-address", f"{name}={spare:#x}",
                          "--set-section-flags", f"{name}=contents,readonly,debug,noload"]
                spare = (spare + blob.stat().st_size + 0xFFFF) & ~0xFFFF
        for symbol in symbols:
            extra += ["--add-symbol", symbol]
        if is_pe:
            run("objcopy", "--long-section-names=enable", *extra, args.image, args.output)
        else:
            run("llvm-objcopy", *extra, args.image, args.output)
    functions = [s for s, _ in placed if s.startswith(".text")]
    print(f"{args.output}: {len(functions)} function(s), {len(placed) - len(functions)} variable(s)")


if __name__ == "__main__":
    main()
