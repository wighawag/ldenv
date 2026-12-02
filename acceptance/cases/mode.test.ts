// Spec sections 1.4 (the slot) and 2 (mode, chains).
import {execFileSync} from 'node:child_process';
import {describe, expect, it} from 'vitest';
import {envOf, probeOf, probesOf, sandbox, type Sandbox} from '../harness/ldenv.js';

function modes(s: Sandbox) {
	s.write('.env', 'KEY=base');
	s.write('.env.production', 'KEY=prod');
	s.write('.env.staging', 'KEY=staging');
}

describe('the slot (spec 1.4)', () => {
	it('CLI-020 @@ <mode> sets the mode; the caller arguments stay in place', async () => {
		const s = sandbox();
		modes(s);
		const r = await s.run(['probe', 'x', '@@', 'production', '--tags', 'y']);
		expect(probeOf(r).argv).toEqual(['x', '--tags', 'y']);
		expect(probeOf(r).env.KEY).toBe('prod');
		expect(probeOf(r).env.MODE).toBe('production');
	});

	it('MODE-001 the slot overrides -m', async () => {
		const s = sandbox();
		modes(s);
		const r = await s.run(['-m', 'staging', 'probe', '@@', 'production']);
		expect(probeOf(r).env.KEY).toBe('prod');
	});

	it('SLOT-001 an argument starting with - is not a mode', async () => {
		const s = sandbox();
		modes(s);
		const r = await s.run(['-d', 'staging', 'probe', '@@', '--port', '3000']);
		expect(probeOf(r).argv).toEqual(['--port', '3000']);
		expect(probeOf(r).env.MODE).toBe('staging');
	});

	it('SLOT-002 -- or an empty argument after the slot: consumed, no mode', async () => {
		const s = sandbox();
		modes(s);
		for (const marker of ['--', '']) {
			const r = await s.run(['-d', 'staging', 'probe', '@@', marker, 'x']);
			expect(probeOf(r).argv).toEqual(['x']);
			expect(probeOf(r).env.KEY).toBe('staging');
		}
	});

	it('SLOT-003 ~~ after the slot: no mode, the sequence goes on (catacombs passes a sequence through the slot)', async () => {
		const s = sandbox();
		modes(s);
		const r1 = await s.run(['-d', 'staging', 'probe', 'a', '@@', '~~', 'probe', 'b', '~~']);
		expect(probesOf(r1).map((p) => [p.argv, p.env.KEY])).toEqual([
			[['a'], 'staging'],
			[['b'], 'staging'],
		]);
		const r2 = await s.run(['probe', 'deploy', '@@', 'production', '~~', 'probe', 'export', '~~']);
		expect(probesOf(r2).map((p) => [p.argv, p.env.KEY])).toEqual([
			[['deploy'], 'prod'],
			[['export'], 'prod'],
		]);
	});

	it('CLI-023 a slot with no mode and no default is an error', async () => {
		const s = sandbox();
		const r = await s.run(['probe', 'test', '@@']);
		expect(r.code).toBe(2);
		expect(r.stderr).toBe('ldenv: no mode given (after @@) and no default mode\n');
		expect(r.stdout).toBe('');
	});

	it('SLOT-004 a slot with no mode uses MODE from the environment', async () => {
		const s = sandbox();
		modes(s);
		const r = await s.run(['probe', '@@'], {env: {MODE: 'production'}});
		expect(probeOf(r).env.KEY).toBe('prod');
	});

	it('SLOT-005 the slot works with -P', async () => {
		const s = sandbox();
		modes(s);
		const r = await s.run(['-P', 'probe', '@@X', '@@', 'production']);
		expect(probeOf(r).argv).toEqual(['@@X']);
		expect(probeOf(r).env.KEY).toBe('prod');
	});

	it('SLOT-006 two slots, or a slot after ~~, are errors', async () => {
		const s = sandbox();
		const r1 = await s.run(['probe', '@@', 'a', '@@']);
		expect(r1.stderr).toBe('ldenv: more than one @@ slot\n');
		const r2 = await s.run(['probe', '~~', '@@', 'production']);
		expect(r2.code).toBe(2);
		expect(r2.stderr).toBe('ldenv: put @@ at the end of the last command, not after ~~\n');
	});
});

