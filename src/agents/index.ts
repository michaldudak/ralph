import type { AgentDefinition } from './types.ts';
import claude from './claude.ts';
import codex from './codex.ts';

const agents = { claude, codex } as const;

export type AgentName = keyof typeof agents;

export const AGENT_NAMES: AgentName[] = Object.keys(agents) as AgentName[];

export function getAgent(name: AgentName): AgentDefinition {
	return agents[name];
}

export function isAgentName(value: string): value is AgentName {
	return value in agents;
}

export type { AgentDefinition };
