---
name: re-format-docs
description: Use when writing down or changing reverse-engineered knowledge of a binary file format, wire/network protocol, packet, struct, enum, opcode table, flag set, memory layout, HTTP/JSON API, WebSocket channel or state machine (decompiling, reading hex dumps or captures, writing a parser), or when asked to document, audit or clean up RE notes or struct headers, or to build a documentation website for them. Writes it as a plain, compilable C++ header of complete structs and enum classes: fixed-size layouts packed with offset comments and static_asserts, variable-length data as std::vector/std::string/std::optional members, with encoding, provenance and status notes beside the fields. On request, renders the headers as a single-file docs site with the same page layout everywhere and C++/C#/Rust/Go/JS code views.
---

# Reverse-engineered formats as plain C++ headers

RE findings rot when they live in chat, commit messages or scattered notes. When you
learn or change something about a layout, it goes into a **plain C++ header** in the
same change that teaches the code about it: one `.hpp` per format or protocol layer,
standard C++ only, comments beside the fields where they add something. If code parses
a field that no header documents, that change isn't done. (A one-off question about a
format can be answered directly; offer to record the answer.)

Every struct is **complete**: a real member for everything in the record, so it reads
as the whole format and code can use it as the parsed model. Nothing is left as prose
or comments standing in for members.

The style follows well-known RE headers: per-member offset comments (pdbex, Vergilius),
provenance tags such as `rev` and `since` (phnt), and offset asserts for every member
of a fixed layout (Fuchsia's on-disk format headers). The compiler verifies it.

**Special cases** are in `references/cases.md` (next to this file). Read the matching
section before writing any of these: in-memory layouts (pointers, vtables, 32/64-bit),
unions, layouts that change between versions, opcode-based protocols and WebSocket
channels, HTTP/JSON APIs, state machines, checksums / compression / encryption, padding
between records, varints.

## Where it goes

- Use the project's existing location and conventions if it has them (check CLAUDE.md,
  `docs/formats/`, `include/formats/`, a `formats/` dir beside the parser).
  Project conventions override this skill.
- Otherwise `docs/formats/<format>.hpp`, one file per format or layer. Lower layers
  are `#include`d by higher ones rather than redefined.
- **Large formats:** one header per subsystem plus an index header that includes them
  in order. Documenting incrementally is fine: cover what you touched, completely,
  and list what's known to be missing in the file header as `TODO`.
- **Existing headers that project code `#include`s:** keep the names and types the
  code uses, compile the project after your change, and list the conversions you'd
  suggest (raw int to enum, renames) in your reply instead of making them silently.
- Investigation logs and dated captures stay elsewhere (e.g. `docs/notes/`).

## Ground truth order

1. A recorded capture, sample file, or test vector.
2. The tested implementation in the repo.
3. Decompiled / disassembled target code (cite module + RVA).
4. Public third-party notes (cite the URL).

Never invent a value or a region. If you don't know it, write `TODO` and say what's
missing. When sources disagree, it's usually a version difference or a bug: record
both values on the field with `[uncertain]` and say which source says which.

## File layout

```cpp
// Format:  Glimmer save file: one per save slot, written on quit and every 5 min.
// Magic:   "GSAV" at 0x00
// Files:   %APPDATA%/glimmer/slot<N>.gsav
// Covers:  version 1-3 (glimmer 1.0 through 1.7.2). Out of scope: compressed saves
//          (TODO), the cloud-sync wrapper (see cloud.hpp).
// Order:   little-endian; BE fields are marked. Strings: UTF-8, not NUL-terminated.
// Sources: src/savefile.py, samples/ (14 files), glimmer.exe 1.7.2 (sha256 3f9a1c...).
// History: 2026-12-02 checksum confirmed as CRC-32 (zlib); 2026-11-20 created.
#pragma once
#include <array>              // include only what the header uses; <array> and <bit>
#include <bit>                // are for the example checks
#include <cstddef>            // offsetof
#include <cstdint>
#include <optional>
#include <string>
#include <variant>
#include <vector>
#include "container.hpp"      // lower layer, if any

namespace gsav {              // one namespace per format: no name clashes

// enums, then fixed-size structs, then the structs that contain them,
// then the compile-time example checks (see "Example bytes")

} // namespace gsav

// Example: ...               // the comment form; optional, real bytes only
```

The block at the top is the same on every header, so a reader (or a script) finds the
basics in one place. Leave a line out when it doesn't apply (`Magic:` for a protocol
layer with no signature, `Files:` for a network format).

- **Format** says what it is and where it sits; **Magic** gives bytes and offset.
- **Covers** names the versions documented, with the version vocabulary below, and
  what's out of scope.
