#!/usr/bin/env node
// Rewrites a project's ldenv 0.8/0.9 forms for ldenv 0.10 (see CHANGELOG.md, spec/ldenv.md 5.2):
//
//   - `@@{A,B}` -> `@@{A/B}`: names in a list are separated by `/`;
//   - `@@{MODE==a,b:+t}` -> `@@{MODE==a/b:+t}`: compared values too;
//   - `@@?` -> `@@~` (drop) and `@@*` -> `@@...` (split);
//   - in package.json scripts, an argument quoted only because of such a comma
//     (`\"@@{A,B:-}\"`) loses its quotes once no comma is left.
//
// A comma in a default or a text (`@@{X:-a,b}`, `@@{X:+a,b}`) is data and stays: it is
// listed, because sh splits it where sh is bash unless the argument is quoted.
//
// Files: package.json scripts, zellij .kdl files and .sh files (node_modules, .git,
// dist and build folders skipped).
//
// usage: node scripts/migrate-0.10.mjs <project folder> [--dry-run]
//
// Prints every change. Safe to run twice.

import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const project = path.resolve(process.argv[2] ?? '.');
const dryRun = process.argv.includes('--dry-run');
const changes = [];
const notes = [];

const SKIP = new Set(['node_modules', '.git', 'dist', 'target', 'build', '.svelte-kit', 'cache']);

function walk(dir, out = []) {
	for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
		if (SKIP.has(e.name)) continue;
		const p = path.join(dir, e.name);
		if (e.isDirectory()) walk(p, out);
		else if (e.name === 'package.json' || e.name.endsWith('.kdl') || e.name.endsWith('.sh'))
			out.push(p);
	}
	return out;
}

const isNameChar = (c) => /[A-Za-z0-9_]/.test(c);

/**
 * Rewrites every `@@` reference of `s` (a comma in a default or text is data and stays).
 */
export function rewrite(s) {
	let i = 0;

	function reference(out) {
		// at "@@"
		i += 2;
		if (s[i] === '?') {
			out.push('@@~');
			i += 1;
		} else if (s[i] === '*') {
			out.push('@@...');
			i += 1;
		} else if (s[i] === '~') {
			out.push('@@~');
			i += 1;
		} else if (s.startsWith('...', i)) {
			out.push('@@...');
			i += 3;
		} else out.push('@@');
		if (s[i] === '{') {
			out.push('{');
			i += 1;
			template(out);
		}
	}

	// a built name or value: name characters (or anything but `stop`) and nested references
	function built(out, accept) {
		while (i < s.length) {
			if (s.startsWith('@@', i)) reference(out);
			else if (accept(s[i])) out.push(s[i++]);
			else break;
		}
	}

	// a default or text, to the matching "}"
	function text(out) {
		while (i < s.length && s[i] !== '}') {
			if (s.startsWith('@@', i)) reference(out);
			else {
				out.push(s[i++]);
			}
		}
		if (s[i] === '}') out.push(s[i++]);
	}

	function template(out) {
		for (;;) {
			built(out, isNameChar);
			if (s[i] === ',' || s[i] === '/') {
				out.push('/');
				i += 1;
				continue;
			}
			if (s.startsWith('==', i) || s.startsWith('!=', i)) {
				out.push(s.slice(i, i + 2));
				i += 2;
				for (;;) {
					built(out, (c) => c !== ',' && c !== '/' && c !== ':' && c !== '}');
					if (s[i] === ',' || s[i] === '/') {
						out.push('/');
						i += 1;
					} else break;
				}
			}
			text(out);
			return;
		}
	}

	const out = [];
	while (i < s.length) {
		if (s.startsWith('@@', i)) reference(out);
		else out.push(s[i++]);
	}
	return {text: out.join('')};
}

/**
 * The first word of a sh script with an unquoted comma inside an unquoted `@@{...}`
 * (the check ldenv 0.10 makes on npm_lifecycle_script, crates/ldenv/src/script.rs).
 */
