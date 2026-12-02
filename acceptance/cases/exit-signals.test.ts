// Spec section 7: exit codes, exec, sequences, signals, output.
import fs from 'node:fs';
import {describe, expect, it} from 'vitest';
import {isAlive, probeOf, probesOf, sandbox, waitUntil, type Sandbox} from '../harness/ldenv.js';

describe('exit codes (spec 7.1)', () => {
	it('EXIT-001/002 the command exit code is ldenv exit code', async () => {
		const s = sandbox();
		expect((await s.run(['true'])).code).toBe(0);
		expect((await s.run(['false'])).code).toBe(1);
		expect((await s.run(['sh', '-c', 'exit 42'])).code).toBe(42);
		expect((await s.run(['probe'], {env: {PROBE_EXIT: '255'}})).code).toBe(255);
	});

	it('EXIT-003 a command not found: 127 and a message', async () => {
		const s = sandbox();
		const r = await s.run(['nonexistent-command-xyz']);
		expect(r.code).toBe(127);
		expect(r.stderr).toBe('ldenv: nonexistent-command-xyz: command not found\n');
		expect(r.stdout).toBe('');
	});

	it('EXIT-006 a file that is not executable: 126 and a message', async () => {
		const s = sandbox();
		s.write('notexec.sh', 'echo hi');
		const r = await s.run(['./notexec.sh']);
		expect(r.code).toBe(126);
		expect(r.stderr).toMatch(/^ldenv: \.\/notexec\.sh: .*\n$/);
	});

	it('EXIT-007 a command given by path runs', async () => {
		const s = sandbox();
		s.script('bin/hello', 'echo hello "$@"');
		expect((await s.run(['./bin/hello', 'a'])).stdout).toBe('hello a\n');
	});

	it('EXIT-004 an ldenv error: 2, the command does not run', async () => {
		const s = sandbox();
		const r = await s.run(['probe', '@@MISSING']);
		expect(r.code).toBe(2);
		expect(r.stdout).toBe('');
	});

	it('EXIT-008 a command killed by a signal: ldenv dies of it too', async () => {
		const s = sandbox();
		expect((await s.run(['sh', '-c', 'kill -TERM $$'])).signal).toBe('SIGTERM');
		const r = await s.run(['true', '~~', 'sh', '-c', 'kill -TERM $$', '~~', 'probe']);
		expect(r.signal).toBe('SIGTERM');
		expect(r.stdout).toBe('');
	});

	it('IO-001 stdin, stdout and stderr are the command own', async () => {
		const s = sandbox();
		const r = await s.run(['sh', '-c', 'cat; echo err >&2'], {stdin: 'from stdin\n'});
		expect(r.stdout).toBe('from stdin\n');
		expect(r.stderr).toBe('err\n');
	});
});

describe('--verbose (spec 7.4)', () => {
	it('CLI-006 diagnostics on stderr, nothing on stdout', async () => {
		const s = sandbox();
		s.write('.env', 'A=1');
		const r = await s.run(['--verbose', '-d', 'dd', '-n', 'STAGE', 'echo', '@@A', 'x']);
		expect(r.stdout).toBe('1 x\n');
		expect(r.stderr).toBe(
			`ldenv: mode dd (from -d)\nldenv: loaded ${s.path('.env')}\nldenv: running echo 1 x\n`,
		);
	});

	it('OUT-003 without --verbose ldenv prints nothing of its own', async () => {
		const s = sandbox();
		s.write('.env', 'A=1');
		const r = await s.run(['-m', 'm', 'echo', '@@A']);
		expect(r.stdout).toBe('1\n');
		expect(r.stderr).toBe('');
	});
});

describe('the process (spec 7.2, 7.3)', () => {
	it('EXEC-001 one command: ldenv IS the command (same pid)', async () => {
		const s = sandbox();
		const r = await s.run(['probe']);
		expect(probeOf(r).pid).toBe(r.pid);
	});

	it('EXEC-002 a sequence keeps a parent: each command is a child of ldenv', async () => {
		const s = sandbox();
		const r = await s.run(['probe', '~~', 'probe']);
		for (const p of probesOf(r)) expect(p.ppid).toBe(r.pid);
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

describe('signals (spec 7.2, 7.3)', () => {
	for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
		const name = signal.slice(3);
		it(`SIG-001 ${signal} sent to ldenv alone reaches the command (exec)`, async () => {
			const s = sandbox();
			const running = s.start([trapScript(s, name)]);
			await childPid(s);
			running.kill(signal);
			await running.wait();
			expect(running.code).toBe(3);
			expect(fs.existsSync(s.path('got-' + name))).toBe(true);
		});

		it(`SIG-002 ${signal} sent to the process group (Ctrl+C) reaches the command`, async () => {
			const s = sandbox();
			const running = s.start([trapScript(s, name)]);
			await childPid(s);
			running.killGroup(signal);
			await running.wait();
			expect(running.code).toBe(3);
		});

		it(`SIG-003 ${signal} sent to ldenv alone during a sequence is forwarded, the sequence stops`, async () => {
			const s = sandbox();
			const running = s.start(['true', '~~', trapScript(s, name), '~~', 'probe']);
			const pid = await childPid(s);
			running.kill(signal);
			await running.wait();
			expect(running.code).toBe(3);
			expect(fs.existsSync(s.path('got-' + name))).toBe(true);
			expect(isAlive(pid)).toBe(false);
			expect(running.stdout).toBe('');
		});
	}
});