describe('mode resolution (spec 2.1, 2.2)', () => {
	it('LE-015 the mode comes from MODE in the environment', async () => {
		const s = sandbox();
		modes(s);
		expect((await envOf(s, [], {env: {MODE: 'production'}})).KEY).toBe('prod');
	});

	it('MODE-010 -m beats MODE; MODE beats -d; an empty MODE does not count', async () => {
		const s = sandbox();
		modes(s);
		expect((await envOf(s, ['-m', 'staging'], {env: {MODE: 'production'}})).KEY).toBe('staging');
		expect((await envOf(s, ['-d', 'staging'], {env: {MODE: 'production'}})).KEY).toBe('prod');
		const env = await envOf(s, ['-d', 'staging'], {env: {MODE: ''}});
		expect(env.KEY).toBe('staging');
		expect(env.MODE).toBe('staging');
	});

	it('LE-013 no mode: MODE stays unset and only .env, .env.local load', async () => {
		const s = sandbox();
		modes(s);
		s.write('.env.local', 'LOCAL=1');
		const env = await envOf(s, []);
		expect(env.KEY).toBe('base');
		expect(env.LOCAL).toBe('1');
		expect('MODE' in env).toBe(false);
	});

	it('LE-012 mode local loads .env and .env.local only', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=base');
		s.write('.env.local', 'KEY=local');
		s.write('.env.local.local', 'KEY=locallocal');
		const env = await envOf(s, ['-m', 'local']);
		expect(env.KEY).toBe('local');
		expect(env.MODE).toBe('local');
	});

	it('MODE-013 MODE in .env does not select a mode but is passed on', async () => {
		const s = sandbox();
		s.write('.env', 'MODE=production\nKEY=base');
		s.write('.env.production', 'KEY=prod');
		const env = await envOf(s, []);
		expect(env.KEY).toBe('base');
		expect(env.MODE).toBe('production');
	});

	it('MODE-014 the resolved mode beats a MODE value from the files', async () => {
		const s = sandbox();
		s.write('.env', 'MODE=fromfile');
		expect((await envOf(s, ['-m', 'staging'])).MODE).toBe('staging');
	});

	it('MODE-015 ${MODE} in a file sees the resolved mode', async () => {
		const s = sandbox();
		s.write('.env', 'WHICH=${MODE:-none}');
		expect((await envOf(s, ['-m', 'production'])).WHICH).toBe('production');
		expect((await envOf(s, [])).WHICH).toBe('none');
	});

	it('MODE-023 -n: the mode is written to the named variable only', async () => {
		const s = sandbox();
		s.write('.env', 'REF=${STAGE}');
		const env = await envOf(s, ['-n', 'STAGE', '-m', 'p']);
		expect(env.STAGE).toBe('p');
		expect(env.REF).toBe('p');
		expect('MODE' in env).toBe(false);
	});

	it('MODE-026 MODE_ENV has no meaning any more', async () => {
		const s = sandbox();
		s.write('.env.x', 'KEY=x');
		const env = await envOf(s, [], {env: {MODE_ENV: 'OTHER', OTHER: 'x'}});
		expect('KEY' in env).toBe(false);
	});
});

describe('--git (spec 2.1)', () => {
	it('GIT-003/004/005 VERCEL_GIT_COMMIT_REF, then BRANCH', async () => {
		const s = sandbox();
		s.write('.env.feature', 'KEY=feature');
		expect((await envOf(s, ['--git'], {env: {VERCEL_GIT_COMMIT_REF: 'feature'}})).KEY).toBe(
			'feature',
		);
		expect((await envOf(s, ['--git'], {env: {BRANCH: 'feature'}})).KEY).toBe('feature');
		expect((await envOf(s, ['--git'], {env: {VERCEL_GIT_COMMIT_REF: 'v', BRANCH: 'b'}})).MODE).toBe(
			'v',
		);
	});

	it('GIT-006 the branch replaces -d; -m and MODE beat it', async () => {
		const s = sandbox();
		const e = {BRANCH: 'b'};
		expect((await envOf(s, ['--git', '-d', 'd'], {env: e})).MODE).toBe('b');
		expect((await envOf(s, ['--git', '-m', 'm'], {env: e})).MODE).toBe('m');
		expect((await envOf(s, ['--git'], {env: {...e, MODE: 'p'}})).MODE).toBe('p');
	});

	it('GIT-007 the current git branch, last segment after /', async () => {
		const s = sandbox();
		const git = (...args: string[]) =>
			execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
				cwd: s.root,
				env: {PATH: process.env.PATH!, HOME: s.root},
				stdio: 'ignore',
			});
		git('init', '-q', '-b', 'feat/my-branch');
		git('commit', '-q', '--allow-empty', '-m', 'x');
		s.write('.env.my-branch', 'KEY=branch');
		const env = await envOf(s, ['--git']);
		expect(env.KEY).toBe('branch');
		expect(env.MODE).toBe('my-branch');
	});

	it('GIT-008 outside a repo: the default mode, silently (--verbose says why)', async () => {
		const s = sandbox();
		const r = await s.run(['--git', '-d', 'dflt', 'probe']);
		expect(r.code).toBe(0);
		expect(r.stderr).toBe('');
		expect(probeOf(r).env.MODE).toBe('dflt');
		const v = await s.run(['--verbose', '--git', '-d', 'dflt', 'probe']);
		expect(v.stderr).toContain('--git');
	});
});

