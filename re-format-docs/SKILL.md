---
name: re-format-docs
description: Use whenever reverse engineering produces knowledge about a binary file format, wire/network protocol, packet, struct, enum, opcode table, flag set, or memory layout — decompiling, reading hex dumps or captures, writing a parser — and that knowledge must be written down. Writes it as a plain, compilable C++ header: packed structs and enum classes with offset comments, provenance and status notes beside the fields, and static_asserts that pin every size and offset. Also use when auditing or cleaning up existing RE notes or struct headers.
---

# Reverse-engineered formats as plain C++ headers

RE findings rot when they live in chat, commit messages or scattered notes. Everything
you learn about a layout goes into a **plain C++ header**, in the same change that
teaches the code about it: one `.hpp` per format or protocol layer, standard C++ only,
comments beside the fields where they add something. If code parses a field that no
header documents, the work is not done.

C++ is the notation because most readers already speak it, IDA, Ghidra, ImHex,
010 Editor and ReClass all import C structs, and a compiler verifies it: the
`static_assert`s in the file make wrong offsets and sizes a build error rather than a
silent lie. The style follows what well-known RE headers already do: per-member offset
comments (pdbex, Vergilius), provenance tags such as `rev` and `since` (phnt), and an
offset assert for every member (Fuchsia's on-disk format headers).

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
// Byte order: big-endian unless a field says LE. Strings: UTF-8, not NUL-terminated.
// Sources: src/net/photon.cpp, captures/login.bin, PhotonClient.dll 2.41 (rev).
#pragma once
#include <cstddef>
#include <cstdint>
#include "udp_datagram.hpp"   // lower layer, if any

namespace photon {            // one namespace per format: no name clashes

// enums first, then structs in nesting order (outermost last or first, but consistent)

} // namespace photon

// Example ...                // optional, real bytes only (see below)
```

## Enums

```cpp
// src/net/photon.cpp:24
enum class CommandType : std::uint8_t {
    Ack      = 1,  // acknowledges a reliable command; body is AckBody
    Connect  = 2,
    Unknown9 = 9,  // [uncertain] seen once in login.bin, purpose unknown
};

// Bit mask; rev PhotonClient!SendCommand+0x4C
enum class CommandFlags : std::uint8_t {
    Reliable    = 0x01,
    Unsequenced = 0x02,
    Encrypted   = 0x04, // TODO which cipher; key setup at sub_1400128A0
};
```

- Always `enum class Name : <fixed-width type>`. Flag sets get mask values (`0x04`)
  and the word "Bit mask" in the comment above.
- Values that changed between versions: current enum first, older ones in
  `<Name>V1`, `<Name>V2`… with a `// until <version>` note.

## Structs

```cpp
#pragma pack(push, 1)

// src/net/photon.cpp:251
struct CommandHeader {                 // 0x0C bytes
    CommandType   command_type;        // 0x00
    std::uint8_t  channel_id;          // 0x01 0xFF = control channel
    std::uint8_t  flags;               // 0x02 CommandFlags
    std::uint8_t  reserved;            // 0x03 always 0 in captures
    std::int32_t  length;              // 0x04 whole command incl. this header
    std::int32_t  reliable_seq;        // 0x08
};
static_assert(sizeof(CommandHeader) == 0x0C);
static_assert(offsetof(CommandHeader, channel_id)   == 0x01);
static_assert(offsetof(CommandHeader, flags)        == 0x02);
static_assert(offsetof(CommandHeader, reserved)     == 0x03);
static_assert(offsetof(CommandHeader, length)       == 0x04);
static_assert(offsetof(CommandHeader, reliable_seq) == 0x08);

// src/net/photon.cpp:310
struct SendReliable {                  // 0x0C bytes + payload
    CommandHeader header;              // 0x00
    // then: std::uint8_t payload[header.length - 0x0C]
};
static_assert(sizeof(SendReliable) == 0x0C);

#pragma pack(pop)
```

Rules, and why:

- **Fixed-width types only** (`std::uint8_t` … `std::int64_t`, `float`, `double`,
  `std::uint16_t` for raw half floats with a `// f16` note). `int`, `long`, pointers
  and `bool` change size by platform; the file describes bytes, not a platform.
- **Packed, padding explicit.** Wrap structs in `#pragma pack(push, 1)` / `pop`; any
  gap is a named member (`std::uint8_t pad[3]; // 0x05 alignment`), never implicit.
- **Every member gets its offset comment** in hex: `// 0x04`, then a note only if it
  says something the name doesn't (meaning, units, valid range, which enum a raw
  integer holds, a decode formula for quantized values like `// 0x10 angle * 360/65536`).
