import { execFileSync } from 'node:child_process';
import type { AgentName } from './agent.ts';

export interface Config {
	agent: AgentName;
	model: string | null;
	maxIterations: number;
	timeoutMinutes: number;
	prompt: string;
	reviewAgent: AgentName | null;
	reviewModel: string | null;
	reviewPrompt: string | null;
	maxReviewCycles: number;
	tasks: string;
	select: string | null;
	dryRun: boolean;
	verbose: boolean;
	clean: boolean;
}

const AGENTS: AgentName[] = ['claude', 'codex'];

const INSTALL_HINTS: Record<AgentName, string> = {
	claude: 'npm i -g @anthropic-ai/claude-code',
	codex: 'npm i -g @openai/codex',
};

/** Validates the CLI config, checking for valid agent names, prompt presence, numeric bounds, and CLI availability. */
export function validateConfig(config: Config): void {
	if (!AGENTS.includes(config.agent)) {
		throw new Error(`Unknown agent: '${config.agent}'. Must be one of: ${AGENTS.join(', ')}`);
	}

	if (config.reviewAgent && !AGENTS.includes(config.reviewAgent)) {
		throw new Error(
			`Unknown review agent: '${config.reviewAgent}'. Must be one of: ${AGENTS.join(', ')}`
		);
	}

	if (!Number.isFinite(config.maxIterations) || config.maxIterations < 1) {
		throw new Error('--max-iterations must be a positive integer.');
	}

	if (!Number.isFinite(config.timeoutMinutes) || config.timeoutMinutes < 1) {
		throw new Error('--timeout must be a positive integer.');
	}

	if (!Number.isFinite(config.maxReviewCycles) || config.maxReviewCycles < 1) {
		throw new Error('--max-review-cycles must be a positive integer.');
	}

	checkCliAvailable(config.agent);
	if (config.reviewAgent) {
		checkCliAvailable(config.reviewAgent);
	}
}

/** Verifies that the given agent's CLI binary exists on PATH, throwing with install instructions if not. */
function checkCliAvailable(agent: AgentName): void {
	try {
		execFileSync('which', [agent], { stdio: 'ignore' });
	} catch {
		throw new Error(`'${agent}' CLI not found in PATH.\nInstall it with: ${INSTALL_HINTS[agent]}`);
	}
}
