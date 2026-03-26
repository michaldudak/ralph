# ralph

Autonomous AI development loop for Claude Code & OpenAI Codex.

Repeatedly feeds a prompt to an AI coding agent, working through a task list one item at a time until every task is checked off or the iteration limit is reached. Optionally runs a dev → review → fix feedback loop after each task using a separate review agent.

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

# Use a different model for the reviewer
ralph todo.md -r claude --review-model haiku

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
| `-r, --review`         | —        | Run a review-fix cycle after each task (`claude` or `codex`)   |
| `--review-model`       | —        | Model variant for the review agent                             |
| `--review-prompt`      | —        | Custom review prompt file                                      |
| `--max-review-cycles`  | `3`      | Max review-fix cycles per task                                 |
| `-v, --verbose`        | off      | Show full agent output and assembled prompt                    |
| `-d, --dry-run`        | off      | Print config and full prompt without running                   |
| `-c, --clean`          | off      | Remove session data after a successful run                     |
| `--no-commit`          | off      | Do not auto-commit between tasks (disables per-task review diffs) |

## How it works

```mermaid
flowchart TD
    START@{shape: sm-circ}
    START --> SELECT[Spawn a new agent to read the task file & select the next task] --> FOUND{Actionable tasks found?}
    FOUND -- no --> END@{shape: dbl-circ, label: "Exit - completed"}
    FOUND -- yes --> A[Work on the selected task]
    A --> B{Timed out?}
    B -- yes --> C{Max iterations?}
    B -- no --> D{Exit code 0?}
    D -- no --> E{Rate limited?}
    E -- yes --> F@{ shape: delay, label: "Wait 60s" } --> C
    E -- no --> C
    C -- no --> SELECT
    C -- yes --> FAIL@{shape: dbl-circ, label: "Exit — max iterations reached"}
    D -- yes --> G{Task completed?}
    G -- no --> C
    G -- yes --> H{Review enabled?}
    H -- no --> SELECT
    H -- yes --> R[Spawn review agent — report findings]
    R --> I{Review passed?}
    I -- yes --> MARK[Resume dev agent to mark task complete] --> SELECT
    I -- no --> K{Max review cycles?}
    K -- yes --> MARK
    K -- no --> FIX[Resume dev agent to fix issues] --> R
```

Each iteration spawns a **fresh agent process** with the same prompt but a **different codebase** — modified by previous iterations. The agent has no memory of prior runs but can see their effects. This creates a self-correcting loop where each iteration builds on (or fixes) the last.

**Auto-commits:** When running inside a git repository, Ralph automatically commits changes after each completed task (prefixed with `ralph: iteration N`). This gives the review agent a clean per-task diff instead of a cumulative one. Ralph will refuse to auto-commit if the working tree already has uncommitted changes — commit or stash first. Use `--no-commit` to disable this behavior entirely.

When review is enabled, the dev agent's session is preserved so it can be **resumed** with review findings. This gives the fix step full context of the original work without re-explaining everything.

## Task file format

The tasks file is a markdown checklist. Each line is a task:

```markdown
- [ ] Add input validation to the /users endpoint
- [ ] Write integration tests for the auth flow
- [ ] Update the README with API docs
- [x] Set up the project structure
```

The agent picks the first unchecked task (or uses the `--select` strategy), works on it, and marks it as complete. When review is enabled, the dev agent does **not** mark the task as complete — instead, a review-fix cycle runs, and the dev agent is resumed to mark the task complete only after the review passes (or max review cycles are exhausted).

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
    ├── agent.ts      # Spawns agents as child processes, session resumption
    ├── agents/       # Agent definitions (one file per agent)
    │   ├── types.ts  # AgentDefinition interface
    │   ├── index.ts  # Agent registry and AgentName type
    │   ├── claude.ts # Claude Code CLI settings
    │   └── codex.ts  # OpenAI Codex CLI settings
    ├── session.ts    # Session directory, iteration logging, metadata
    ├── prompts.ts    # Prompt assembly, review/fix prompts, signal tokens
    └── loop.ts       # Main iteration loop with review-fix cycle
```

## Review phase

When `-r <agent>` is set, a review-fix feedback loop runs after each task:

1. **Dev agent** completes the task, outputs a summary of changes (does not mark the task done)
2. **Review agent** receives the task context and summary, reviews the code, reports findings
3. If issues found: **dev agent is resumed** with the findings and fixes them
4. Steps 2–3 repeat until the review passes or `--max-review-cycles` is reached
5. **Dev agent is resumed** one final time to mark the task as complete

The default review prompt checks for correctness, security, testing, simplicity, and documentation. Findings are categorized as CRITICAL / MAJOR / MINOR / SUGGESTION. The reviewer only reports — it does not modify code.

Supply your own review criteria with `--review-prompt`:

```bash
ralph todo.md -r codex --review-prompt review-criteria.md
```

## Logging

All session data is saved under `.ralph/sessions/<session_id>/`:

```
.ralph/sessions/20260325_143022_a1b2/
├── meta.json             # session config
├── prompt.md             # the assembled prompt sent to the agent
├── iter_1.txt            # output from iteration 1
├── iter_1.status         # OK | TIMEOUT | ERROR:N
├── iter_2.txt
├── ...
├── review_1_1.txt        # review output (iteration 1, cycle 1)
├── review_1_2.txt        # review output (iteration 1, cycle 2)
└── summary.json          # final status, iterations, elapsed time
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
