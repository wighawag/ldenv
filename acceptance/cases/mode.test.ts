// Spec sections 1.3 (the `@@ <mode>` token) and 2 (mode).
import {execFileSync} from 'node:child_process';
import {describe, expect, it} from 'vitest';
import {envOf, probeOf, sandbox, type Sandbox} from '../harness/ldenv.js';

const MODE_ERROR =
	'error: expect to be provided a mode as last argument, or have an explicitly defined defaultMode\n';

function modes(s: Sandbox) {
	s.write('.env', 'KEY=base');
	s.write('.env.production', 'KEY=prod');
	s.write('.env.staging', 'KEY=staging');
}

describe('the @@ <mode> token (spec 1.3)', () => {
	it('CLI-020 @@ <mode> sets the mode and is removed', async () => {
		const s = sandbox();
		modes(s);
		const r = await s.run(['probe', 'x', '@@', 'production', 'y']);
		expect(probeOf(r).argv).toEqual(['x', 'y']);
		expect(probeOf(r).env.KEY).toBe('prod');
		expect(probeOf(r).env.MODE).toBe('production');
	});

	it('CLI-021 @@ local is removed from the args', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=value');
		const r = await s.run(['probe', 'hello', '@@', 'local']);
		expect(probeOf(r).argv).toEqual(['hello']);
	});

	it('MODE-001 @@ <mode> overrides -m', async () => {
		const s = sandbox();
		modes(s);
		expect((await envOf(s, ['-m', 'staging'], {})).KEY).toBe('staging');
		const r = await s.run(['-m', 'staging', 'probe', '@@', 'production']);
		expect(probeOf(r).env.KEY).toBe('prod');
	});

	it('MODE-002 with several @@ tokens the last one wins', async () => {
		const s = sandbox();
		modes(s);
		const r = await s.run(['probe', '@@', 'staging', 'a', '@@', 'production']);
		expect(probeOf(r).argv).toEqual(['a']);
		expect(probeOf(r).env.KEY).toBe('prod');
	});

	it('CLI-022 @@ -- falls back to the default mode', async () => {
		const s = sandbox();
		modes(s);
		const r = await s.run(['-d', 'staging', 'probe', '@@', '--']);
		expect(probeOf(r).argv).toEqual([]);
		expect(probeOf(r).env.KEY).toBe('staging');
	});

	it('MODE-003 a trailing @@ falls back to the default mode', async () => {
		const s = sandbox();
		modes(s);
		const r = await s.run(['-d', 'staging', 'probe', 'a', '@@']);
		expect(probeOf(r).argv).toEqual(['a']);
		expect(probeOf(r).env.KEY).toBe('staging');
	});

	it('MODE-004 a trailing @@ keeps the -m mode', async () => {
		const s = sandbox();
		modes(s);
		const r = await s.run(['-m', 'production', 'probe', '@@']);
		expect(probeOf(r).env.KEY).toBe('prod');
	});

	it('CLI-023 a trailing @@ without mode nor default is an error', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=value');
		const r = await s.run(['probe', 'test', '@@']);
		expect(r.code).toBe(1);
		expect(r.stderr).toBe(MODE_ERROR);
		expect(r.stdout).toBe('');
	});

	it('MODE-005 [Q6] a trailing @@ ignores the mode of the MODE variable', async () => {
		const s = sandbox();
		modes(s);
		const r = await s.run(['probe', '@@'], {env: {MODE: 'production'}});
		expect(r.code).toBe(1);
		expect(r.stderr).toBe(MODE_ERROR);
	});

	it('MODE-006 @@ followed by an empty arg counts as no mode', async () => {
		const s = sandbox();
		modes(s);
		const r1 = await s.run(['probe', '@@', '']);
		expect(r1.code).toBe(1);
		expect(r1.stderr).toBe(MODE_ERROR);
		const r2 = await s.run(['-d', 'staging', 'probe', '@@', '']);
		expect(probeOf(r2).env.KEY).toBe('staging');
		expect(probeOf(r2).argv).toEqual([]);
	});

	it('MODE-007 [Q6] the @@ token is consumed even with -P', async () => {
		const s = sandbox();
		modes(s);
		const r = await s.run(['-P', 'probe', '@@X', '@@', 'production']);
		expect(probeOf(r).argv).toEqual(['@@X']);
		expect(probeOf(r).env.KEY).toBe('prod');
	});

	it('MODE-008 [Q6] the @@ token is consumed in a later ~~ command too', async () => {
		const s = sandbox();
		modes(s);
		const r = await s.run(['probe', '1', '~~', 'probe', '2', '@@', 'production', '~~']);
		expect(r.code).toBe(0);
		const lines = r.stdout
			.trim()
			.split('\n')
			.map((l) => JSON.parse(l));
		expect(lines.map((l) => l.argv)).toEqual([['1'], ['2']]);
		expect(lines[0].env.KEY).toBe('prod');
	});
});

