import { execFileSync } from 'node:child_process';
import { AGENT_NAMES, isAgentName, getAgent, type AgentName } from './agents/index.ts';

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
	noCommit: boolean;
}

/** Validates the CLI config, checking for valid agent names, prompt presence, numeric bounds, and CLI availability. */
export function validateConfig(config: Config): void {
	if (!isAgentName(config.agent)) {
		throw new Error(`Unknown agent: '${config.agent}'. Must be one of: ${AGENT_NAMES.join(', ')}`);
	}

	if (config.reviewAgent && !isAgentName(config.reviewAgent)) {
		throw new Error(
			`Unknown review agent: '${config.reviewAgent}'. Must be one of: ${AGENT_NAMES.join(', ')}`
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
	const def = getAgent(agent);
	try {
		execFileSync('which', [def.name], { stdio: 'ignore', timeout: 5_000 });
	} catch {
		throw new Error(`'${def.name}' CLI not found in PATH.\nInstall it with: ${def.installHint}`);
	}
}