- **Sources** name the binary's version (and a hash prefix) whenever disassembly was
  used, because function names and addresses only mean something for one build.
- **History** lists changes that alter a meaning or a layout, newest first, one line
  each with a date. Typos and comment rewording don't go here; git has them.

**Version vocabulary**, used everywhere a version is mentioned: `since <version>` is the
first version that has it, `through <version>` the last one that has it (inclusive).
A field added in 1.5 and dropped in 2.0 is `since 1.5, through 1.9`. Write the
version scheme the format itself uses (`version` field values, or build numbers), and
say which one in **Covers**.

## Enums

```cpp
// src/savefile.py:6, rev glimmer.exe+0x12A0 (switch on kind)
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

- Always `enum class Name : <fixed-width type>`.
- **Value enums** are used as the member's type (`ItemKind kind;`). Exception: a
  multi-byte **BE** enum in a fixed struct is stored as its raw integer
  (`std::uint16_t opcode; // 0x02 BE Opcode`), because the raw value only matches the
  enum after byte-swapping.
- **Bit masks** get mask values, the words "Bit mask" above, and the member that holds
  them stays a raw integer naming the enum in its comment (`std::uint8_t flags; // SaveFlags`),
  because combined bits aren't valid enum values.
- Values that changed between versions: current enum first, older ones in
  `<Name>V1`, `<Name>V2`… with a `// through <version>` note.

## Structs

There are two kinds, and which one a struct is depends only on its contents.

### Fixed-size structs: exact byte layout

Every member has a fixed size, so the struct holds the record's bytes exactly as they
are in the file, and you can `memcpy` a record into it.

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

- Wrap in `#pragma pack(push, 1)` / `pop`. Every byte is a member: no implicit padding.
- Every member gets its hex offset comment, the opening line states the size, and
  below the struct go `static_assert(sizeof)` plus one `static_assert(offsetof)` per
  member after the first. The comment is for reading; the assert keeps it honest.
- Fixed arrays are C arrays (`char magic[4];`, `std::uint8_t hash[20];`), the form
  C-based tools understand.
- **Big-endian fields hold raw file bytes.** On a little-endian machine a `BE` member
  must be byte-swapped after reading (`std::byteswap`, C++23, or by hand). Mark every
  BE member `BE` in its comment, even when the whole file is big-endian, so nobody
  uses the raw value by mistake. `std::byteswap` takes integers only, so a BE enum or
  float is stored as the raw integer of its size and converted after the swap:
  `std::uint32_t speed; // 0x08 BE float`, read as
  `std::bit_cast<float>(std::byteswap(h.speed))`.
- **Read with `memcpy`, not casts, and never take a pointer or reference to a packed
  member**: misaligned access faults on some CPUs (ARM firmware, older MIPS).
- **Naming unknown bytes:** `unk_<hexoffset>` (`unk_1C`) when the purpose is unknown,
  `reserved` only when evidence says it's unused (always zero and ignored by code),
  `pad_<hexoffset>` only for alignment.

### Structs with variable-length data: complete model in wire order

When a record has a length-prefixed string, a counted list, or an optional or
version-dependent field, it can't be a byte overlay, but it still gets every member.
Use standard containers; members hold **decoded** values (byte order already applied);
the comment says how each is stored:

```cpp
// src/savefile.py:19
struct Save {                                    // variable size; parse in member order
    char                         magic[4];       // 0x00 "GSAV"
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
    std::optional<std::uint32_t> checksum;       // only if flags & HasChecksum; CRC-32 (zlib) of all preceding bytes
};
```

- **Members in the order they're read.** Not packed, no `static_assert`s: the
  containers have their own size.
- **Offsets** on every member up to and including the first variable one; after that
  the position depends on the data, so the comment starts with the encoding.
- **Data reached through an offset** isn't "next" in the file. Say where it is:
  `at header.table_off`, `at entry.data_off relative to section start`,
  `RVA, see Section`. List such members in a logical order and don't describe
  what lies between regions unless the code or samples show it; unknown gaps are a
  `TODO` in the comment, never an invented member.
- **Encoding in the comment**, in this vocabulary so it's unambiguous:
  - lengths and counts: `u8 byte length, then UTF-8 bytes`, `u16 count, then count x Item`,
    `varint count (LEB128), then …`, `until end of record`, `until offset X`
  - fixed text: `fixed 32 bytes, NUL-padded` / `space-padded`; encodings `ASCII`,
    `UTF-8`, `Shift-JIS`, `UTF-16LE` (use `std::u16string` for UTF-16)
  - presence: `only if <condition>` for `std::optional`, `since <version>` when it's a version
  - byte order: `BE` / `LE` when a field differs from the file's default
  - alignment: `then pad to 4-byte boundary (relative to record start)`
