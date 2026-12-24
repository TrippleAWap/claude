# Claude standards

Standards that [Claude Code](https://code.claude.com/docs) follows in every project, imported from the global `CLAUDE.md`.

| File | Loaded | What it covers |
|---|---|---|
| [coding.md](coding.md) | every session | Clear code instead of comments, no wasted time or memory by default, and measurement before optimizing at the cost of clarity |
| [languages.md](languages.md) | when needed | Traps per language: Go, C, C++, C#, Rust, Python, JavaScript/TypeScript |

## Install

These come with the [repo](../README.md#install), which lives in `~/.claude`; its `CLAUDE.md` already imports them. Using only this folder: copy it to `~/.claude/standards/` and add this line to `~/.claude/CLAUDE.md`, outside a code block:

```
@~/.claude/standards/coding.md
```

## Add a standard

Put it in its own file and add an `@` line for it in `CLAUDE.md`. Imported files use context in every session, so keep them short and move details to a file that is read only when needed.
