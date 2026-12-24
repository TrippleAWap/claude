# Special cases

Read the section that matches what you're documenting. Everything in SKILL.md still
applies; these add to it.

- [In-memory layouts](#in-memory-layouts): structs from a running process (pointers, vtables, 32/64-bit)
- [Unions in fixed layouts](#unions-in-fixed-layouts)
- [Layouts that change between versions](#layouts-that-change-between-versions)
- [Opcode-based protocols](#opcode-based-protocols), including WebSocket channels
- [HTTP / JSON APIs](#http--json-apis)
- [State machines](#state-machines)
- [Checksums, compression, encryption](#checksums-compression-encryption)
- [Padding between records, varints](#padding-between-records-varints)

## In-memory layouts

Structs recovered from a process's memory (game entities, engine objects, Windows
internals) are fixed layouts with pointers in them, laid out by the original compiler.

- **State the target in the file header:** `// Target: x64, MSVC layout (pointers 8 bytes)`.
  A struct that exists in both 32- and 64-bit builds gets two structs, `Entity32` and
  `Entity64`, or two headers; never one struct that is "either".
- **Pointers are integers of the pointer size** with what they point to in the comment:
  `std::uint64_t owner; // 0x20 ptr -> Entity, null if none`. A raw `Entity*` would
  change size with the machine reading the header, not the one being reversed.
  Image-relative addresses are `std::uint32_t … // RVA -> Foo`.
- **Padding is explicit**, as in every fixed struct: the original compiler's alignment
  gaps become `pad_<hexoffset>` members, and `static_assert`s pin the result. Packing
  to 1 plus explicit padding reproduces any layout exactly.
- **Vtables:** the object's first member is `std::uint64_t vtbl; // 0x00 ptr -> EntityVtbl`,
  and the table is its own struct of function pointers written as integers, each
  commented with its signature and, when known, its address.
- **Intrusive lists, trees, handles:** say what the pointer points *into*
  (`ptr -> Entity::list_next of the next entity`), since that's what makes the
  structure walkable.

```cpp
// Target: x64, MSVC layout (pointers 8 bytes). Sources: game.exe 1.4.2 (sha256 9c2e41...).
#pragma pack(push, 1)

// rev game.exe+0x2F1A40 (vtable at game.exe+0x6B2210)
struct EntityVtbl {                        // 0x18 bytes
    std::uint64_t destroy;                 // 0x00 ptr -> void(Entity*), game.exe+0x41A2F0
    std::uint64_t update;                  // 0x08 ptr -> void(Entity*, float dt)
    std::uint64_t get_name;                // 0x10 ptr -> const char*(Entity*)
};
static_assert(sizeof(EntityVtbl) == 0x18);
static_assert(offsetof(EntityVtbl, update)   == 0x08);
static_assert(offsetof(EntityVtbl, get_name) == 0x10);

// rev game.exe+0x2F1A40 Entity::Entity
struct Entity {                            // 0x40 bytes
    std::uint64_t vtbl;                    // 0x00 ptr -> EntityVtbl
    std::uint32_t id;                      // 0x08
    std::uint32_t pad_0C;                  // 0x0C alignment
    float         pos[3];                  // 0x10 world units
    std::uint32_t unk_1C;                  // 0x1C TODO meaning; changes when entity takes damage
    std::uint64_t owner;                   // 0x20 ptr -> Entity, null if none
    std::uint64_t name;                    // 0x28 ptr -> char[], NUL-terminated
    std::uint64_t list_next;               // 0x30 ptr -> Entity::list_next of the next entity
    std::uint64_t list_prev;               // 0x38 ptr -> Entity::list_next of the previous entity
};
static_assert(sizeof(Entity) == 0x40);
static_assert(offsetof(Entity, id)        == 0x08);
static_assert(offsetof(Entity, pad_0C)    == 0x0C);
static_assert(offsetof(Entity, pos)       == 0x10);
static_assert(offsetof(Entity, unk_1C)    == 0x1C);
static_assert(offsetof(Entity, owner)     == 0x20);
static_assert(offsetof(Entity, name)      == 0x28);
static_assert(offsetof(Entity, list_next) == 0x30);
static_assert(offsetof(Entity, list_prev) == 0x38);

#pragma pack(pop)
```

## Unions in fixed layouts

When a tag selects between bodies of a fixed-size record, use a **named** union of
fixed structs, with the tag in the comment and a size assert for every alternative.
Anonymous structs inside unions are a compiler extension; don't use them.

```cpp
#pragma pack(push, 1)

enum class EventKind : std::uint8_t { Move = 1, Chat = 2 };

struct MoveBody {                          // 0x08 bytes
    std::int16_t  dx;                      // 0x00
    std::int16_t  dy;                      // 0x02
    std::uint32_t unk_04;                  // 0x04
};
static_assert(sizeof(MoveBody) == 0x08);
static_assert(offsetof(MoveBody, dy)     == 0x02);
static_assert(offsetof(MoveBody, unk_04) == 0x04);

struct ChatBody {                          // 0x08 bytes
    char text[8];                          // 0x00 fixed 8 bytes, NUL-padded, ASCII
};
static_assert(sizeof(ChatBody) == 0x08);

struct Event {                             // 0x0C bytes
    EventKind kind;                        // 0x00 selects body
    std::uint8_t pad_01[3];                // 0x01 alignment
    union EventBody {                      // 0x04 tag = kind
        MoveBody move;                     // kind == Move
        ChatBody chat;                     // kind == Chat
    } body;
};
static_assert(sizeof(Event) == 0x0C);
static_assert(offsetof(Event, pad_01) == 0x01);
static_assert(offsetof(Event, body)   == 0x04);

#pragma pack(pop)
```

If the alternatives have different sizes, the union is as large as the largest; say
in the comment whether the record really is that large on disk, or whether its size
depends on the tag (then it's a variable record: use `std::variant` instead).

Compile-time example checks go on the body structs (`MoveBody`), not on the record: a
union can't be `std::bit_cast` in a constant expression.

## Layouts that change between versions

- **Fields added at the end** in a later version: `std::optional<T>` with `since <version>`
  (variable model), as in SKILL.md.
- **Fields reordered, resized or removed**: one struct per layout, `HeaderV1`,
  `HeaderV2`…, each commented `through`/`since`, plus a note saying how a reader tells
  them apart. In a variable model, select with `std::variant` and name the selector:

```cpp
#pragma pack(push, 1)

// src/archive.cpp:40
struct HeaderV1 {                          // 0x08 bytes, through v3
    std::uint16_t size;                    // 0x00 0x08 for this layout
    std::uint16_t version;                 // 0x02 1-3
    std::uint32_t entry_count;             // 0x04
};
static_assert(sizeof(HeaderV1) == 0x08);
static_assert(offsetof(HeaderV1, version)     == 0x02);
static_assert(offsetof(HeaderV1, entry_count) == 0x04);

// src/archive.cpp:52
struct HeaderV2 {                          // 0x10 bytes, since v4
    std::uint16_t size;                    // 0x00 0x10 for this layout
    std::uint16_t version;                 // 0x02 4+
    std::uint32_t flags;                   // 0x04 ArchiveFlags; moved before the count in v4
    std::uint64_t entry_count;             // 0x08 widened to 64 bits in v4
};
static_assert(sizeof(HeaderV2) == 0x10);
static_assert(offsetof(HeaderV2, version)     == 0x02);
static_assert(offsetof(HeaderV2, flags)       == 0x04);
static_assert(offsetof(HeaderV2, entry_count) == 0x08);

#pragma pack(pop)

struct Archive {
    std::variant<HeaderV1, HeaderV2> header;   // 0x00 tag = size at 0x00: 0x08 V1, 0x10 V2
    // ... rest of the record
};
```

Windows-style `cbSize` structs work the same way: the size field is the selector.

## Opcode-based protocols

With many message types, a `std::variant` of every message doesn't scale. Instead:

- one `enum class Opcode` listing every opcode, with direction (`C->S`, `S->C`, `both`);
- one shared header struct;
- one struct per message body, with the opcode and direction on the line above it.

```cpp
// src/net/opcodes.h:12
enum class Opcode : std::uint16_t {
    Login      = 0x0001,  // C->S
    LoginReply = 0x0002,  // S->C
    Move       = 0x0010,  // C->S
    Ping       = 0x00FF,  // both
};

#pragma pack(push, 1)

// src/net/packet.cpp:30
struct PacketHeader {                      // 0x04 bytes
    std::uint16_t length;                  // 0x00 BE, whole packet incl. this header
    std::uint16_t opcode;                  // 0x02 BE, Opcode (byte-swap before comparing)
};
static_assert(sizeof(PacketHeader) == 0x04);
static_assert(offsetof(PacketHeader, opcode) == 0x02);

#pragma pack(pop)

// Opcode::Login, C->S; src/net/login.cpp:88
struct LoginBody {
    std::string user;                      // 0x00 u8 byte length, then ASCII
    std::uint8_t password_hash[20];        // SHA-1 of the UTF-8 password
};
```

**Body offsets start at 0x00 of the body**, not of the packet, so a body reads the same
whatever header precedes it. If an offset in the binary or a capture counts from the
packet start, subtract the header size and say so.

A BE opcode in an overlay is stored as a raw integer (not the enum type), since the raw
value only matches the enum after byte-swapping.

**Channels inside another transport** (WebSocket, a TLS stream, a named pipe): above the
opcode enum, say how to reach it and how messages are framed, e.g.
`// wss://<LoginOk.ws_url>, subprotocol "kestrel.v3", binary frames only; one PacketHeader + body per frame.`
Give each opcode its direction and when it is sent (`// C  every 15 s, empty body`). If the
client only accepts a message in some states, say which, and point at the state machine
(see below).

## HTTP / JSON APIs

Write one struct for the request body and one per response shape. Members are the decoded
JSON values, and each comment starts with the JSON key in quotes. The method, URL, required
headers and provenance go on the lines above the request struct. A `std::variant` maps
status codes to response shapes.

```cpp
// POST https://api.glimmer.example/v2/session
// Content-Type: application/json; headers: User-Agent "GlimmerClient/<ver> (Windows)",
// X-Client-Build: <build>. rev glimmer.exe+0x2A10 Http::Login
struct LoginRequest {                          // JSON body
    std::string   user;                        // "user": 3-24 chars
    std::string   password_hash;               // "password_hash": hex SHA-256 of the password, lowercase
    std::uint32_t build;                       // "build": e.g. 1702
    std::optional<std::string> device_id;      // "device_id": UUID; [uncertain] absent in 3 of 12 captures
};

// 200 OK
struct LoginOk {
    std::string   token;                       // "token": 64 hex chars
    std::uint32_t expires_in;                  // "expires_in": seconds, always 3600 seen
    std::string   ws_url;                      // "ws_url": wss://rt.glimmer.example/kestrel
    std::string   region;                      // "region": "eu-1", "na-2"
};

// 401, 426, 429: {"error": <code>, ...}
struct LoginError {
    std::string error;                         // "bad_credentials" (401), "outdated_client" (426), "rate_limited" (429)
    std::optional<std::uint32_t> min_build;    // "min_build": only with outdated_client
};

using LoginResponse = std::variant<LoginOk, LoginError>;   // by HTTP status: 200 -> LoginOk, else LoginError
```

- `std::optional` for keys that can be absent. Say whether a key that is present can also
  be `null`.
- Use JSON numbers as the narrowest fixed-width type that fits every value seen, and mark
  it `[uncertain]` if the range is only known from samples.
- **Evidence**: name the captures (`captures/login_*.har (12)`). Redact tokens, passwords
  and identifiers in any example, and say that they were redacted.
- Status codes you've only seen in the binary, never in a capture, get `[uncertain]`.

## State machines

When code switches on a state variable, document the states as an enum, the events as a
second enum, and the observed transitions as a `constexpr` table. `static_assert`s then
check the table itself: every state can be reached *from the initial state* by following
transitions, and every state that isn't final can be left.

```cpp
// rev glimmer.exe+0x31C0 NetClient::OnPacket (switch on state_)
enum class ConnState : std::uint8_t {
    Disconnected   = 0,
    Connecting     = 1,  // WebSocket opening
    Authenticating = 2,  // Login sent, waiting for LoginResult
    Lobby          = 3,
    EnteringZone   = 4,  // EnterZone sent, waiting for ZoneSnapshot
    InZone         = 5,
};

enum class ConnEvent : std::uint8_t {
    SocketOpen, SocketClosed, PingTimeout,     // local events; ping timeout is 45 s
    LoginSent, LoginOk, LoginFailed,           // LoginResult.status == 0 / != 0
    EnterZoneSent, ZoneSnapshot, Kick,
};

struct Transition { ConnState from; ConnEvent on; ConnState to; };

// Observed transitions. Pairs not listed are ignored (default case at +0x31C0).
inline constexpr std::array<Transition, 11> kTransitions{{
    {ConnState::Disconnected,   ConnEvent::SocketOpen,    ConnState::Connecting},
    {ConnState::Connecting,     ConnEvent::LoginSent,     ConnState::Authenticating},
    {ConnState::Authenticating, ConnEvent::LoginOk,       ConnState::Lobby},
    {ConnState::Authenticating, ConnEvent::LoginFailed,   ConnState::Disconnected},
    {ConnState::Lobby,          ConnEvent::EnterZoneSent, ConnState::EnteringZone},
    {ConnState::EnteringZone,   ConnEvent::ZoneSnapshot,  ConnState::InZone},
    {ConnState::InZone,         ConnEvent::EnterZoneSent, ConnState::EnteringZone},
    {ConnState::Lobby,          ConnEvent::Kick,          ConnState::Disconnected},
    {ConnState::InZone,         ConnEvent::Kick,          ConnState::Disconnected},
    {ConnState::InZone,         ConnEvent::PingTimeout,   ConnState::Disconnected},
    {ConnState::InZone,         ConnEvent::SocketClosed,  ConnState::Disconnected},
}};
// TODO: Lobby + Opcode::Unknown0F01 (no state change seen in 2 captures).

constexpr bool reachable(ConnState s) {
    std::array<ConnState, 6> seen{ConnState::Disconnected};  // initial state; size = number of states
    std::size_t n = 1;
    for (std::size_t i = 0; i < n; ++i) {
        if (seen[i] == s) return true;
        for (const auto& t : kTransitions) {
            bool known = t.from != seen[i];
            for (std::size_t j = 0; j < n && !known; ++j) known = seen[j] == t.to;
            if (!known) seen[n++] = t.to;
        }
    }
    return false;
}
constexpr bool can_leave(ConnState s) {
    for (const auto& t : kTransitions) if (t.from == s) return true;
    return false;
}
static_assert(reachable(ConnState::Connecting) && reachable(ConnState::Authenticating) &&
              reachable(ConnState::Lobby) && reachable(ConnState::EnteringZone) &&
              reachable(ConnState::InZone));
static_assert(can_leave(ConnState::Disconnected) && can_leave(ConnState::Connecting) &&
              can_leave(ConnState::Authenticating) && can_leave(ConnState::Lobby) &&
              can_leave(ConnState::EnteringZone) && can_leave(ConnState::InZone));
```

- **State values are the ones the binary uses.** Give each state its number when you know
  it; events are usually your own names, so they get no values unless the code has them.
- **Final states** (a closed handle, "Done") are commented `// final` and left out of the
  `can_leave` assert. Every other state is in both.
- **Only observed transitions**, each with its evidence (a capture, or the case label in
  the switch). Say what happens to the pairs that aren't listed: ignored by a default
  case, an error, or unknown.
- A pair seen in a capture whose effect is unknown goes in a `TODO` comment, not into the
  table.
- Conditions that pick between targets (`status == 0` / `!= 0`) become separate events,
  named for the condition.
- "Some transition leads to it" is not reachability: two states that only lead to each
  other pass that test. Search from the initial state, as above. If the asserts fail, either the table
  is missing a transition or the state is dead: find out which, don't delete the assert.

## Checksums, compression, encryption

- **Checksums:** name the algorithm with all its parameters and the exact byte range:
  `// CRC-32 (poly 0x04C11DB7 reflected, init 0xFFFFFFFF, xorout 0xFFFFFFFF; = zlib.crc32) over 0x00 .. this field - 1`.
  "CRC32 of the header" isn't enough to reimplement it.
- **Compression and encryption are layers.** The member that holds transformed bytes
  says what's inside and where that's documented:
  `std::vector<std::uint8_t> body; // u32 length, then zlib stream; inflates to Body (body.hpp)`.
  The decoded layout goes in its own file (or section), with its offsets relative to
  the start of the decoded data, and the transform itself (algorithm, mode, block
  size, where the IV comes from) is described on the member.
- **Keys:** record where a key lives (`key: 16 bytes at game.exe+0x5A1F00, sha256 3f9a...`),
  not the key itself, unless the project already stores it. Headers get shared more
  widely than the code that uses them.

## Padding between records, varints

- **Alignment between variable records** goes on the member after which it happens:
  `std::vector<Chunk> chunks; // until end of file; each chunk padded to an even size (RIFF)`.
- **Varints:** name the flavor: `varint (LEB128, unsigned, max 5 bytes)`,
  `zigzag varint (signed)`, `varint (protobuf)`, `7-bit encoded int (.NET BinaryWriter)`.
  They're LEB128-compatible but differ in sign handling and maximum length.
