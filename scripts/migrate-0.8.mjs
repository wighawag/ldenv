#!/usr/bin/env node
// Rewrites a project for ldenv 0.8 (see CHANGELOG.md and spec/redesign.md, section 10):
//
//   - in package.json scripts, zellij .kdl files and .sh files, in every ldenv command:
//     `@=NAME=value` moved before the command as `NAME=value`; the `@:` and `:NAME:`
//     forms of `@@` rewritten to `@@{...}`; `~~ @@` at the end to `@@`; a trailing
//     `~~` dropped;
//   - in .env files: ENV_ROOT_FOLDER renamed LDENV_OVERRIDE_FOLDER;
//   - when the root has .env files: LDENV_OVERRIDE_FOLDER=.. declared in each package
//     whose scripts run ldenv (creating its .env if needed), and the zellij session
//     launchers (`ldenv ... zellij`) switched to ldrun.
//
// usage: node scripts/migrate-0.8.mjs <project folder> [--dry-run] [--compare]
//
// Prints every change. Safe to run twice. --compare also prints, for each folder with
// .env files and each of its modes, the values that a DIRECT run gives with ldenv
// 0.6 (the ldenv-0.6.0 dev dependency of this repo) and with 0.8 (dist/, after the
// migration), when they differ.

import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const project = path.resolve(process.argv[2] ?? '.');
const dryRun = process.argv.includes('--dry-run');
const compare = process.argv.includes('--compare');
const changes = [];
const notes = [];

// how a package relates to the root (see spec/monorepo-env.md)
const DECLARATION = 'LDENV_OVERRIDE_FOLDER';
const DECLARATION_COMMENT = "# the root folder's files decide; this package's files are defaults (ldenv 0.8)";

const SKIP = new Set([
	'node_modules',
	'.git',
	'dist',
	'target',
	'build',
	'.svelte-kit',
	'cache',
	'artifacts',
	'deployments',
	'generated',
]);

function walk(dir, out = []) {
	for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
		if (SKIP.has(e.name)) continue;
		const p = path.join(dir, e.name);
		if (e.isDirectory()) walk(p, out);
		else out.push(p);
	}
	return out;
}

// ------------------------------------------------------------------ value comparison
function envDirs() {
	return [
		...new Set(
			walk(project)
				.filter((f) => /^\.env(\..*)?$/.test(path.basename(f)))
				.map((f) => path.dirname(f)),
		),
	];
}

function modesOf(dir) {
	const modes = new Set([undefined]);
	for (const f of fs.readdirSync(dir)) {
		const m = /^\.env\.(.+)$/.exec(f);
		if (m && m[1] !== 'local' && !m[1].endsWith('.local') && !m[1].endsWith('.example'))
			modes.add(m[1]);
	}
	return [...modes];
}

/** Values of a direct run in each folder with .env files, for each mode. */
function collect(lib, version) {
	const out = new Map();
	for (const dir of envDirs()) {
		for (const mode of modesOf(dir)) {
			const saved = {...process.env};
			const cwd = process.cwd();
			for (const k of ['MODE', 'MODE_ENV', 'ENV_ROOT_FOLDER', 'LDENV_EXTRA_FILES', 'LDENV_CONTEXT'])
				delete process.env[k];
			let r;
			try {
				process.chdir(dir);
				r = {env: lib.loadEnv(mode ? {mode} : undefined)};
			} catch (e) {
				r = {error: `${version}: ${e.message}`};
			} finally {
				process.chdir(cwd);
				for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
				Object.assign(process.env, saved);
			}
			out.set(`${path.relative(project, dir) || '.'} [${mode ?? 'no mode'}]`, r);
		}
	}
	return out;
}

const before = compare
	? collect(require(path.join(here, '..', 'node_modules', 'ldenv-0.6.0')), '0.6')
	: undefined;

// ------------------------------------------------------------------ @@ references
const NAME = /[A-Za-z_][A-Za-z0-9_]*/y;

/** One 0.7 reference body (after @@, up to the next @@): name list, default, suffix. */
function rewriteReference(body) {
	const parts = body.split('@:');
	const names = parts[0];
	let def;
	let suffix = '';
	if (parts.length === 1) {
		// bare @@NAME: the 0.7 name ran to the end; 0.8 ends it at a non-name character
		return null;
	} else if (parts.length === 2) {
		suffix = parts[1];
	} else {
		def = parts[1];
		suffix = parts[2];
	}
	if (def === "''" || def === '""') def = '';
	const list = names.split(',').map((n) => {
		const seg = n.split(':');
		return seg.map((s, i) => (i % 2 === 0 ? s : `@@${s}`)).join('');
	});
	const inner = list.join(',') + (def !== undefined ? `:-${def}` : '');
	const simple = def === undefined && list.length === 1 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(list[0]);
	if (simple && (suffix === '' || !/^[A-Za-z0-9_]/.test(suffix))) return `@@${list[0]}${suffix}`;
	return `@@{${inner}}${suffix}`;
}

