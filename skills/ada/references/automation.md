# JSON batches, Python and MCP

None of these show your names in decompiled code. For that, use `scripts/annotate.py`. Use these for lookups and scripts.

## `headless`: many lookups, one analysis

Commands are JSON objects, given with `-c` (repeatable) or as a list in a file with `-s`:

```sh
"$ADA" headless --keep-going \
  -c '{"cmd":"strings","filter":"key"}' \
  -c '{"cmd":"function","addr":"0x140001160"}' \
  -c '{"cmd":"xrefs","to":"0x140001160"}' F
```

```json
{"cmd":"strings","ok":true,"result":{"items":[{"addr":"0x14001fdac","size":12,"kind":"cstr","value":"invalid key"}],"total":1}}
```

| Command | Arguments |
|---|---|
| `info`, `sections`, `symbols` | |
| `functions`, `strings`, `imports` | `filter`, `limit` |
| `function` | `addr`: size, blocks, `callers`, `callees`, comment |
| `xrefs` | `to` or `from`, an address. A name was refused. |
| `disasm` | `function`, or `addr` and `count` |
| `bytes` | `addr`, `size` |
| `data` | `kind`: `cstr`, `vtable`, ... |
| `rename`, `comment` | `addr` with `name` or `text` |
| `annotations_save`, `state_save`, `export` | `path` |

`--list-commands` prints all of them.

- **It stops at the first failure** (exit 1) unless you add `--keep-going`. Check `ok` on each result.
- **Exit codes:** 0 ok, 1 a command failed, 2 usage, 3 load, 4 script or annotations, 5 analysis or state, 6 output.
- **Numbers in disassembly text are hexadecimal without a mark:** `sub rsp,28` is 0x28. `--function` prints `28h`.
- `--timeout SEC` limits the analysis. `--stream` answers one command per input line.

**Save and reopen.** `state_save` keeps the analysis, names and comments. Reload it with `--state`, which skips the analysis:

```sh
"$ADA" headless -c '{"cmd":"state_save","path":"app.state"}' F
"$ADA" headless --state app.state -c '{"cmd":"function","addr":"dispatch"}' F
```

A state from a different binary is refused with exit 5. `annotations_save` and `--annotations FILE` keep only names and comments, as small readable JSON.

**Patching:** `"$ADA" --patch-op asm:0x140001160:ret --output patched.exe F` writes a copy. The kinds are `nop`, `invert`, `always`, `never`, `asm` and `bytes`; `asm` and `invert` were tested. Patch only when the user asked for it.

## Python (`adapy`)

It is a folder in the ADA checkout and needs a `--shared` build. No installation is needed:

```sh
export PYTHONPATH=<ada>/projects/AdaPy
export ADA_LIBRARY=<ada>/build/ada.dll      # libada.so on Linux
export ADA_CLI=<ada>/build/libada_disasm    # with .exe on Windows
```

```python
import adapy

with adapy.Binary.open("app.exe") as b:
    b.analyze()                              # needed; opening does not analyse
    for s in b.strings:
        if "key" in s.value:
            for x in s.xrefs_to:
                f = b.function_at(x.from_addr)
                print(s.value, hex(x.from_addr), f.name if f else None)
    b.save_state("app.state")
```

- `Binary.imports` was empty for a PE file and correct for ELF. For PE imports use `headless`.
- There is no disassembly text in `Binary`. Use `adapy.Headless(path)` and `h.call("disasm", addr="0x...", count=8)["items"]`, or `adapy.run_headless(path, [commands])` for one batch.
- `rename` and comments are kept for the session, and with `save_state` or `save_annotations`.

## MCP server

```json
{"mcpServers": {"ada": {
  "command": "python",
  "args": ["-m", "adapy.mcp", "--root", "<folder with the binaries>", "--persist-annotations"],
  "env": {"PYTHONPATH": "<ada>/projects/AdaPy", "ADA_CLI": "<ada>/build/libada_disasm",
          "SLEIGHHOME": "<ada>/build/ghidra_sleigh_home"}}}}
```

- Start with `open_binary`. The file stays analysed until `close_binary` or the next `open_binary`.
- **Look up:** `list_functions`, `list_strings`, `list_imports`, `list_exports`, `list_sections`, `get_function`, `disassemble`, `xrefs_to`, `xrefs_from`, `read_bytes`, `search_bytes` (`text` or `hex`). Lists are paged: follow `next_offset`.
- **Note:** `rename`, `set_comment`. With `--persist-annotations` they are saved in `<binary>.ada-ann.json`.
- **`decompile`** starts the CLI, so it analyses the file again each time and ignores your renames. Open the annotated copy to see names.
- `--root` limits which files it may open. Set it.
- `list_exports` lists all symbols, including ADA's own `sym.fn_...` names.

`tools/ada-mcp.py` in the ADA repo is a second, simpler server. It runs the CLI anew for every call, so prefer the one above.
