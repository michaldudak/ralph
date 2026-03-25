# ralph

Autonomous AI development loop for Claude Code & OpenAI Codex.

Repeatedly feeds a prompt to an AI coding agent until it detects a completion promise or hits the iteration limit. Optionally runs a code review pass with a different agent afterward.

## Install

```bash
# Clone / copy the ralph directory, then link it globally
cd ralph
npm link
```

This makes the `ralph` command available everywhere.

Requires at least one of:

- **Claude Code**: `npm i -g @anthropic-ai/claude-code`
- **OpenAI Codex**: `npm i -g @openai/codex`

## Quick start

```bash
# Basic loop — Claude iterates until it outputs the promise string
ralph "Refactor all Button components to use the new Slot API. Output <promise>DONE</promise> when complete."

# Use Codex as the main agent, Claude as reviewer
ralph -a codex -r claude -n 30 "Migrate from Emotion to Tailwind. Output <promise>DONE</promise>."

# Load prompt from a file
ralph -f tasks/migrate-tests.md -r codex

# Check your config before running
ralph -d -a claude -n 50 -r codex "Refactor auth module."
```

## Options

| Flag                   | Default                   | Description                                              |
| ---------------------- | ------------------------- | -------------------------------------------------------- |
| `-a, --agent`          | `claude`                  | Main loop agent: `claude` or `codex`                     |
| `-n, --max-iterations` | `20`                      | Safety cap on iterations                                 |
| `-t, --timeout`        | `10`                      | Per-iteration timeout in minutes                         |
| `-p, --promise`        | `<promise>DONE</promise>` | String the agent outputs when finished                   |
| `-f, --file`           | —                         | Read prompt from a file                                  |
| `-r, --review`         | —                         | Run a review pass after completion (`claude` or `codex`) |
| `--review-prompt`      | —                         | Custom review prompt file                                |
| `-v, --verbose`        | off                       | Show full agent output in terminal                       |
| `-d, --dry-run`        | off                       | Print config without running                             |

## How it works

```
┌────────────────────────────────────┐
│ Feed prompt to agent (claude/codex)│
└──────────────┬─────────────────────┘
               │
               ▼
       ┌───────────────┐
       │  Agent works  │
       │  on codebase  │
       └───────┬───────┘
               │
               ▼
      ┌────────────────┐   yes   ┌───────────────┐
      │ Promise found? ├────────►│ Review phase? │
      └───────┬────────┘         └───┬─────────┬─┘
           no │                  yes │      no │
              │                      │         │
              ▼                      ▼         ▼
       ┌──────────────┐       ┌────────────┐  done
       │ Max reached? │       │ Run review │
       └──┬───────┬───┘       │ agent      │
       no │    yes│           └────────────┘
          │       │
          ▼       ▼
      next iter  done
```

Each iteration the agent sees the **same prompt** but a **different codebase** — modified by its own previous iterations. This creates a self-correcting feedback loop where the agent reads its previous work, finds what's broken, and refines it.

## Project structure

```
ralph/
├── package.json
└── src/
    ├── cli.js        # Entry point, arg parsing, output formatting
    ├── log.js        # Colored logging utilities
    ├── validate.js   # Config & CLI availability checks
    ├── agent.js      # Spawns claude / codex as child processes
    ├── session.js    # Session directory, iteration logging, metadata
    ├── loop.js       # Main iteration loop with completion detection
    └── review.js     # Post-completion code review phase
```

## Review phase

When `-r <agent>` is set, a second agent runs a code review after the main loop completes. The default review prompt checks for correctness, security, testing, simplicity, and documentation. Findings are categorized as CRITICAL / MAJOR / MINOR / SUGGESTION.

The reviewer fixes issues directly and commits them. Supply your own review criteria with `--review-prompt`:

```bash
ralph -r codex --review-prompt review-criteria.md "Build feature X. Output <promise>DONE</promise>."
```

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

## Writing good prompts

The loop's effectiveness depends almost entirely on prompt quality:

```
❌  "Build a todo API and make it good."

✅  "Build a REST API for todos.
    When complete:
    - All CRUD endpoints working
    - Input validation on all routes
    - Tests passing (coverage > 80%)
    - README with endpoint documentation
    Output: <promise>DONE</promise>"
```

Tips:

- **Define clear exit criteria** — the agent needs to know what "done" looks like
- **Include verification steps** — "run tests", "check lint", "verify types"
- **Always include the promise string** in the prompt itself
- **Phase large work** — break big tasks into sequential ralph runs rather than one mega-prompt

## Rate limiting

Ralph detects rate limit responses (429, "rate limit", "quota exceeded") and automatically waits 60 seconds before retrying. The per-iteration timeout prevents hung sessions from blocking the loop indefinitely.

## .gitignore

```
.ralph/
```
