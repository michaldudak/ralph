export const TASK_DONE_OPEN = '<ralph:task-done>';
export const TASK_DONE_CLOSE = '</ralph:task-done>';
export const ALL_DONE = '<ralph:all-done>';
export const REVIEW_DONE = '<ralph:review-done>';

/** Context preamble injected in tasks mode so the agent understands it's running inside a ralph loop. */
const TASK_MODE_PREAMBLE = `\
You are running as one iteration of an autonomous loop managed by ralph, a command-line tool. \
Each iteration spawns a fresh agent process — you have no memory of previous iterations, \
but you can see their effects in the codebase. \
Your job is to pick a single task from the task list, complete it, and signal completion. \
A "task" is loosely defined and will be described in more detail below.

IMPORTANT: Never quote, repeat, or reference the signal tags (ralph:task-done, ralph:all-done, ralph:review-done) \
in explanations, code, or comments. Only emit them as actual completion signals at the very end of your response.`;

/** Default review criteria used when no custom review prompt is provided. */
export const DEFAULT_REVIEW_CRITERIA = `\
Focus on:
1. **Correctness** — Does the code do what it claims? Are there logic bugs?
2. **Security** — Any obvious vulnerabilities, injection risks, or leaked secrets?
3. **Testing** — Are changes covered by tests? Are tests meaningful?
4. **Simplicity** — Is anything over-engineered or unnecessarily complex?
5. **Documentation** — Are public APIs and non-obvious logic documented?

Be specific: reference file names and line numbers. Categorize findings as CRITICAL / MAJOR / MINOR / SUGGESTION.`;

/** Assembles task-list instructions including the task file path, selection strategy, completion criteria, and signal tokens. */
function buildTaskInstructions(
	tasksPath: string,
	hasReviewAgent: boolean,
	select?: string | null
): string {
	const pickStrategy = select
		? `Pick the next task using this strategy: ${select}.`
		: 'Pick the first unchecked task.';

	if (hasReviewAgent) {
		return (
			`\n\nThe ${tasksPath} file contains a list of tasks for you to complete. ` +
			`${pickStrategy} Focus solely on that one task. ` +
			`After each task, a separate review agent will check your work and may ask you to fix issues. ` +
			`Do NOT mark the task as completed — the review cycle will handle that.` +
			`\n\nWhen you finish the current task, output the following signal as the last thing in your response:\n` +
			`${TASK_DONE_OPEN}\n` +
			`<task>the exact text of the task you worked on, as it appears in the task file, so it can be unambiguously identified</task>\n` +
			`<summary>a brief summary of the changes you made</summary>\n` +
			`${TASK_DONE_CLOSE}\n` +
			`\nWhen there are no more pending tasks, output exactly ${ALL_DONE} instead.`
		);
	}

	return (
		`\n\nThe ${tasksPath} file contains a list of tasks for you to complete. ` +
		`${pickStrategy} Focus solely on that one task. ` +
		`When you consider a task finished, mark it as completed.` +
		`\n\nWhen you finish the current task, output the following signal as the last thing in your response:\n` +
		`${TASK_DONE_OPEN}\n` +
		`<task>the exact text of the task you worked on, as it appears in the task file, so it can be unambiguously identified</task>\n` +
		`<summary>a brief summary of the changes you made</summary>\n` +
		`${TASK_DONE_CLOSE}\n` +
		`\nWhen there are no more pending tasks, output exactly ${ALL_DONE} instead.`
	);
}

/** Builds the full agent prompt by combining the task-mode preamble, user prompt, and completion instructions. */
export function buildPrompt(config: {
	prompt: string;
	tasks: string;
	reviewAgent?: string | null;
	select?: string | null;
}): string {
	let prompt = TASK_MODE_PREAMBLE + '\n\n';

	if (config.prompt) {
		prompt +=
			"The following is the user's general prompt that applies to every iteration of the loop:\n\n";
		prompt += config.prompt;
		prompt += "\n\nThis is the end of the user's prompt.\n";
	}

	prompt += buildTaskInstructions(config.tasks, !!config.reviewAgent, config.select);

	return prompt;
}

/** Builds the review agent prompt with task context and review criteria. */
export function buildReviewPrompt(opts: {
	taskText: string;
	summary: string;
	tasksPath: string;
	customPrompt?: string | null;
	baselineCommit?: string | null;
}): string {
	const criteria = opts.customPrompt ?? DEFAULT_REVIEW_CRITERIA;
	const diffInstruction = opts.baselineCommit
		? `Run \`git diff ${opts.baselineCommit}\` to see exactly what this task changed. Do NOT fix code yourself — only report your findings.`
		: `Check git log and git diff for recent changes. Do NOT fix code yourself — only report your findings.`;

	return (
		`You are a code reviewer running as a single iteration of a review loop managed by ralph. ` +
		`A development agent just worked on a task and you need to review the changes.\n\n` +
		`**Task:** ${opts.taskText}\n\n` +
		`**Developer's summary of changes:**\n${opts.summary}\n\n` +
		`**Review criteria:**\n${criteria}\n\n` +
		`${diffInstruction}\n\n` +
		`If you find issues that need to be addressed, describe them clearly. ` +
		`Your findings will be passed back to the development agent for fixing.\n\n` +
		`If the code looks good and all issues have been addressed, output exactly ${REVIEW_DONE} as the last thing in your response.`
	);
}

/** Builds the prompt for resuming the dev agent to fix review findings. */
export function buildFixPrompt(reviewFindings: string): string {
	return (
		`A code reviewer has reviewed your recent changes and found issues that need to be fixed.\n\n` +
		`**Review findings:**\n${reviewFindings}\n\n` +
		`Fix the issues described above. When done, output the completion signal with an updated summary:\n` +
		`${TASK_DONE_OPEN}\n` +
		`<task>the exact text of the task you are working on</task>\n` +
		`<summary>a brief summary of the fixes you applied</summary>\n` +
		`${TASK_DONE_CLOSE}`
	);
}

/** Builds the prompt for resuming the dev agent to mark a task as complete after review passes. */
export function buildCompletionPrompt(): string {
	return (
		`The reviewer has finished reviewing your work and found no meaningful issues. ` +
		`Mark the task you just completed as done in the task list.`
	);
}
