// Spec section 3: which files, root folder, parsing, the process env wins.
import fs from 'node:fs';
import {describe, expect, it} from 'vitest';
import {envOf, probeOf, sandbox} from '../harness/ldenv.js';

describe('file order (spec 3.1)', () => {
	it('LE-011 .env < .env.local < .env.<mode> < .env.<mode>.local < process env', async () => {
		const s = sandbox();
		s.write('.env', 'A=env\nB=env\nC=env\nD=env\nE=env');
		s.write('.env.local', 'B=local\nC=local\nD=local\nE=local');
		s.write('.env.prod', 'C=prod\nD=prod\nE=prod');
		s.write('.env.prod.local', 'D=prodlocal\nE=prodlocal');
		const env = await envOf(s, ['-m', 'prod'], {env: {E: 'process'}});
		expect([env.A, env.B, env.C, env.D, env.E]).toEqual([
			'env',
			'local',
			'prod',
			'prodlocal',
			'process',
		]);
	});

	it('FILE-001 no file at all: the command runs with the process env', async () => {
		const s = sandbox();
		const env = await envOf(s, [], {env: {X: '1'}});
		expect(env.X).toBe('1');
	});

	it('FILE-002 a folder named .env is skipped', async () => {
		const s = sandbox();
		s.mkdir('.env');
		s.write('.env.local', 'K=local');
		expect((await envOf(s, [])).K).toBe('local');
	});

	it('FILE-003 [Q27] an unreadable .env is an error (exit 1)', async () => {
		if (process.getuid?.() === 0) return; // root reads anything
		const s = sandbox();
		const file = s.write('.env', 'K=1');
		fs.chmodSync(file, 0o000);
		const r = await s.run(['probe']);
		expect(r.code).toBe(1);
		expect(r.stdout).toBe('');
	});

	it('LE-001 basic fixture-like: .env.local over .env', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=value\nOTHER=x');
		s.write('.env.local', 'KEY=local_value');
		const env = await envOf(s, []);
		expect(env.KEY).toBe('local_value');
		expect(env.OTHER).toBe('x');
	});
});

