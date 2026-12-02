// The line syntax of dotenv 16 (spec 3.1), keeping every assignment in file order.
// The same regex as dotenv's `parse`; unlike dotenv, the result is not a JavaScript
// object, so no key is special (`__proto__`, `constructor`, `1`).

const LINE =
	/(?:^|^)\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?(?:$|$)/gm;

export type Parsed = {
	/** every assignment in file order, duplicates included (a later one wins) */
	assignments: [string, string][];
	/** 1-based numbers of the non-blank, non-comment lines that match nothing */
	ignoredLines: number[];
};

export function parse(src: string): Parsed {
	const lines = src.replace(/\r\n?/gm, '\n');
	const assignments: [string, string][] = [];
	const spans: [number, number][] = [];
	const re = new RegExp(LINE.source, LINE.flags);
	let match: RegExpExecArray | null;
	while ((match = re.exec(lines)) != null) {
		const key = match[1];
		let value = (match[2] || '').trim();
		const maybeQuote = value[0];
		value = value.replace(/^(['"`])([\s\S]*)\1$/gm, '$2');
		if (maybeQuote === '"') {
			value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r');
		}
		assignments.push([key, value]);
		spans.push([match.index, Math.max(re.lastIndex, match.index + 1)]);
	}
	const ignoredLines: number[] = [];
	let offset = 0;
	lines.split('\n').forEach((line, n) => {
		const start = offset;
		const end = offset + line.length;
		offset = end + 1;
		const t = line.trim();
		if (t === '' || t.startsWith('#')) return;
		const covered = spans.some(([a, b]) => a < Math.max(end, start + 1) && b > start);
		if (!covered) ignoredLines.push(n + 1);
	});
	return {assignments, ignoredLines};
}

/** The final value of each key, keys in the order of their first appearance. */
export function entries(parsed: Parsed): [string, string][] {
	const out = new Map<string, string>();
	for (const [k, v] of parsed.assignments) out.set(k, v);
	return [...out];
}

export function get(parsed: Parsed, key: string): string | undefined {
	for (let i = parsed.assignments.length - 1; i >= 0; i--) {
		if (parsed.assignments[i][0] === key) return parsed.assignments[i][1];
	}
	return undefined;
}
