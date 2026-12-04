// Spec section 6: watch mode.
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import {describe, expect, it} from 'vitest';
import {isAlive, sandbox, sleep, waitUntil, type Sandbox} from '../harness/ldenv.js';

/** a long-running command: prints `<var>=<value>` then waits; records its pid */
function server(
	s: Sandbox,
	variable = 'KEY',
	opts: {ignoreTerm?: boolean; grandchild?: boolean} = {},
): string {
	return s.script(
		`serve-${variable}.sh`,
		[
			opts.ignoreTerm ? "trap '' TERM" : '',
			`echo $$ >> "${s.path('pids')}"`,
			opts.grandchild
				? `sh -c 'echo $$ >> "${s.path('grandpids')}"; while true; do sleep 0.05; done' &`
				: '',
			`echo "${variable}=$${variable}"`,
			'while true; do sleep 0.05; done',
		].join('\n'),
	);
}

function pids(s: Sandbox, file = 'pids'): number[] {
	try {
		return fs.readFileSync(s.path(file), 'utf8').trim().split('\n').filter(Boolean).map(Number);
	} catch {
		return [];
	}
}

const ERR = {stream: 'stderr' as const};

/**
 * util-linux `script` 2.35 or later is on PATH (a pseudo-terminal; earlier versions keep a
 * second process holding the terminal, so killing `script` hangs nothing up)
 */
function hasScript(): boolean {
	const out = spawnSync('script', ['--version'], {encoding: 'utf8'}).stdout ?? '';
	const m = /util-linux (\d+)\.(\d+)/.exec(out);
	return m !== null && (Number(m[1]) > 2 || (Number(m[1]) === 2 && Number(m[2]) >= 35));
}

describe('watch mode: run (spec 6)', () => {
	it('WATCH-001 -w / --watch run the command; stdout is the command own', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=value');
		for (const flag of ['-w', '--watch']) {
			const w = s.start([flag, 'echo', '@@KEY', '@@', 'm']);
			await w.waitFor('value\n');
			await sleep(300);
			expect(w.stdout).toBe('value\n');
			expect(w.stderr).toBe('');
			w.kill('SIGTERM');
			await w.wait();
		}
	});

	it('WATCH-004 --verbose: the watched files on stderr', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=value');
		const w = s.start(['-w', '--verbose', '-m', 'm', 'echo', 'out']);
		await w.waitFor('out\n');
		for (const f of ['.env', '.env.local', '.env.m', '.env.m.local']) {
			expect(w.stderr).toContain(`ldenv: watching ${s.path(f)}\n`);
		}
	});

	it('WATCH-009 sequences', async () => {
		const s = sandbox();
		s.write('.env', 'X=first');
		const w = s.start(['-w', 'echo', '@@X', '~~', 'echo', 'second']);
		await w.waitFor('second\n');
		expect(w.stdout).toBe('first\nsecond\n');
	});

	it('WATCH-014 a command that ends is not restarted; ldenv keeps watching', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=v');
		const w = s.start(['-w', 'echo', 'once']);
		await w.waitFor('once\n');
		await sleep(800);
		expect(w.hasExited).toBe(false);
		expect(w.count('once\n')).toBe(1);
	});

	it('WATCH-015 a command that cannot start: a message, ldenv keeps watching', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=v');
		const w = s.start(['-w', 'nonexistent-command-xyz']);
		await w.waitFor('ldenv: nonexistent-command-xyz: command not found\n', ERR);
		await sleep(500);
		expect(w.hasExited).toBe(false);
	});

	it('WATCH-016 an error (missing @@ variable) waits for the next change', async () => {
		const s = sandbox();
		s.write('.env', '');
		const w = s.start(['-w', 'echo', '@@MISSING']);
		await w.waitFor('ldenv: waiting for a change\n', ERR);
		expect(w.hasExited).toBe(false);
		s.write('.env', 'MISSING=found');
		await w.waitFor('found\n');
	});
});

