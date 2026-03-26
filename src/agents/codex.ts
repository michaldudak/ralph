import type { AgentDefinition } from './types.ts';

const codex: AgentDefinition = {
	name: 'codex',
	installHint: 'npm i -g @openai/codex',

	buildCommand(prompt, opts) {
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
	},

	parseOutput(raw) {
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
	},
};

export default codex;
