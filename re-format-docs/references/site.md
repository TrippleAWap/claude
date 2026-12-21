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
   | enum / flags | Table (flags add an 8-bit strip) | same | same |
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
  - Struct fields are built from `P('u16')`, `BE('u16')`, `E('ItemKind','u8')`,
    `FL('SaveFlags','u8')`, `ARR('char',4)`, `STR('u8')` (u8 length prefix),
    `VEC('Item','u16')` (u16 count) and `OPT('u64',{f:'version',op:'>=',v:3})` or
    `OPT('u32',{f:'flags',mask:0x08,flag:'HasChecksum'})`.
  - Per field: `n`, `t`, `d` (may contain links), `src` (short evidence), and optionally
    `st:'unc'|'todo'`, `note` (the note number), `ver` and `magic`.
  - Per entry: `kind`, `group`, `file`, `line`, `size` (fixed structs), `base` and `be`
    (enums), `lead`, `facts`, `notes`, `sources`, `refs`, `history`.
  - `example` comes from a real sample only: `{file, by, hex, ranges:{field:[start,len]}, values:{field:'decoded'}}`.
    Leave it out when there are no real bytes; the Hex tab then disappears.
  - Offsets, the C++, C#, Rust, Go, JS, C, ImHex, 010 and Kaitai output are all
    generated from these entries.
- `PAGES`, `GROUPS`, `NAV`: the sidebar groups, the top nav, and the page order (which
  sets Previous / Next).
- HTTP, WebSocket and state-machine pages:
  - Their data lives in `HTTP_*`, `RESP`, `MSG`, `FRAMES`, `WS_*`, `SM_*`, `STS`, `TRS`,
    `EVS` and `SMEV`.
  - The C# / Rust / Go / JS for WebSocket opcodes and state machines are generated from
    `WS_CPP`, `SM_CPP` and `TRS`. The HTTP code is written by hand in each language;
    compile it (see below).
  - These page functions hold one endpoint, one channel and one machine, and the
    sequence and state diagrams have hand-placed coordinates. For more than one of a
    kind, make the page function take its data as a parameter instead of copying it.

## Checking the site

1. Generate the routes and code:
   ```
   node <skill-dir>/scripts/site-check.mjs site/index.html <scratch>/sitecheck
   ```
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
   (cd cs && dotnet build)                       # TreatWarningsAsErrors is on
   (cd rust && cargo check)                      # --offline if the crates are cached
   (cd go && go vet ./... && go build ./... && gofmt -l .)   # gofmt must list nothing
   for f in js/*.mjs; do node --check "$f"; done
   clang -x c -std=c11 -fsyntax-only -Wall -Wextra -Werror c/types.h
   ```
   For each language, say whether it was compiled or not. The files in `code/export/`
   (ImHex, 010 Editor, Kaitai, OpenAPI, AsyncAPI, Mermaid) only count as checked once
   they've been loaded in their tool.
