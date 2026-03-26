import { spawn } from 'node:child_process';

export type AgentName = 'claude' | 'codex';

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

/** Parses Claude's JSON output to extract the text result and session ID. */
function parseClaudeOutput(raw: string): { text: string; sessionId?: string } {
	try {
		const data = JSON.parse(raw);
		return { text: data.result ?? raw, sessionId: data.session_id };
	} catch {
		return { text: raw };
	}
}

/** Parses Codex's JSONL output to extract concatenated text and thread ID. */
function parseCodexOutput(raw: string): { text: string; sessionId?: string } {
	let sessionId: string | undefined;
	const textParts: string[] = [];

	for (const line of raw.split('\n')) {
		if (!line.trim()) continue;
		try {
			const event = JSON.parse(line);
			if (event.type === 'thread.started' && event.thread_id) {
				sessionId = event.thread_id;
			}
			if (event.type === 'item.completed' && event.item?.text) {
				textParts.push(event.item.text);
			}
		} catch {
			// Non-JSON line — include as-is
			textParts.push(line);
		}
	}

	return { text: textParts.join('\n'), sessionId };
}

/** Maps agent options to the CLI command and argument list. */
function buildCommand(
	agent: AgentName,
	prompt: string,
	opts: { model?: string | null; sessionId?: string; resume?: string }
): { cmd: string; args: string[] } {
	switch (agent) {
		case 'claude': {
			const args: string[] = [];

			if (opts.resume) {
				args.push('--resume', opts.resume);
			}

			args.push('-p', prompt, '--output-format', 'json', '--permission-mode', 'bypassPermissions');

			if (opts.sessionId && !opts.resume) {
				args.push('--session-id', opts.sessionId);
			}
			if (opts.model) args.push('--model', opts.model);

			return { cmd: 'claude', args };
		}
		case 'codex': {
			if (opts.resume) {
				const args = [
					'exec',
					'resume',
					opts.resume,
					prompt,
					'--full-auto',
					'--skip-git-repo-check',
					'--json',
				];
				if (opts.model) args.push('--model', opts.model);
				return { cmd: 'codex', args };
			}

			const args = ['exec', '--full-auto', '--skip-git-repo-check', '--json'];
			if (opts.model) args.push('--model', opts.model);
			args.push(prompt);
			return { cmd: 'codex', args };
		}
		default:
			throw new Error(`Unknown agent: ${agent}`);
	}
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
		const { cmd, args } = buildCommand(agent, prompt, { model, sessionId, resume });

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
			const raw = Buffer.concat(chunks).toString('utf-8');

			const parsed = agent === 'claude' ? parseClaudeOutput(raw) : parseCodexOutput(raw);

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
