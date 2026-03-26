const supportsColor = !process.env.NO_COLOR && process.stdout.isTTY !== false;

/** Wraps text in an ANSI escape sequence, falling back to plain text when color is unsupported. */
function wrap(code: string, text: unknown): string {
	if (!supportsColor) return String(text);
	return `\x1b[${code}m${text}\x1b[0m`;
}

/** Returns the current time as a bracketed HH:MM:SS string. */
function timestamp(): string {
	return `[${new Date().toLocaleTimeString('en-GB', { hour12: false })}]`;
}

/** Colored, timestamped logging utilities and ANSI color helpers. */
export const log = {
	// Colors
	red: (t: unknown) => wrap('0;31', t),
	green: (t: unknown) => wrap('0;32', t),
	yellow: (t: unknown) => wrap('1;33', t),
	blue: (t: unknown) => wrap('0;34', t),
	cyan: (t: unknown) => wrap('0;36', t),
	dim: (t: unknown) => wrap('2', t),
	bold: (t: unknown) => wrap('1', t),

	// Log levels
	info: (msg: string) => console.log(`${log.dim(timestamp())} ${log.blue('ℹ')}  ${msg}`),
	ok: (msg: string) => console.log(`${log.dim(timestamp())} ${log.green('✔')}  ${msg}`),
	warn: (msg: string) => console.log(`${log.dim(timestamp())} ${log.yellow('⚠')}  ${msg}`),
	error: (msg: string) => console.error(`${log.dim(timestamp())} ${log.red('✖')}  ${msg}`),
};