describe('root folder and lookup upward (spec 3.2)', () => {
	it('LE-052 by default nothing above the current folder is read', async () => {
		const s = sandbox();
		s.write('.env', 'PARENT=1');
		s.mkdir('child');
		expect('PARENT' in (await envOf(s, [], {cwd: 'child'}))).toBe(false);
	});

	it('LE-050 ENV_ROOT_FOLDER (process) opens the parents up to it', async () => {
		const s = sandbox();
		s.write('w/.env', 'FAR=1\nSHARED=far');
		s.write('w/a/.env', 'SHARED=near');
		s.mkdir('w/a/b');
		const env = await envOf(s, [], {cwd: 'w/a/b', env: {ENV_ROOT_FOLDER: '../..'}});
		expect(env.FAR).toBe('1');
		expect(env.SHARED).toBe('near');
		expect(env.ENV_ROOT_FOLDER).toBe('../..');
	});

	it('LOOK-001 nothing above the root folder is read', async () => {
		const s = sandbox();
		s.write('.env', 'ABOVE=1');
		s.write('w/.env', 'IN=1');
		s.mkdir('w/a');
		const env = await envOf(s, [], {cwd: 'w/a', env: {ENV_ROOT_FOLDER: s.path('w')}});
		expect(env.IN).toBe('1');
		expect('ABOVE' in env).toBe(false);
	});

	it('LE-051 the current folder beats a parent for the same name', async () => {
		const s = sandbox();
		s.write('.env', 'SHARED=parent');
		s.write('child/.env', 'SHARED=child');
		expect((await envOf(s, [], {cwd: 'child', env: {ENV_ROOT_FOLDER: '..'}})).SHARED).toBe('child');
	});

	it('LOOK-002 a parent .env.local beats the current folder .env', async () => {
		const s = sandbox();
		s.write('.env.local', 'K=parent-local');
		s.write('child/.env', 'K=child-env');
		expect((await envOf(s, [], {cwd: 'child', env: {ENV_ROOT_FOLDER: '..'}})).K).toBe(
			'parent-local',
		);
	});

	it('LOOK-003 mode files are looked up too', async () => {
		const s = sandbox();
		s.write('.env.prod', 'K=parent-prod');
		s.write('child/.env.local', 'K=child-local');
		expect((await envOf(s, ['-m', 'prod'], {cwd: 'child', env: {ENV_ROOT_FOLDER: '..'}})).K).toBe(
			'parent-prod',
		);
	});

	it('LE-032 ENV_ROOT_FOLDER from .env (relative to the current folder)', async () => {
		const s = sandbox();
		s.write('.env', 'FAR=1');
		s.write('child/.env', 'ENV_ROOT_FOLDER=..');
		expect((await envOf(s, [], {cwd: 'child'})).FAR).toBe('1');
	});

	it('LOOK-004 ENV_ROOT_FOLDER from .env.local beats .env', async () => {
		const s = sandbox();
		s.write('.env', 'FAR=1');
		s.write('w/.env', 'MID=1');
		s.write('w/child/.env', 'ENV_ROOT_FOLDER=..');
		s.write('w/child/.env.local', 'ENV_ROOT_FOLDER=../..');
		const env = await envOf(s, [], {cwd: 'w/child'});
		expect(env.FAR).toBe('1');
		expect(env.MID).toBe('1');
	});

	it('LOOK-005 the process ENV_ROOT_FOLDER beats the files; an empty one does not count', async () => {
		const s = sandbox();
		s.write('.env', 'FAR=1');
		s.write('w/.env', 'MID=1');
		s.write('w/child/.env', 'ENV_ROOT_FOLDER=../..');
		const env1 = await envOf(s, [], {cwd: 'w/child', env: {ENV_ROOT_FOLDER: '..'}});
		expect(env1.MID).toBe('1');
		expect('FAR' in env1).toBe(false);
		const env2 = await envOf(s, [], {cwd: 'w/child', env: {ENV_ROOT_FOLDER: ''}});
		expect(env2.FAR).toBe('1');
	});

	it('LOOK-006 ENV_ROOT_FOLDER in a parent .env does not count', async () => {
		const s = sandbox();
		s.write('.env', 'FAR=1');
		s.write('w/.env', 'ENV_ROOT_FOLDER=..');
		s.mkdir('w/child');
		const env = await envOf(s, [], {cwd: 'w/child'});
		expect('FAR' in env).toBe(false);
	});

	it('LOOK-007 [Q18] .root.env (whole content as path) overrides the .env declaration', async () => {
		const s = sandbox();
		s.write('.env', 'FAR=1');
		s.write('w/.env', 'MID=1');
		s.write('w/child/.env', 'ENV_ROOT_FOLDER=..');
		s.write('w/child/.root.env', '../..');
		expect((await envOf(s, [], {cwd: 'w/child'})).FAR).toBe('1');
	});

	it('LOOK-008 [Q18] .root.env is not trimmed: a trailing newline breaks the path', async () => {
		const s = sandbox();
		s.write('.env', 'FAR=1');
		s.write('child/.root.env', '..\n');
		expect('FAR' in (await envOf(s, [], {cwd: 'child'}))).toBe(false);
	});

	it('LOOK-009 [Q19] the root folder check is a string prefix', async () => {
		const s = sandbox();
		s.write('a/bc/.env', 'SIBLING=1');
		s.mkdir('a/b');
		s.mkdir('a/bc/d');
		const env = await envOf(s, [], {cwd: 'a/bc/d', env: {ENV_ROOT_FOLDER: s.path('a/b')}});
		expect(env.SIBLING).toBe('1');
	});
});

