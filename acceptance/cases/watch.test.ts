// Spec section 9: watch mode.
import fs from 'node:fs';
import {describe, expect, it} from 'vitest';
import {isAlive, sandbox, sleep, waitUntil, type Sandbox} from '../harness/ldenv.js';

/** a long-running command: prints `<label>=<value of $var>` then waits; records its pid */
function server(s: Sandbox, variable = 'KEY', opts: {ignoreTerm?: boolean} = {}): string {
	return s.script(
		`serve-${variable}.sh`,
		[
			opts.ignoreTerm ? "trap '' TERM" : '',
			`echo $$ >> "${s.path('pids')}"`,
			`echo "${variable}=$${variable}"`,
			'while true; do sleep 0.05; done',
		].join('\n'),
	);
}

function pids(s: Sandbox): number[] {
	try {
		return fs.readFileSync(s.path('pids'), 'utf8').trim().split('\n').filter(Boolean).map(Number);
	} catch {
		return [];
	}
}

describe('watch mode: run (spec 9.1)', () => {
	it('WATCH-001 -w runs the command and prints the Running line with the raw args', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=value');
		const w = s.start(['-w', 'echo', '@@KEY', '@@', 'm']);
		await w.waitFor('value\n');
		expect(w.stdout).toBe('[ldenv] Running: echo @@KEY\nvalue\n');
	});

	it('WATCH-002 --watch is the same', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=value');
		const w = s.start(['--watch', 'printenv', 'KEY']);
		await w.waitFor('value\n');
		expect(w.stdout).toBe('[ldenv] Running: printenv KEY\nvalue\n');
	});

	it('WATCH-004/011 --verbose: loaded files, then Watching, before the command runs', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=value');
		s.write('.env.local', 'L=1');
		const w = s.start(['-w', '--verbose', 'echo', 'COMMAND_OUTPUT']);
		await w.waitFor('COMMAND_OUTPUT\n');
		expect(w.stdout).toBe(
			'using defaultMode: undefined, mode: undefined and use mode env name: undefined\n' +
				`[ldenv] Loaded files: ${s.path('.env')}, ${s.path('.env.local')}\n` +
				'[ldenv] Watching for changes...\n' +
				'[ldenv] Running: echo COMMAND_OUTPUT\n' +
				'executing (parsed): echo COMMAND_OUTPUT\n' +
				'COMMAND_OUTPUT\n',
		);
	});

	it('WATCH-007/008/010 modes, substitution and defaults', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=base\nA=one');
		s.write('.env.production', 'KEY=prod');
		const w = s.start(['-w', '-m', 'production', 'echo', '@@KEY', '@@A', '@@MISSING@:default@:']);
		await w.waitFor('prod one default\n');
	});

	it('WATCH-009 sequences', async () => {
		const s = sandbox();
		s.write('.env', 'X=first');
		const w = s.start(['-w', 'echo', '@@X', '~~', 'echo', 'second', '~~']);
		await w.waitFor('second\n');
		expect(w.stdout).toBe('[ldenv] Running: echo @@X ~~ echo second ~~\nfirst\nsecond\n');
	});

	it('WATCH-014 a command that ends is not restarted; ldenv keeps watching', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=v');
		const w = s.start(['-w', 'echo', 'once']);
		await w.waitFor('once\n');
		await sleep(800);
		expect(w.hasExited).toBe(false);
		expect(w.count('[ldenv] Running:')).toBe(1);
	});

	it('WATCH-015 a command that cannot start: ldenv keeps watching', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=v');
		const w = s.start(['-w', 'nonexistent-command-xyz']);
		await w.waitFor('[ldenv] Running:');
		await sleep(800);
		expect(w.hasExited).toBe(false);
	});

	it('WATCH-016 [Q11] a missing @@ variable at start ends ldenv (exit 1)', async () => {
		const s = sandbox();
		s.write('.env', '');
		const w = s.start(['-w', 'echo', '@@MISSING']);
		await w.wait();
		expect(w.code).toBe(1);
		expect(w.stderr).toContain('@@MISSING was specified');
	});
});