describe('watch mode: stop (spec 6)', () => {
	for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
		it(`WATCH-005 ${signal}: the command is stopped, ldenv dies of the signal`, async () => {
			const s = sandbox();
			s.write('.env', 'KEY=v');
			const w = s.start(['-w', server(s)]);
			await w.waitFor('KEY=v\n');
			const [pid] = pids(s);
			w.kill(signal);
			await w.wait();
			expect(w.signal).toBe(signal);
			await waitUntil(() => !isAlive(pid), 3000, 'the command to stop');
		});
	}

	// The command alone dies of the signal: what a terminal does when ldenv has made the
	// command's group the foreground one (Ctrl+C, Ctrl+\, a hangup). A hangup reaches only
	// the foreground group and the session leader, so under a parent without job control
	// (a zellij pane running pnpm) ldenv gets nothing itself: it must end with the command,
	// or it waits for a file change on a dead terminal, and its parents wait for it.
	for (const signal of ['SIGINT', 'SIGQUIT', 'SIGHUP'] as const) {
		it(`WATCH-035 the command dies of ${signal}: ldenv dies of it too`, async () => {
			const s = sandbox();
			s.write('.env', 'KEY=v');
			// exec: the signal's default action, as a dev server gets it (a shell waiting
			// for a child would defer or ignore it)
			const cmd = s.script(
				'exec-sleep.sh',
				[`echo $$ >> "${s.path('pids')}"`, 'echo "KEY=$KEY"', 'exec sleep 30'].join('\n'),
			);
			const w = s.start(['-w', cmd]);
			await w.waitFor('KEY=v\n');
			const [pid] = pids(s);
			process.kill(pid, signal);
			await w.wait();
			expect(w.signal).toBe(signal);
		});
	}

	// The terminal hangs up (a zellij pane closed by `zellij kill-session`) and the command
	// handles the SIGHUP and exits with a code (vite does): the command did not die of the
	// signal, so WATCH-035 does not apply, and ldenv, which made the command's group the
	// foreground one, got no SIGHUP of its own. It must still end, as it would have in the
	// foreground group, or it waits for a file change on a dead terminal and every parent
	// waits for it. A real pseudo-terminal (util-linux `script`), whose session leader is a
	// shell that waits for ldenv (the pane's pnpm), hung up by killing `script`.
	// The same with a command that ignores the hangup and keeps running: ldenv stops it, as
	// it does for a SIGHUP of its own (WATCH-005).
	for (const [how, trap] of [
		['exits by itself', "trap 'exit 0' HUP"],
		['ignores it', "trap '' HUP"],
	] as const) {
		it.runIf(process.platform === 'linux' && hasScript())(
			`WATCH-036 the terminal hangs up and the command ${how}: ldenv ends, the command too`,
			async () => {
				const s = sandbox();
				s.write('.env', 'KEY=v');
				// $PPID: ldenv (the command is its child), tracked so a leak is cleaned up
				const cmd = s.script(
					'on-hup.sh',
					[
						`echo $$ >> "${s.path('pids')}"`,
						`echo $PPID >> "${s.path('ldenv-pids')}"`,
						trap,
						'echo "KEY=$KEY"',
						'while true; do sleep 0.05; done',
					].join('\n'),
				);
				const w = s.start([], {
					exec: ['script', '-qfc', `ldenv -w ${cmd}; echo after`, '/dev/null'],
				});
				await w.waitFor('KEY=v');
				const [pid] = pids(s);
				const [ldenv] = pids(s, 'ldenv-pids');
				s.track(pid);
				s.track(ldenv);
				w.kill('SIGKILL'); // the terminal's master side closes: a hangup
				await w.wait();
				await waitUntil(() => !isAlive(pid), 3000, 'the command to end');
				await waitUntil(() => !isAlive(ldenv), 3000, 'ldenv to end');
			},
		);
	}

	it('WATCH-017 SIGINT to the process group: the command stops, ldenv too', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=v');
		const w = s.start(['-w', server(s)]);
		await w.waitFor('KEY=v\n');
		const [pid] = pids(s);
		w.killGroup('SIGINT');
		await w.wait();
		expect(w.signal).toBe('SIGINT');
		await waitUntil(() => !isAlive(pid), 3000, 'the command to stop');
	});
});

