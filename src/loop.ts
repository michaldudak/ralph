import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { log } from './log.ts';
import { runAgent } from './agent.ts';
import {
	buildCompletionPrompt,
	buildFixPrompt,
	buildPrompt,
	buildReviewPrompt,
} from './prompts.ts';
import type { Config } from './validate.ts';
import type { Session } from './session.ts';

export interface LoopResult {
	completed: boolean;
	status: string;
	iteration: number;
	elapsedMs: number;
}

const RATE_LIMIT_PATTERNS = [
	/rate.?limit/i,
	/too many requests/i,
	/429/,
	/quota exceeded/i,
	/overloaded/i,
];

// End-anchored signal patterns — only match when the signal is the final payload.
const ALL_DONE_PATTERN = /\s*<ralph:all-done>\s*$/;
const REVIEW_DONE_PATTERN = /\s*<ralph:review-done>\s*$/;
const TASK_DONE_PATTERN =
	/<ralph:task-done>\s*<task>([\s\S]*?)<\/task>\s*<summary>([\s\S]*?)<\/summary>\s*<\/ralph:task-done>\s*$/;

/** Checks whether the output ends with the all-done signal. */
function isAllDone(output: string): boolean {
	return ALL_DONE_PATTERN.test(output);
}

/** Checks whether the output ends with the review-done signal. */
function isReviewDone(output: string): boolean {
	return REVIEW_DONE_PATTERN.test(output);
}

/** Parses the structured task-done signal from the end of output. */
function parseTaskSignal(output: string): { task: string; summary: string } | null {
	const match = output.match(TASK_DONE_PATTERN);
	if (!match) return null;
	return { task: match[1].trim(), summary: match[2].trim() };
}

/** Returns true if the working directory is inside a git repository. */
function isGitRepo(): boolean {
	try {
		execFileSync('git', ['rev-parse', '--git-dir'], { stdio: 'ignore' });
		return true;
	} catch {
		return false;
	}
}

/** Returns true if the working tree has uncommitted changes (staged or unstaged) or untracked files. */
function isWorktreeDirty(): boolean {
	try {
		const status = execFileSync('git', ['status', '--porcelain'], {
			stdio: ['ignore', 'pipe', 'ignore'],
		})
			.toString()
			.trim();
		return status.length > 0;
	} catch {
		return false;
	}
}

/** Commits all current changes with a ralph-tagged message. Returns the commit hash, or null on failure. */
function commitTaskChanges(taskText: string, iteration: number): string | null {
	try {
		execFileSync('git', ['add', '-A'], { stdio: 'ignore' });
		// Check if there's anything to commit
		try {
			execFileSync('git', ['diff', '--cached', '--quiet'], { stdio: 'ignore' });
			// No staged changes — nothing to commit, return HEAD
			return execFileSync('git', ['rev-parse', 'HEAD'], {
				stdio: ['ignore', 'pipe', 'ignore'],
			})
				.toString()
				.trim();
		} catch {
			// diff --cached --quiet exits 1 when there are staged changes — commit them
		}
		const message = `ralph: iteration ${iteration}\n\n${taskText}`;
		execFileSync('git', ['commit', '-m', message], { stdio: 'ignore' });
		return execFileSync('git', ['rev-parse', 'HEAD'], {
			stdio: ['ignore', 'pipe', 'ignore'],
		})
			.toString()
			.trim();
	} catch {
		return null;
	}
}

/** Returns the current HEAD commit hash, or null if not in a git repo. */
function getHeadCommit(): string | null {
	try {
		return execFileSync('git', ['rev-parse', 'HEAD'], {
			stdio: ['ignore', 'pipe', 'ignore'],
		})
			.toString()
			.trim();
	} catch {
		return null;
	}
}

/** Runs a review-fix cycle: reviewer reports findings, dev fixes, repeat until review passes or max cycles. */
async function runReviewCycle(
	config: Config,
	session: Session,
	devSessionId: string,
	taskText: string,
	initialSummary: string,
	iteration: number,
	baselineCommit: string | null
): Promise<void> {
	const timeoutMs = config.timeoutMinutes * 60_000;
	let summary = initialSummary;

	for (let cycle = 1; cycle <= config.maxReviewCycles; cycle++) {
		// Run review agent
		log.info(`Review cycle ${log.cyan(String(cycle))} / ${config.maxReviewCycles}`);

		const reviewResult = await runAgent({
			agent: config.reviewAgent!,
			model: config.reviewModel,
			prompt: buildReviewPrompt({
				taskText,
				summary,
				tasksPath: config.tasks,
				customPrompt: config.reviewPrompt,
				baselineCommit,
			}),
			timeoutMs,
			verbose: config.verbose,
		});

		await session.saveReview(iteration, cycle, reviewResult.output);

		if (reviewResult.timedOut) {
			log.warn('Review timed out');
			continue;
		}

		if (reviewResult.exitCode !== 0) {
			log.warn(`Review agent exited with code ${reviewResult.exitCode}`);
			continue;
		}

		// Review passed — tell dev to mark task complete
		if (isReviewDone(reviewResult.output)) {
			log.ok('Code review passed');
			await resumeDevForCompletion(config, devSessionId, timeoutMs);
			return;
		}

		// Review found issues — resume dev to fix them
		log.info('Review found issues — resuming dev agent for fixes...');

		const fixResult = await runAgent({
			agent: config.agent,
			model: config.model,
			prompt: buildFixPrompt(reviewResult.output),
			timeoutMs,
			verbose: config.verbose,
			resume: devSessionId,
		});

		if (fixResult.timedOut) {
			log.warn('Fix iteration timed out');
			summary = '(fix attempt timed out — summary unavailable)';
			continue;
		}

		if (fixResult.exitCode !== 0) {
			log.warn(`Dev agent exited with code ${fixResult.exitCode} during fix`);
			summary = `(fix attempt failed with exit code ${fixResult.exitCode} — summary unavailable)`;
			continue;
		}

		// Parse updated summary from the fix output
		const fixSignal = parseTaskSignal(fixResult.output);
		if (fixSignal) {
			summary = fixSignal.summary;
		} else {
			log.warn('Could not parse fix summary — continuing with previous summary');
		}

		await sleep(2_000);
	}

	// Max review cycles exhausted — mark task done anyway
	log.warn(`Review did not converge in ${config.maxReviewCycles} cycles — marking task complete`);
	await resumeDevForCompletion(config, devSessionId, timeoutMs);
}

