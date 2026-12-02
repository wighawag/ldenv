// Spec section 3: files, parsing, folders, nested runs.
import fs from 'node:fs';
import {describe, expect, it} from 'vitest';
import {envOf, probeOf, sandbox} from '../harness/ldenv.js';

describe('a folder own files (spec 3.2)', () => {
	it('LE-011 .env < .env.local < .env.<mode> < .env.<mode>.local < environment', async () => {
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

	it('FILE-001 no file at all: the command runs with the environment', async () => {
		const s = sandbox();
		expect((await envOf(s, [], {env: {X: '1'}})).X).toBe('1');
	});

	it('FILE-002 a folder named .env is skipped', async () => {
		const s = sandbox();
		s.mkdir('.env');
		s.write('.env.local', 'K=local');
		expect((await envOf(s, [])).K).toBe('local');
	});

	it('FILE-003 an unreadable .env is an error (exit 2)', async () => {
		if (process.getuid?.() === 0) return; // root reads anything
		const s = sandbox();
		const file = s.write('.env', 'K=1');
		fs.chmodSync(file, 0o000);
		const r = await s.run(['probe']);
		expect(r.code).toBe(2);
		expect(r.stderr).toMatch(new RegExp(`^ldenv: cannot read ${file}: .*\\n$`));
		expect(r.stdout).toBe('');
	});

	it('LE-052 nothing outside the folder is read without a declaration', async () => {
		const s = sandbox();
		s.write('.env', 'PARENT=1');
		s.mkdir('child');
		expect('PARENT' in (await envOf(s, [], {cwd: 'child'}))).toBe(false);
	});

	it('EXTRA-031 the environment wins, even empty, and is not expanded', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=env\nOTHER=o');
		s.write('.env.prod', 'KEY=prod');
		expect((await envOf(s, ['-m', 'prod'], {env: {KEY: ''}})).KEY).toBe('');
		expect((await envOf(s, [], {env: {KEY: 'a$OTHER\\$b'}})).KEY).toBe('a$OTHER\\$b');
	});
});

describe('folder declarations (spec 3.3, 3.4)', () => {
	it('FOLD-001 LDENV_OVERRIDE_FOLDER: that folder decides, whatever the mode (folder first)', async () => {
		const s = sandbox();
		s.write('.env', 'K=root\nG=root');
		s.write('.env.sepolia', 'S=root-sepolia');
		s.write('pkg/.env', 'LDENV_OVERRIDE_FOLDER=..\nK=pkg\nOWN=pkg');
		s.write('pkg/.env.sepolia', 'K=pkg-sepolia\nS=pkg-sepolia\nG=pkg-sepolia');
		const env = await envOf(s, ['-m', 'sepolia'], {cwd: 'pkg'});
		expect(env.K).toBe('root'); // the root .env beats the package .env.sepolia
		expect(env.S).toBe('root-sepolia');
		expect(env.G).toBe('root');
		expect(env.OWN).toBe('pkg');
		expect('LDENV_OVERRIDE_FOLDER' in env).toBe(false);
	});

	it('FOLD-002 LDENV_BASE_FOLDER: kind first, then the package', async () => {
		const s = sandbox();
		s.write('.env', 'K=root\nG=root\nONLY_ROOT=r');
		s.write('.env.sepolia', 'K=root-sepolia');
		s.write('pkg/.env', 'LDENV_BASE_FOLDER=..\nK=pkg\nG=pkg');
		s.write('pkg/.env.local', 'L=pkg-local');
		s.write('.env.local', 'L=root-local');
		const env = await envOf(s, ['-m', 'sepolia'], {cwd: 'pkg'});
		expect(env.K).toBe('root-sepolia'); // a mode file beats a generic one
		expect(env.G).toBe('pkg'); // same kind: the package
		expect(env.L).toBe('pkg-local');
		expect(env.ONLY_ROOT).toBe('r');
		expect('LDENV_BASE_FOLDER' in env).toBe(false);
	});

	it('FOLD-003 the environment beats the override folder', async () => {
		const s = sandbox();
		s.write('.env', 'K=root');
		s.write('pkg/.env', 'LDENV_OVERRIDE_FOLDER=..');
		expect((await envOf(s, [], {cwd: 'pkg', env: {K: ''}})).K).toBe('');
	});

	it('FOLD-004 an empty value in the override folder still wins', async () => {
		const s = sandbox();
		s.write('.env', 'SECRET=');
		s.write('pkg/.env', 'LDENV_OVERRIDE_FOLDER=..');
		s.write('pkg/.env.local', 'SECRET=mine');
		expect((await envOf(s, [], {cwd: 'pkg'})).SECRET).toBe('');
	});

	it('FOLD-005 chains: an override folder with its own override and base', async () => {
		const s = sandbox();
		s.write('top/.env', 'K=top');
		s.write(
			'top/mid/.env',
			'LDENV_OVERRIDE_FOLDER=..\nLDENV_BASE_FOLDER=../../shared\nK=mid\nM=mid',
		);
		s.write('shared/.env', 'M=shared\nSH=shared');
		s.write('top/mid/pkg/.env', 'LDENV_OVERRIDE_FOLDER=..\nK=pkg\nM=pkg\nSH=pkg\nP=pkg');
		const env = await envOf(s, [], {cwd: 'top/mid/pkg'});
		expect([env.K, env.M, env.SH, env.P]).toEqual(['top', 'mid', 'shared', 'pkg']);
	});

	it('FOLD-006 a declaration in .env.local wins over .env', async () => {
		const s = sandbox();
		s.write('a/.env', 'K=a');
		s.write('b/.env', 'K=b');
		s.write('pkg/.env', 'LDENV_OVERRIDE_FOLDER=../a');
		s.write('pkg/.env.local', 'LDENV_OVERRIDE_FOLDER=../b');
		expect((await envOf(s, [], {cwd: 'pkg'})).K).toBe('b');
	});

	it('FOLD-007 errors: missing folder, cycle, both, base declaring an override, ENV_ROOT_FOLDER', async () => {
		const s = sandbox();
		const cases: [string, string, RegExp][] = [
			[
				'm',
				'LDENV_OVERRIDE_FOLDER=../nope',
				/^ldenv: LDENV_OVERRIDE_FOLDER declared in .*m\/\.env is not a folder: .*nope\n$/,
			],
			[
				'c1',
				'LDENV_OVERRIDE_FOLDER=../c2',
				/^ldenv: cycle in folder declarations: .*c1 -> .*c2 -> .*c1\n$/,
			],
			[
				'both',
				'LDENV_OVERRIDE_FOLDER=..\nLDENV_BASE_FOLDER=..',
				/^ldenv: .* is declared both as LDENV_OVERRIDE_FOLDER and LDENV_BASE_FOLDER\n$/,
			],
			[
				'bo',
				'LDENV_BASE_FOLDER=../c2',
				/^ldenv: .*c2 is a base folder but declares an LDENV_OVERRIDE_FOLDER\n$/,
			],
			[
				'root',
				'ENV_ROOT_FOLDER=..',
				/^ldenv: .*root\/\.env: ENV_ROOT_FOLDER is replaced by LDENV_OVERRIDE_FOLDER \(that folder decides\) or LDENV_BASE_FOLDER \(that folder fills in\)\n$/,
			],
		];
		s.write('c2/.env', 'LDENV_OVERRIDE_FOLDER=../c1');
		for (const [dir, content, err] of cases) {
			s.write(`${dir}/.env`, content);
			const r = await s.run(['probe'], {cwd: dir});
			expect(r.code, dir).toBe(2);
			expect(r.stderr, dir).toMatch(err);
		}
	});

	it('FOLD-008 a declaration in the environment does nothing (declarations live in files)', async () => {
		const s = sandbox();
		s.write('.env', 'K=root');
		s.mkdir('pkg');
		const env = await envOf(s, [], {cwd: 'pkg', env: {LDENV_OVERRIDE_FOLDER: '..'}});
		expect('K' in env).toBe(false);
	});
});

describe('folder declarations: empty values (spec 3.3)', () => {
	it('FOLD-009 an empty declaration is no declaration (.env.local cancels .env)', async () => {
		const s = sandbox();
		s.write('.env', 'K=root');
		s.write('pkg/.env', 'LDENV_OVERRIDE_FOLDER=..\nK=pkg');
		s.write('pkg/.env.local', 'LDENV_OVERRIDE_FOLDER=');
		expect((await envOf(s, [], {cwd: 'pkg'})).K).toBe('pkg');
		s.write('pkg2/.env', 'LDENV_BASE_FOLDER=  \nK=pkg2');
		expect((await envOf(s, [], {cwd: 'pkg2'})).K).toBe('pkg2');
	});
});

describe('nested runs (spec 3.5)', () => {
	it('NEST-001 with LDENV_OVERRIDE_FOLDER a direct run and a run through the root agree', async () => {
		const s = sandbox();
		s.write('.env', 'K=root\nURL=http://${HOST:-localhost}');
		s.write('.env.sepolia', 'S=root-sepolia');
		s.write('pkg/.env', 'LDENV_OVERRIDE_FOLDER=..\nK=pkg\nHOST=pkg-host\nOWN=${K}');
		s.write('pkg/.env.sepolia', 'S=pkg-sepolia\nM=pkg-sepolia');
		const keys = ['K', 'URL', 'S', 'M', 'HOST', 'OWN', 'MODE'];
		const direct = await envOf(s, ['-m', 'sepolia'], {cwd: 'pkg'});
		const r = await s.run(['-m', 'sepolia', '-P', 'sh', '-c', 'cd pkg && ldenv probe']);
		const nested = probeOf(r).env;
		expect(keys.map((k) => nested[k])).toEqual(keys.map((k) => direct[k]));
		expect(direct.URL).toBe('http://localhost'); // a root reference never sees the package
		expect(direct.OWN).toBe('root');
	});

	it('NEST-002 an outer run in another folder wins (no declaration)', async () => {
		const s = sandbox();
		s.write('.env', 'K=root');
		s.write('pkg/.env', 'K=pkg');
		const r = await s.run(['-P', 'sh', '-c', 'cd pkg && ldenv probe']);
		expect(probeOf(r).env.K).toBe('root');
	});

	it('NEST-003 LDENV_BASE_FOLDER already loaded by an outer run in another folder is an error', async () => {
		const s = sandbox();
		s.write('.env', 'K=root');
		s.write('pkg/.env', 'LDENV_BASE_FOLDER=..');
		const r = await s.run(['-P', 'sh', '-c', 'cd pkg && ldenv probe']);
		expect(r.code).toBe(2);
		expect(r.stderr).toBe(
			`ldenv: ${s.root} is this folder's LDENV_BASE_FOLDER, but an outer ldenv already loaded it; run the outer command with ldrun\n`,
		);
		const ok = await s.run(['-P', 'sh', '-c', 'cd pkg && ldenv probe'], {ldrun: true});
		expect(probeOf(ok).env.K).toBe('root');
	});

	it('NEST-004 nesting in the same folder is fine with LDENV_BASE_FOLDER', async () => {
		const s = sandbox();
		s.write('.env', 'K=root');
		s.write('pkg/.env', 'LDENV_BASE_FOLDER=..\nP=1');
		const r = await s.run(['-P', 'sh', '-c', 'ldenv probe'], {cwd: 'pkg'});
		expect(r.code).toBe(0);
		expect(probeOf(r).env.K).toBe('root');
	});

	it('NEST-005 an outer run without a mode that skipped the root .env.<mode> the inner needs', async () => {
		const s = sandbox();
		s.write('.env', 'K=root');
		s.write('.env.localhost', 'K=root-localhost');
		s.write('pkg/.env', 'LDENV_OVERRIDE_FOLDER=..');
		const r = await s.run(['-P', 'sh', '-c', 'cd pkg && ldenv -m localhost probe']);
		expect(r.code).toBe(2);
		expect(r.stderr).toBe(
			`ldenv: the outer ldenv ran without a mode, so ${s.root}/.env.localhost was not loaded; give the mode to the outer command\n`,
		);
		const ok = await s.run(['-P', 'sh', '-c', 'cd pkg && ldenv -m other probe']);
		expect(probeOf(ok).env.K).toBe('root');
	});
});

describe('nested runs: an outer without a mode (spec 2.3)', () => {
	it('NEST-006 the same folder: the outer skipped the .env.<mode> the inner needs', async () => {
		const s = sandbox();
		s.write('.env', 'K=base');
		s.write('.env.sepolia', 'K=sepolia');
		const r = await s.run(['-P', 'sh', '-c', 'ldenv -m sepolia probe']);
		expect(r.code).toBe(2);
		expect(r.stderr).toBe(
			`ldenv: the outer ldenv ran without a mode, so ${s.path('.env.sepolia')} was not loaded; give the mode to the outer command\n`,
		);
	});
});

describe('parsing (spec 3.1)', () => {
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
		).toEqual({
			M: 'l1\nl2',
			D: 'a\nb\rc',
			S: 'a\\nb',
			U: 'a\\nb',
		});
	});

	it('PARSE-004 CRLF and CR line endings', async () => {
		expect(await parsed('A=1\r\nB=2\rC="x\r\ny"\r\n', ['A', 'B', 'C'])).toEqual({
			A: '1',
			B: '2',
			C: 'x\ny',
		});
	});

	it('PARSE-005 a later line wins, comments and garbage are ignored (--verbose reports them)', async () => {
		expect(await parsed('# c\nA=1\n!!!\nA=2\n=3\nB=\n', ['A', 'B'])).toEqual({A: '2', B: ''});
		const s = sandbox();
		s.write('.env', 'A=1\n!!!\n');
		const r = await s.run(['--verbose', 'probe']);
		expect(r.stderr).toContain(`ldenv: ${s.path('.env')}:2: not an assignment, ignored\n`);
	});

	it('PARSE-006 integer-like keys are ordinary keys', async () => {
		expect(await parsed('A=x\n1=${A}\nB=${1}\n', ['A', 'B'])).toEqual({A: 'x', B: '${1}'});
		// Node hides a variable named 1 from process.env where /proc is missing (macOS)
		const s = sandbox();
		s.write('.env', 'A=x\n1=${A}\n');
		expect((await s.run(['printenv', '1'])).stdout).toBe('x\n');
	});

	it('PARSE-007 __proto__ and constructor are ordinary keys', async () => {
		const s = sandbox();
		s.write('.env', '__proto__=x\nconstructor=y\nA=${constructor}');
		const env = await envOf(s, []);
		expect(env.__proto__).toBe('x');
		expect(env.constructor).toBe('y');
		expect(env.A).toBe('y');
	});

	it('PARSE-008 UTF-8 values pass intact', async () => {
		expect(await parsed('A=héllo wörld ✓\nB="日本"\n', ['A', 'B'])).toEqual({
			A: 'héllo wörld ✓',
			B: '日本',
		});
	});

	it('PARSE-009 the command gets the environment, the files, and LDENV_CONTEXT only', async () => {
		const s = sandbox();
		s.write('.env', 'A=1');
		const r = await s.run(['probe']);
		// macOS adds __CF_USER_TEXT_ENCODING to every process
		const keys = Object.keys(probeOf(r).env).filter((k) => !k.startsWith('__CF_'));
		expect(keys.sort()).toEqual(['A', 'HOME', 'LDENV_CONTEXT', 'PATH']);
	});
});