describe('watch mode: reload (spec 6)', () => {
	it('WATCH-012 a change to .env stops the command and runs it again with the new values', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=original');
		const w = s.start(['-w', server(s)]);
		await w.waitFor('KEY=original\n');
		const [first] = pids(s);
		s.write('.env', 'KEY=updated');
		await w.waitFor('KEY=updated\n');
		expect(w.stderr).toBe(`ldenv: ${s.path('.env')} changed, restarting\n`);
		expect(isAlive(first)).toBe(false);
	});

	it('WATCH-018 the whole process tree is stopped on restart', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=1');
		const w = s.start(['-w', server(s, 'KEY', {grandchild: true})]);
		await w.waitFor('KEY=1\n');
		await waitUntil(() => pids(s, 'grandpids').length === 1, 3000, 'the grandchild');
		const [grand] = pids(s, 'grandpids');
		s.track(grand);
		try {
			s.write('.env', 'KEY=2');
			await w.waitFor('KEY=2\n');
			await waitUntil(() => !isAlive(grand), 3000, 'the grandchild to stop');
			// the restarted command's grandchild writes its pid by itself, maybe after KEY=2:
			// tracked only once written, or the sandbox's cleanup misses it and it runs on
			await waitUntil(() => pids(s, 'grandpids').length === 2, 3000, 'the new grandchild');
		} finally {
			for (const p of pids(s, 'grandpids')) s.track(p);
		}
	});

	it('WATCH-020 .env.local created after start triggers a reload', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=base');
		const w = s.start(['-w', 'printenv', 'KEY']);
		await w.waitFor('base\n');
		s.write('.env.local', 'KEY=local');
		await w.waitFor('local\n');
		expect(w.stderr).toBe(`ldenv: ${s.path('.env.local')} changed, restarting\n`);
	});

	it('WATCH-021 the mode files trigger, another mode does not', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=base');
		s.write('.env.prod', 'KEY=prod');
		const w = s.start(['-w', '-m', 'prod', 'printenv', 'KEY']);
		await w.waitFor('prod\n');
		s.write('.env.staging', 'KEY=staging');
		await sleep(800);
		expect(w.count('\n')).toBe(1);
		s.write('.env.prod.local', 'KEY=prodlocal');
		await w.waitFor('prodlocal\n');
	});

	it('WATCH-022 a .env in a subfolder does not trigger (exact paths only)', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=v');
		s.mkdir('sub');
		const w = s.start(['-w', 'echo', 'run']);
		await w.waitFor('run\n');
		s.write('sub/.env', 'X=1');
		s.write('.envrc', 'x');
		s.write('.env.local.bak', 'x');
		await sleep(800);
		expect(w.count('run\n')).toBe(1);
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
		expect(w.stdout).toBe('0\n4\n');
	});

	it('WATCH-025 a reload starts from the base environment', async () => {
		const s = sandbox();
		s.write('.env', 'A=1\nB=file');
		const w = s.start(['-w', 'sh', '-c', 'echo "A=${A-unset} B=$B C=$C"'], {
			env: {B: 'proc', C: 'c'},
		});
		await w.waitFor('A=1 B=proc C=c\n');
		s.write('.env', 'B=file2');
		await w.waitFor('A=unset B=proc C=c\n');
	});

	it('WATCH-026 a command that ignores SIGTERM is killed after 5 s', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=1');
		const w = s.start(['-w', server(s, 'KEY', {ignoreTerm: true})]);
		await w.waitFor('KEY=1\n');
		const [first] = pids(s);
		s.write('.env', 'KEY=2');
		await w.waitFor('changed, restarting', ERR);
		const stopping = Date.now();
		await sleep(3000);
		expect(isAlive(first)).toBe(true);
		await w.waitFor('KEY=2\n', {timeoutMs: 6000});
		expect(Date.now() - stopping).toBeGreaterThanOrEqual(4500);
		expect(isAlive(first)).toBe(false);
	});

	it('WATCH-027 a reload during a sequence stops the whole sequence', async () => {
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
		]);
		await w.waitFor('start-1\n');
		s.write('.env', 'A=2');
		await w.waitFor('second-2\n', {timeoutMs: 8000});
		expect(w.stdout).toBe('start-1\nstart-2\nend-2\nsecond-2\n');
	});

	it('WATCH-028 an error after a reload is printed; ldenv waits, then recovers', async () => {
		const s = sandbox();
		s.write('.env', 'A=1');
		const w = s.start(['-w', 'echo', '@@A']);
		await w.waitFor('1\n');
		s.write('.env', 'B=1');
		await w.waitFor('ldenv: waiting for a change\n', ERR);
		expect(w.stderr).toContain('@@A is not set');
		expect(w.hasExited).toBe(false);
		s.write('.env', 'A=3');
		await w.waitFor('3\n');
	});

	it('WATCH-030 the override folder files are watched (direct run)', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=root');
		s.write('pkg/.env', 'LDENV_OVERRIDE_FOLDER=..');
		const w = s.start(['-w', 'printenv', 'KEY'], {cwd: 'pkg'});
		await w.waitFor('root\n');
		s.write('.env', 'KEY=root2');
		await w.waitFor('root2\n');
	});

	it('WATCH-032 folders an outer ldenv loaded are not watched', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=root');
		s.write('pkg/.env', 'LDENV_OVERRIDE_FOLDER=..');
		const w = s.start(['-P', 'sh', '-c', 'cd pkg && exec ldenv -w --verbose printenv KEY']);
		await w.waitFor('root\n');
		expect(w.stderr).toContain(`ldenv: watching ${s.path('pkg/.env')}\n`);
		expect(w.stderr).not.toContain(`ldenv: watching ${s.path('.env')}\n`);
		expect(w.stderr).toContain(
			`ldenv: ${s.root} was loaded by an outer ldenv: a change to its files needs a restart of the outer command (run it with ldrun to have them watched here)\n`,
		);
	});

	it('WATCH-033 the whole group gets the grace period, not just its leader', async () => {
		const s = sandbox();
		s.write('.env', 'KEY=1');
		// the leader exits at once on SIGTERM; its child takes 1 s to shut down cleanly
		const cmd = s.script(
			'wrapper.sh',
			[
				`sh -c 'trap "sleep 1; echo clean >> \\"${s.path('cleanups')}\\"; exit 0" TERM; echo $$ >> "${s.path('pids')}"; while true; do sleep 0.05; done' &`,
				`trap 'exit 0' TERM`,
				'echo "KEY=$KEY"',
				'while true; do sleep 0.05; done',
			].join('\n'),
		);
		const w = s.start(['-w', cmd]);
		await w.waitFor('KEY=1\n');
		s.write('.env', 'KEY=2');
		await w.waitFor('KEY=2\n', {timeoutMs: 8000});
		expect(fs.readFileSync(s.path('cleanups'), 'utf8')).toBe('clean\n');
		for (const p of pids(s)) s.track(p);
	});

	it('WATCH-034 a startup error in an override folder file: fixing it reloads', async () => {
		const s = sandbox();
		s.write('.env', 'A=${B}\nB=${A}');
		s.write('pkg/.env', 'LDENV_OVERRIDE_FOLDER=..');
		const w = s.start(['-w', 'printenv', 'A'], {cwd: 'pkg'});
		await w.waitFor('ldenv: waiting for a change\n', ERR);
		s.write('.env', 'A=fixed');
		await w.waitFor('fixed\n');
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
