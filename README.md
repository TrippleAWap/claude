# Claude

My [Claude Code](https://code.claude.com/docs) setup, kept in `~/.claude`.

| Path | What it is |
|---|---|
| [CLAUDE.md](CLAUDE.md) | Global rules for every session |
| [standards/](standards/README.md) | Coding standards imported from `CLAUDE.md` |
| [skills/](skills/README.md) | Personal skills, one folder each |

## Install

The repo is meant to be `~/.claude` itself. `.gitignore` ignores everything except the paths above, so credentials, sessions and history in that folder are never committed.

```sh
cd ~/.claude
git init -b main
git remote add origin https://github.com/TrippleAWap/claude
git fetch origin
git checkout -f main
```

`checkout -f` overwrites an existing `CLAUDE.md`, `skills/` or `standards/` files that the repo also has; back them up first. Start a new session to pick everything up.

To take only part of it, copy `standards/` or a folder from `skills/` into your own `~/.claude`.