function rewriteArg(arg) {
	if (!arg.includes('@@') || arg === '@@') return arg;
	const [prefix, ...refs] = arg.split('@@');
	let out = prefix;
	for (const body of refs) {
		const usesNew = body.startsWith('{');
		if (usesNew) {
			out += '@@' + body;
			continue;
		}
		const r = rewriteReference(body);
		if (r === null) {
			// bare: also convert a :NAME: composition
			if (body.includes(':') || body.includes(',')) {
				const [names, ...rest] = [body];
				const list = names.split(',').map((n) =>
					n
						.split(':')
						.map((s, i) => (i % 2 === 0 ? s : `@@${s}`))
						.join(''),
				);
				out += `@@{${list.join(',')}}`;
				void rest;
			} else {
				NAME.lastIndex = 0;
				const m = NAME.exec(body);
				if (m && m[0].length < body.length) {
					notes.push(
						`@@${body}: 0.7 read the variable "${body}", 0.8 reads ${m[0]} followed by "${body.slice(m[0].length)}"`,
					);
				}
				out += '@@' + body;
			}
		} else {
			out += r;
		}
	}
	return out;
}

// ------------------------------------------------------------------ ldenv commands in a script string
/** Splits a shell command line into tokens, keeping quotes and separators. */
function tokenize(s) {
	const tokens = [];
	let i = 0;
	while (i < s.length) {
		if (/\s/.test(s[i])) {
			let j = i;
			while (j < s.length && /\s/.test(s[j])) j++;
			tokens.push({ws: s.slice(i, j)});
			i = j;
			continue;
		}
		let j = i;
		let word = '';
		while (j < s.length && !/\s/.test(s[j])) {
			const c = s[j];
			if (c === "'" || c === '"' || c === '`') {
				const k = s.indexOf(c, j + 1);
				const end = k < 0 ? s.length : k + 1;
				word += s.slice(j, end);
				j = end;
			} else {
				word += c;
				j++;
			}
		}
		tokens.push({word});
		i = j;
	}
	return tokens;
}

const SEPARATORS = new Set(['&&', '||', ';', '|', '&']);
const VALUE_OPTIONS = new Set(['-m', '-d', '-n', '--mode', '--default-mode', '--mode-var']);

function rewriteCommandLine(line, {launcherToLdrun}) {
	const tokens = tokenize(line);
	const words = tokens.filter((t) => t.word !== undefined);
	let changed = false;
	for (let w = 0; w < words.length; w++) {
		if (!/(^|\/)ldenv$/.test(words[w].word)) continue;
		// the ldenv invocation: up to a shell separator
		let end = w + 1;
		while (end < words.length && !SEPARATORS.has(words[end].word)) end++;
		const inv = words.slice(w + 1, end);
		// options
		let o = 0;
		while (o < inv.length && inv[o].word.startsWith('-')) {
			if (VALUE_OPTIONS.has(inv[o].word)) o++;
			o++;
		}
		// @= definitions
		const defs = [];
		for (let k = o; k < inv.length; k++) {
			if (inv[k].word.startsWith('@=')) {
				defs.push(inv[k].word.slice(2));
				inv[k].word = '';
			}
		}
		// @@ references
		for (let k = o; k < inv.length; k++) {
			const r = rewriteArg(inv[k].word);
			if (r !== inv[k].word) {
				inv[k].word = r;
				changed = true;
			}
		}
		// trailing ~~ before a final @@, and a trailing ~~
		const live = inv.filter((t) => t.word !== '');
		const last = live[live.length - 1];
		const beforeLast = live[live.length - 2];
		if (last && last.word === '@@' && beforeLast && beforeLast.word === '~~') {
			beforeLast.word = '';
			changed = true;
		} else if (last && last.word === '~~') {
			last.word = '';
			changed = true;
		}
		if (defs.length > 0) {
			const target = inv[o];
			if (target) target.word = defs.join(' ') + ' ' + target.word;
			changed = true;
		}
		// session launchers
		const cmd = inv.slice(o).find((t) => t.word !== '');
		if (launcherToLdrun && cmd && /(^|\s)zellij$/.test(cmd.word)) {
			words[w].word = words[w].word.replace(/ldenv$/, 'ldrun');
			changed = true;
		}
		w = end;
	}
	if (!changed) return line;
	// rebuild, collapsing the whitespace left by removed words
	let out = '';
	for (const t of tokens) {
		if (t.ws !== undefined) out += t.ws;
		else out += t.word;
	}
	return out.replace(/[ \t]{2,}/g, ' ').replace(/ +$/, '');
}

// ------------------------------------------------------------------ files
function write(file, content, why) {
	changes.push(`${path.relative(project, file)}: ${why}`);
	if (!dryRun) fs.writeFileSync(file, content);
}

const files = walk(project);
const rootHasEnv = fs
	.readdirSync(project)
	.some((f) => /^\.env(\..*)?$/.test(f) && !f.endsWith('.example'));
const packagesRunningLdenv = new Set();