describe('the process env wins, even empty (spec 3.5)', () => {
	it('EXTRA-031 an empty process value beats every file', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=env');
		s.write('.env.prod', 'KEY=prod');
		const env = await envOf(s, ['-m', 'prod'], {env: {KEY: ''}});
		expect(env.KEY).toBe('');
	});

	it('EXTRA-032 a process value is used as is, not expanded', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=env\nOTHER=o');
		expect((await envOf(s, [], {env: {KEY: 'a$OTHER\\$b'}})).KEY).toBe('a$OTHER\\$b');
	});

	it('PROC-001 process variables not in the files are passed on', async () => {
		const s = sandbox();
		s.write('.env', 'A=1');
		expect((await envOf(s, [], {env: {SOMETHING: 'x'}})).SOMETHING).toBe('x');
	});
});

describe('parsing (spec 3.3)', () => {
	async function parsed(content: string, keys: string[]) {
		const s = sandbox();
		s.write('.env', content);
		const env = await envOf(s, []);
		return Object.fromEntries(keys.map((k) => [k, k in env ? env[k] : null]));
	}

	it('PARSE-001 forms of a line', async () => {
		expect(
			await parsed('A=1\nexport B=2\nC: 3\n  D = 4  \nE=\nF\nG=x=y\nH.I-J=5\n', [
				'A',
				'B',
				'C',
				'D',
				'E',
				'F',
				'G',
				'H.I-J',
			]),
		).toEqual({A: '1', B: '2', C: '3', D: '4', E: '', F: null, G: 'x=y', 'H.I-J': '5'});
	});

	it('PARSE-002 quotes', async () => {
		expect(
			await parsed(
				`S='a b # c'\nD="a b # c"\nB=\`a 'b' "c"\`\nU=a b # comment\nN=a#b\nQ="unterminated\nE=''\n`,
				['S', 'D', 'B', 'U', 'N', 'Q', 'E'],
			),
		).toEqual({
			S: 'a b # c',
			D: 'a b # c',
			B: `a 'b' "c"`,
			U: 'a b',
			N: 'a',
			Q: '"unterminated',
			E: '',
		});
	});

	it('PARSE-003 newlines: multiline quotes, \\n in double quotes only', async () => {
		expect(
			await parsed(`M="l1\nl2"\nD="a\\nb\\rc"\nS='a\\nb'\nU=a\\nb\n`, ['M', 'D', 'S', 'U']),
		).toEqual({M: 'l1\nl2', D: 'a\nb\rc', S: 'a\\nb', U: 'a\\nb'});
	});

	it('PARSE-004 CRLF and CR line endings', async () => {
		expect(await parsed('A=1\r\nB=2\rC="x\r\ny"\r\n', ['A', 'B', 'C'])).toEqual({
			A: '1',
			B: '2',
			C: 'x\ny',
		});
	});

	it('PARSE-005 a later line wins, comments and garbage are ignored', async () => {
		expect(await parsed('# c\nA=1\n!!!\nA=2\n=3\nB=\n', ['A', 'B'])).toEqual({A: '2', B: ''});
	});

	it('PARSE-006 integer-like keys come first in expansion order (JS object order)', async () => {
		expect(await parsed('A=x\n1=${A}\nB=${1}\n', ['A', '1', 'B'])).toEqual({
			A: 'x',
			'1': '',
			B: '',
		});
	});

	it('PARSE-007 a __proto__ key is dropped', async () => {
		const s = sandbox();
		s.write('.env', '__proto__=x\nA=1\n');
		const env = await envOf(s, []);
		expect(Object.prototype.hasOwnProperty.call(env, '__proto__')).toBe(false);
		expect(env.A).toBe('1');
	});

	it('PARSE-008 UTF-8 values pass intact', async () => {
		expect(await parsed('A=héllo wörld ✓\nB="日本"\n', ['A', 'B'])).toEqual({
			A: 'héllo wörld ✓',
			B: '日本',
		});
	});

	it('PARSE-009 the probe sees the exact env (no ldenv-specific variable added)', async () => {
		const s = sandbox();
		s.write('.env', 'A=1');
		const r = await s.run(['probe']);
		const keys = Object.keys(probeOf(r).env).sort();
		expect(keys).toEqual(['A', 'HOME', 'PATH']);
	});
});