- **Opening line states the size** (`// 0x0C bytes`, or `+ payload` when a variable
  tail follows). Below the struct: `static_assert(sizeof)` and one
  `static_assert(offsetof)` per member after the first. That duplication is the point:
  the comment is for reading, the assert keeps the comment honest.
- **Byte order:** the file header states the default. A field that differs says so
  right after its offset: `// 0x08 LE`. Members are plain integers; the reader swaps.
- **Variable-length and conditional data** stays standard C++: the struct holds only the
  fixed prefix, and what follows is written as `// then:` comment lines in wire order,
  in the same type-name-count shape a real member would have:
  ```cpp
      // then: std::uint8_t name[name_len]          (UTF-8)
      // then: Entry entries[count]
      // then, if flags & Encrypted: std::uint32_t crc
      // then, since v22: std::uint64_t file_size
      // then: varint count, then Entry entries[count]
  ```
  Flexible array members (`payload[]`) and zero-length arrays are compiler extensions,
  not C++; don't use them.
- **Bit-packed fields:** don't use C bitfields (their bit order is up to the compiler).
  Keep the storage integer and document the bits, with masks if code needs them:
  ```cpp
      std::uint16_t kind_and_len;   // 0x02 bits 15-12 kind (EntryKind), bits 11-0 length
  ```
- **Keyed containers** (dictionaries, property bags): a struct per known key set,
  or an enum of keys with each value's type in the comment.
- **Names are unique per namespace.** Prefix generic names when a file has several
  (`ChunkHeader`, `RecordHeader`, not two `Header`s).

## Provenance and status

Put where a type came from on the line above it, one of:

- `// src/net/photon.cpp:251` — the repo's parser (preferred when it exists).
- `// rev PhotonClient!ReadHeader+0x31` or `// rev sub_1400128A0` — from disassembly.
- `// captures/login.bin` — from samples only, no code yet.
- `// https://…` — third-party notes.

Per-field status goes in the field's comment:

- nothing = confirmed by a capture or tested code;
- `[uncertain] <why>` — e.g. `[uncertain] only ever 0 in captures`;
- `TODO <what is missing>` — e.g. `TODO meaning; nonzero only on login`;
- `since <version>` / `until <version>` for version-dependent members.

Words like "probably" or "seems" without `[uncertain]` and a reason are not allowed;
the reader can't tell a guess from a fact otherwise.

## Example bytes (optional, real only)

When real bytes exist, end the file with one decoded example as a comment, citing where
the bytes came from. Redact secrets and identifiers. Never make bytes up; a fabricated
example is worse than none.

```cpp
// Example: captures/login.bin @ 0x40, SendReliable
//   00  01           command_type  Ack
//   01  FF           channel_id    255
//   02  01           flags         Reliable
//   03  00           reserved
//   04  00 00 00 1C  length        28
//   08  00 00 00 05  reliable_seq  5
//   0C  …16 bytes    payload
```

## Workflow

1. List every enum and struct the code (or your notes) knows for the format; that list
   is the file's contents. Grep the parser for constants so no enum value is missed.
2. Write each one as above, cross-checking values against code and a sample.
   Code and samples disagree: samples win if newer, otherwise code; either way note it
   on the field with `[uncertain]`.
3. Add the example from real bytes, decoded with the project's parser where possible.
4. Compile every header you touched on its own:
   ```
   clang++ -std=c++20 -fsyntax-only -Wall -x c++ docs/formats/photon.hpp
   g++     -std=c++20 -fsyntax-only -Wall -x c++ docs/formats/photon.hpp
   cl /std:c++20 /Zs /TP /W4 docs\formats\photon.hpp
   ```
   Use whichever compiler is installed. A "#pragma once in main file" warning is
   expected when a header is compiled on its own. Fix until it compiles with no errors, and
   report the command and its exit status.

## Red flags — stop and fix

- A field described only in prose, or a member with no offset comment.
- A struct with no `static_assert(sizeof)`, or members without offset asserts.
- An enum value the code uses that the header doesn't list.
- A guess without `[uncertain]` and a reason.
- An example built from made-up bytes.
- The same type defined in two headers (include the lower layer instead).
- Non-standard C++: flexible arrays, zero-length arrays, C bitfields, platform-sized types.