for (const file of files) {
	const base = path.basename(file);
	if (base === 'package.json') {
		const text = fs.readFileSync(file, 'utf8');
		let json;
		try {
			json = JSON.parse(text);
		} catch {
			continue;
		}
		let next = text;
		for (const [name, script] of Object.entries(json.scripts ?? {})) {
			if (typeof script !== 'string' || !script.includes('ldenv')) continue;
			if (path.dirname(file) !== project) packagesRunningLdenv.add(path.dirname(file));
			const isLauncher = /ldenv[^&|;]*\szellij\b/.test(script);
			const r = rewriteCommandLine(script, {launcherToLdrun: rootHasEnv && isLauncher});
			if (r !== script) {
				next = next.replace(JSON.stringify(script), JSON.stringify(r));
				changes.push(`${path.relative(project, file)} "${name}": ${script}\n    -> ${r}`);
			}
		}
		if (next !== text && !dryRun) fs.writeFileSync(file, next);
	} else if (base.endsWith('.kdl') || base.endsWith('.sh')) {
		const text = fs.readFileSync(file, 'utf8');
		if (!text.includes('ldenv')) continue;
		const next = text
			.split('\n')
			.map((l) =>
				l.includes('ldenv') && !l.trim().startsWith('#')
					? rewriteCommandLine(l, {launcherToLdrun: rootHasEnv && /\szellij\b/.test(l)})
					: l,
			)
			.join('\n');
		if (next !== text) write(file, next, 'ldenv commands rewritten');
	} else if (/^\.env(\..*)?$/.test(base)) {
		const text = fs.readFileSync(file, 'utf8');
		let next = text;
		const why = [];
		if (/^\s*(export\s+)?ENV_EXTRA_FILES\s*=/m.test(next)) {
			next = next.replace(/^(\s*(?:export\s+)?)ENV_EXTRA_FILES(\s*=)/m, '$1LDENV_EXTRA_FILES$2');
			why.push('ENV_EXTRA_FILES -> LDENV_EXTRA_FILES');
		}
		if (/^\s*(export\s+)?ENV_ROOT_FOLDER\s*=/m.test(next)) {
			next = next.replace(/^(\s*(?:export\s+)?)ENV_ROOT_FOLDER(\s*=)/m, `$1${DECLARATION}$2`);
			next = next.replace(/^#.*child folder's vars takes precedence.*$/m, DECLARATION_COMMENT);
			why.push(`ENV_ROOT_FOLDER -> ${DECLARATION}`);
		}
		if (next !== text) write(file, next, why.join(', '));
	}
}

if (rootHasEnv) {
	for (const dir of packagesRunningLdenv) {
		const env = path.join(dir, '.env');
		const declares = ['.env', '.env.local'].some((f) => {
			try {
				return /^\s*(export\s+)?(LD)?ENV_(OVERRIDE|BASE|ROOT)_FOLDER\s*=/m.test(
					fs.readFileSync(path.join(dir, f), 'utf8'),
				);
			} catch {
				return false;
			}
		});
		if (declares) continue;
		const rel = path.relative(dir, project) || '.';
		const line = `${DECLARATION_COMMENT}\n${DECLARATION}=${rel}\n`;
		if (fs.existsSync(env))
			write(env, line + fs.readFileSync(env, 'utf8'), `declares ${DECLARATION}=${rel}`);
		else write(env, line, `created, declares ${DECLARATION}=${rel}`);
	}
}

console.log(`${dryRun ? '[dry run] ' : ''}${changes.length} change(s) in ${project}`);
for (const c of changes) console.log(`  ${c}`);
for (const n of [...new Set(notes)]) console.log(`  NOTE ${n}`);

// ------------------------------------------------------------------ value comparison, after
if (compare && !dryRun) {
	const after = collect(require(path.join(here, '..', 'dist', 'index.cjs')), '0.8');
	let diffs = 0;
	const SKIPKEYS = [
		'MODE',
		'ENV_ROOT_FOLDER',
		'LDENV_OVERRIDE_FOLDER',
		'LDENV_BASE_FOLDER',
		'LDENV_CONTEXT',
		'LDENV_EXTRA_FILES',
	];
	for (const [label, a] of after) {
		const b = before.get(label) ?? {env: {}};
		if (b.error || a.error) {
			if (b.error !== a.error) {
				diffs++;
				console.log(`  VALUES ${label}: ${b.error ?? 'ok'} / ${a.error ?? 'ok'}`);
			}
			continue;
		}
		for (const k of new Set([...Object.keys(b.env), ...Object.keys(a.env)])) {
			if (SKIPKEYS.includes(k)) continue;
			if (b.env[k] !== a.env[k]) {
				diffs++;
				console.log(
					`  VALUES ${label} ${k}: ${JSON.stringify(b.env[k])} -> ${JSON.stringify(a.env[k])}`,
				);
			}
		}
	}
	console.log(`value comparison (direct runs, 0.6 -> 0.8): ${diffs} difference(s)`);
}
