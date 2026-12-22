# Documentation site

Build a site only when asked, or when the project already has one. The C++ headers stay
the source of truth: everything on the site comes from them (plus the samples and captures
they cite), and a fact that isn't in a header isn't on the site.

Start from `assets/site-template.html`. It is one self-contained file: no build step, no
network, no dependencies, and it opens straight from disk. Its sample data (the made-up
"glimmer" game) shows every page kind; replace all of it.

## The page standard

Every page has the same parts, top to bottom:

1. **Breadcrumb**, then the **title** (the type name in mono; for an endpoint, the method
   in the accent colour followed by the path), a kind label (`struct · 0x04 bytes`,
   `struct · variable size`, `enum · u16 BE`, `flags · u8`, `endpoint · JSON`,
   `WebSocket channel · binary`, `state machine · u8`), and a source button (`gsav.hpp:19`).
2. **Lead**: one or two sentences on what it is and where it sits. Link the related pages.
3. **Facts row**: about five short facts (size, byte order, present since, fields
   confirmed, samples checked). Values are mono and are truncated, never wrapped.
4. **The panel**, with the same tab pattern on every page: the page's own views, then
   **Code** and **Export**.

   | Page | Views | Code | Export |
   |---|---|---|---|
   | struct | Table · Hex (when there are real sample bytes) | C++ · C# · Rust · Go · JS | C header · ImHex · 010 Editor · Kaitai |
   | enum / flags | Table (flags add a bit strip as wide as the type) | same | same |
   | HTTP endpoint | Request · Responses · Exchange | same | OpenAPI · curl |
   | WebSocket / message channel | Messages · Sequence · Transcript | same | AsyncAPI |
   | state machine | Diagram · Transitions · Matrix | same | Mermaid |

   - **Code** offers the same languages on every page, and the site remembers the pick
     (`localStorage`), so a reader who chooses Go sees Go everywhere.
   - **Export** holds formats for other tools and specs, not languages. The C header is
     here because it exists to be imported into Ghidra and Binary Ninja.
   - Every Code and Export view shows its file name, a Copy button and a Download button.
5. **Notes** (numbered; a table row links to its note), then **Sources** and
   **Referenced by** beside **History** (date and one line per change), then
   Previous / Next.

Across the site:

- **Status markers**: `?` in the accent colour for `[uncertain]`, `!` in red for `TODO`,
  and a coloured left edge on the row. Unmarked means confirmed. A legend sits under
  every table.
- **Links**: every field and enum value has a permalink (`#/Save/table/checksum` pins and
  flashes the row). Code views highlight the field when one is in the URL.
- **Search**: Ctrl K or `/` opens a palette over types, fields, enum values, opcodes,
  HTTP responses, states and RVAs.
- **Hex view**: only real bytes from a cited sample, with an offset/hex/ASCII grid beside a
  decode table. Hovering a byte or a row highlights both; clicking pins it.
- **HTTP**: a request table (headers, body fields with required/optional and evidence), a
  list of responses (status code, then fields and example), and an Exchange view showing
  one captured raw request and response with secrets redacted.
- **WebSocket**: a messages table (opcode, name, direction, body type, when, states it is
  valid in), a sequence diagram from one capture, and a transcript where clicking a frame
  opens its decoded bytes.
- **State machine**: the diagram is drawn from the transition table and shows nothing that
  isn't in it. Clicking a state dims the rest and lists its in/out transitions. The matrix
  has one cell for every state × event, marked moves / ignored / unknown.
- **Look**: dark by default with a light toggle; near-black neutral greys, one amber
  accent, a system UI font for prose, a mono font for anything from the format, and
  ligatures off (`>=` must not render as `≥`). No gradients, pills, emoji or KPI cards.
- **Widths**: the right-hand table of contents hides below 1240px, and the sidebar
  becomes a slide-out menu below 960px. Panels reflow on their own width
  (container queries): the hex decode table moves under the bytes, and two-column
  views stack. Code and diagrams scroll sideways rather than shrinking text further.

