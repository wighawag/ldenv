#!/usr/bin/env node
// Differential tests: the Rust code (crates/difftest, a JSON-lines filter over the
// ldenv crate) against the JavaScript library (dist/index.cjs), on random input:
//
// - parse: random .env sources (quotes, comments, \r, U+2028, odd keys);
// - load: random folder layouts (files in several folders, LDENV_OVERRIDE_FOLDER /
//   LDENV_BASE_FOLDER / LDENV_EXTRA_FILES declarations, cycles, missing folders, references
//   with every operator, self references, cycles), a random environment, mode and
//   LDENV_CONTEXT; the values, errors, exported context and file lists must agree.
//
//   node difftest/run.mjs [--seed N|random] [--cases N] [--bin path] [--keep]
//
// Defaults: seed 1, 4000 cases (half parse, half load), the debug build of
// ldenv-difftest (cargo build -p ldenv-difftest), the built library (pnpm build).
// DIFFTEST_SEED / DIFFTEST_CASES / DIFFTEST_BIN set the defaults.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const lib = require(path.join(ROOT, 'dist', 'index.cjs'));

function arg(name, fallback) {
	const i = process.argv.indexOf(`--${name}`);
	return i >= 0 ? process.argv[i + 1] : fallback;
}

let seed = arg('seed', process.env.DIFFTEST_SEED ?? '1');
if (seed === 'random') seed = String(Math.floor(Math.random() * 2 ** 31));
seed = Number(seed);
const total = Number(arg('cases', process.env.DIFFTEST_CASES ?? '4000'));
const bin = path.resolve(
	ROOT,
	arg('bin', process.env.DIFFTEST_BIN ?? 'target/debug/ldenv-difftest'),
);

