export const TASK_DONE = '<ralph:task-done>';
export const ALL_DONE = '<ralph:all-done>';
export const REVIEW_DONE = '<ralph:review-done>';

/** Context preamble injected in tasks mode so the agent understands it's running inside a ralph loop. */
const TASK_MODE_PREAMBLE = `\
You are running as one iteration of an autonomous loop managed by ralph, a command-line tool. \
Each iteration spawns a fresh agent process — you have no memory of previous iterations, \
but you can see their effects in the codebase. \
Your job is to pick a single task from the task list, complete it, and signal completion. \
A "task" is loosely defined and will be described in more detail below.`;

/** Default prompt used for the code-review phase when no custom review prompt is provided. */
export const DEFAULT_REVIEW_PROMPT = `\
You are a code reviewer. Review the recent changes in this repository.

Focus on:
1. **Correctness** — Does the code do what it claims? Are there logic bugs?
2. **Security** — Any obvious vulnerabilities, injection risks, or leaked secrets?
3. **Testing** — Are changes covered by tests? Are tests meaningful?
4. **Simplicity** — Is anything over-engineered or unnecessarily complex?
5. **Documentation** — Are public APIs and non-obvious logic documented?

Check git log and git diff for recent changes. Be specific: reference file names
and line numbers. Categorize findings as CRITICAL / MAJOR / MINOR / SUGGESTION.

If you find issues, fix them directly. Commit each fix separately with a
descriptive message prefixed with "review:".

When the review is complete and all issues are addressed, output:
${REVIEW_DONE}
`;

/** Assembles task-list instructions including the task file path, priority strategy, completion criteria, and signal tokens. */
function buildTaskInstructions(
	tasksPath: string,
	hasReviewAgent: boolean,
	priority?: string | null
): string {
	const completionCriteria = hasReviewAgent
		? 'A task can only be considered complete after the review passes. When it does, mark the task as completed.'
		: 'When you consider a task finished, mark it as completed.';

	const pickStrategy = priority
		? `Pick the next task using this strategy: ${priority}.`
		: 'Pick the first unchecked task.';

	return (
		`\n\nThe ${tasksPath} file contains a list of tasks for you to complete. ` +
		`${pickStrategy} Focus solely on that one task. ` +
		`${completionCriteria}` +
		`\n\nWhen you finish the current task, output exactly ${TASK_DONE} as the last thing in your response. ` +
		`When there are no more pending tasks, output exactly ${ALL_DONE} instead.`
	);
}

/** Builds the full agent prompt by combining the task-mode preamble, user prompt, and completion instructions. */
export function buildPrompt(config: {
	prompt: string;
	tasks: string;
	reviewAgent?: string | null;
	priority?: string | null;
}): string {
	let prompt = TASK_MODE_PREAMBLE + '\n\n';

	if (config.prompt) {
		prompt +=
			"The following is the user's general prompt that applies to every iteration of the loop:\n\n";
		prompt += config.prompt;
		prompt += "\n\nThis is the end of the user's prompt.\n";
	}

	prompt += buildTaskInstructions(config.tasks, !!config.reviewAgent, config.priority);

	return prompt;
}
