#!/usr/bin/env node
// Rewrites a project for ldenv 0.8 (see CHANGELOG.md and spec/redesign.md, section 10):
//
//   - in package.json scripts, zellij .kdl files and .sh files, in every ldenv command:
//     `@=NAME=value` moved before the command as `NAME=value`; the `@:` and `:NAME:`
//     forms of `@@` rewritten to `@@{...}` (lists separated by `/`, the 0.10 form);
//     `~~ @@` at the end to `@@`; a trailing `~~` dropped;
//   - in .env files: ENV_ROOT_FOLDER renamed LDENV_BASE_FOLDER, ENV_EXTRA_FILES renamed
//     LDENV_EXTRA_FILES;
//   - the layout of spec/monorepo-env.md: the root only forwards, packages load their
//     environment:
//       - root scripts and zellij panes: ldenv becomes ldrun (kept, and listed, when the
//         root command itself uses an @@ variable other than the mode);
//       - when the root has .env files: LDENV_BASE_FOLDER=.. declared in each package
//         that runs ldenv or that a root ldenv script reached (creating its .env), and
//         the package scripts that got root values only through a root ldenv are
//         wrapped with ldenv (each one listed).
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
const DECLARATION = 'LDENV_BASE_FOLDER';
const DECLARATION_COMMENT =
	"# the root's .env files fill in what this package does not set (ldenv 0.8, see the README)";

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
	const inner = list.join('/') + (def !== undefined ? `:-${def}` : '');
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
				out += `@@{${list.join('/')}}`;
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

