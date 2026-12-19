---
name: re-format-docs
description: Use whenever reverse engineering produces knowledge about a binary file format, wire/network protocol, packet, struct, enum, opcode table, flag set, or memory layout — decompiling, reading hex dumps or captures, writing a parser — and that knowledge must be written down. Writes it as a plain, compilable C++ header of complete structs and enum classes: fixed-size layouts packed with offset comments and static_asserts, variable-length data as std::vector/std::string/std::optional members, with encoding, provenance and status notes beside the fields. Also use when auditing or cleaning up existing RE notes or struct headers.
---

# Reverse-engineered formats as plain C++ headers

RE findings rot when they live in chat, commit messages or scattered notes. Everything
you learn about a layout goes into a **plain C++ header**, in the same change that
teaches the code about it: one `.hpp` per format or protocol layer, standard C++ only,
comments beside the fields where they add something. If code parses a field that no
header documents, the work is not done.

Every struct is **complete**: it has a real member for everything in the record, in
wire order, so it reads as the whole format and code can use it as the parsed model.
Nothing is left as prose or comments standing in for members.

C++ is the notation because most readers already speak it and a compiler verifies it.
The style follows well-known RE headers: per-member offset comments (pdbex, Vergilius),
provenance tags such as `rev` and `since` (phnt), and offset asserts for every member of
a fixed layout (Fuchsia's on-disk format headers).

## Where it goes

- Use the project's existing location and conventions if it has them (check CLAUDE.md,
  `docs/formats/`, `include/formats/`, a `formats/` dir beside the parser).
  Project conventions override this skill.
- Otherwise `docs/formats/<format>.hpp`, one file per format or layer. Lower layers
  are `#include`d by higher ones rather than redefined.
- Investigation logs and dated captures stay elsewhere (e.g. `docs/notes/`).

## Ground truth order

1. A recorded capture, sample file, or test vector.
2. The tested implementation in the repo.
3. Decompiled / disassembled target code (cite function + address/RVA).
4. Public third-party notes (cite the URL).

Never invent a value. If you don't know it, write `TODO` and say what's missing.

## File layout

```cpp
// <Format name>: one or two lines on what it is and where it sits.
// Out of scope: <what isn't here> (see <other file>).
// Byte order: little-endian unless a field says BE. Strings: UTF-8, not NUL-terminated.
// Sources: src/savefile.py, samples/slot2.gsav, glimmer.exe 1.7 (rev).
#pragma once
#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <vector>
#include "container.hpp"      // lower layer, if any

namespace gsav {              // one namespace per format: no name clashes

// enums, then fixed-size structs, then the structs that contain them

} // namespace gsav

// Example ...                // optional, real bytes only (see below)
```

## Enums

```cpp
// src/savefile.py:6, rev glimmer.exe sub_4012A0 (switch on kind)
enum class ItemKind : std::uint8_t {
    Weapon = 1,
    Armor  = 2,
    Potion = 3,
    Key    = 7,  // [uncertain] only in the parser, never seen in a save
};

// Bit mask; src/savefile.py:12
enum class SaveFlags : std::uint8_t {
    Hardcore    = 0x01,
    Compressed  = 0x02, // TODO never seen set; compression unknown
    HasChecksum = 0x08,
};
```

- Always `enum class Name : <fixed-width type>`. Flag sets get mask values (`0x04`)
  and the words "Bit mask" in the comment above.
- Values that changed between versions: current enum first, older ones in
  `<Name>V1`, `<Name>V2`… with a `// until <version>` note.

## Structs

There are two kinds, and which one a struct is depends only on its contents.

### Fixed-size structs: exact byte layout

Every member has a fixed size, so the struct *is* the bytes: it can be read straight
from the file and imported into IDA, Ghidra, ImHex or 010 Editor. Pack it and pin it.

```cpp
#pragma pack(push, 1)

// src/savefile.py:33
struct Item {                          // 0x04 bytes
    ItemKind      kind;                // 0x00
    std::uint8_t  quantity;            // 0x01
    std::uint16_t item_id;             // 0x02
};
static_assert(sizeof(Item) == 0x04);
static_assert(offsetof(Item, quantity) == 0x01);
static_assert(offsetof(Item, item_id)  == 0x02);

#pragma pack(pop)
```

- Wrap in `#pragma pack(push, 1)` / `pop`; any gap is a named member
  (`std::uint8_t pad[3]; // 0x05 alignment`), never implicit.
- Every member gets its hex offset comment, the opening line states the size, and
  below the struct go `static_assert(sizeof)` plus one `static_assert(offsetof)` per
  member after the first. The comment is for reading; the assert keeps it honest.
- Fixed arrays are fine here (`std::uint8_t hash[20];`, `char magic[4];`).

### Structs with variable-length data: complete model in wire order

When a record has a length-prefixed string, a counted list, an optional or
version-dependent field, it can't be a byte overlay, but it still gets every member.
Use standard containers and put the encoding in the comment:

```cpp
// src/savefile.py:19
struct Save {                                // variable size; parse in member order
    std::array<char, 4>          magic;          // 0x00 "GSAV"
    std::uint16_t                version;        // 0x04 3 = glimmer 1.5+
    std::uint8_t                 flags;          // 0x06 SaveFlags
    std::uint8_t                 slot;           // 0x07
    std::uint32_t                play_seconds;   // 0x08
    std::int16_t                 pos_x;          // 0x0C tile coords
    std::int16_t                 pos_y;          // 0x0E tile coords
    std::uint16_t                hp_packed;      // 0x10 bits 11-0 hp, bits 15-12 max_hp_level; max hp = (level + 1) * 100
    std::uint32_t                gold;           // 0x12
    std::string                  name;           // 0x16 u8 byte length, then UTF-8 bytes
    std::vector<Item>            items;          // u16 count, then count x Item
    std::optional<std::uint64_t> saved_at;       // only if version >= 3; unix seconds
    std::optional<std::uint32_t> checksum;       // only if flags & HasChecksum; CRC-32 of all preceding bytes
};
```