describe('chains (spec 2.3)', () => {
	// `ldenv` inside the probe chain: the sandbox's .bin/ldenv is the binary under test
	it('CHAIN-001 an inner run with no explicit mode uses the outer mode, before MODE and -d', async () => {
		const s = sandbox();
		modes(s);
		s.mkdir('pkg');
		s.write('pkg/.env.production', 'INNER=prod');
		const r = await s.run([
			'-m',
			'production',
			'sh',
			'-c',
			'cd pkg && MODE=staging ldenv -d staging probe',
		]);
		const p = probeOf(r);
		expect(p.env.INNER).toBe('prod');
		expect(p.env.MODE).toBe('production');
	});

	it('CHAIN-002 a different explicit mode inside a chain that read files is an error', async () => {
		const s = sandbox();
		modes(s);
		const r = await s.run(['-m', 'production', '-P', 'sh', '-c', 'ldenv -m staging probe']);
		expect(r.code).toBe(2);
		expect(r.stderr).toBe(
			`ldenv: mode staging conflicts with the mode production of the outer ldenv (which read files from ${s.root}); run it outside, or unset LDENV_CONTEXT\n`,
		);
		const same = await s.run(['-m', 'production', '-P', 'sh', '-c', 'ldenv probe @@ production']);
		expect(probeOf(same).env.KEY).toBe('prod');
		const escape = await s.run([
			'-m',
			'production',
			'-P',
			'sh',
			'-c',
			'unset LDENV_CONTEXT; MODE= KEY= ldenv -m staging probe',
		]);
		expect(escape.code).toBe(0);
	});

	it('CHAIN-003 an outer run that read no file only gives a default (ldrun, or no .env)', async () => {
		const s = sandbox();
		s.mkdir('pkg');
		s.write('pkg/.env.staging', 'KEY=staging');
		const r1 = await s.run(
			['-d', 'localhost', '-P', 'sh', '-c', 'cd pkg && ldenv -m staging probe'],
			{ldrun: true},
		);
		expect(probeOf(r1).env.KEY).toBe('staging');
		const r2 = await s.run([
			'-d',
			'localhost',
			'-P',
			'sh',
			'-c',
			'cd pkg && ldenv -m staging probe',
		]);
		expect(probeOf(r2).env.KEY).toBe('staging');
		const r3 = await s.run(['-d', 'localhost', '-P', 'sh', '-c', 'cd pkg && ldenv probe'], {
			ldrun: true,
		});
		expect(probeOf(r3).env.MODE).toBe('localhost');
	});

	it('CHAIN-004 LDENV_CONTEXT carries the mode and the folders read', async () => {
		const s = sandbox();
		s.write('.env', 'A=1');
		const ctx = JSON.parse((await envOf(s, ['-m', 'x'])).LDENV_CONTEXT);
		expect(ctx).toEqual({mode: 'x', folders: [s.root], extra: []});
		const ctx2 = JSON.parse((await envOf(s, [], {ldrun: true})).LDENV_CONTEXT);
		expect(ctx2).toEqual({mode: null, folders: [], extra: []});
	});

	it('CHAIN-005 an unreadable LDENV_CONTEXT is ignored', async () => {
		const s = sandbox();
		modes(s);
		const env = await envOf(s, ['-m', 'staging'], {env: {LDENV_CONTEXT: 'not json'}});
		expect(env.KEY).toBe('staging');
	});
});
