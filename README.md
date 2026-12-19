# Claude skills

Personal [Claude Code skills](https://docs.claude.com/en/docs/claude-code/skills). Each folder is one skill (`<name>/SKILL.md` plus its scripts).

| Skill | What it does |
|---|---|
| [mockup-sheet](mockup-sheet/SKILL.md) | Builds HTML mockups of a UI in several variants, screenshots them with headless Chrome/Edge, and lays them out on one labelled contact-sheet PNG. Needs Node 22+ and Chrome, Edge or Chromium. |
| [re-format-docs](re-format-docs/SKILL.md) | Writes reverse-engineered binary formats, protocols and structs as plain C++ headers: packed structs and enums with offset comments, provenance notes and `static_assert`s on every size and offset. |

## Install

All skills, for every project (clone into your personal skills folder):

```sh
git clone https://github.com/TrippleAWap/claude-skills ~/.claude/skills
```

If `~/.claude/skills` already exists, clone elsewhere and copy the skill folders you want into it.

One skill: copy its folder to `~/.claude/skills/<name>/` (all projects) or `<project>/.claude/skills/<name>/` (one project). Start a new Claude Code session to pick it up.
