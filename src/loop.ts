import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { log } from './log.ts';
import { runAgent } from './agent.ts';
import {
	ALL_DONE,
	REVIEW_DONE,
	TASK_DONE_CLOSE,
	TASK_DONE_OPEN,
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

function escapeRegex(str: string): string {
	return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const TASK_SIGNAL_PATTERN = new RegExp(
	`${escapeRegex(TASK_DONE_OPEN)}\\s*<task>([\\s\\S]*?)</task>\\s*<summary>([\\s\\S]*?)</summary>\\s*${escapeRegex(TASK_DONE_CLOSE)}`
);

/** Parses the structured task-done signal to extract the task text and summary. */
function parseTaskSignal(output: string): { task: string; summary: string } | null {
	const match = output.match(TASK_SIGNAL_PATTERN);
	if (!match) return null;
	return { task: match[1].trim(), summary: match[2].trim() };
}

/** Runs a review-fix cycle: reviewer reports findings, dev fixes, repeat until review passes or max cycles. */
async function runReviewCycle(
	config: Config,
	session: Session,
	devSessionId: string,
	taskText: string,
	initialSummary: string,
	iteration: number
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
		if (reviewResult.output.includes(REVIEW_DONE)) {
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

		const hasTaskDone = result.output.includes(TASK_DONE_OPEN);
		const hasAllDone = result.output.includes(ALL_DONE);

		// All done — no more pending tasks
		if (hasAllDone) {
			const elapsedMs = Date.now() - start;
			log.ok(`All done at iteration ${iteration}`);
			return { completed: true, status: 'completed', iteration, elapsedMs };
		}

		// Task finished — run review-fix cycle if enabled
		if (hasTaskDone) {
			log.ok(`Task completed at iteration ${iteration}`);

			if (hasReview) {
				const signal = parseTaskSignal(result.output);
				if (signal) {
					const effectiveSessionId = result.sessionId ?? devSessionId;
					console.log();
					log.info(`${log.bold(`Starting review cycle with ${config.reviewAgent}...`)}`);
					await runReviewCycle(
						config,
						session,
						effectiveSessionId,
						signal.task,
						signal.summary,
						iteration
					);
				} else {
					log.warn('Could not parse task signal — skipping review');
				}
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
