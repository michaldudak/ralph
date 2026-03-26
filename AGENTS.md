# Agent Instructions

## Project Overview

Ralph is an autonomous AI development loop CLI that repeatedly runs Claude Code or OpenAI Codex against a prompt until a completion promise is detected. Written in TypeScript, it runs directly on Node >= 23.6.0 without a build step.

## Tech Stack

- **Language:** TypeScript (no build step — Node runs `.ts` files natively)
- **Runtime:** Node.js >= 23.6.0
- **Package manager:** pnpm
- **Linter:** ESLint (flat config in `eslint.config.js`)
- **Formatter:** Prettier
- **Type checker:** TypeScript

## Project Structure

All source files live in `src/`:

- `cli.ts` — Entry point, argument parsing with yargs, orchestration
- `loop.ts` — Main iteration loop with review-fix cycle and completion detection
- `agent.ts` — Child process spawning, session resumption (agent-agnostic)
- `agents/` — Agent definitions (one file per agent)
  - `types.ts` — `AgentDefinition` interface
  - `index.ts` — Registry, `AgentName` type, `getAgent()` lookup
  - `claude.ts` — Claude Code CLI command building and output parsing
  - `codex.ts` — OpenAI Codex CLI command building and output parsing
- `session.ts` — Session directory and log file management
- `prompts.ts` — Prompt assembly, review/fix prompts, signal tokens
- `validate.ts` — Config validation and CLI availability checks
- `log.ts` — Colored, timestamped terminal logging

## Before Finishing a Task

- Whenever the application logic is modified, make sure the README is updated, including the flowchart.
- Always run these checks before considering a task complete:

  ```sh
  pnpm lint
  pnpm typecheck
  pnpm format
  ```

  All must pass with no errors. Fix any issues before finishing.