- **Fold counts and lengths into the container** when they sit directly before it
  (`name` above has no separate length). Keep them as members when they're stored
  somewhere else, named with the prefix Kaitai Struct uses: `num_` for a count, `len_`
  for a byte length, `ofs_` for an offset (`std::uint32_t num_entries; // 0x10`,
  `std::uint32_t ofs_strings; // 0x14 from file start`). The container's comment then
  names that member: `count = num_entries`, `at ofs_strings`.
- **Type choice:** `std::string` / `std::u16string` for text, `std::vector<std::uint8_t>`
  for opaque bytes, `std::vector<T>` for lists, `std::optional<T>` for conditional
  fields, `std::variant<A, B>` when a tag selects between layouts (name the tag:
  `tag = kind: 0 File, 1 Dir`). A struct that contains itself uses `std::vector<Self>`;
  `std::optional<Self>` and `std::variant<…, Self>` don't compile.
- **Factor fixed runs into fixed structs** only when the format itself treats them as a
  unit (a reused header, a list element). Don't split a record just to get asserts.

### Rules for both kinds

- **Fixed-width types only:** `std::uint8_t` … `std::int64_t`, `float`, `double`,
  `char` for bytes of text, `char16_t` for UTF-16 units, `std::uint16_t` for raw half
  floats (`// f16`). These change size by platform or compiler, so never use them:
  `int`, `long` (4 bytes on Windows, 8 on Linux), `size_t`, `wchar_t` (2 vs 4), `bool`,
  pointers (see cases.md for memory layouts), and the Windows/IDA types `BOOL`, `DWORD`,
  `WORD`, `BYTE`, `_BYTE`, `_DWORD`, `__int16`, `__int64`. Translate them:
  `BOOL` → `std::uint32_t // BOOL`, `DWORD` → `std::uint32_t`, `WCHAR` → `char16_t`.
- **Bits are numbered LSB = bit 0** of the decoded integer: `bits 15-12` is
  `(v >> 12) & 0xF`. Give the shift and mask when it could be misread.
- **Bit-packed fields:** no C bitfields (their bit order is up to the compiler). Keep
  the storage integer and document the bits: `// 0x02 bits 15-12 kind, bits 11-0 length`.
- **Comments say what the name doesn't:** meaning, units, valid range, which enum a raw
  integer holds, a decode formula for quantized values (`angle * 360/65536`).
- **Standard C++ only:** no flexible array members, zero-length arrays, anonymous
  structs, or C bitfields. The compile check below rejects them.
- **Names are unique per namespace.** Prefix generic names when a file has several
  (`ChunkHeader`, `RecordHeader`, not two `Header`s).

## Provenance and status

Put where a type came from on the line above it, one of:

- `// src/savefile.py:19`: the repo's parser (preferred when it exists).
- `// rev glimmer.exe+0x12A0 LoadSave sig 48 89 5C 24 08 57 48 83 EC ?? 8B FA`: from
  disassembly of the build named in Sources. Module + RVA, the IDA/Ghidra name if
  useful, and a **byte signature**: the first 12-16 bytes of the function, `??` for
  bytes that change between builds (relocations, rip-relative offsets, stack sizes).
  The RVA only holds for one build; the signature finds the function in the next.
- `// samples/slot2.gsav`: from samples only, no code yet.
- `// https://…`: third-party notes.

Per-field status goes in the field's comment:

- nothing = confirmed by a sample or tested code;
- `[uncertain] <why>`, e.g. `[uncertain] only ever 0 in samples`;
- `TODO <what is missing>`, e.g. `TODO meaning; nonzero only on login`;
- `since <version>` / `through <version>` for version-dependent members.

Evidence tags say how much backs a field when it matters (an `[uncertain]` field, a
surprising meaning, anything someone might want to re-check):

- `[seen:N]`: observed with this meaning in N samples or captures, counting files, not
  list elements (the `seen` column of `scripts/sample-check.mjs`). `[seen:2]` and `[seen:400]` read very
  differently, so give the number rather than "seen in samples".
- `[xref glimmer.exe+0x1F40]`: a place in the code that reads or writes it, so the
  claim can be checked in the disassembly. Several are fine.
- `NOT <hypothesis>: <how it was ruled out>`: a ruled-out idea, so nobody repeats the
  test, e.g. `NOT a CRC-32 of the body: mismatched on all 14 samples` or
  `NOT a timestamp: decreases between saves 3 and 4`.

