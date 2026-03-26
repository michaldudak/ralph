# ralph

Autonomous AI development loop for Claude Code & OpenAI Codex.

Repeatedly feeds a prompt to an AI coding agent, working through a task list one item at a time until every task is checked off or the iteration limit is reached. Optionally runs a code review pass with a different agent afterward.

> **⚠️ Warning:** Ralph runs agents with all permission checks disabled (`--permission-mode bypassPermissions` for Claude, `--full-auto` for Codex). Agents can read, write, and delete files, execute arbitrary commands, and make network requests without confirmation. Use at your own risk and avoid running in directories containing sensitive data.

## Requirements

- **Node.js ≥ 23.6.0** (uses native TypeScript type stripping)
- **pnpm** (package manager)
- At least one of:
  - **Claude Code**: `npm i -g @anthropic-ai/claude-code`
  - **OpenAI Codex**: `npm i -g @openai/codex`

## Install

```bash
cd ralph
pnpm install
pnpm link --global
```

This makes the `ralph` command available everywhere.

## Quick start

```bash
# Tasks only — all context lives in the tasks file
ralph todo.md

# Tasks with a general prompt that applies to every iteration
ralph todo.md -p "Use Vitest for all tests"

# Use Codex as the main agent, Claude as reviewer
ralph todo.md -a codex -r claude -n 30

# Specify a model variant
ralph todo.md -m haiku

# Custom task selection strategy
ralph todo.md -s "pick the most impactful task first"

# Load prompt from a file
ralph todo.md -f prompt.md

# Check your config before running
ralph todo.md -d -a claude -n 50 -r codex

# Clean up session data after a successful run
ralph todo.md -c
```

## Options

| Flag                   | Default  | Description                                                    |
| ---------------------- | -------- | -------------------------------------------------------------- |
| `<tasks>`              | —        | **(required, positional)** Task list file (markdown checklist) |
| `-p, --prompt`         | —        | General prompt that applies to every iteration                 |
| `-a, --agent`          | `claude` | Main loop agent: `claude` or `codex`                           |
| `-m, --model`          | —        | Model variant (e.g. `haiku`, `gpt-4.1-mini`)                   |
| `-n, --max-iterations` | `20`     | Safety cap on iterations                                       |
| `-t, --timeout`        | `10`     | Per-iteration timeout in minutes                               |
| `-s, --select`         | —        | Strategy for picking the next task (default: first unchecked)  |
| `-f, --file`           | —        | Read prompt from a file instead of `-p`                        |
| `-r, --review`         | —        | Run a review pass after completion (`claude` or `codex`)       |
| `--review-prompt`      | —        | Custom review prompt file                                      |
| `-v, --verbose`        | off      | Show full agent output and assembled prompt                    |
| `-d, --dry-run`        | off      | Print config and full prompt without running                   |
| `-c, --clean`          | off      | Remove session data after a successful run                     |

## How it works

```
┌──────────────────────────────────────┐
│ Parse task file, find next           │
│ unchecked task                       │
└──────────────┬───────────────────────┘
               │
               ▼
       ┌───────────────┐
       │  Agent works  │
       │  on one task  │
       └───────┬───────┘
               │
               ▼
      ┌─────────────────┐  task done   ┌──────────────────┐
      │ Completion       │             │ More unchecked    │
      │ signal found?    ├────────────►│ tasks remain?     │
      └───────┬──────────┘             └───┬──────────┬───┘
           no │                        yes │       no │
              │                            │          │
              ▼                            ▼          ▼
       ┌──────────────┐             next iter   ┌──────────┐
       │ Max reached? │                         │ Review?  │
       └──┬───────┬───┘                         └──┬────┬──┘
       no │    yes│                            yes │ no │
          │       │                                │    │
          ▼       ▼                                ▼    ▼
      next iter  done                        run review done
```

Each iteration spawns a **fresh agent process** with the same prompt but a **different codebase** — modified by previous iterations. The agent has no memory of prior runs but can see their effects. This creates a self-correcting loop where each iteration builds on (or fixes) the last.

## Task file format

The tasks file is a markdown checklist. Each line is a task:

```markdown
- [ ] Add input validation to the /users endpoint
- [ ] Write integration tests for the auth flow
- [ ] Update the README with API docs
- [x] Set up the project structure
```

The agent picks the first unchecked task (or uses the `--select` strategy), works on it, marks it as complete, and signals that the task is done. The next iteration picks up the next unchecked task automatically.

The prompt is optional — if omitted, the agent relies entirely on the task descriptions. If provided, it's treated as a general instruction that applies to every iteration.

## Project structure

```
ralph/
├── package.json
├── tsconfig.json
├── eslint.config.js
└── src/
    ├── cli.ts        # Entry point, arg parsing, output formatting
    ├── log.ts        # Colored logging utilities
    ├── validate.ts   # Config & CLI availability checks
    ├── agent.ts      # Spawns claude / codex as child processes
    ├── session.ts    # Session directory, iteration logging, metadata
    ├── prompts.ts    # Prompt assembly and completion signal tokens
    ├── loop.ts       # Main iteration loop with completion detection
    └── review.ts     # Post-completion code review phase
```

## Review phase

When `-r <agent>` is set, a second agent runs a code review after the main loop completes. The default review prompt checks for correctness, security, testing, simplicity, and documentation. Findings are categorized as CRITICAL / MAJOR / MINOR / SUGGESTION.

The reviewer fixes issues directly and commits them. Supply your own review criteria with `--review-prompt`:

```bash
ralph todo.md -r codex --review-prompt review-criteria.md
```

When reviews are enabled, the task completion criteria is stricter — a task is only considered done after the review passes.

## Logging

All session data is saved under `.ralph/sessions/<session_id>/`:

```
.ralph/sessions/20260325_143022/
├── meta.json           # session config
├── prompt.md           # the prompt used
├── iter_1.txt          # output from iteration 1
├── iter_1.status       # OK | TIMEOUT | ERROR:N
├── iter_2.txt
├── ...
├── review_1.txt        # review iteration output
└── summary.json        # final status, iterations, elapsed time
```

Use `--clean` to remove session data automatically after a successful run.

## Writing good task lists

The loop works best with clear, actionable tasks:

```markdown
# ❌ Vague

- [ ] Make the API better
- [ ] Fix bugs

# ✅ Specific

- [ ] Add request body validation to POST /users using zod
- [ ] Fix 500 error when email field is missing in PATCH /users/:id
- [ ] Add rate limiting middleware (100 req/min per IP)
```

Tips:

- **One concern per task** — each task should be completable in a single iteration
- **Include verification steps** in the general prompt — e.g. "run tests after each change"
- **Use the general prompt for cross-cutting concerns** — style guides, testing requirements, etc.
- **Order tasks by dependency** — earlier tasks are picked first by default

## Rate limiting

Ralph detects rate limit responses (429, "rate limit", "quota exceeded") and automatically waits 60 seconds before retrying. The per-iteration timeout prevents hung sessions from blocking the loop indefinitely.

## .gitignore

Add `.ralph/` to your `.gitignore`:

```
.ralph/
```
