#!/usr/bin/env node
// Differential tests: random .env sources and random expansion inputs, run through
// the real JavaScript packages (dotenv 16.0.3 `parse`, dotenv-expand 12.0.3 `expand`)
// and through ldenv's Rust port (crates/difftest, a JSON-lines filter), compared.
//
//   node difftest/run.mjs [--seed N] [--cases N] [--bin path] [--verify-skipped]
//
// Defaults: seed 1, 4000 cases (2000 parse + 2000 expand), the debug build of
// ldenv-difftest (cargo build -p ldenv-difftest). DIFFTEST_SEED / DIFFTEST_CASES
// override the defaults (a longer run: DIFFTEST_CASES=200000, or --seed random).
import {spawn, spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const {parse} = require('dotenv');
const {expand} = require('dotenv-expand');

const ROOT = path.resolve(import.meta.dirname, '..');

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

// Names of Object.prototype members are excluded: JavaScript crashes or inserts
// "[object ...]" for them, the port treats them as ordinary names (spec Q28).
const KEYS = [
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
	'0',
	'01',
	'ENV_EXTRA_FILES',
	'MODE',
	'Anull',
	'nullB',
	'é',
];
const REFS = [
	'$A',
	'${A}',
	'$B',
	'${B}',
	'${C:-d}',
	'${A-d}',
	'${B:+alt}',
	'${C+alt}',
	'${NOPE:-x:-y}',
	'${A:-$B}',
	'${AnullB}',
	'$Anull',
	'${A:-}',
	'${}',
	'${A',
	'$',
	'$1',
	'${1}',
	'${42:-z}',
	'${x-y}',
	'${a.b}',
	'\\$A',
	'\\${A}',
	'$$',
	'$&',
	"$'",
	'$`',
	'$PORT',
	'${URL}',
	'${ {A} }',
	'${A}${A}',
	'$A$B',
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
	'null',
	'-',
	'+',
	':-',
	':+',
];
const BREAKS = ['\n', '\n', '\n', '\r\n', '\r', '\n\n', '\u2028'];

function text(n) {
	return repeat(n, () => (random() < 0.35 ? pick(REFS) : pick(ATOMS)));
}

function quoted() {
	const q = pick(["'", '"', '`']);
	const body = repeat(int(4), () =>
		random() < 0.2 ? pick(BREAKS) : random() < 0.4 ? pick(REFS) : pick(ATOMS),
	);
	return random() < 0.85 ? q + body + q : q + body; // sometimes unterminated
}

function line() {
	const r = random();
	if (r < 0.06) return '# ' + text(3);
	if (r < 0.1) return text(int(4)); // garbage
	const lead = pick(['', '', '', ' ', '\t', 'export ', ' export  ', '\ufeff']);
	// __proto__ only here: dotenv drops it; in expand it crashes JavaScript (Q28)
	const key = random() < 0.9 ? pick(random() < 0.03 ? ['__proto__'] : KEYS) : text(1);
	const sep = pick(['=', '=', '=', ' = ', '= ', ' =', ': ', ':', ':\t', '=\t']);
	const value = random() < 0.4 ? quoted() : random() < 0.1 ? '' : text(1 + int(4));
	const tail = pick(['', '', '', ' ', ' # comment', '#x', '  ', ' "x"']);
	return lead + key + sep + value + tail;
}

function source() {
	return repeat(1 + int(6), () => line() + pick(BREAKS)) + (random() < 0.5 ? line() : '');
}

function expandCase() {
	const parsed = Array.from({length: 1 + int(6)}, () => [
		pick(KEYS),
		random() < 0.15 ? '' : text(1 + int(4)),
	]);
	const env = Array.from({length: int(4)}, () => [
		pick(KEYS),
		random() < 0.3 ? '' : text(1 + int(3)),
	]);
	return {op: 'expand', parsed, env};
}

function jsResult(c) {
	if (c.op === 'parse') return {entries: Object.entries(parse(c.src))};
	const parsed = Object.fromEntries(c.parsed);
	expand({parsed, processEnv: Object.fromEntries(c.env)});
	return {entries: Object.entries(parsed)};
}

function jsFinishes(c) {
	const script =
		`const {expand} = require('dotenv-expand');` +
		`const c = ${JSON.stringify(c)};` +
		`expand({parsed: Object.fromEntries(c.parsed), processEnv: Object.fromEntries(c.env)});`;
	const r = spawnSync(process.execPath, ['--max-old-space-size=64', '-e', script], {
		cwd: ROOT,
		timeout: 5000,
		stdio: 'ignore',
	});
	return r.status === 0;
}

const cases = [];
for (let i = 0; i < total; i++) {
	cases.push(i % 2 === 0 ? {op: 'parse', src: source()} : expandCase());
}

const dump = arg('dump', undefined);
if (dump) {
	// --dump <file>: write the cases (JSON lines) and stop
	(await import('node:fs')).writeFileSync(
		dump,
		cases.map((c) => JSON.stringify(c)).join('\n') + '\n',
	);
	process.exit(0);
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
	console.error(`difftest: ${bin} exited ${exit} after ${results.length}/${cases.length} results`);
	process.exit(1);
}

let failures = 0;
let diverged = 0;
for (let i = 0; i < cases.length; i++) {
	if (results[i]?.diverged !== undefined) {
		// dotenv-expand loops forever on it (spec Q29): nothing to compare, but with
		// --verify-skipped, check that JavaScript indeed does not finish (5 s, 64 MB)
		diverged++;
		if (process.argv.includes('--verify-skipped') && jsFinishes(cases[i])) {
			failures++;
			console.error(`SKIPPED BUT JS FINISHES case ${i}: ${JSON.stringify(cases[i])}`);
		}
		continue;
	}
	const expected = JSON.stringify(jsResult(cases[i]));
	const actual = JSON.stringify(results[i]);
	if (expected !== actual) {
		failures++;
		if (failures <= 5) {
			console.error(`MISMATCH case ${i} (seed ${seed})`);
			console.error(`  input:    ${JSON.stringify(cases[i])}`);
			console.error(`  js:       ${expected}`);
			console.error(`  rust:     ${actual}`);
		}
	}
}
console.log(
	`difftest: ${cases.length - diverged - failures}/${cases.length - diverged} cases agree, ${diverged} skipped as non-terminating in JavaScript (seed ${seed})`,
);
process.exit(failures ? 1 : 0);