describe('watch mode: stop (spec 9.4)', () => {
	for (const signal of ['SIGTERM', 'SIGINT'] as const) {
		it(`WATCH-005 ${signal}: Shutting down, the command is stopped, exit 0`, async () => {
			const s = sandbox();
			s.write('.env', 'KEY=v');
			const w = s.start(['-w', server(s)]);
			await w.waitFor('KEY=v\n');
			const [pid] = pids(s);
			w.kill(signal);
			await w.wait();
			expect(w.code).toBe(0);
			expect(w.stdout).toContain('\n[ldenv] Shutting down...\n');
			await waitUntil(() => !isAlive(pid), 3000, 'the command to stop');
		});
	}

	it('WATCH-017 Ctrl+C (SIGINT to the group): the command stops, exit 0', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=v');
		const w = s.start(['-w', server(s)]);
		await w.waitFor('KEY=v\n');
		const [pid] = pids(s);
		w.killGroup('SIGINT');
		await w.wait();
		expect(w.code).toBe(0);
		await waitUntil(() => !isAlive(pid), 3000, 'the command to stop');
	});

	it('WATCH-018 [Q14] SIGHUP: ldenv dies of it, the command is orphaned', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=v');
		const w = s.start(['-w', server(s)]);
		await w.waitFor('KEY=v\n');
		const [pid] = pids(s);
		s.track(pid);
		w.kill('SIGHUP');
		await w.wait();
		expect(w.signal).toBe('SIGHUP');
		await sleep(300);
		expect(isAlive(pid)).toBe(true);
	});
});