- **Members in wire order**, one per field, so reading the struct top to bottom is
  reading the file. Not packed, no `static_assert`s: the containers have their own size.
- **Offsets** on every member up to and including the first variable one; after that
  the position depends on the data, so the comment starts with the encoding instead.
- **Encoding in the comment**, in this vocabulary so it's unambiguous:
  - `u8 byte length, then UTF-8 bytes` / `NUL-terminated` / `UTF-16LE, u16 char count`
  - `u16 count, then count x Item` / `varint count, then …` / `until end of record`
  - `only if <condition>` for `std::optional`, `since <version>` when it's a version
  - `BE` / `LE` when a field differs from the file's default byte order
- **Fold counts and lengths into the container** when they sit directly before it
  (`name` above has no separate `name_len`). Keep them as members when they're stored
  somewhere else (`std::uint32_t entry_count; // 0x10 count for entries below`), and
  have the container's comment name that member: `count = entry_count`.
- **Type choice:** `std::string` for text, `std::vector<std::uint8_t>` for opaque
  bytes, `std::vector<T>` for lists of a fixed struct, `std::optional<T>` for
  conditional fields, `std::array<T, N>` for fixed arrays, `std::variant<A, B>` when a
  tag selects between layouts (name the tag in the comment).
- **Factor fixed runs into fixed structs** only when the format itself treats them as a
  unit (a reused header, a list element). Don't split a record just to get asserts.

### Rules for both kinds

- **Fixed-width scalars only** (`std::uint8_t` … `std::int64_t`, `float`, `double`,
  `std::uint16_t` for raw half floats with a `// f16` note). `int`, `long`, pointers
  and `bool` change size by platform.
- **Byte order:** the file header states the default; a field that differs says so.
  Scalars are the decoded values.
- **Comments say what the name doesn't:** meaning, units, valid range, which enum a raw
  integer holds, a decode formula for quantized values (`angle * 360/65536`).
- **Bit-packed fields:** no C bitfields (their bit order is up to the compiler). Keep
  the storage integer and document the bits: `// 0x02 bits 15-12 kind, bits 11-0 length`.
- **No flexible array members or zero-length arrays**; they aren't standard C++.
- **Names are unique per namespace.** Prefix generic names when a file has several
  (`ChunkHeader`, `RecordHeader`, not two `Header`s).

## Provenance and status

Put where a type came from on the line above it, one of:

- `// src/savefile.py:19`: the repo's parser (preferred when it exists).
- `// rev glimmer.exe!LoadSave+0x31` or `// rev sub_4012A0`: from disassembly.
- `// samples/slot2.gsav`: from samples only, no code yet.
- `// https://…`: third-party notes.

Per-field status goes in the field's comment:

- nothing = confirmed by a sample or tested code;
- `[uncertain] <why>`, e.g. `[uncertain] only ever 0 in samples`;
- `TODO <what is missing>`, e.g. `TODO meaning; nonzero only on login`;
- `since <version>` / `until <version>` for version-dependent members.

Words like "probably" or "seems" without `[uncertain]` and a reason are not allowed;
the reader can't tell a guess from a fact otherwise.

## Example bytes (optional, real only)

When real bytes exist, end the file with one decoded example as a comment, citing where
the bytes came from. Redact secrets and identifiers. Never make bytes up; a fabricated
example is worse than none.

```cpp
// Example: samples/slot2.gsav (whole file, 0x31 bytes)
//   00  47 53 41 56              magic         "GSAV"
//   04  03 00                    version       3
//   ...
//   16  04 57 72 65 6E           name          "Wren"
//   1B  02 00 01 01 02 01 ...    items         2: Weapon x1 id 258, Potion x5 id 769
//   2D  2D 4F 88 6A              checksum      0x6A884F2D
```

## Workflow

1. List every enum and struct the code (or your notes) knows for the format; that list
   is the file's contents. Grep the parser for constants so no enum value is missed.
2. Write each one as above, cross-checking values against code and a sample. Code and
   samples disagree: samples win if newer, otherwise code; either way note it on the
   field with `[uncertain]`.
3. Add the example from real bytes, decoded with the project's parser where possible.
4. Compile every header you touched on its own:
   ```
   clang++ -std=c++20 -fsyntax-only -Wall -x c++ docs/formats/gsav.hpp
   g++     -std=c++20 -fsyntax-only -Wall -x c++ docs/formats/gsav.hpp
   cl /std:c++20 /Zs /TP /W4 docs\formats\gsav.hpp
   ```
   Use whichever compiler is installed. A "#pragma once in main file" warning is
   expected when a header is compiled on its own. Fix until it compiles with no errors,
   and report the command and its exit status.

## Red flags — stop and fix

- A field described only in a comment instead of being a member.
- A fixed-size struct without `static_assert(sizeof)` and per-member offset asserts.
- A variable member whose comment doesn't say how it's encoded (length type, count,
  condition).
- An enum value the code uses that the header doesn't list.
- A guess without `[uncertain]` and a reason.
- An example built from made-up bytes.
- The same type defined in two headers (include the lower layer instead).
- Non-standard C++: flexible arrays, zero-length arrays, C bitfields, platform-sized types.