```cpp
std::uint32_t checksum;   // CRC-32 (zlib) of all preceding bytes [seen:14] [xref glimmer.exe+0x1F40]
                          // NOT Adler-32: mismatched on all 14 samples
std::uint8_t  slot;       // 0x07 [uncertain] save slot; 0-3 [seen:14], never checked by code
```

Words like "probably" or "seems" without `[uncertain]` and a reason are not allowed,
and neither is an unmarked inference (a size, region or meaning that no source states).
The reader can't tell a guess from a fact otherwise.

## Tools and the C core

The headers are C++, which IDA reads with its Clang-based parser (IDAClang). Ghidra's
C parser and other C-only tools don't accept `namespace`, `enum class` or `<cstdint>`.
When someone uses such a tool, add a **C core** beside the header: `<format>.h` with
the enums and fixed-size structs (only those; a variable record contributes its fixed
leading run as `<Name>Fixed`), plain C11:

```c
/* gsav.h: C core of gsav.hpp (enums and fixed-size structs), for C-only tools. */
#ifndef GSAV_H
#define GSAV_H
#include <stddef.h>
#include <stdint.h>

typedef enum ItemKind {              /* stored as uint8_t */
    ITEM_KIND_WEAPON = 0x01,
    ITEM_KIND_ARMOR  = 0x02,
    ITEM_KIND_POTION = 0x03,
    ITEM_KIND_KEY    = 0x07
} ItemKind;

#pragma pack(push, 1)
typedef struct Item {                /* 0x04 bytes */
    uint8_t  kind;                   /* 0x00 ItemKind */
    uint8_t  quantity;               /* 0x01 */
    uint16_t item_id;                /* 0x02 */
} Item;
#pragma pack(pop)

#if defined(__STDC_VERSION__) && __STDC_VERSION__ >= 201112L
_Static_assert(sizeof(Item) == 0x04, "Item size");
_Static_assert(offsetof(Item, quantity) == 0x01, "Item.quantity");
_Static_assert(offsetof(Item, item_id) == 0x02, "Item.item_id");
#endif
#endif
```

- Members whose C++ type is an enum are the enum's fixed-width integer in C (a C enum's
  size is up to the compiler), naming the enum in the comment. Enum constants are
  prefixed with the enum's name in caps, since C has no scopes. C11 enum constants must
  fit in `int`: when any value of an enum is above 0x7FFFFFFF, write that enum's values
  as `#define`s with a `u` suffix (`UINT64_C(…)` for 64-bit ones) instead.
- The offsets and sizes are the C++ header's, asserted again, so if the two drift
  apart one of them fails to compile. Change both in the same edit.
- Check it like the C++ (`printf '#include "gsav.h"\n' | clang -x c -std=c11 -Wall
  -Wextra -Wpedantic -Werror -fsyntax-only -I docs/formats -`), and when Ghidra is
  installed, import it with `scripts/ghidra/ParseCHeader.java` (see
  `references/site.md`, "Checking the site", for the command): it prints each struct's
  size and offsets as Ghidra sees them. Ghidra 12 accepts the `_Static_assert`s; the
  `#if` lets older C parsers skip them.

010 Editor templates, ImHex patterns and Kaitai specs translate from the fixed structs
almost line for line; the docs site generates them (see below). Don't claim a header
imports into a tool you haven't tried.

## Example bytes (optional, real only)

When real bytes exist, end the file (after the namespace closes) with one decoded
example as a comment, citing where the bytes came from. Redact secrets and identifiers. Never make bytes up; a fabricated
example is worse than none. You may shorten a long run inside one field (`57 72 … 6E`)
or skip repeated list elements after the first two (`… 14 more Item`), never a field
boundary or anything interesting.

For a **fixed-size struct**, also check the example at compile time: put the real
bytes in a `constexpr` array, `std::bit_cast` them to the struct, and assert each
decoded value. A wrong offset, size, type or byte order then fails the compile instead
of waiting for a reader to notice. The check goes *inside* the format's namespace, after
the struct, so its names resolve:

```cpp
namespace packet_header_example { // captures/ws_07.bin frame 6; little-endian host
constexpr std::array<std::uint8_t, 0x08> bytes{0x10, 0x00, 0x01, 0x02, 0x03, 0x00, 0x00, 0x00};
constexpr auto v = std::bit_cast<PacketHeader>(bytes);
static_assert(v.length == 16);
static_assert(v.opcode == 0x0201); // BE: file bytes 01 02, decoded 0x0102 Opcode::LoginResult
static_assert(v.seq == 3);
} // namespace packet_header_example
```