## Filling the template

In the `<script>`:

- `TYPES`: one entry per struct, enum or flag set in the headers.
  - Primitives: `u8 i8 u16 i16 u32 i32 u64 i64 f32 f64 char char16`. Wherever a type is
    expected you can give a primitive, the name of a `TYPES` entry, or another builder.

    | Builder | Meaning |
    |---|---|
    | `P('u16')` | primitive |
    | `E('ItemKind')`, `FL('SaveFlags')` | value enum, bit mask; a second argument overrides the stored size |
    | `REC('Vec2')` | one nested struct |
    | `ARR('char',4)`, `ARR('Vec2',2)` | fixed count; `char` and `char16` are fixed text |
    | `STR('u8')` | text with a length prefix; `STR({field:'len_name'})` uses an earlier field, `STR('eos')` runs to the end; options `{enc:'UTF-16LE', units:true}` (`units`: a UTF-16 length counts code units, not bytes) |
    | `VEC('Item','u16')` | counted list; also `{field:'num_items'}` or `'eos'` |
    | `OPT('u64',{f:'version',op:'>=',v:3})`, `OPT('u32',{f:'flags',mask:0x08,flag:'HasChecksum'})` | present only if |
    | `ONE('kind',{File:'FileBody',Dir:'DirBody'})` | body chosen by a tag (enum member names, or numbers); a third argument is the fixed size of a union |
    | `BE('u16')`, `LE('u16')` | byte order of one field |
  - `be:true` on a struct makes big-endian the default for its fields and length prefixes.
    A nested struct keeps its own order.
  - Per field: `n`, `t`, `d` (HTML), `src` (short evidence), and optionally
    `st:'unc'|'todo'`, `note` (the note number), `ver`, `magic`, and `at:'ofs_x'` for data
    reached through an offset held in an earlier field (counted from the start of the file).
  - Per entry: `kind`, `group`, `file`, `line`, `size` (fixed structs; checked), `base` and
    `be` (enums), `lead`, `facts`, `notes`, `sources`, `refs`, `history`. The struct a whole
    file starts with also gets `root:{id, title, ext}`: the Kaitai `meta`, the 010
    template header, and (with its `magic` field) ImHex's `#pragma magic`.
  - Enum values above 2^53 are written as BigInt (`0x8000000000000000n`).
  - `example` comes from a real sample only: `{file, by, hex, ranges:{field:[start,len]}, values:{field:'decoded'}}`.
    Leave it out when there are no real bytes; the Hex tab then disappears. Ranges of the
    leading fixed fields may be left out; the layout supplies them.
  - Offsets, the C++, C#, Rust, Go, JS, C, ImHex, 010 and Kaitai output are all
    generated from these entries.
    They follow SKILL.md: a fixed struct with `example` bytes gets the `bit_cast` check in
    its C++, the C export is the C core with `_Static_assert`s, and a big-endian enum or
    float is the raw integer in the overlay languages (C++, C#, Rust, Go) while ImHex and
    Kaitai, which decode byte order themselves, keep the type.
  - **Not supported:** varints, NUL-terminated strings, padding to an alignment, bit
    fields across bytes, and compressed or encrypted bodies. Model the raw bytes
    (`VEC('u8',…)`), describe the encoding in `d`, and say in the lead that the generated
    readers stop there. Don't bend another builder to look right.
- `SITE`: `name`, `version`, `tag`, `sub`, `compile` (the compilers the headers were
  checked with), `lead`; optional `evidence` (what the short forms in the Evidence column
  mean), `ns` and `goPkg` (C# namespace and Go package of the HTTP clients), `versions` (links to other
  builds of the site: `[{v, href, note}]`).
  The overview's cards and counts are generated from `TYPES` and `PAGES`.
- **HTML or plain text:** `lead`, `d`, `notes` and other prose take HTML, so write `<`
  and `&` as `&lt;` and `&amp;`. Names, `hex`, example JSON, raw exchanges and transcript
  text are escaped for you.
- `PAGES`: one entry per HTTP endpoint, WebSocket channel or state machine, keyed by its
  route name, which must not repeat a `TYPES` name. A state or opcode enum is on its
  machine's or channel's page already; give it a `TYPES` entry too only when a struct
  field uses it (the page key then needs another name, and `site-check` compares the
  values). Add as many of each kind as the headers have; each page's views, code,
  exports and diagrams are generated from its entry. Every entry has `kind`
  (`http`/`ws`/`sm`), `group`, `title`, `file`, `line`, `lead`, `notes`, `sources`, `refs`
  and `history`, plus:
  - `http`: `method`, `host`, `path` (with `{param}`s), `op` (the generated function name),
    `rev` (module+RVA of the caller), `seen`; `headers` (`n`, `v`, `d`; `arg` and `pre`
    when the value is a parameter, e.g. `pre:'Bearer '`); `params` (`n`, `t`, `ex`, `d`,
    `e`; path parameters only, `ex` required); `query` (the same, plus `opt`); `body`
    (`{name, ex, fields}` or `null`); `shapes` (JSON object name → fields
    `n`, `t`, `c`, optional `opt`, `st`, `d`; `t` is `string bool u32 i32 u64 i64 f64`, a
    shape name, or either plus `[]`); `resp` (`code`, `text`, `shape` or `null` for no body,
    `ex`, `seen`, and `name` when two codes share a shape); optional `exchange` (one
    captured raw request and response, secrets redacted). A header with
    `from:'build'` takes its value from that body field. With one success shape and at most
    one error shape the generated client returns that type; otherwise it returns the
    status with the matching body.
  - `ws`: `url`, `host`, `path`, `proto`, `header` (a `TYPES` struct or `null`), `sm` (the
    state machine page or `null`), `framing`, `opEnum`, `opBase`, `opBE`, `keepalive`. A
    JSON channel sets `format:'json'`, `opField` (the key that names the message), `shapes`
    as for HTTP, and string `op`s;
    `msgs` (`op`, `n`, `dir` `c`/`s`, `body`, `when`, `valid`, `c`, `todo`); `capture`
    (`file`, `total`, `by`, `hdr` = header length, `frames` with `t`, `dir`, `op`, `len`,
    `sum`, and for decoded frames `hex` and `dec` rows, or `text` on a JSON channel); `seq` (`actors` as
    `[id, name, sub]`, `steps` as `[from, to, label, time, state, {link, rep}]`). Without a
    `capture` or `seq` that tab is left out.
  - `sm`: `enumName`, `base`, `evEnum`, `evBase` (default: `base`), `initial`, `owner`, `holder`, `rev`, `ignored`
    (where unhandled pairs go); `states` (`n`, `c`, `v` = the value in the binary, for all
    or none, and `final:true` for an end state); `events` (`n`, `c`, `v`); `trs`
    (`f`, `e`, `t`, `trig`, `cond`, `ev`); `unknown` (pairs seen but not understood:
    `s`, `e`, `trig`, `d`, `ev`).
- Diagrams are laid out automatically. The sequence diagram puts one lifeline per actor
  and one row per step (`rep` steps are dashed). The state diagram orders states by a
  breadth-first walk from `initial`, in rows of four that snake so forward edges stay
  short; back edges and edges that skip a row run in lanes above and below, and
  self-loops sit on the state. Check the Diagram shot of each machine anyway: past about
  12 states, consider splitting the machine.
- `GROUPS`, `NAV`: the sidebar groups, the top nav, and the page order (which sets
  Previous / Next). Every `TYPES` and `PAGES` key belongs in exactly one group.

## Checking the site

1. Validate the data and generate the routes and code:
   ```
   node <skill-dir>/scripts/site-check.mjs site/index.html <scratch>/sitecheck
   ```
   It first checks the data against itself and exits 1 with a list: names used twice, pages
   missing from the sidebar, dead links, sizes and ranges that contradict the layout,
   documented values that don't match the example bytes, unknown types, HTTP examples that
   don't fit their shape, capture frames with the wrong length, unreachable states, enums
   that differ between a page and `TYPES`, and leftover sample text. Fix the data (or the
   header it came from); don't remove the example that exposed it.
2. Load every page × view in a headless browser and fail on any JavaScript error,
   using the mockup-sheet skill's shooter:
   ```
   node <mockup-sheet-dir>/scripts/shoot.mjs <scratch>/sitecheck
   ```
   Exit 2 means a page threw. Look at a few of the shots at full size, and at a narrow
   width (about 820px), too.
3. Compile what the Code and Export tabs show, with whatever toolchains are installed:
   ```
   cd <scratch>/sitecheck/code
   for f in cpp/*.hpp; do for cc in clang++ g++; do      # through an include line, so
     printf '#include "%s"\n' "${f#cpp/}" | $cc -std=c++20 -Wall -Wextra -Wpedantic \
       -Werror -fsyntax-only -Icpp -x c++ -; done; done     # #pragma once doesn't warn
   (cd cs && dotnet build)                       # TreatWarningsAsErrors is on
   (cd rust && cargo check)                      # --offline if the crates are cached
   (cd go && go vet ./... && go build ./... && gofmt -l .)   # gofmt must list nothing
   for f in js/*.mjs; do node --check "$f" && node -e "import('./$f')"; done
   for f in c/*.h; do printf '#include "%s"\nint unit;\n' "${f#c/}" \
     | clang -x c -std=c11 -Wall -Wextra -Wpedantic -Werror -fsyntax-only -Ic -; done
   ```
   `c/` has one header per type (what the Export tab shows) and `types.h` with all of
   them. For each language, say whether it was compiled or not.
4. Load the Export files in their tools. Every type's ImHex, 010 and Kaitai export is a
   standalone file (the type, everything it uses, and a placement or `meta`), so each one
   loads on its own. Install the parsers into a scratch folder, never globally (ask first
   if installs haven't been allowed):
   ```
   npm i --prefix <scratch>/tools kaitai-struct-compiler kaitai-struct js-yaml \
         @apidevtools/swagger-parser @asyncapi/parser mermaid
   node <skill-dir>/scripts/export-check.mjs <scratch>/sitecheck --tools <scratch>/tools
   node <mockup-sheet-dir>/scripts/shoot.mjs --page <scratch>/sitecheck/mermaid-check.html \
        --out <scratch>/sitecheck/mermaid.png           # exit 2 = a diagram failed
   ```
   `export-check` compiles each `.ksy`, and parses each type's Hex-tab bytes with Kaitai and
   with ImHex's CLI (`imhex --pl format`; set `IMHEX` if it isn't found), comparing every
   scalar with the documented value; a documented field the parse doesn't have is a failure.
   Nested records aren't compared in the outer record (each has its own page and sample) and
   are named in the output. It also validates OpenAPI and AsyncAPI and runs
   `bash -n` on the curl scripts. It exits 1 on any failure, or if nothing was checked. ImHex itself exits 0 when
   a pattern fails, so the script treats a missing output file as the failure.
   It can't check `.bt` files (010 Editor has no free command line) and reports them as
   unchecked; say so.
5. Import the C header into Ghidra, when it's installed, to see the layout the
   decompiler will use:
   ```
   analyzeHeadless <proj-dir> p -import <any sample file> -loader BinaryLoader \
     -processor x86:LE:64:default -noanalysis -scriptPath <skill-dir>/scripts/ghidra \
     -postScript ParseCHeader.java <scratch>/sitecheck/code/c/types.h -deleteProject
   ```
   It prints each struct's size and member offsets; they must match the offset comments.