describe('mode resolution (spec 2.2)', () => {
	it('LE-015 the mode comes from MODE in the process env', async () => {
		const s = sandbox();
		modes(s);
		expect((await envOf(s, [], {env: {MODE: 'production'}})).KEY).toBe('prod');
	});

	it('MODE-010 -m beats the MODE variable', async () => {
		const s = sandbox();
		modes(s);
		const env = await envOf(s, ['-m', 'staging'], {env: {MODE: 'production'}});
		expect(env.KEY).toBe('staging');
		expect(env.MODE).toBe('staging');
	});

	it('MODE-011 the MODE variable beats -d', async () => {
		const s = sandbox();
		modes(s);
		expect((await envOf(s, ['-d', 'staging'], {env: {MODE: 'production'}})).KEY).toBe('prod');
	});

	it('MODE-012 an empty MODE variable falls back to -d, and is then set to it', async () => {
		const s = sandbox();
		modes(s);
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

	it('LE-012 mode local loads .env and .env.local only, and sets MODE=local', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=base');
		s.write('.env.local', 'KEY=local\nN=1');
		s.write('.env.local.local', 'KEY=locallocal');
		const env = await envOf(s, ['-m', 'local']);
		expect(env.KEY).toBe('local');
		expect(env.MODE).toBe('local');
	});

	it('MODE-013 [Q25] MODE in .env does not select a mode but is passed on', async () => {
		const s = sandbox();
		s.write('.env', 'MODE=production\nKEY=base');
		s.write('.env.production', 'KEY=prod');
		const env = await envOf(s, []);
		expect(env.KEY).toBe('base');
		expect(env.MODE).toBe('production');
	});

	it('MODE-014 the resolved mode overrides a MODE value from the files', async () => {
		const s = sandbox();
		s.write('.env', 'MODE=fromfile');
		expect((await envOf(s, ['-m', 'staging'])).MODE).toBe('staging');
	});

	it('MODE-015 [Q26] ${MODE} in a file does not see -m, but sees a process MODE', async () => {
		const s = sandbox();
		s.write('.env', 'WHICH=${MODE:-none}');
		s.write('.env.production', 'X=1');
		expect((await envOf(s, ['-m', 'production'])).WHICH).toBe('none');
		expect((await envOf(s, [], {env: {MODE: 'production'}})).WHICH).toBe('production');
	});
});

describe('mode variable name (spec 2.1)', () => {
	it('LE-040 MODE_ENV in the process env names the mode variable', async () => {
		const s = sandbox();
		modes(s);
		const env = await envOf(s, [], {env: {MODE_ENV: 'DEPLOY_CTX', DEPLOY_CTX: 'production'}});
		expect(env.KEY).toBe('prod');
	});

	it('LE-041 MODE_ENV from .env', async () => {
		const s = sandbox();
		s.write('.env', 'MODE_ENV=MY_DEPLOY_MODE');
		s.write('.env.staging', 'KEY=staging');
		expect((await envOf(s, [], {env: {MY_DEPLOY_MODE: 'staging'}})).KEY).toBe('staging');
	});

	it('MODE-020 MODE_ENV from .env.local beats .env', async () => {
		const s = sandbox();
		s.write('.env', 'MODE_ENV=A_MODE');
		s.write('.env.local', 'MODE_ENV=B_MODE');
		s.write('.env.x', 'KEY=x');
		s.write('.env.y', 'KEY=y');
		const env = await envOf(s, [], {env: {A_MODE: 'x', B_MODE: 'y'}});
		expect(env.KEY).toBe('y');
	});

	it('MODE-021 the process MODE_ENV beats the files', async () => {
		const s = sandbox();
		s.write('.env', 'MODE_ENV=A_MODE');
		s.write('.env.x', 'KEY=x');
		s.write('.env.y', 'KEY=y');
		const env = await envOf(s, [], {env: {MODE_ENV: 'B_MODE', A_MODE: 'x', B_MODE: 'y'}});
		expect(env.KEY).toBe('y');
	});

	it('MODE-022 -n beats MODE_ENV', async () => {
		const s = sandbox();
		s.write('.env', 'MODE_ENV=A_MODE');
		s.write('.env.x', 'KEY=x');
		s.write('.env.y', 'KEY=y');
		const env = await envOf(s, ['-n', 'C_MODE'], {
			env: {MODE_ENV: 'B_MODE', B_MODE: 'x', C_MODE: 'y'},
		});
		expect(env.KEY).toBe('y');
	});

	it('MODE-023 the mode is written to the named variable only', async () => {
		const s = sandbox();
		const env = await envOf(s, ['-n', 'STAGE', '-m', 'p']);
		expect(env.STAGE).toBe('p');
		expect('MODE' in env).toBe(false);
	});

	it('MODE-024 an empty process MODE_ENV falls back to the files', async () => {
		const s = sandbox();
		s.write('.env', 'MODE_ENV=A_MODE');
		s.write('.env.x', 'KEY=x');
		expect((await envOf(s, [], {env: {MODE_ENV: '', A_MODE: 'x'}})).KEY).toBe('x');
	});

	it('MODE-025 MODE_ENV is looked up in parent folders up to the root folder, the nearest wins', async () => {
		const s = sandbox();
		s.write('w/.env', 'MODE_ENV=FAR_MODE');
		s.write('w/a/.env', 'MODE_ENV=NEAR_MODE');
		s.mkdir('w/a/b');
		s.write('w/a/b/.env.x', 'KEY=x');
		s.write('w/a/b/.env.y', 'KEY=y');
		const env = await envOf(s, [], {
			cwd: 'w/a/b',
			env: {ENV_ROOT_FOLDER: s.path('w'), FAR_MODE: 'x', NEAR_MODE: 'y'},
		});
		expect(env.KEY).toBe('y');
	});
});

describe('--git (spec 2.3)', () => {
	it('GIT-003 uses VERCEL_GIT_COMMIT_REF', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=base');
		s.write('.env.feature', 'KEY=feature');
		const env = await envOf(s, ['--git'], {env: {VERCEL_GIT_COMMIT_REF: 'feature'}});
		expect(env.KEY).toBe('feature');
		expect(env.MODE).toBe('feature');
	});

	it('GIT-004 uses BRANCH (Netlify)', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=base');
		s.write('.env.deploy', 'KEY=deploy');
		expect((await envOf(s, ['--git'], {env: {BRANCH: 'deploy'}})).KEY).toBe('deploy');
	});

	it('GIT-005 VERCEL_GIT_COMMIT_REF beats BRANCH', async () => {
		const s = sandbox();
		const env = await envOf(s, ['--git'], {env: {VERCEL_GIT_COMMIT_REF: 'v', BRANCH: 'b'}});
		expect(env.MODE).toBe('v');
	});

	it('GIT-006 the branch replaces -d, -m and MODE beat it', async () => {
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

	it('GIT-008 outside a repo: a message on stderr, the default mode is kept', async () => {
		const s = sandbox();
		const r = await s.run(['--git', '-d', 'dflt', 'probe']);
		expect(r.code).toBe(0);
		expect(r.stderr).toContain('Error getting Git branch:');
		expect(probeOf(r).env.MODE).toBe('dflt');
	});
});
