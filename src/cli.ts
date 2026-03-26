#!/usr/bin/env node

import { relative, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { log } from './log.ts';
import { validateConfig } from './validate.ts';
import { runLoop } from './loop.ts';
import { buildPrompt } from './prompts.ts';
import { createSession } from './session.ts';
import { AGENT_NAMES, type AgentName } from './agents/index.ts';
import type { Config } from './validate.ts';
import type { LoopResult } from './loop.ts';
import type { Session } from './session.ts';

const argv = await yargs(hideBin(process.argv))
	.scriptName('ralph')
	.usage('$0 <tasks> [options]')
	.command('$0 <tasks>', 'Run the autonomous task loop', (yargs) => {
		yargs.positional('tasks', {
			type: 'string',
			describe: 'File containing a task list for the agent to work through',
			demandOption: true,
		});
	})
	.option('prompt', {
		alias: 'p',
		type: 'string',
		describe: 'General prompt that applies to every iteration',
	})
	.option('agent', {
		alias: 'a',
		type: 'string',
		default: 'claude',
		describe: `AI agent: one of ${AGENT_NAMES.join(', ')}`,
	})
	.option('model', {
		alias: 'm',
		type: 'string',
		describe: 'Model variant to use (e.g. haiku, gpt-4.1-mini)',
	})
	.option('max-iterations', {
		alias: 'n',
		type: 'number',
		default: 20,
		describe: 'Max loop iterations',
	})
	.option('timeout', {
		alias: 't',
		type: 'number',
		default: 10,
		describe: 'Per-iteration timeout in minutes',
	})
	.option('file', {
		alias: 'f',
		type: 'string',
		describe: 'Read prompt from file instead of -p argument',
	})
	.option('review', {
		alias: 'r',
		type: 'string',
		describe: `Model to do a review after each task (one of ${AGENT_NAMES.join(', ')}); if not set, no reviews will be done`,
	})
	.option('review-model', {
		type: 'string',
		describe: 'Model variant for the review agent (e.g. haiku, gpt-4.1-mini)',
	})
	.option('review-prompt', {
		type: 'string',
		describe: 'Custom review prompt file',
	})
	.option('max-review-cycles', {
		type: 'number',
		default: 3,
		describe: 'Max review-fix cycles per task',
	})
	.option('select', {
		alias: 's',
		type: 'string',
		describe: 'Strategy for picking the next task (default: first unchecked)',
	})
	.option('dry-run', {
		alias: 'd',
		type: 'boolean',
		default: false,
		describe: 'Print config and exit',
	})
	.option('verbose', {
		alias: 'v',
		type: 'boolean',
		default: false,
		describe: 'Show full agent output in terminal',
	})
	.option('clean', {
		alias: 'c',
		type: 'boolean',
		default: false,
		describe: 'Remove session data after a successful run',
	})
	.option('no-commit', {
		type: 'boolean',
		default: false,
		describe: 'Do not auto-commit between tasks (disables per-task review diffs)',
	})
	.conflicts('file', 'prompt')
	.example('$0 todo.md', 'Tasks only — prompt lives in the tasks file')
	.example('$0 todo.md -p "Work through the task list"', 'Tasks with a general prompt')
	.example('$0 todo.md -p "Build API" -s "most impactful first"', 'Custom task selection')
	.example('$0 todo.md -a codex -r claude -n 30 -p "Build REST API."', 'Codex with Claude review')
	.example('$0 todo.md -f prompt.md', 'Prompt from file')
	.version('1.0.0')
	.parse();

// Resolve prompt — from -p flag or --file
let prompt = argv.prompt ?? '';
if (argv.file) {
	prompt = await readFile(resolve(argv.file), 'utf-8');
}
prompt = prompt.trim();

// Resolve review prompt
let reviewPrompt: string | null = null;
if (argv.reviewPrompt) {
	reviewPrompt = await readFile(resolve(argv.reviewPrompt), 'utf-8');
}

const config: Config = {
	agent: argv.agent as AgentName,
	model: argv.model ?? null,
	maxIterations: argv.maxIterations,
	timeoutMinutes: argv.timeout,
	prompt,
	reviewAgent: (argv.review as AgentName) ?? null,
	reviewModel: argv.reviewModel ?? null,
	reviewPrompt,
	maxReviewCycles: argv.maxReviewCycles,
	tasks: relative(process.cwd(), resolve(argv.tasks as string)) || (argv.tasks as string),
	select: argv.select ?? null,
	dryRun: argv.dryRun,
	verbose: argv.verbose,
	clean: argv.clean,
	noCommit: argv.noCommit,
};

validateConfig(config);

if (config.dryRun) {
	printDryRun(config);
	process.exit(0);
}

const session = await createSession(config, buildPrompt(config));

// Handle Ctrl+C
process.on('SIGINT', () => {
	console.log();
	log.warn('Interrupted by user');
	session.save({ status: 'interrupted' }).finally(() => process.exit(130));
});

log.info(`Session: ${log.cyan(session.id)}`);
log.info(`Logs:    ${log.dim(session.dir)}`);
console.log();

if (config.verbose) {
	const fullPrompt = buildPrompt(config);
	console.log(log.bold('─── Full Prompt ────────────────────────────────────────'));
	console.log(fullPrompt);
	console.log(log.bold('────────────────────────────────────────────────────────'));
	console.log();
}

const result = await runLoop(config, session);

printSummary(config, result, session);

if (config.clean && result.completed) {
	await session.cleanup();
	log.info('Session data cleaned up');
} else {
	await session.save({
		status: result.status,
		iterations: result.iteration,
		elapsedMs: result.elapsedMs,
	});
}

/** Prints the resolved configuration without executing the loop. */
function printDryRun(config: Config): void {
	console.log(`
${log.bold('─── Dry Run ────────────────────────────────────────────')}
  Agent:           ${log.cyan(config.agent)}${config.model ? ` (${config.model})` : ''}
  Max iterations:  ${config.maxIterations}
  Timeout:         ${config.timeoutMinutes}min per iteration
  Review agent:    ${config.reviewAgent ? `${config.reviewAgent}${config.reviewModel ? ` (${config.reviewModel})` : ''}` : log.dim('none')}
  Review cycles:   ${config.reviewAgent ? config.maxReviewCycles : log.dim('n/a')}
  Tasks file:      ${config.tasks}

  ${log.bold('Prompt:')}
${buildPrompt(config)
	.split('\n')
	.map((l) => `    ${l}`)
	.join('\n')}
${log.bold('────────────────────────────────────────────────────────')}
`);
}

/** Prints a formatted summary of the loop result including status, iteration count, and elapsed time. */
function printSummary(config: Config, result: LoopResult, session: Session): void {
	const statusLabel =
		result.status === 'completed'
			? `${log.green('✔')} COMPLETED`
			: result.status === 'max_iterations'
				? `${log.yellow('⚠')} MAX ITERATIONS`
				: `${log.red('✖')} ${result.status.toUpperCase()}`;

	const elapsed = (result.elapsedMs / 1000).toFixed(1);

	console.log(`
${log.bold('─── Summary ────────────────────────────────────────────')}
  Status:      ${statusLabel}
  Agent:       ${config.agent}${config.model ? ` (${config.model})` : ''}
  Iterations:  ${result.iteration} / ${config.maxIterations}
  Elapsed:     ${elapsed}s
  Session:     ${session.id}${config.reviewAgent ? `\n  Review:      ${config.reviewAgent}${config.reviewModel ? ` (${config.reviewModel})` : ''}` : ''}
${log.bold('────────────────────────────────────────────────────────')}
`);
}
