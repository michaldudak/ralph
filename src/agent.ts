import { spawn } from 'node:child_process';
import { getAgent, type AgentName } from './agents/index.ts';

export type { AgentName };

export interface AgentOptions {
	agent: AgentName;
	model?: string | null;
	prompt: string;
	timeoutMs: number;
	verbose: boolean;
	/** Pre-assigned session ID for the agent (Claude: --session-id). */
	sessionId?: string;
	/** Session ID to resume (Claude: --resume, Codex: exec resume). */
	resume?: string;
}

export interface AgentResult {
	output: string;
	exitCode: number;
	timedOut: boolean;
	/** Session ID captured from agent output, for later resumption. */
	sessionId?: string;
}

/** Spawns the agent CLI as a child process, captures its output, and enforces a timeout with graceful shutdown. */
export function runAgent({
	agent,
	model,
	prompt,
	timeoutMs,
	verbose,
	sessionId,
	resume,
}: AgentOptions): Promise<AgentResult> {
	return new Promise((resolve) => {
		const def = getAgent(agent);
		const { cmd, args } = def.buildCommand(prompt, { model, sessionId, resume });

		const child = spawn(cmd, args, {
			stdio: ['ignore', 'pipe', 'pipe'],
			env: { ...process.env },
		});

		const chunks: Buffer[] = [];
		let killed = false;
		let exited = false;

		const timer = setTimeout(() => {
			killed = true;
			child.kill('SIGTERM');
			setTimeout(() => {
				if (!exited) child.kill('SIGKILL');
			}, 5_000);
		}, timeoutMs);

		child.stdout.on('data', (data: Buffer) => {
			chunks.push(data);
			if (verbose) process.stdout.write(data);
		});

		child.stderr.on('data', (data: Buffer) => {
			chunks.push(data);
			if (verbose) process.stderr.write(data);
		});

		child.on('close', (code: number | null) => {
			exited = true;
			clearTimeout(timer);
			const raw = Buffer.concat(chunks).toString('utf-8');
			const parsed = def.parseOutput(raw);

			resolve({
				output: parsed.text,
				exitCode: code ?? 1,
				timedOut: killed,
				sessionId: parsed.sessionId,
			});
		});

		child.on('error', (err: Error) => {
			clearTimeout(timer);
			resolve({
				output: err.message,
				exitCode: 1,
				timedOut: false,
			});
		});
	});
}
