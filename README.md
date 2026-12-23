<p align="center">
  <img src="https://raw.githubusercontent.com/MithunWijayasiri/pi-kit/master/.github/banner.png" alt="pi-kit" width="100%">
</p>

<p align="center">
My extensions and themes for <a href="https://pi.dev">pi</a>.
</p>

## Overview

A [pi](https://pi.dev) package with the setup I use every day.

| Extension | What it does |
|:--|:--|
| [`claude-kit`](#claude-kit) | Uses your repo's `.claude/skills` and `.claude/rules` in pi |
| [`env-guard`](#env-guard) | Keeps `.env` files and their secret values away from the model |
| [`protected-paths`](#protected-paths) | Blocks `write` and `edit` inside `.git` and `node_modules` |
| [`read-binary-guard`](#read-binary-guard) | Stops `read` from loading binary files into context |
| [`statusline-pi`](#statusline-pi) | Shows model, context, cost, speed and git status in the footer |
| [`summarize`](#summarize) | Writes a structured summary when pi compacts a session |

Themes: `amber-dusk`, `amethyst-night`, `cyber-neon` and `deep-ocean`, all dark. To switch, open `/settings`, select **Theme** and pick one.

## Install

From npm:

```bash
pi install npm:pi-kit
```

Extensions run code on your machine, so read them before you install.

To update to the latest release:

```bash
pi update --extensions
```

<details>
<summary>Other sources</summary>

From GitHub, to follow `master` including unreleased changes:

```bash
pi install git:github.com/MithunWijayasiri/pi-kit
```

From a zip on the [releases page](https://github.com/MithunWijayasiri/pi-kit/releases), after you unzip it (replace `0.1.0` with your version). It doesn't update itself:

```bash
pi install ./pi-kit-0.1.0
```

From a local checkout, while developing:

```bash
pi install ./pi-kit
```

</details>

<details>
<summary>Install only some of it</summary>

Filter the package in `~/.pi/agent/settings.json`. This example loads one extension and all themes:

```json
{
  "packages": [
    {
      "source": "npm:pi-kit",
      "extensions": ["extensions/claude-kit.ts"]
    }
  ]
}
```

Use `[]` to load none of a type, such as `"themes": []`.

</details>

## Extensions

### claude-kit

Reads Claude Code's project files, so the same `.claude/` setup works in both tools.

- Skills in `.claude/skills/` load as pi skills.
- Rules in `.claude/rules/` and `~/.claude/rules/` load the same way as in Claude Code. User rules load before project rules.

pi loads `CLAUDE.md` itself, so it needs no setup.

Each rule is a markdown file. Its frontmatter sets when it loads:

````markdown
---
paths:
  - "apps/**"
  - "tests/**/*.{ts,tsx}"
---

# Locator rules

Rule content applies only to files matching the globs above.
````

| Rule file | Loads |
|:--|:--|
| No `paths:` frontmatter | Always, inlined into the system prompt every session |
| `paths:` globs | Lazily, appended to the result of the first `read`, `edit`, or `write` of a matching file |

Each lazy rule injects once per session. Compaction and `/tree` branch switches reset this, so the rule injects again on the next matching file.

<details>
<summary>How it works</summary>

The extension hooks these pi events:

1. `resources_discover` adds `<project>/.claude/skills/` to the paths pi searches for skills.
2. `session_start` scans both rules directories and builds the rules section. A malformed `paths:` value throws an error.
3. `before_agent_start` adds always-on rules to the system prompt and lists lazy rules with their globs.
4. `tool_result` appends a lazy rule to the result of a `read`, `edit`, or `write` on a matching file. When another tool made the call (such as `codemode`), the rule is appended to the next top-level tool result.
5. `session_compact` and `session_tree` clear the record of injected rules.

The project root is the nearest parent directory that contains `.claude` or `.git`. The search stops at your home directory and never uses it as the root.

The extension ignores every frontmatter key except `paths:`. Globs match against the path relative to the project root, the same as in Claude Code. `*.md` matches only files in the project root, `**/*.md` matches at any depth, and brace expansion like `*.{ts,tsx}` works.

</details>

<details>
<summary>Limitations</summary>

- pi loads `CLAUDE.md` itself and reads one context file per directory. If a directory has both `AGENTS.md` and `CLAUDE.md`, pi loads only `AGENTS.md`. pi doesn't follow `@import` directives and doesn't load `.claude/CLAUDE.md` or `CLAUDE.local.md`.
- The extension loads project skills only, not `~/.claude/skills/`.
- When the agent creates a new file, the rule arrives in the result of that `write`, after the file is written. It applies from the next edit onward.

</details>

### env-guard

Protects `.env`, `.env.*` and `*.env` files in two layers:

1. Blocks `read`, `write`, `edit`, `grep`, `ffgrep` and shell commands that target them.
2. Redacts their values, and secret-looking environment variables, from every tool result.

`.env.example`, `.env.sample` and `.env.template` stay readable. Run `/env-guard` to see what is protected.

> [!WARNING]
> This lowers the risk of leaking secrets, but is not a sandbox. It misses values shorter than 8 characters, common ones like `localhost`, values from files outside the working directory or past its first 5,000 folders, env files in `node_modules`, `.git` or symlinked folders, and most transformed values. Commands you run yourself with `!` aren't covered.

### protected-paths

Blocks the `write` and `edit` tools on any path inside `.git` or `node_modules`, including through symlinks. Shell commands aren't checked.

### read-binary-guard

Replaces the built-in `read` tool. For a binary or non-UTF-8 file, the model gets the file type, its size and a command to inspect it. Images and text files work as before.

### statusline-pi

Replaces the footer with:

- Directory, model, thinking level, context use, cache hit rate, session cost and tokens per second.
- In a git repository: branch, changed files, commits ahead and behind, and the pull request with its check status. The pull request needs the [`gh` CLI](https://cli.github.com).

`/statusline-pi` turns it on or off. `/statusline-refresh` reloads the git and pull request data.

### summarize

Replaces the summary pi writes during compaction, both automatic and `/compact`. It keeps your requests, constraints, files, errors and pending tasks under fixed headings. If it fails, pi's default summary is used.

## Development

```bash
npm ci
npm run typecheck
npm test
```

To release, bump the version in a pull request:

```bash
npm version patch --no-git-tag-version
```

After the merge, GitHub Actions publishes to npm and creates the tag and GitHub release with the zip.

## Credits

- `statusline-pi` comes from [luongnv89/pi-extensions](https://github.com/luongnv89/pi-extensions) (MIT).
- `protected-paths` and `summarize` started from the `protected-paths` and `custom-compaction` [examples in pi](https://github.com/earendil-works/pi) (MIT).

## License

[MIT](LICENSE)
