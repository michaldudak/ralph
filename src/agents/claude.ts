import type { AgentDefinition } from './types.ts';

const claude: AgentDefinition = {
	name: 'claude',
	installHint: 'npm i -g @anthropic-ai/claude-code',

	buildCommand(prompt, opts) {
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
	},

	parseOutput(raw) {
		try {
			const data = JSON.parse(raw);
			return { text: data.result ?? raw, sessionId: data.session_id };
		} catch {
			return { text: raw };
		}
	},
};

export default claude;
