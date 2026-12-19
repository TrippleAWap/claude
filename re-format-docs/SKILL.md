---
name: re-format-docs
description: Use whenever reverse engineering produces knowledge about a binary file format, wire/network protocol, packet, struct, enum, opcode table, flag set, or memory layout — decompiling, reading hex dumps or captures, writing a parser — and that knowledge must be written down. Forces every enum and structure into compiled, offset-checked C++ definitions with sources, status tags and a worked hex example. Also use when auditing or cleaning up existing RE notes.
---

# Clean documentation for reverse-engineered formats

RE findings rot when they live in chat, commit messages or scattered notes. Every
enum, struct and byte layout you learn goes into a **format reference page** as a
**compilable C++ definition**, in the same change that teaches the code about
it. If code parses a field that no page documents, the work is not done.

C++ is the notation because most readers already speak it, it can be pasted
into tools (ImHex, IDA, Ghidra, 010 Editor all import C-style structs), and the
checker compiles it — so documented offsets and sizes are verified, not trusted.

## Where it goes

- Use the project's existing format-reference directory and conventions if it
  has one (check CLAUDE.md, a project skill, `docs/formats/`, `docs/spec/`).
  Project conventions override this skill.
- Otherwise create `docs/formats/` with a `README.md` index (links in stack
  order — pages compile in that order) and one page per format or layer.
  Keep investigation logs and dated captures elsewhere (e.g. `docs/notes/`).
- The vocabulary header is `<skill dir>/include/format_prelude.hpp`. Copy it to
  `docs/formats/include/format_prelude.hpp` if the project needs extra types;
  the checker prefers the project copy.

## Ground truth order

1. A recorded capture, sample file, or test vector.
2. The tested implementation in the repo.
3. Decompiled / disassembled target code (cite function + address/RVA).
4. Public third-party notes (cite the URL).

Never invent a value. Unknown = `TODO`, saying what is missing.

## Required page layout (in this order)

1. `# <Format name>` + one paragraph: what it is, where it sits, what is out of
   scope and where that lives.
2. `## Conventions` — byte order, string encoding, alignment, bit numbering.
3. `## Overview` — nesting outline or layer diagram (code block).
4. `## Enums` — one `### enum <Name>` per enum.
5. `## Structures` — one `### struct <Name>` per structure.
6. `## Worked example` — a real hex dump annotated field by field with decoded
   values; cite where the bytes came from. Redact secrets/identifiers.
7. `## Implementation map` — table: type → `path:line` of the parser.
8. `## Open questions` — every `TODO` / `[uncertain]` item and disagreement.

Each `### enum X` / `### struct X` section = a `Source: \`path:line\`` line + a
```cpp block defining exactly that name.

## The C++ dialect (from format_prelude.hpp)

- Types `u8 u16 u32 u64 i8 … f16 f32 f64`. **Byte order is in the type name**:
  `be32`, `le16`, `bei32` (signed BE), `lef32` (LE float)…
- Structs are packed (`#pragma pack(1)`). Padding is explicit
  (`u8 pad[3];`) or `ALIGN(n)`.
- Variable/conditional members: `VAR(type, name, count-or-condition)`:
  `VAR(u8, payload, length - 12);`, `VAR(varint, count);`,
  `VAR(be32, crc, "present if flags & 0x2");`, `VAR(le64, size, "version >= 22");`.
  Variable primitives: `varint`, `zigzag_varint`, `cstring`, `utf8`.
- Bit-packed: C bitfields with `// bits a..b` and the bit order in Conventions.
- Names are unique across all pages (one translation unit). Prefix generic
  names (`PhotonHeader`, not `Header`). Heading name == C++ name.

~~~markdown
### enum CommandType
Source: `src/proto/command.rs:24`.

```cpp
enum class CommandType : u8 {
    Ack      = 1, // acknowledges a reliable command; struct Ack
    Connect  = 2, // opens the connection
    Unknown9 = 9, // [uncertain] seen in capture X, purpose unknown
};
```

### struct CommandHeader
Source: `src/proto/command.rs:251`.

```cpp
struct CommandHeader { // size: 12
    CommandType command_type; // 0x00
    u8    channel_id;         // 0x01  0xFF = control channel
    u8    flags;              // 0x02  CommandFlags
    u8    reserved;           // 0x03
    bei32 length;             // 0x04  whole command incl. header
    bei32 reliable_seq;       // 0x08
};

struct SendReliable {
    CommandHeader header;     // 0x00
    VAR(u8, payload, header.length - 12);
};
```
~~~

Rules the checker enforces:

- `enum class Name : <type>` always. Flag sets use mask values (`= 0x04`).
  Version/era-dependent values: current enum first, historic in `<Name>Hist…`.
- A fixed member's comment **starts with its hex offset** → becomes
  `static_assert(offsetof(...))`. Fixed structs put `// size: N` on the
  opening line → `static_assert(sizeof(...))`.
- After the first `VAR`/`ALIGN`, no more offset comments (wire order only).
- Keyed containers (dictionaries, property bags): a struct of
  `VAR(<type>, <key name>, "key 4, required")` entries.
- Status: unmarked = confirmed; otherwise `[uncertain] <why>` or `TODO <what>`.
- Quantized values: put the decode formula in the comment.

## Workflow

1. List every enum and struct the code (or your notes) knows for the format —
   that list is the page's table of contents.
2. Write each one as above, cross-checking values against code and a vector.
   Code vs. doc conflict: code wins unless a newer capture says otherwise;
   record it in Open questions either way.
3. Build the worked example from real bytes, decoded with the project's parser
   where possible.
4. Update the index README.
5. From the repo root: `python <skill dir>/scripts/check_format_docs.py <docs dir>`
   (needs `clang++`). Fix until it reports 0 problems; report that line.

## Red flags — stop and fix

- A field described only in prose, or a struct member with no offset comment
  before any `VAR`.
- An enum value used in code that is missing from the page (grep the constants).
- "Probably", "seems to" without `[uncertain]` and a reason.
- A worked example built from made-up bytes.
- The same type defined on two pages (reference it by name instead).
