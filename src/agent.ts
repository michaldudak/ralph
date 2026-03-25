import { spawn } from 'node:child_process';

export type AgentName = 'claude' | 'codex';

export interface AgentOptions {
	agent: AgentName;
	prompt: string;
	timeoutMs: number;
	verbose: boolean;
}

export interface AgentResult {
	output: string;
	exitCode: number;
	timedOut: boolean;
}

/** Maps an agent name to its CLI command and argument list. */
function buildCommand(agent: AgentName, prompt: string): { cmd: string; args: string[] } {
	switch (agent) {
		case 'claude':
			return {
				cmd: 'claude',
				args: ['-p', prompt, '--output-format', 'text', '--dangerously-skip-permissions'],
			};
		case 'codex':
			return { cmd: 'codex', args: ['exec', '--full-auto', '--skip-git-repo-check', prompt] };
		default:
			throw new Error(`Unknown agent: ${agent}`);
	}
}

/** Spawns the agent CLI as a child process, captures its output, and enforces a timeout with graceful shutdown. */
export function runAgent({
	agent,
	prompt,
	timeoutMs,
	verbose,
}: AgentOptions): Promise<AgentResult> {
	return new Promise((resolve) => {
		const { cmd, args } = buildCommand(agent, prompt);

		const child = spawn(cmd, args, {
			stdio: ['ignore', 'pipe', 'pipe'],
			env: { ...process.env },
		});

		const chunks: Buffer[] = [];
		let killed = false;

		const timer = setTimeout(() => {
			killed = true;
			child.kill('SIGTERM');
			setTimeout(() => {
				if (!child.killed) child.kill('SIGKILL');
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
			clearTimeout(timer);
			const output = Buffer.concat(chunks).toString('utf-8');
			resolve({
				output,
				exitCode: code ?? 1,
				timedOut: killed,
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
