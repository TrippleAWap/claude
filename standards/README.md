# Claude standards

Standards that [Claude Code](https://code.claude.com/docs) follows in every project, imported from the global `CLAUDE.md`.

| File | Loaded | What it covers |
|---|---|---|
| [coding.md](coding.md) | every session | Clear code instead of comments, no wasted time or memory by default, and measurement before optimizing at the cost of clarity |
| [languages.md](languages.md) | when needed | Traps per language: Go, C, C++, C#, Rust, Python, JavaScript/TypeScript |

## Install

```sh
git clone https://github.com/TrippleAWap/claude-standards ~/.claude/standards
```

Then add this line to `~/.claude/CLAUDE.md`, outside a code block, and start a new session:

```
@~/.claude/standards/coding.md
```

## Add a standard

Put it in its own file and add an `@` line for it in `CLAUDE.md`. Imported files use context in every session, so keep them short and move details to a file that is read only when needed.