- Members hold raw file bytes, so a BE member is asserted against its byte-swapped
  value, with the decoded one in the comment.
- `std::bit_cast` is C++20 and needs a trivially copyable struct: fine for fixed
  layouts, impossible for structs with containers. Those keep the comment example only.
- A record with a `union` can't be `bit_cast` in a constant expression either: check the
  body struct the tag selects on its own bytes, and show the whole record as a comment.
- The asserts assume a little-endian host, like every x86 and ARM desktop.

For any struct, the comment form:

```cpp
// Example: samples/slot2.gsav (whole file, 0x31 bytes)
//   00  47 53 41 56              magic         "GSAV"
//   04  03 00                    version       3
//   06  09                       flags         Hardcore | HasChecksum
//   16  04 57 72 65 6E           name          "Wren"
//   1B  02 00 01 01 02 01 …      items         2: Weapon x1 id 258, Potion x5 id 769
//   2D  F4 A7 44 9A              checksum      0x9A44A7F4
```

## Workflow

1. List every enum and struct the code (or your notes) knows for the part you're
   documenting; that list is the file's contents. Grep the parser for constants so no
   enum value is missed.
2. Write each one as above, cross-checking values against code and a sample.
3. Add the example from real bytes, decoded with the project's parser where possible,
   and the compile-time check for fixed structs.
4. When there are several samples or captures, run them all through the layout:
   ```
   node <skill-dir>/scripts/sample-check.mjs gsav.ksy samples/ --tools <scratch>/tools
   ```
   It needs the layout as a Kaitai `.ksy` (the docs site's export, or translated from
   the header) and, in a scratch folder, `npm i --prefix <scratch>/tools
   kaitai-struct-compiler kaitai-struct js-yaml`. It reports over-reads, bytes no field
   covers (after the layout ends, or gaps between regions reached through offsets), enum
   values the header doesn't list and flag bits outside the known mask; each one is a gap
   in the header, and any of them makes it exit 1. Its table gives, per field, the
   `[seen:N]` count (samples), how many values that was in total and how many were
   distinct. A field that never changed across samples is a constant to document,
   `reserved` (if code ignores it), or a sign the samples are too alike: say which.
   `--type <name> --at <offset>` (decimal or `0x` hex) checks one record inside a bigger
   file.
5. Compile every header you touched, through a one-line include so the check is
   strict (any warning fails):
   ```
   printf '#include "gsav.hpp"\n' | clang++ -std=c++20 -fsyntax-only -Wall -Wextra -Wpedantic -Werror -I docs/formats -x c++ -
   printf '#include "gsav.hpp"\n' | g++     -std=c++20 -fsyntax-only -Wall -Wextra -Wpedantic -Werror -I docs/formats -x c++ -
   cl -nologo -std:c++20 -Zs -W4 -WX -TP -I docs/formats docs/formats/gsav.hpp
   ```
   Use whichever compiler is installed (`cl` flags are written with `-` so Git Bash
   doesn't rewrite them as paths). Compile the C core too, when there is one (see
   Tools). If project code includes the header, build the project too. Report each
   command and its exit status.

## Documentation site (on request)

When the user asks for a docs website (or the project already has one), read
`references/site.md`. It covers the page standard (every page: views, then Code in
C++ · C# · Rust · Go · JS, then Export for tool formats), how to fill
`assets/site-template.html` from the headers, and how to check the result with
`scripts/site-check.mjs`: a headless load of every route plus a compile of every
language shown. The headers stay the source of truth; the site never says more than
they do.

## Red flags — stop and fix

- A field described only in a comment instead of being a member.
- A fixed-size struct without `static_assert(sizeof)` and per-member offset asserts.
- A variable member whose comment doesn't say how it's stored (length type, count,
  condition, or where an offset points).
- A member or region no source describes, without `TODO` or `[uncertain]`.
- A BE member without `BE` in its comment.
- An enum value the code uses that the header doesn't list.
- A guess without `[uncertain]` and a reason.
- An example built from made-up bytes.
- A fixed struct with real example bytes but no `bit_cast` check (records with a union
  excepted; check their bodies).
- An RVA without the build it belongs to, or (for functions others will look for)
  without a byte signature.
- A C core whose offsets aren't asserted, or that wasn't changed with the C++.
- Samples available but never run through `sample-check`, or its problems left unexplained.
- The same type defined in two headers (include the lower layer instead).
- Platform-sized or Windows types, flexible or zero-length arrays, anonymous structs,
  C bitfields.
- A docs-site fact that isn't in a header, or a site code or export view that wasn't
  compiled or loaded in its tool but is reported as checked.