// mulberry32
function rng(a) {
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
const random = rng(seed);
const int = (n) => Math.floor(random() * n);
const pick = (list) => list[int(list.length)];
const repeat = (n, f) => Array.from({length: n}, f).join('');

// ---------------------------------------------------------------- parse sources
const PKEYS = [
	'A',
	'B',
	'C',
	'PORT',
	'URL',
	'X_1',
	'_',
	'a.b',
	'x-y',
	'1',
	'42',
	'01',
	'__proto__',
	'constructor',
	'é',
];
const ATOMS = [
	'a',
	'b',
	'xyz',
	'0',
	' ',
	'  ',
	'\t',
	'#',
	' # c',
	'=',
	':',
	': ',
	"'",
	'"',
	'`',
	'\\',
	'\\n',
	'\\r',
	'\\"',
	"\\'",
	'export',
	'export ',
	'{',
	'}',
	'é',
	'✓',
	'日本',
	'\u00a0',
	'\u2028',
	'\ufeff',
	'\u3000',
	'😀',
	'http://h:1/p',
	'$A',
	'${B}',
];
const BREAKS = ['\n', '\n', '\n', '\r\n', '\r', '\n\n', '\u2028'];
const text = (n) => repeat(n, () => pick(ATOMS));
function quoted() {
	const q = pick(["'", '"', '`']);
	const body = repeat(int(4), () => (random() < 0.2 ? pick(BREAKS) : pick(ATOMS)));
	return random() < 0.85 ? q + body + q : q + body;
}
function pline() {
	const r = random();
	if (r < 0.06) return '# ' + text(3);
	if (r < 0.1) return text(int(4));
	const lead = pick(['', '', '', ' ', '\t', 'export ', ' export  ', '\ufeff']);
	const key = random() < 0.9 ? pick(PKEYS) : text(1);
	const sep = pick(['=', '=', '=', ' = ', '= ', ' =', ': ', ':', ':\t', '=\t']);
	const value = random() < 0.4 ? quoted() : random() < 0.1 ? '' : text(1 + int(4));
	const tail = pick(['', '', '', ' ', ' # comment', '#x', '  ', ' "x"']);
	return lead + key + sep + value + tail;
}
const source = () =>
	repeat(1 + int(6), () => pline() + pick(BREAKS)) + (random() < 0.5 ? pline() : '');

// ---------------------------------------------------------------- folder layouts
const FOLDERS = ['', 'pkg', 'pkg/sub', 'shared', 'other'];
const KEYS = ['A', 'B', 'C', 'P', 'URL', 'MODE', 'E'];
const REFS = [
	'$A',
	'${B}',
	'${C:-d}',
	'${A-d}',
	'${B:+alt}',
	'${C+alt}',
	'${P}',
	'$P',
	'${NOPE:-x}',
	'${URL}',
	'${MODE}',
	'\\$A',
	'$',
	'${}',
	'${1}',
	'${E:-${A}}',
	'$$',
];
const value = () =>
	repeat(int(4), () => (random() < 0.5 ? pick(REFS) : pick(['x', '/', ':', 'é', '-', ' '])));
const rel = (from, to) => path.relative(path.join('/r', from), path.join('/r', to)) || '.';

function layout() {
	const files = {};
	for (const f of FOLDERS) {
		if (random() < 0.3) continue;
		for (const name of ['.env', '.env.local', '.env.m', '.env.m.local']) {
			if (random() < 0.4) continue;
			let lines = Array.from({length: int(4)}, () => `${pick(KEYS)}=${value()}`);
			if (name === '.env' || name === '.env.local') {
				const d = random();
				if (d < 0.25) lines.push(`LDENV_OVERRIDE_FOLDER=${rel(f, pick(FOLDERS))}`);
				else if (d < 0.5) lines.push(`LDENV_BASE_FOLDER=${rel(f, pick(FOLDERS))}`);
				else if (d < 0.53) lines.push(`LDENV_OVERRIDE_FOLDER=${rel(f, 'missing')}`);
				else if (d < 0.55) lines.push('ENV_ROOT_FOLDER=..');
				else if (d < 0.6) lines.push(pick(['LDENV_OVERRIDE_FOLDER=', 'LDENV_BASE_FOLDER=  ']));
				if (random() < 0.2)
					lines.push(`LDENV_EXTRA_FILES=${rel(f, 'dev/x.env')},${rel(f, 'y.env')}`);
			}
			files[path.join(f, name)] = lines.join(pick(['\n', '\r\n'])) + '\n';
		}
	}
	if (random() < 0.5) files['dev/x.env'] = `P=${value()}\nA=${value()}\n`;
	if (random() < 0.3) files['y.env'] = `B=${value()}\n`;
	return files;
}

function caseLoad(dir) {
	const env = {};
	for (const k of KEYS) {
		const r = random();
		if (r < 0.1) env[k] = '';
		else if (r < 0.2) env[k] = pick(['e', 'm', '$A']);
	}
	const c = random();
	if (c < 0.15) env.LDENV_CONTEXT = JSON.stringify({mode: 'm', folders: [dir]});
	else if (c < 0.25) env.LDENV_CONTEXT = JSON.stringify({mode: null, folders: [dir]});
	else if (c < 0.3) env.LDENV_CONTEXT = JSON.stringify({mode: 'x', folders: []});
	if (random() < 0.1) env.LDENV_EXTRA_FILES = pick(['y.env', '', 'dev/x.env, nope.env']);
	return {env, mode: pick([null, null, 'm', 'local', 'other'])};
}

// ---------------------------------------------------------------- JavaScript side
function jsResult(c) {
	if (c.op === 'parse') {
		const p = lib._parse(c.src);
		return {assignments: p.assignments, ignored: p.ignoredLines};
	}
	try {
		const {loaded, mode, context} = lib.computeEnv({
			mode: c.mode ?? undefined,
			env: c.env,
			cwd: c.dir,
		});
		const values = [...loaded.values].sort((a, b) =>
			a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1,
		);
		return {
			mode: mode ?? null,
			values,
			context: JSON.stringify(loaded.context),
			loadedFiles: loaded.loadedFiles,
			extraFiles: loaded.extraFiles,
			watch: loaded.watch,
		};
	} catch (e) {
		if (e instanceof lib.LdenvError) return {error: e.message};
		throw e;
	}
}

// ---------------------------------------------------------------- run
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ldenv-difftest-')));
const cases = [];
try {
	for (let i = 0; i < total; i++) {
		if (i % 2 === 0) {
			cases.push({op: 'parse', src: source()});
		} else {
			const root = path.join(tmp, String(i));
			const files = layout();
			for (const f of FOLDERS) fs.mkdirSync(path.join(root, f), {recursive: true});
			for (const [p, content] of Object.entries(files)) {
				fs.mkdirSync(path.dirname(path.join(root, p)), {recursive: true});
				fs.writeFileSync(path.join(root, p), content);
			}
			const cwd = path.join(root, pick(FOLDERS));
			cases.push({op: 'load', dir: cwd, ...caseLoad(root)});
		}
	}

	const child = spawn(bin, [], {stdio: ['pipe', 'pipe', 'inherit']});
	child.on('error', (e) => {
		console.error(`difftest: cannot run ${bin}: ${e.message} (cargo build -p ldenv-difftest)`);
		process.exit(2);
	});
	child.stdin.end(cases.map((c) => JSON.stringify(c)).join('\n') + '\n');
	// not readline: it also breaks lines at U+2028, which JSON leaves raw
	let output = '';
	child.stdout.setEncoding('utf8');
	for await (const chunk of child.stdout) output += chunk;
	const results = output
		.split('\n')
		.filter(Boolean)
		.map((l) => JSON.parse(l));
	const exit = await new Promise((r) =>
		child.exitCode !== null ? r(child.exitCode) : child.once('exit', r),
	);
	if (exit !== 0 || results.length !== cases.length) {
		console.error(
			`difftest: ${bin} exited ${exit} after ${results.length}/${cases.length} results`,
		);
		process.exit(1);
	}

	let failures = 0;
	const kinds = {parse: 0, load: 0, error: 0};
	for (let i = 0; i < cases.length; i++) {
		const expected = JSON.stringify(jsResult(cases[i]));
		const actual = JSON.stringify(results[i]);
		kinds[cases[i].op]++;
		if (results[i].error) kinds.error++;
		if (expected !== actual) {
			failures++;
			if (failures <= 5) {
				console.error(`MISMATCH case ${i} (seed ${seed})`);
				console.error(`  input: ${JSON.stringify(cases[i])}`);
				if (cases[i].op === 'load') {
					const root = path.join(tmp, String(i));
					for (const f of fs.readdirSync(root, {recursive: true})) {
						const p = path.join(root, f);
						if (fs.statSync(p).isFile())
							console.error(`  ${f}: ${JSON.stringify(fs.readFileSync(p, 'utf8'))}`);
					}
				}
				console.error(`  js:    ${expected}`);
				console.error(`  rust:  ${actual}`);
			}
		}
	}
	console.log(
		`difftest: ${cases.length - failures}/${cases.length} cases agree (${kinds.parse} parse, ${kinds.load} load of which ${kinds.error} errors; seed ${seed})`,
	);
	process.exitCode = failures ? 1 : 0;
} finally {
	if (!process.argv.includes('--keep')) fs.rmSync(tmp, {recursive: true, force: true});
	else console.error(`kept ${tmp}`);
}
