# Agent Instructions

## Project Overview

Ralph is an autonomous AI development loop CLI that repeatedly runs Claude Code or OpenAI Codex against a prompt until a completion promise is detected. Written in TypeScript, it runs directly on Node >= 23.6.0 without a build step.

## Tech Stack

- **Language:** TypeScript (no build step — Node runs `.ts` files natively)
- **Runtime:** Node.js >= 23.6.0
- **Package manager:** pnpm
- **Linter:** ESLint (flat config in `eslint.config.js`)
- **Formatter:** Prettier
- **Type checker:** TypeScript (`tsc --noEmit`)

## Project Structure

All source files live in `src/`:

- `cli.ts` — Entry point, argument parsing with yargs, orchestration
- `loop.ts` — Main iteration loop with completion detection and rate-limit backoff
- `agent.ts` — Child process spawning for Claude/Codex CLIs
- `review.ts` — Optional code review phase after loop completion
- `session.ts` — Session directory and log file management
- `validate.ts` — Config validation and CLI availability checks
- `log.ts` — Colored, timestamped terminal logging

## Before Finishing a Task

Always run these checks before considering a task complete:

```sh
pnpm lint
pnpm typecheck
pnpm format
```

All must pass with no errors. Fix any issues before finishing.
