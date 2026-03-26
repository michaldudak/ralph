export interface AgentDefinition {
	/** CLI binary name (e.g. 'claude', 'codex'). Also used for the `which` availability check. */
	name: string;

	/** npm install command shown when the CLI is missing. */
	installHint: string;

	/** Build the CLI command and argument list from common options. */
	buildCommand(
		prompt: string,
		opts: { model?: string | null; sessionId?: string; resume?: string }
	): { cmd: string; args: string[] };

	/** Parse raw CLI output into text and an optional session ID for resumption. */
	parseOutput(raw: string): { text: string; sessionId?: string };
}
