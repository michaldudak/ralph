import { log } from './log.ts';
import { runAgent } from './agent.ts';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Config } from './validate.ts';
import type { Session } from './session.ts';

const REVIEW_PROMISE = '<promise>REVIEW_DONE</promise>';

const DEFAULT_REVIEW_PROMPT = `\
You are a code reviewer. Review the recent changes in this repository.

Focus on:
1. **Correctness** — Does the code do what it claims? Are there logic bugs?
2. **Security** — Any obvious vulnerabilities, injection risks, or leaked secrets?
3. **Testing** — Are changes covered by tests? Are tests meaningful?
4. **Simplicity** — Is anything over-engineered or unnecessarily complex?
5. **Documentation** — Are public APIs and non-obvious logic documented?

Check git log and git diff for recent changes. Be specific: reference file names
and line numbers. Categorize findings as CRITICAL / MAJOR / MINOR / SUGGESTION.

If you find issues, fix them directly. Commit each fix separately with a
descriptive message prefixed with "review:".

When the review is complete and all issues are addressed, output:
${REVIEW_PROMISE}
`;

const MAX_REVIEW_ITERATIONS = 5;

/** Runs a code-review phase using the configured review agent, iterating up to 5 times until the reviewer signals completion. */
export async function runReview(config: Config, session: Session): Promise<void> {
	const reviewPrompt = config.reviewPrompt ?? DEFAULT_REVIEW_PROMPT;
	const timeoutMs = config.timeoutMinutes * 60_000;

	console.log();
	log.info(`${log.bold(`Starting code review with ${config.reviewAgent}...`)}`);

	for (let i = 1; i <= MAX_REVIEW_ITERATIONS; i++) {
		log.info(`Review iteration ${log.cyan(String(i))} / ${MAX_REVIEW_ITERATIONS}`);

		const result = await runAgent({
			agent: config.reviewAgent!,
			prompt: reviewPrompt,
			timeoutMs,
			verbose: config.verbose,
		});

		await session.saveReview(i, result.output);

		if (result.timedOut) {
			log.warn('Review iteration timed out');
			continue;
		}

		if (result.exitCode !== 0) {
			log.warn(`Review agent exited with code ${result.exitCode}`);
			continue;
		}

		if (result.output.includes(REVIEW_PROMISE)) {
			log.ok('Code review complete');
			return;
		}

		log.info('Review not done yet — continuing...');
		await sleep(2_000);
	}

	log.warn(`Review did not converge in ${MAX_REVIEW_ITERATIONS} iterations`);
}
