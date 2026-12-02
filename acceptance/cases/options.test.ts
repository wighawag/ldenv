// Spec section 1: options, assignments, the command line.
import {describe, expect, it} from 'vitest';
import {envOf, probeOf, probesOf, sandbox} from '../harness/ldenv.js';

describe('options and command (spec 1.1, 1.3)', () => {
	it('OPT-001 runs the command with its args, as separate argv entries', async () => {
		const s = sandbox();
		const r = await s.run(['probe', 'a b', '$HOME', '*', '"q"', "'s'", '']);
		expect(r.code).toBe(0);
		expect(probeOf(r).argv).toEqual(['a b', '$HOME', '*', '"q"', "'s'", '']);
	});

	it('OPT-002 an option after the command belongs to the command', async () => {
		const s = sandbox();
		const r = await s.run(['probe', '-m', 'x', '--verbose', '-w']);
		expect(r.stderr).toBe('');
		expect(probeOf(r).argv).toEqual(['-m', 'x', '--verbose', '-w']);
	});

	it('OPT-003 runs in the current directory; ldenv prints nothing of its own', async () => {
		const s = sandbox();
		s.mkdir('pkg');
		s.write('pkg/.env', 'A=1');
		const r = await s.run(['probe'], {cwd: 'pkg'});
		expect(probeOf(r).cwd).toBe(s.path('pkg'));
		expect(r.stderr).toBe('');
		expect(r.stdout.trim().split('\n')).toHaveLength(1);
	});

	it('CLI-002 -m / --mode / --mode= select the mode', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=base');
		s.write('.env.production', 'KEY=prod');
		expect((await envOf(s, ['-m', 'production'])).KEY).toBe('prod');
		expect((await envOf(s, ['--mode', 'production'])).KEY).toBe('prod');
		expect((await envOf(s, ['--mode=production'])).KEY).toBe('prod');
		expect((await envOf(s, ['-m=production'])).KEY).toBe('prod');
	});

	it('CLI-003 -d / --default-mode give the default mode', async () => {
		const s = sandbox();
		s.write('.env.staging', 'KEY=staging');
		expect((await envOf(s, ['-d', 'staging'])).KEY).toBe('staging');
		expect((await envOf(s, ['--default-mode', 'staging'])).KEY).toBe('staging');
	});

	it('CLI-004 -n / --mode-var name the mode variable', async () => {
		const s = sandbox();
		s.write('.env.production', 'KEY=prod');
		expect((await envOf(s, ['-n', 'MY_MODE'], {env: {MY_MODE: 'production'}})).KEY).toBe('prod');
		expect((await envOf(s, ['--mode-var', 'MY_MODE'], {env: {MY_MODE: 'production'}})).KEY).toBe(
			'prod',
		);
	});

	it('CLI-005 -P / --no-parse pass @@ literally', async () => {
		const s = sandbox();
		s.write('.env', 'VAR=test');
		for (const flag of ['-P', '--no-parse']) {
			const r = await s.run([flag, 'probe', '@@VAR', '@@{X:-y}', '']);
			expect(probeOf(r).argv).toEqual(['@@VAR', '@@{X:-y}', '']);
		}
	});

	it('OPT-010 a repeated option: the last value wins', async () => {
		const s = sandbox();
		s.write('.env.a', 'KEY=a');
		s.write('.env.b', 'KEY=b');
		expect((await envOf(s, ['-m', 'a', '-m', 'b'])).KEY).toBe('b');
	});

	it('OPT-011 a value option takes the next argument whatever it is', async () => {
		const s = sandbox();
		s.write('.env.-w', 'KEY=dash');
		const env = await envOf(s, ['-m', '-w']);
		expect(env.KEY).toBe('dash');
		expect(env.MODE).toBe('-w');
	});

	it('OPT-012 -- ends the options: a command starting with - can run', async () => {
		const s = sandbox();
		s.script('bin/-dash', 'echo dash "$@"');
		const r = await s.run(
			['--', './bin/-dash', 'x'].map((a) => a),
			{},
		);
		// ./bin/-dash does not start with -: use a PATH lookup instead
		const r2 = await s.run(['--', '-dash', 'y'], {
			env: {PATH: `${s.path('bin')}:${process.env.PATH}`},
		});
		expect(r.stdout).toBe('dash x\n');
		expect(r2.stdout).toBe('dash y\n');
	});

	it('OPT-013 --help and --version', async () => {
		const s = sandbox();
		for (const flag of ['-h', '--help']) {
			const r = await s.run([flag]);
			expect(r.code).toBe(0);
			expect(r.stdout).toContain('Usage: ldenv [options]');
		}
		for (const flag of ['-V', '--version']) {
			const r = await s.run([flag]);
			expect(r.code).toBe(0);
			expect(r.stdout).toMatch(/^ldenv \d+\.\d+\.\d+\n$/);
		}
		const r = await s.run(['--version'], {ldrun: true});
		expect(r.stdout).toMatch(/^ldrun \d+\.\d+\.\d+\n$/);
	});
});

