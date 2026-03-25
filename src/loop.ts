import { log } from './log.ts';
import { runAgent } from './agent.ts';
import { setTimeout as sleep } from 'node:timers/promises';
import { buildPrompt } from './prompts.ts';
import type { Config } from './validate.ts';
import type { Session } from './session.ts';

export interface LoopResult {
	completed: boolean;
	status: string;
	iteration: number;
	elapsedMs: number;
}

export const TASK_DONE = '<ralph:task-done>';
export const ALL_DONE = '<ralph:all-done>';

const RATE_LIMIT_PATTERNS = [
	/rate.?limit/i,
	/too many requests/i,
	/429/,
	/quota exceeded/i,
	/overloaded/i,
];

/** Runs the agent in a loop until it emits the completion promise, hits max iterations, or errors out. Handles timeouts and rate-limit backoff between iterations. */
export async function runLoop(config: Config, session: Session): Promise<LoopResult> {
	const start = Date.now();
	const timeoutMs = config.timeoutMinutes * 60_000;
	const prompt = buildPrompt(config);

	console.log(
		`${log.bold(log.cyan('🔁 ralph'))} — starting autonomous loop\n` +
			`   ${log.dim(`Agent: ${config.agent} | Max: ${config.maxIterations} | Timeout: ${config.timeoutMinutes}min`)}`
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

		const result = await runAgent({
			agent: config.agent,
			prompt,
			timeoutMs,
			verbose: config.verbose,
		});

		// Handle timeout
		if (result.timedOut) {
			log.warn(`Iteration ${iteration} timed out after ${config.timeoutMinutes}min`);
			await session.saveIteration(iteration, { output: result.output, status: 'TIMEOUT' });
			continue;
		}

		// Handle errors
		if (result.exitCode !== 0) {
			log.warn(`Agent exited with code ${result.exitCode}`);
			await session.saveIteration(iteration, {
				output: result.output,
				status: `ERROR:${result.exitCode}`,
			});

			// Check for rate limiting
			if (RATE_LIMIT_PATTERNS.some((re) => re.test(result.output))) {
				log.warn('Rate limit detected — waiting 60s before retry...');
				await sleep(60_000);
			}

			continue;
		}

		await session.saveIteration(iteration, { output: result.output, status: 'OK' });

		// In tasks mode, check task-done first — if the agent marked a task
		// complete, continue to the next iteration even if it also output all-done
		if (config.tasks && result.output.includes(TASK_DONE)) {
			log.ok(`Task completed at iteration ${iteration} — moving to next task`);
			console.log();
			await sleep(2_000);
			continue;
		}

		// Check for all-done (all tasks complete or single task finished)
		if (result.output.includes(ALL_DONE)) {
			const elapsedMs = Date.now() - start;
			log.ok(`All done at iteration ${iteration}`);
			return { completed: true, status: 'completed', iteration, elapsedMs };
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
