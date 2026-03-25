#!/usr/bin/env node

import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { log } from './log.ts';
import { validateConfig } from './validate.ts';
import { runLoop } from './loop.ts';
import { buildPrompt } from './prompts.ts';
import { runReview } from './review.ts';
import { createSession } from './session.ts';
import type { AgentName } from './agent.ts';
import type { Config } from './validate.ts';
import type { LoopResult } from './loop.ts';
import type { Session } from './session.ts';

const argv = await yargs(hideBin(process.argv))
	.scriptName('ralph')
	.usage('$0 [options] [prompt]')
	.option('agent', {
		alias: 'a',
		type: 'string',
		default: 'claude',
		describe: 'AI agent: claude or codex',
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
		describe: 'Read prompt from file instead of argument',
	})
	.option('review', {
		alias: 'r',
		type: 'string',
		describe: 'Run code review after loop (claude or codex)',
	})
	.option('review-prompt', {
		type: 'string',
		describe: 'Custom review prompt file',
	})
	.option('tasks', {
		type: 'string',
		demandOption: true,
		describe: 'File containing a task list for the agent to work through',
	})
	.option('priority', {
		alias: 'p',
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
	.example('$0 --tasks todo.md', 'Tasks only — prompt lives in the tasks file')
	.example('$0 --tasks todo.md "Work through the task list"', 'Tasks with a general prompt')
	.example('$0 --tasks todo.md -a codex -r claude -n 30 "Build REST API."', 'Codex with Claude review')
	.example('$0 --tasks todo.md -f prompt.md', 'Prompt from file')
	.version('1.0.0')
	.parse();

// Resolve prompt — optional when tasks file is provided
let prompt = (argv._ as string[]).join(' ');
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
	reviewPrompt,
	tasks: resolve(argv.tasks),
	priority: argv.priority ?? null,
	dryRun: argv.dryRun,
	verbose: argv.verbose,
	clean: argv.clean,
};

validateConfig(config);

const session = await createSession(config);

if (config.dryRun) {
	printDryRun(config, session);
	if (config.clean) await session.cleanup();
	process.exit(0);
}

// Handle Ctrl+C
process.on('SIGINT', () => {
	console.log();
	log.warn('Interrupted by user');
	session.save({ status: 'interrupted' });
	process.exit(130);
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

if (result.completed && config.reviewAgent) {
	await runReview(config, session);
}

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
function printDryRun(config: Config, session: Session): void {
	console.log(`
${log.bold('─── Dry Run ────────────────────────────────────────────')}
  Agent:           ${log.cyan(config.agent)}${config.model ? ` (${config.model})` : ''}
  Max iterations:  ${config.maxIterations}
  Timeout:         ${config.timeoutMinutes}min per iteration
  Review agent:    ${config.reviewAgent ?? log.dim('none')}
  Tasks file:      ${config.tasks}
  Log dir:         ${session.dir}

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
  Session:     ${session.id}${config.reviewAgent ? `\n  Review:      ${config.reviewAgent}` : ''}
${log.bold('────────────────────────────────────────────────────────')}
`);
}
