// Spec sections 7 (output) and 8 (exit codes, signals, exec of the simple case).
import fs from 'node:fs';
import {describe, expect, it} from 'vitest';
import {IMPL, isAlive, probeOf, sandbox, waitUntil, type Sandbox} from '../harness/ldenv.js';

describe('exit codes (spec 8)', () => {
	it('EXIT-001 success: 0', async () => {
		const s = sandbox();
		expect((await s.run(['true'])).code).toBe(0);
	});

	it('EXIT-002 the command exit code is propagated', async () => {
		const s = sandbox();
		expect((await s.run(['false'])).code).toBe(1);
		expect((await s.run(['sh', '-c', 'exit 42'])).code).toBe(42);
		expect((await s.run(['probe'], {env: {PROBE_EXIT: '255'}})).code).toBe(255);
	});

	it('EXIT-003 [Q3] a command not found: exit 1, nothing printed', async () => {
		const s = sandbox();
		const r = await s.run(['nonexistent-command-xyz']);
		expect(r.code).toBe(1);
		expect(r.stdout).toBe('');
		expect(r.stderr).toBe('');
	});

	it('EXIT-006 [Q3] a file that is not executable: exit 1', async () => {
		const s = sandbox();
		s.write('notexec.sh', 'echo hi');
		const r = await s.run(['./notexec.sh']);
		expect(r.code).toBe(1);
		expect(r.stdout).toBe('');
	});

	it('EXIT-007 a command given by path runs', async () => {
		const s = sandbox();
		s.script('bin/hello', 'echo hello "$@"');
		const r = await s.run(['./bin/hello', 'a']);
		expect(r.stdout).toBe('hello a\n');
	});

	it('EXIT-004 a missing @@ variable: exit 1, the command does not run', async () => {
		const s = sandbox();
		const r = await s.run(['probe', '@@MISSING']);
		expect(r.code).toBe(1);
		expect(r.stdout).toBe('');
	});

	it('EXIT-008 a command killed by a signal', async () => {
		const s = sandbox();
		const r = await s.run(['sh', '-c', 'kill -TERM $$']);
		if (IMPL === 'ts') {
			// [Q1] the TypeScript CLI turns it into exit 1
			expect(r.code).toBe(1);
		} else {
			// exec: the command's own status
			expect(r.signal).toBe('SIGTERM');
		}
	});

	it("IO-001 stdin, stdout and stderr are the command's", async () => {
		const s = sandbox();
		const r = await s.run(['sh', '-c', 'cat; echo err >&2'], {stdin: 'from stdin\n'});
		expect(r.stdout).toBe('from stdin\n');
		expect(r.stderr).toBe('err\n');
	});
});

describe('--verbose output (spec 7)', () => {
	it('CLI-006 the mode line and the command line on stdout', async () => {
		const s = sandbox();
		s.write('.env', 'A=1');
		const r = await s.run(['--verbose', '-d', 'dd', '-n', 'STAGE', 'echo', '@@A', 'x']);
		expect(r.stdout).toBe(
			'using defaultMode: dd, mode: undefined and use mode env name: STAGE\n' +
				'executing (parsed): echo 1 x\n1 x\n',
		);
	});

	it('OUT-001 with -P: executing: and the raw args', async () => {
		const s = sandbox();
		const r = await s.run(['--verbose', '-P', '-m', 'm', 'echo', '@@A']);
		expect(r.stdout).toBe(
			'using defaultMode: undefined, mode: m and use mode env name: undefined\n' +
				'executing: echo @@A\n@@A\n',
		);
	});

	it('OUT-002 [Q3] a command not found: the error on stderr with --verbose', async () => {
		const s = sandbox();
		const r = await s.run(['--verbose', 'nonexistent-command-xyz']);
		expect(r.code).toBe(1);
		expect(r.stderr).toBe('spawnSync nonexistent-command-xyz ENOENT\n');
	});

	it('OUT-003 without --verbose, ldenv prints nothing of its own', async () => {
		const s = sandbox();
		s.write('.env', 'A=1');
		const r = await s.run(['-m', 'm', 'echo', '@@A']);
		expect(r.stdout).toBe('1\n');
		expect(r.stderr).toBe('');
	});
});

describe('the process (spec 8)', () => {
	it('EXEC-001 simple case: the command is (native) or is a child of (ts) the ldenv process', async () => {
		const s = sandbox();
		const r = await s.run(['probe']);
		const p = probeOf(r);
		if (IMPL === 'ts') {
			expect(p.ppid).toBe(r.pid);
		} else {
			expect(p.pid).toBe(r.pid);
		}
	});

	it('EXEC-002 ~~ keeps a parent: each command is a child of ldenv', async () => {
		const s = sandbox();
		const r = await s.run(['probe', '~~', 'probe', '~~']);
		const lines = r.stdout
			.trim()
			.split('\n')
			.map((l) => JSON.parse(l));
		for (const p of lines) expect(p.ppid).toBe(r.pid);
	});
});

// A command that records its pid, then waits; on the given signal it writes a
// marker and exits 3.
function trapScript(s: Sandbox, signal: string): string {
	return s.script(
		'trap.sh',
		`trap 'echo got > "${s.path('got-' + signal)}"; exit 3' ${signal}\necho $$ > "${s.path('pid')}"\nwhile true; do sleep 0.05; done`,
	);
}

async function childPid(s: Sandbox): Promise<number> {
	await waitUntil(
		() => fs.existsSync(s.path('pid')) && fs.readFileSync(s.path('pid'), 'utf8').endsWith('\n'),
		5000,
		'the child pid',
	);
	const pid = Number(fs.readFileSync(s.path('pid'), 'utf8').trim());
	s.track(pid);
	return pid;
}

describe('signals (spec 8.e, 8.f)', () => {
	for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
		const name = signal.slice(3);
		it(`SIG-001 ${signal} sent to ldenv alone`, async () => {
			const s = sandbox();
			const script = trapScript(s, name);
			const running = s.start([script]);
			const pid = await childPid(s);
			running.kill(signal);
			await running.wait();
			if (IMPL === 'ts') {
				// [Q2] ldenv dies of it, the command is orphaned and keeps running
				expect(running.signal).toBe(signal);
				expect(isAlive(pid)).toBe(true);
				expect(fs.existsSync(s.path('got-' + name))).toBe(false);
			} else {
				// exec: ldenv is the command
				expect(running.code).toBe(3);
				expect(fs.existsSync(s.path('got-' + name))).toBe(true);
			}
		});

		it(`SIG-002 ${signal} sent to the process group (Ctrl+C) reaches the command`, async () => {
			const s = sandbox();
			const script = trapScript(s, name);
			const running = s.start([script]);
			await childPid(s);
			running.killGroup(signal);
			await running.wait();
			await waitUntil(() => fs.existsSync(s.path('got-' + name)), 3000, 'the marker');
			if (IMPL === 'ts') {
				expect(running.signal).toBe(signal);
			} else {
				expect(running.code).toBe(3);
			}
		});
	}
});
