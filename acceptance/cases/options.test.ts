// Spec section 1: options, command, errors.
import {describe, expect, it} from 'vitest';
import {envOf, probeOf, sandbox} from '../harness/ldenv.js';

describe('options and command (spec 1)', () => {
	it('OPT-001 runs the command with its args, as separate argv entries', async () => {
		const s = sandbox();
		const r = await s.run(['probe', 'a b', '$HOME', '*', '"q"', "'s'"]);
		expect(r.code).toBe(0);
		expect(probeOf(r).argv).toEqual(['a b', '$HOME', '*', '"q"', "'s'"]);
	});

	it('OPT-002 an option after the command belongs to the command', async () => {
		const s = sandbox();
		const r = await s.run(['probe', '-m', 'x', '--verbose', '-w']);
		expect(r.code).toBe(0);
		expect(r.stdout.split('\n').filter(Boolean)).toHaveLength(1);
		expect(probeOf(r).argv).toEqual(['-m', 'x', '--verbose', '-w']);
	});

	it("OPT-003 runs in the current directory, stdout is the command's only", async () => {
		const s = sandbox();
		s.mkdir('pkg');
		const r = await s.run(['probe'], {cwd: 'pkg'});
		expect(probeOf(r).cwd).toBe(s.path('pkg'));
		expect(r.stderr).toBe('');
	});

	it('CLI-002 -m selects the mode', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=base');
		s.write('.env.production', 'KEY=prod');
		expect((await envOf(s, ['-m', 'production'])).KEY).toBe('prod');
	});

	it('CLI-003 -d gives the default mode', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=base');
		s.write('.env.staging', 'KEY=staging');
		expect((await envOf(s, ['-d', 'staging'])).KEY).toBe('staging');
	});

	it('CLI-004 -n names the mode variable', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=base');
		s.write('.env.production', 'KEY=prod');
		expect((await envOf(s, ['-n', 'MY_MODE'], {env: {MY_MODE: 'production'}})).KEY).toBe('prod');
	});

	it('CLI-005 -P passes the args literally', async () => {
		const s = sandbox();
		s.write('.env', 'VAR=test');
		const r = await s.run(['-P', 'probe', '@@VAR', '@=A=1', '']);
		expect(probeOf(r).argv).toEqual(['@@VAR', '@=A=1', '']);
	});

	it('CLI-008 several options together', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=base');
		s.write('.env.production', 'KEY=prod');
		const r = await s.run(['-m', 'production', '--verbose', '-P', 'probe']);
		expect(r.code).toBe(0);
		expect(probeOf(r).env.KEY).toBe('prod');
	});

	it('OPT-010 a repeated option: the last value wins', async () => {
		const s = sandbox();
		s.write('.env.a', 'KEY=a');
		s.write('.env.b', 'KEY=b');
		expect((await envOf(s, ['-m', 'a', '-m', 'b'])).KEY).toBe('b');
	});

	it('OPT-011 -m takes the next argument whatever it is', async () => {
		const s = sandbox();
		s.write('.env.-w', 'KEY=dash');
		const env = await envOf(s, ['-m', '-w']);
		expect(env.KEY).toBe('dash');
		expect(env.MODE).toBe('-w');
	});
});

describe('option errors (spec 1.1)', () => {
	const cases: [string, string[], string][] = [
		['CLI-010 -m without value', ['-m'], '-m arg specified but no mode\n'],
		['CLI-011 -d without value', ['-d'], '-d arg specified but no default mode\n'],
		['CLI-012 -n without value', ['-n'], '-n arg specified but no env var name\n'],
		['OPT-020 -m with an empty value', ['-m', '', 'probe'], '-m arg specified but no mode\n'],
		[
			'OPT-021 -d with an empty value',
			['-d', '', 'probe'],
			'-d arg specified but no default mode\n',
		],
		[
			'OPT-022 -n with an empty value',
			['-n', '', 'probe'],
			'-n arg specified but no env var name\n',
		],
		['CLI-013 unknown option', ['--unknown', 'probe'], 'arg not recognized: --unknown\n'],
		['OPT-023 [Q17] -- is not accepted', ['--', 'probe'], 'arg not recognized: --\n'],
		['OPT-024 a lone - is not accepted', ['-', 'probe'], 'arg not recognized: -\n'],
		['OPT-025 [Q16] --help is not an option', ['--help'], 'arg not recognized: --help\n'],
		['OPT-026 [Q16] --version is not an option', ['--version'], 'arg not recognized: --version\n'],
		['CLI-014 no command after options', ['-m', 'production'], 'no command specified\n'],
		['OPT-027 no argument at all', [], 'no command specified\n'],
		['OPT-028 the first error wins', ['--bad', '-m'], 'arg not recognized: --bad\n'],
		['OPT-029 errors before the command', ['-m', 'x', '-z', 'probe'], 'arg not recognized: -z\n'],
	];
	for (const [name, args, stderr] of cases) {
		it(name, async () => {
			const s = sandbox();
			s.write('.env', 'KEY=1');
			const r = await s.run(args);
			expect(r.code).toBe(1);
			expect(r.stderr).toBe(stderr);
			expect(r.stdout).toBe('');
		});
	}
});