/** `@@NAME` references other than the mode in an ldenv invocation (they need the files). */
function usesVariables(words, modeVar) {
	for (const t of words) {
		for (const m of t.word.matchAll(/@@\{?([A-Za-z_][A-Za-z0-9_]*)/g)) {
			if (m[1] !== modeVar) return m[1];
		}
	}
	return undefined;
}

function rewriteCommandLine(line, {toLdrun, label}) {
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
		// the root only forwards: ldrun
		if (toLdrun) {
			const nIndex = inv.slice(0, o).findIndex((t) => t.word === '-n' || t.word === '--mode-var');
			const modeVar = nIndex >= 0 ? inv[nIndex + 1]?.word : 'MODE';
			const used = usesVariables(inv.slice(o), modeVar);
			if (used) {
				keptLdenv.push({label, used});
			} else {
				words[w].word = words[w].word.replace(/ldenv$/, 'ldrun');
				changed = true;
			}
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
/** root scripts that ran ldenv before the migration (name -> script) */
const rootLdenvScripts = new Map();
/** root scripts that keep ldenv because their own arguments use root variables */
const keptLdenv = [];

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
		const atRoot = path.dirname(file) === project;
		for (const [name, script] of Object.entries(json.scripts ?? {})) {
			if (typeof script !== 'string' || !script.includes('ldenv')) continue;
			if (!atRoot) packagesRunningLdenv.add(path.dirname(file));
			if (atRoot) rootLdenvScripts.set(name, script);
			const label = `${path.relative(project, file)} "${name}"`;
			const r = rewriteCommandLine(script, {toLdrun: atRoot, label});
			if (r !== script) {
				next = next.replace(JSON.stringify(script), JSON.stringify(r));
				changes.push(`${path.relative(project, file)} "${name}": ${script}\n    -> ${r}`);
			}
		}
		if (next !== text && !dryRun) fs.writeFileSync(file, next);
	} else if (base.endsWith('.kdl') || base.endsWith('.sh')) {
		const text = fs.readFileSync(file, 'utf8');
		if (!text.includes('ldenv')) continue;
		const kdl = base.endsWith('.kdl');
		const next = text
			.split('\n')
			.map((l) => {
				if (!l.includes('ldenv') || l.trim().startsWith('#')) return l;
				// zellij panes run at the root: they forward
				if (kdl) return l.replace(/command="ldenv"/g, 'command="ldrun"');
				return rewriteCommandLine(l, {toLdrun: false, label: path.relative(project, file)});
			})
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

// ------------------------------------------------------------------ package scripts the root ldenv used to feed
const NO_ENV = new Set([
	'ldenv',
	'ldrun',
	'pnpm',
	'npm',
	'yarn',
	'npx',
	'echo',
	'rm',
	'cd',
	'mkdir',
	'cp',
	'mv',
	'wait-on',
	'true',
	'false',
	'git',
	'sleep',
	'cross-var',
	'expand-vars',
	'run-p',
	'run-s',
	'set-defaults',
	'prettier',
]);
const reached = new Map(); // package dir -> Set of script names

function scriptCalls(script) {
	const calls = [];
	for (const m of script.matchAll(/pnpm\s+(?:run\s+)?--filter\s+(\S+)\s+(?:run\s+)?([\w:.+-]+)/g))
		calls.push({filter: m[1], name: m[2]});
	for (const m of script.matchAll(/pnpm\s+--filter\s+(\S+)\s+run\s+([\w:.+-]+)/g))
		calls.push({filter: m[1], name: m[2]});
	return calls;
}

function localCalls(script) {
	const names = [];
	for (const m of script.matchAll(/(?:^|[\s;&|(])pnpm\s+(?:run\s+)?([\w:.+-]+)/g)) {
		if (!['--filter', 'install', 'i', 'add', 'exec', 'dlx', '-r', 'wait-on'].includes(m[1]))
			names.push(m[1]);
	}
	return names;
}

function readScripts(dir) {
	try {
		return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).scripts ?? {};
	} catch {
		return {};
	}
}

function reach(dir, name, seen = new Set()) {
	const key = `${dir}:${name}`;
	if (seen.has(key)) return;
	seen.add(key);
	const script = readScripts(dir)[name];
	if (typeof script !== 'string') return;
	if (dir !== project) {
		if (!reached.has(dir)) reached.set(dir, new Set());
		reached.get(dir).add(name);
	}
	for (const n of localCalls(script)) reach(dir, n, seen);
	for (const c of scriptCalls(script)) {
		if (/[*?]/.test(c.filter)) {
			notes.push(
				`${name}: --filter ${c.filter} (a pattern): the packages it selects are not checked`,
			);
			continue;
		}
		const target = path.resolve(dir, c.filter.replace(/^['"]|['"]$/g, ''));
		if (fs.existsSync(path.join(target, 'package.json'))) reach(target, c.name, seen);
	}
}

if (rootHasEnv) {
	for (const name of rootLdenvScripts.keys()) reach(project, name);
	for (const [dir, names] of reached) {
		const file = path.join(dir, 'package.json');
		const text = fs.readFileSync(file, 'utf8');
		const scripts = JSON.parse(text).scripts ?? {};
		let next = text;
		for (const name of names) {
			const script = scripts[name];
			if (typeof script !== 'string' || script.includes('ldenv')) continue;
			const wrapped = script
				.split(/(\s*(?:&&|\|\||;)\s*)/)
				.map((seg, i) => {
					if (i % 2 === 1) return seg;
					const m = /^((?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*)(\S+)(.*)$/s.exec(seg);
					if (!m || NO_ENV.has(m[2]) || /\bpnpm\b/.test(seg)) return seg;
					return `${m[1]}ldenv ${m[2]}${m[3]}`;
				})
				.join('');
			if (wrapped !== script) {
				next = next.replace(JSON.stringify(script), JSON.stringify(wrapped));
				changes.push(
					`${path.relative(project, file)} "${name}" (got root values through the root ldenv): ${script}\n    -> ${wrapped}`,
				);
			}
			packagesRunningLdenv.add(dir);
		}
		if (next !== text && !dryRun) fs.writeFileSync(file, next);
	}
}

// a root script that keeps ldenv and leads to a package declaring LDENV_BASE_FOLDER
// stops with an error at run time: say which, and how to fix it
for (const {label, used} of keptLdenv) {
	const name = label.replace(/^.*"(.*)"$/, '$1');
	const before = new Map(reached);
	reached.clear();
	reach(project, name);
	const leads = [...reached.keys()].filter((d) => packagesRunningLdenv.has(d));
	reached.clear();
	for (const [k, v] of before) reached.set(k, v);
	if (leads.length > 0 && rootHasEnv) {
		notes.push(
			`${label} keeps ldenv (its own arguments use @@${used}) but leads to ${leads.map((d) => path.relative(project, d)).join(', ')}, which load the root themselves: ldenv will stop with an error there. Fix by hand: move the @@${used} argument into the package script, and use ldrun at the root.`,
		);
	} else {
		notes.push(`${label} keeps ldenv (its own arguments use @@${used})`);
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
