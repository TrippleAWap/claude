---
name: mockup-sheet
description: Build HTML mockups of a UI (app screens, desktop tools, dashboards, web pages, dialogs) in several design variants, screenshot each one with a headless browser, and lay the screenshots out on a single labelled contact-sheet PNG with a title and a one-line caption per variant. Use this whenever the user wants UI mockups, wireframes, layout explorations, design options, "N ways to do X", variants of a screen, A/B layouts, a comparison grid or board of screens, or screenshots of a proposed UI, even if they don't say "contact sheet" or "HTML". Also use to rework, extend or re-shoot an existing mockup sheet.
---

# Mockup sheet

Produce a set of realistic HTML mockups, screenshot them, and assemble one image that a person can scan in seconds: a title, a subtitle that frames the exploration, then a grid of panels, each with a short label above and a one-sentence caption below. The point is a *decision aid*: the reader compares options side by side and picks one, so each panel must differ from the others in one clear way, and the caption must say what that way is.

## Workflow

1. **Frame the exploration.** Work out the subject (what screen, which app, whose user), the baseline (the current pick or the most obvious layout), and the axis being explored. Default to 9 panels in a 3-column grid (baseline + 8 variants); 6 or 3 also work. If the request names the variants, use those. If it's vague, choose variants that are genuinely different ideas, not colour swaps, and state your choices in one line rather than asking.

2. **Set up a working folder** (in the project if the user has one, else the scratchpad):
   ```
   <dir>/
     sheet.json     # title, subtitle, panels (see below)
     base.css       # shared tokens + layout of the baseline
     app.html       # the mockup; variants switch via ?v=<name>
     shots/         # written by the script
     sheet.png      # the deliverable
   ```

3. **Build the baseline first, fully.** One `app.html` with a shared `base.css`. Get it looking like a real product before making variants: variants inherit its quality and its flaws.

4. **Add variants as switches, not copies.** Read `?v=` in a small script at the top of `<body>` and put it on `<body class="v-rail">` (multiple allowed: `?v=rail,compact`). Each variant is then a block of CSS under `.v-rail …` plus, where needed, an extra hidden-by-default element. This keeps panels consistent (same data, same chrome) so the only thing that changes is the idea being shown. Use a separate HTML file only when a variant is a different screen entirely.
   ```html
   <script>document.body.className = (new URLSearchParams(location.search).get('v') || '')
     .split(',').filter(Boolean).map(v => 'v-' + v).join(' ');</script>
   ```

5. **Write `sheet.json`:**
   ```json
   {
     "title": "ADA disassembly page: 1D reworked",
     "subtitle": "IDA frame with Hopper's inspector and Cutter's console, eight more ways. The first panel is 1D as picked. Sample data is made up.",
     "columns": 3,
     "viewport": { "width": 1440, "height": 900 },
     "theme": "dark",
     "items": [
       { "label": "1D", "file": "app.html", "caption": "The pick, unchanged, as the baseline." },
       { "label": "1D.1 Inspector rail", "file": "app.html?v=rail", "caption": "The inspector folds into an icon rail on the right edge; click to slide a panel out." },
       { "label": "1D.8 Light theme", "file": "app.html?v=light", "caption": "1D in the app's light theme." }
     ]
   }
   ```
   Optional keys: per-item `viewport` (e.g. a narrow mobile panel), `shot` (PNG name), top-level `sheetWidth` (default 2000), `sheetScale` (2 for a crisp, larger file), `output` (default `sheet.png`), `theme` (`dark`/`light`, the sheet's own background).

6. **Shoot:**
   ```
   node <skill-dir>/scripts/shoot.mjs <dir>
   node <skill-dir>/scripts/shoot.mjs <dir> --only "1D.3 Xrefs in the inspector"   # redo one panel + sheet
   node <skill-dir>/scripts/shoot.mjs --page some.html --out some.png --width 1440 --height 900 --scale 2
   ```
   Needs Node 22+ and Chrome, Edge or Chromium installed (set `MOCKUP_BROWSER` to the executable if it isn't found). No npm install. Starting a browser is the slow part (10–20 s on Windows), so the first run leaves a hidden headless browser running and later runs reuse it: a warm 9-panel sheet takes about 5 s and a `--only` re-shoot about 2 s. Panels are shot in parallel. The warm browser closes itself after 15 minutes unused (`MOCKUP_KEEPALIVE=<minutes>` to change, `0` to never keep one; `node shoot.mjs --stop` closes it now). Give the first command a 2-minute timeout. It reports JS errors and failed resource loads per panel and exits 2 if any occurred: fix those, don't ship over them.

7. **Look at the result before handing it over.** Open `sheet.png` (and any doubtful `shots/*.png` at full size) with the image viewer/Read tool and check: does every panel render (no blank areas, overflow, cut-off text, scrollbars, missing fonts)? Is each variant's difference actually visible at thumbnail size? If a difference is too subtle to see in the grid, make it bolder or pick a different variant. Re-shoot with `--only`.

8. **Deliver** the sheet image (show it inline if the interface can display images) and its absolute path, plus the folder path so the user can open individual panels or the HTML. Offer the natural next step: rework a picked panel into its own sheet (1D → 1D.1…1D.8), which is how these explorations usually proceed.

## Making mockups look real

A mockup is convincing when it's dense with plausible content, so the reader judges the layout instead of being distracted by placeholders.

- **Real content, not lorem ipsum.** Invent plausible domain data: function names and addresses for a disassembler, invoice rows for a billing app, real-sounding filenames, timestamps, counts. Keep the same dataset across all panels. Say in the subtitle that sample data is made up.
- **Full chrome.** Desktop apps get a title/menu bar, toolbar, sidebars, tabs, status bar with small grey facts (e.g. "Analysis done · 1,248 functions · 0.84 s"). Web apps get nav, breadcrumbs, footers. Empty edges read as unfinished.
- **Typography like the target platform.** System UI font stack for chrome (`"Segoe UI", system-ui, -apple-system, sans-serif`), a monospace stack for code (`"Cascadia Mono", Consolas, "JetBrains Mono", Menlo, monospace`). Avoid web fonts from the network: shots are taken offline and fail silently into fallbacks.
- **Restrained colour.** Neutral greys for surfaces with 3–4 steps of elevation, one accent for selection/focus, a small set of semantic colours (syntax highlighting, status). Define them as CSS variables in `base.css` so a theme variant is just a variable override.
- **Pick a target size and stick to it.** 1440×900 suits desktop apps; 390×844 for phones (use per-item `viewport`). Use `overflow:hidden` on the app frame so nothing scrolls; a scrollbar in a screenshot looks like a bug.
- **No images from the internet.** Draw icons as inline SVG or simple CSS shapes; a missing image is a broken panel.
- **Inspirations, not copies.** When the user references existing products ("IDA's frame with Hopper's inspector"), borrow the layout idea, not the logo, name or exact look; the mockup is for their own product.

## Writing the labels and captions

- **Label:** an ID plus a 2–4 word name: `1D.4 Pseudocode tab`. IDs let people reply "go with 1D.4"; sub-numbering (`1D.1`, `1D.2`) shows lineage from an earlier pick.
- **Caption:** one or two plain sentences saying what is different and why it might be better: "Console and Output side by side in the bottom dock rather than tabs, so command results and the log are both visible." Don't describe what's the same as the baseline.
- **Title:** the screen and the round ("ADA disassembly page: 1D reworked"). **Subtitle:** what was combined or explored, which panel is the baseline, and caveats (made-up data, placeholder commands).
- The first panel is the baseline, unchanged, so every other panel can be read as a diff against it.
