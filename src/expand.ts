// Order-independent expansion of $NAME and ${...} (spec section 4). The same
// algorithm as crates/ldenv/src/expand.rs; the differential tests compare them.

export type Entry = {key: string; raw: string};

/** The layers above the file entries (mode variable, environment, override result). */
export type Above = (key: string) => string | undefined;

export class CycleError extends Error {
	constructor(readonly keys: string[]) {
		super(`cycle in the expansion of ${keys.join(' -> ')}`);
	}
}

function nameLen(s: string, from = 0): number {
	let i = from;
	const c0 = s.charCodeAt(i);
	const isStart = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
	const isChar = (c: number) => isStart(c) || (c >= 48 && c <= 57);
	if (!(i < s.length && isStart(c0))) return 0;
	i++;
	while (i < s.length && isChar(s.charCodeAt(i))) i++;
	return i - from;
}

/** Index (in s) of the } closing a ${ whose content starts at `from`. */
function matchingBrace(s: string, from: number): number {
	let depth = 0;
	for (let i = from; i < s.length; i++) {
		const c = s[i];
		if (c === '\\') {
			i++;
		} else if (c === '$' && s[i + 1] === '{') {
			depth++;
			i++;
		} else if (c === '}') {
			if (depth === 0) return i;
			depth--;
		}
	}
	return -1;
}

export function expand(entries: Entry[], above: Above): [string, string][] {
	const top = new Map<string, number>();
	const order: string[] = [];
	entries.forEach((e, i) => {
		if (!top.has(e.key)) order.push(e.key);
		top.set(e.key, i);
	});
	const memo = new Map<number, string>();
	const stack: number[] = [];

	const resolve = (key: string): string | undefined => {
		const a = above(key);
		if (a !== undefined) return a;
		const i = top.get(key);
		return i === undefined ? undefined : entryValue(i);
	};

	const resolveBelow = (key: string, below: number): string | undefined => {
		for (let j = below - 1; j >= 0; j--) {
			if (entries[j].key === key) return entryValue(j);
		}
		return undefined;
	};

	const entryValue = (i: number): string => {
		const m = memo.get(i);
		if (m !== undefined) return m;
		const at = stack.indexOf(i);
		if (at >= 0) {
			throw new CycleError([...stack.slice(at).map((j) => entries[j].key), entries[i].key]);
		}
		stack.push(i);
		try {
			const v = expandText(entries[i].raw, i);
			memo.set(i, v);
			return v;
		} finally {
			stack.pop();
		}
	};

	const lookup = (name: string, current: number) =>
		name === entries[current].key ? resolveBelow(name, current) : resolve(name);

	const braced = (expr: string, current: number): string | undefined => {
		const n = nameLen(expr);
		if (n === 0) return undefined;
		const name = expr.slice(0, n);
		const rest = expr.slice(n);
		if (rest === '') return lookup(name, current) ?? '';
		let op: string;
		if (rest.startsWith(':-')) op = ':-';
		else if (rest.startsWith(':+')) op = ':+';
		else if (rest.startsWith('-')) op = '-';
		else if (rest.startsWith('+')) op = '+';
		else return undefined;
		const arg = rest.slice(op.length);
		const value = lookup(name, current);
		switch (op) {
			case ':-':
				return value !== undefined && value !== '' ? value : expandText(arg, current);
			case '-':
				return value !== undefined ? value : expandText(arg, current);
			case ':+':
				return value !== undefined && value !== '' ? expandText(arg, current) : '';
			default:
				return value !== undefined ? expandText(arg, current) : '';
		}
	};

	const expandText = (text: string, current: number): string => {
		let out = '';
		let i = 0;
		while (i < text.length) {
			const c = text[i];
			if (c === '\\') {
				if (text[i + 1] === '$') {
					out += '$';
					i += 2;
				} else {
					out += '\\';
					i += 1;
				}
				continue;
			}
			if (c !== '$') {
				out += c;
				i++;
				continue;
			}
			if (text[i + 1] === '{') {
				const close = matchingBrace(text, i + 2);
				if (close >= 0) {
					const expr = text.slice(i + 2, close);
					const v = braced(expr, current);
					out += v === undefined ? text.slice(i, close + 1) : v;
					i = close + 1;
					continue;
				}
				out += '$';
				i++;
				continue;
			}
			const n = nameLen(text, i + 1);
			if (n > 0) {
				out += lookup(text.slice(i + 1, i + 1 + n), current) ?? '';
				i += 1 + n;
				continue;
			}
			out += '$';
			i++;
		}
		return out;
	};

	return order.map((k) => [k, resolve(k) ?? '']);
}
