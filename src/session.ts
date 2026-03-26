import { randomBytes } from 'node:crypto';
import { mkdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from './validate.ts';

export interface Session {
	id: string;
	dir: string;
	saveIteration(iteration: number, data: { output: string; status: string }): Promise<void>;
	saveReview(iteration: number, cycle: number, output: string): Promise<void>;
	save(data: { status?: string; iterations?: number; elapsedMs?: number }): Promise<void>;
	cleanup(): Promise<void>;
}

/** Generates a session ID in YYYYMMDD_HHMMSS_XXXX format (timestamp + random suffix for parallel safety). */
function sessionId(): string {
	const now = new Date();
	const pad = (n: number, len = 2) => String(n).padStart(len, '0');
	const suffix = randomBytes(2).toString('hex');
	return [
		now.getFullYear(),
		pad(now.getMonth() + 1),
		pad(now.getDate()),
		'_',
		pad(now.getHours()),
		pad(now.getMinutes()),
		pad(now.getSeconds()),
		'_',
		suffix,
	].join('');
}

/** Creates a new session directory under .ralph/sessions/, writes initial metadata and prompt, and returns a Session handle for saving iteration data, reviews, summaries, and cleaning up. */
export async function createSession(config: Config, assembledPrompt: string): Promise<Session> {
	const id = sessionId();
	const dir = join(process.cwd(), '.ralph', 'sessions', id);
	await mkdir(dir, { recursive: true });

	const meta = {
		session_id: id,
		agent: config.agent,
		review_agent: config.reviewAgent,
		max_iterations: config.maxIterations,
		timeout_minutes: config.timeoutMinutes,
		started_at: new Date().toISOString(),
		cwd: process.cwd(),
	};

	await writeFile(join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
	await writeFile(join(dir, 'prompt.md'), assembledPrompt);

	return {
		id,
		dir,

		async saveIteration(iteration: number, { output, status }: { output: string; status: string }) {
			await writeFile(join(dir, `iter_${iteration}.txt`), output);
			await writeFile(join(dir, `iter_${iteration}.status`), status);
		},

		async saveReview(iteration: number, cycle: number, output: string) {
			await writeFile(join(dir, `review_${iteration}_${cycle}.txt`), output);
		},

		async save({
			status,
			iterations,
			elapsedMs,
		}: {
			status?: string;
			iterations?: number;
			elapsedMs?: number;
		}) {
			const summary = {
				status,
				iterations,
				elapsed_ms: elapsedMs,
				completed_at: new Date().toISOString(),
			};
			await writeFile(join(dir, 'summary.json'), JSON.stringify(summary, null, 2)).catch((e) => {
				const msg = e instanceof Error ? e.message : String(e);
				console.error(`Warning: failed to save session summary: ${msg}`);
			});
		},

		async cleanup() {
			// Remove session directory
			await rm(dir, { recursive: true, force: true });

			// Remove parent directories if empty: .ralph/sessions/, then .ralph/
			const sessionsDir = join(process.cwd(), '.ralph', 'sessions');
			const ralphDir = join(process.cwd(), '.ralph');

			for (const parent of [sessionsDir, ralphDir]) {
				try {
					await rmdir(parent);
				} catch {
					// Directory doesn't exist or not empty — nothing to do
				}
			}
		},
	};
}