describe('option errors (spec 1.1, 7.1)', () => {
	const cases: [string, string[], string][] = [
		['CLI-010 -m without value', ['-m'], 'ldenv: -m needs a value\n'],
		['CLI-011 -d without value', ['-d'], 'ldenv: -d needs a value\n'],
		['CLI-012 -n without value', ['-n'], 'ldenv: -n needs a value\n'],
		['OPT-020 -m with an empty value', ['-m', '', 'probe'], 'ldenv: -m needs a value\n'],
		['OPT-021 --mode= with an empty value', ['--mode=', 'probe'], 'ldenv: --mode needs a value\n'],
		[
			'CLI-013 unknown option',
			['--unknown', 'probe'],
			'ldenv: unknown option: --unknown (see --help)\n',
		],
		[
			'OPT-024 a lone - is not an option',
			['-', 'probe'],
			'ldenv: unknown option: - (see --help)\n',
		],
		[
			'CLI-014 no command after options',
			['-m', 'production'],
			'ldenv: no command given (see --help)\n',
		],
		['OPT-027 no argument at all', [], 'ldenv: no command given (see --help)\n'],
		[
			'OPT-028 the first error wins',
			['--bad', '-m'],
			'ldenv: unknown option: --bad (see --help)\n',
		],
		[
			'OPT-029 errors before the command',
			['-m', 'x', '-z', 'probe'],
			'ldenv: unknown option: -z (see --help)\n',
		],
		['OPT-030 only assignments', ['A=1'], 'ldenv: no command given (see --help)\n'],
	];
	for (const [name, args, stderr] of cases) {
		it(name, async () => {
			const s = sandbox();
			s.write('.env', 'KEY=1');
			const r = await s.run(args);
			expect(r.code).toBe(2);
			expect(r.stderr).toBe(stderr);
			expect(r.stdout).toBe('');
		});
	}

	it('OPT-031 ldrun has no watch mode', async () => {
		const s = sandbox();
		const r = await s.run(['-w', 'probe'], {ldrun: true});
		expect(r.code).toBe(2);
		expect(r.stderr).toBe('ldrun: ldrun loads no files: -w is for ldenv\n');
	});
});

describe('assignments (spec 1.2)', () => {
	it('ASSIGN-001 NAME=value before the command sets a variable', async () => {
		const s = sandbox();
		const r = await s.run(['A=1', 'B=x=y', 'probe', 'C=3']);
		const p = probeOf(r);
		expect(p.env.A).toBe('1');
		expect(p.env.B).toBe('x=y');
		expect(p.argv).toEqual(['C=3']);
		expect('C' in p.env).toBe(false);
	});

	it('ASSIGN-002 an assignment beats the files and the environment', async () => {
		const s = sandbox();
		s.write('.env', 'K=file\nP=file');
		const env = await envOf(s, ['K=assigned', 'P=assigned'], {env: {P: 'process'}});
		expect(env.K).toBe('assigned');
		expect(env.P).toBe('assigned');
	});

	it('ASSIGN-003 values are substituted after the files and the mode, left to right', async () => {
		const s = sandbox();
		s.write('.env', 'V=val');
		const r = await s.run([
			'HARDHAT_FORK=@@MODE',
			'X=@@V',
			'Y=@@X!',
			'probe',
			'@@Y',
			'@@',
			'sepolia',
		]);
		const p = probeOf(r);
		expect(p.env.HARDHAT_FORK).toBe('sepolia');
		expect(p.argv).toEqual(['val!']);
	});

	it('ASSIGN-004 assignments are not visible to ${X} in files', async () => {
		const s = sandbox();
		s.write('.env', 'REF=${A:-none}');
		expect((await envOf(s, ['A=1'])).REF).toBe('none');
	});

	it('ASSIGN-005 every command of a sequence gets them', async () => {
		const s = sandbox();
		const r = await s.run(['A=1', 'probe', '~~', 'probe', '~~']);
		expect(probesOf(r).map((p) => p.env.A)).toEqual(['1', '1']);
	});

	it('ASSIGN-006 -P: values are not substituted', async () => {
		const s = sandbox();
		expect((await envOf(s, ['-P', 'A=@@X'])).A).toBe('@@X');
	});

	it('ASSIGN-007 reserved names cannot be assigned', async () => {
		const s = sandbox();
		for (const name of [
			'MODE',
			'LDENV_OVERRIDE_FOLDER',
			'LDENV_BASE_FOLDER',
			'LDENV_EXTRA_FILES',
			'LDENV_CONTEXT',
			'LDENV_X',
		]) {
			const r = await s.run([`${name}=x`, 'probe']);
			expect(r.code).toBe(2);
			expect(r.stderr).toBe(`ldenv: ${name} cannot be set by an assignment\n`);
		}
		const r = await s.run(['-n', 'NET', 'NET=x', 'probe']);
		expect(r.stderr).toBe('ldenv: NET cannot be set by an assignment\n');
	});

	it('ASSIGN-008 -- ends the assignments', async () => {
		const s = sandbox();
		s.script('bin/X=y', 'echo ran "$@"');
		const r = await s.run(['A=1', '--', 'X=y', 'arg'], {
			env: {PATH: `${s.path('bin')}:${process.env.PATH}`},
		});
		expect(r.stdout).toBe('ran arg\n');
	});
});