export function unquotedComma(script) {
	let quote = '';
	let word = -1;
	let depth = 0;
	let found = false;
	for (let i = 0; i < script.length; ) {
		const c = script[i];
		if (quote === "'") {
			if (c === "'") quote = '';
			i += 1;
			continue;
		}
		if (quote === '"') {
			if (c === '\\') i += 2;
			else {
				if (c === '"') quote = '';
				i += 1;
			}
			continue;
		}
		if (' \t\n;&|()<>'.includes(c)) {
			if (found && word >= 0) return script.slice(word, i);
			word = -1;
			depth = 0;
			i += 1;
			continue;
		}
		if (word < 0) {
			if (c === '#') {
				while (i < script.length && script[i] !== '\n') i += 1;
				continue;
			}
			word = i;
		}
		if (c === '\\') {
			i += 2;
			continue;
		}
		if (c === "'" || c === '"') quote = c;
		else if (script.startsWith('@@', i)) {
			let j = i + 2;
			for (const m of ['...', '~', '?', '*'])
				if (script.startsWith(m, j)) {
					j += m.length;
					break;
				}
			if (script[j] === '{') {
				depth += 1;
				i = j + 1;
				continue;
			}
			i += 2;
			continue;
		} else if (c === '{' && depth > 0) depth += 1;
		else if (c === '}' && depth > 0) depth -= 1;
		else if (c === ',' && depth > 0) found = true;
		i += 1;
	}
	return found && word >= 0 ? script.slice(word) : undefined;
}

/**
 * In a script: a `"@@..."` word whose quotes only protected a 0.8/0.9 list comma or
 * marker loses them, when the rewritten word has only characters no shell touches.
 */
function unquote(script) {
	return script.replace(/"(@@[^"]*)"/g, (whole, inner) => {
		const {text} = rewrite(inner);
		if (text === inner) return whole;
		return /^[A-Za-z0-9_@{}\/:=!+.~-]+$/.test(text) ? text : `"${text}"`;
	});
}

function migrateScript(label, script, isPackageScript) {
	if (!script.includes('@@')) return script;
	const {text: done} = rewrite(isPackageScript ? unquote(script) : script);
	if (done !== script) changes.push(`${label}: ${script}\n    -> ${done}`);
	const word = isPackageScript ? unquotedComma(done) : undefined;
	if (word)
		notes.push(
			`${label}: ${word} has a comma in a @@{...} default or text: quote that argument (sh splits it where sh is bash; ldenv 0.10 stops with an error)`,
		);
	return done;
}

function main() {
	for (const file of walk(project)) {
		const rel = path.relative(project, file);
		const raw = fs.readFileSync(file, 'utf8');
		if (!raw.includes('@@')) continue;
		let next = raw;
		if (file.endsWith('package.json')) {
			let json;
			try {
				json = JSON.parse(raw);
			} catch {
				continue;
			}
			for (const [name, script] of Object.entries(json.scripts ?? {})) {
				if (typeof script !== 'string') continue;
				const done = migrateScript(`${rel} "${name}"`, script, true);
				if (done !== script) {
					// keep the file's formatting: replace the JSON string as written
					const from = JSON.stringify(script).slice(1, -1);
					const to = JSON.stringify(done).slice(1, -1);
					if (next.includes(from)) next = next.split(from).join(to);
					else if (!next.includes(to))
						notes.push(
							`${rel} "${name}": the script is escaped differently in the file, not rewritten: edit it by hand`,
						);
				}
			}
		} else {
			next = raw
				.split('\n')
				.map((line, n) => migrateScript(`${rel}:${n + 1}`, line, false))
				.join('\n');
		}
		if (next !== raw && !dryRun) fs.writeFileSync(file, next);
	}

	console.log(
		`${changes.length} change(s) in ${path.basename(project)}${dryRun ? ' (dry run)' : ''}`,
	);
	for (const c of changes) console.log(`  ${c}`);
	for (const n of notes) console.log(`  NOTE ${n}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
	main();