describe('watch mode: reload (spec 9.2, 9.3)', () => {
	it('WATCH-012/013 a change to .env stops the command and runs it again with the new values', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=original');
		const w = s.start(['-w', server(s)]);
		await w.waitFor('KEY=original\n');
		const [first] = pids(s);
		s.write('.env', 'KEY=updated');
		await w.waitFor('KEY=updated\n');
		expect(w.stdout).toContain(
			'[ldenv] .env changed, reloading...\n[ldenv] Stopping current process...\n[ldenv] Running: ',
		);
		expect(isAlive(first)).toBe(false);
		expect(w.count('[ldenv] Running:')).toBe(2);
	});

	it('WATCH-020 .env.local created after start triggers a reload', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=base');
		const w = s.start(['-w', 'printenv', 'KEY']);
		await w.waitFor('base\n');
		s.write('.env.local', 'KEY=local');
		await w.waitFor('local\n');
		expect(w.stdout).toContain('[ldenv] .env.local changed, reloading...\n');
	});

	it('WATCH-021 the mode files trigger, another mode does not', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=base');
		s.write('.env.prod', 'KEY=prod');
		const w = s.start(['-w', '-m', 'prod', 'printenv', 'KEY']);
		await w.waitFor('prod\n');
		s.write('.env.staging', 'KEY=staging');
		await sleep(800);
		expect(w.count('[ldenv] Running:')).toBe(1);
		s.write('.env.prod.local', 'KEY=prodlocal');
		await w.waitFor('prodlocal\n');
		s.write('.env.prod', 'OTHER=1');
		await w.waitFor('[ldenv] .env.prod changed, reloading...');
		await w.waitFor('[ldenv] Running:', {times: 3});
	});

	it('WATCH-022 [Q12] a .env in a subfolder triggers a reload too', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=v');
		s.mkdir('sub/deeper');
		const w = s.start(['-w', 'echo', 'run']);
		await w.waitFor('run\n');
		s.write('sub/deeper/.env', 'X=1');
		await w.waitFor('[ldenv] Running:', {times: 2});
		expect(w.stdout).toContain('[ldenv] .env changed, reloading...\n');
	});

	it('WATCH-023 other files do not trigger', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=v');
		const w = s.start(['-w', 'echo', 'run']);
		await w.waitFor('run\n');
		s.write('.envrc', 'x');
		s.write('notes.env', 'x');
		s.write('.env.local.bak', 'x');
		await sleep(800);
		expect(w.count('[ldenv] Running:')).toBe(1);
	});

	it('WATCH-024 changes in a burst give one reload (debounce)', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=0');
		const w = s.start(['-w', 'printenv', 'KEY']);
		await w.waitFor('0\n');
		for (let i = 1; i <= 4; i++) {
			s.write('.env', `KEY=${i}`);
			await sleep(40);
		}
		await w.waitFor('4\n');
		await sleep(600);
		expect(w.count('[ldenv] Running:')).toBe(2);
	});

	it('WATCH-025 a reload starts from the base env: process values stay, removed keys go', async () => {
		const s = sandbox();
		s.write('.env', 'A=1\nB=file');
		const w = s.start(['-w', 'sh', '-c', 'echo "A=${A-unset} B=$B C=$C"'], {
			env: {B: 'proc', C: 'c'},
		});
		await w.waitFor('A=1 B=proc C=c\n');
		s.write('.env', 'B=file2');
		await w.waitFor('A=unset B=proc C=c\n');
	});

	it('WATCH-026 a command that ignores SIGTERM is killed (SIGKILL) after 5 s', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=1');
		const w = s.start(['-w', server(s, 'KEY', {ignoreTerm: true})]);
		await w.waitFor('KEY=1\n');
		const [first] = pids(s);
		s.write('.env', 'KEY=2');
		await w.waitFor('[ldenv] Stopping current process...');
		const stopping = Date.now();
		await sleep(3000);
		expect(isAlive(first)).toBe(true);
		expect(w.count('[ldenv] Running:')).toBe(1);
		await w.waitFor('KEY=2\n', {timeoutMs: 6000});
		expect(Date.now() - stopping).toBeGreaterThanOrEqual(4500);
		expect(isAlive(first)).toBe(false);
	});

	it('WATCH-027 [Q10] a reload during a sequence: the old sequence goes on with its next command', async () => {
		const s = sandbox();
		s.write('.env', 'A=1');
		const w = s.start([
			'-w',
			'sh',
			'-c',
			'echo start-$A; sleep 2; echo end-$A',
			'~~',
			'sh',
			'-c',
			'echo second-$A',
			'~~',
		]);
		await w.waitFor('start-1\n');
		s.write('.env', 'A=2');
		await w.waitFor('second-2\n', {timeoutMs: 8000});
		// the first sequence was stopped in its first command, yet its second command ran
		await w.waitFor('second-1\n');
		expect(w.count('second-2\n')).toBe(1);
		expect(w.stdout).not.toContain('end-1');
	});

	it('WATCH-028 [Q11] a missing @@ variable after a reload ends ldenv (exit 1)', async () => {
		const s = sandbox();
		s.write('.env', 'A=1');
		const w = s.start(['-w', 'echo', '@@A']);
		await w.waitFor('1\n');
		s.write('.env', 'B=1');
		await w.wait();
		expect(w.code).toBe(1);
		expect(w.stderr).toContain('@@A was specified');
	});

	it('WATCH-029 a reload of a finished command just runs it again (no Stopping line)', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=1');
		const w = s.start(['-w', 'printenv', 'KEY']);
		await w.waitFor('1\n');
		s.write('.env', 'KEY=2');
		await w.waitFor('2\n');
		expect(w.stdout).toBe(
			'[ldenv] Running: printenv KEY\n1\n[ldenv] .env changed, reloading...\n[ldenv] Running: printenv KEY\n2\n',
		);
	});

	it('WATCH-030 parent folders that hold a loaded file are watched', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=parent');
		s.mkdir('child');
		const w = s.start(['-w', 'printenv', 'KEY'], {cwd: 'child', env: {ENV_ROOT_FOLDER: '..'}});
		await w.waitFor('parent\n');
		s.write('.env', 'KEY=parent2');
		await w.waitFor('parent2\n');
	});

	it('WATCH-031 a removed .env triggers a reload', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=1');
		const w = s.start(['-w', 'sh', '-c', 'echo "KEY=${KEY-unset}"']);
		await w.waitFor('KEY=1\n');
		s.rm('.env');
		await w.waitFor('KEY=unset\n');
	});
});