/** Resumes the dev agent to mark the current task as complete. */
async function resumeDevForCompletion(
	config: Config,
	devSessionId: string,
	timeoutMs: number
): Promise<void> {
	const result = await runAgent({
		agent: config.agent,
		model: config.model,
		prompt: buildCompletionPrompt(),
		timeoutMs,
		verbose: config.verbose,
		resume: devSessionId,
	});

	if (result.timedOut) {
		log.warn('Completion step timed out — task may not be marked done');
	} else if (result.exitCode !== 0) {
		log.warn(`Completion step exited with code ${result.exitCode} — task may not be marked done`);
	}
}

/** Runs the agent in a loop until it emits the completion signal, hits max iterations, or errors out. */
export async function runLoop(config: Config, session: Session): Promise<LoopResult> {
	const start = Date.now();
	const timeoutMs = config.timeoutMinutes * 60_000;
	const prompt = buildPrompt(config);
	const hasReview = !!config.reviewAgent;
	let useCommits = !config.noCommit && isGitRepo();

	// Guard: refuse to auto-commit if the worktree already has uncommitted changes
	if (useCommits && isWorktreeDirty()) {
		log.warn(
			'Working tree has uncommitted changes — disabling auto-commits to avoid mixing them with task work.\n' +
				'         Commit or stash your changes first, or use --no-commit to suppress this warning.'
		);
		useCommits = false;
	}

	console.log(
		`${log.bold(log.cyan('🔁 ralph'))} — starting autonomous loop\n` +
			`   ${log.dim(`Agent: ${config.agent}${config.model ? ` (${config.model})` : ''} | Max: ${config.maxIterations} | Timeout: ${config.timeoutMinutes}min`)}`
	);
	console.log();

	let iteration = 0;

	while (iteration < config.maxIterations) {
		iteration++;

		console.log(
			log.bold(
				`━━━ Iteration ${log.cyan(String(iteration))} / ${config.maxIterations} ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`
			)
		);

		const devSessionId = randomUUID();
		const baselineCommit = useCommits ? getHeadCommit() : null;

		const result = await runAgent({
			agent: config.agent,
			model: config.model,
			prompt,
			timeoutMs,
			verbose: config.verbose,
			sessionId: devSessionId,
		});

		// Handle timeout
		if (result.timedOut) {
			log.warn(`Iteration ${iteration} timed out after ${config.timeoutMinutes}min`);
			await session.saveIteration(iteration, { output: result.output, status: 'TIMEOUT' });
			continue;
		}

		// Check for rate limiting (regardless of exit code)
		if (RATE_LIMIT_PATTERNS.some((re) => re.test(result.output))) {
			log.warn('Rate limit detected — waiting 60s before retry...');
			await session.saveIteration(iteration, {
				output: result.output,
				status: result.exitCode === 0 ? 'RATE_LIMITED' : `ERROR:${result.exitCode}`,
			});
			await sleep(60_000);
			continue;
		}

		// Handle errors
		if (result.exitCode !== 0) {
			log.warn(`Agent exited with code ${result.exitCode}`);
			await session.saveIteration(iteration, {
				output: result.output,
				status: `ERROR:${result.exitCode}`,
			});
			continue;
		}

		await session.saveIteration(iteration, { output: result.output, status: 'OK' });

		// All done — no more pending tasks
		if (isAllDone(result.output)) {
			if (useCommits && !commitTaskChanges('all tasks completed', iteration)) {
				log.warn('Failed to commit final changes — review diffs may be inaccurate');
			}
			const elapsedMs = Date.now() - start;
			log.ok(`All done at iteration ${iteration}`);
			return { completed: true, status: 'completed', iteration, elapsedMs };
		}

		// Task finished — run review-fix cycle if enabled
		const signal = parseTaskSignal(result.output);
		if (signal) {
			log.ok(`Task completed at iteration ${iteration}`);

			if (hasReview) {
				const effectiveSessionId = result.sessionId ?? devSessionId;
				console.log();
				log.info(`${log.bold(`Starting review cycle with ${config.reviewAgent}...`)}`);
				await runReviewCycle(
					config,
					session,
					effectiveSessionId,
					signal.task,
					signal.summary,
					iteration,
					baselineCommit
				);
			}

			if (useCommits && !commitTaskChanges(signal.task, iteration)) {
				log.warn(
					'Failed to commit task changes — per-task review isolation lost for subsequent tasks'
				);
				useCommits = false;
			}

			log.info('Moving to next task');
			console.log();
			await sleep(2_000);
			continue;
		}

		log.info('No completion signal found — continuing...');
		console.log();

		// Brief pause between iterations
		await sleep(2_000);
	}

	// Exhausted max iterations
	const elapsedMs = Date.now() - start;
	log.warn('Max iterations reached without completion');
	return { completed: false, status: 'max_iterations', iteration, elapsedMs };
}
