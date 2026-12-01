// Drives the ldenv command under test as a process, in a temp sandbox folder.
// It imports no ldenv code: LDENV_CMD selects the implementation.
import {spawn, type ChildProcess} from 'node:child_process';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {onTestFinished} from 'vitest';

// The repo root: relative paths in LDENV_CMD are resolved against it.
export const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

// Default: the TypeScript CLI (build it with `pnpm build`).
export const DEFAULT_LDENV_CMD = 'node dist/cli.cjs';

/** The command (and leading args) that runs ldenv, split on whitespace. */
export function ldenvCommand(): string[] {
	const cmd = (process.env.LDENV_CMD || DEFAULT_LDENV_CMD).trim();
	return cmd.split(/\s+/).map((token) => {
		if (!token.startsWith('-') && token.includes('/') && !path.isAbsolute(token)) {
			return path.join(REPO_ROOT, token);
		}
		return token;
	});
}

/**
 * Which implementation runs: 'ts' (the TypeScript CLI) or 'native' (the port).
 * Default: 'ts' without LDENV_CMD, 'native' with it. LDENV_IMPL overrides.
 * Used only by the cases whose expected behaviour differs ON PURPOSE (the exec of
 * the simple case, for instance).
 */
export const IMPL: 'ts' | 'native' =
	(process.env.LDENV_IMPL as 'ts' | 'native') || (process.env.LDENV_CMD ? 'native' : 'ts');

export const PROBE = path.join(import.meta.dirname, 'probe.cjs');

export type Result = {
	/** exit code, null when killed by a signal */
	code: number | null;
	/** the signal that killed ldenv, if any */
	signal: NodeJS.Signals | null;
	stdout: string;
	stderr: string;
	timedOut: boolean;
	pid: number;
};

export type ProbeReport = {
	argv: string[];
	env: Record<string, string>;
	pid: number;
	ppid: number;
	cwd: string;
};

export type RunOptions = {
	/** working directory, relative to the sandbox root (default: the root) */
	cwd?: string;
	/** variables added to the controlled base environment (PATH, HOME) */
	env?: Record<string, string>;
	/** variables removed from the base environment */
	unset?: string[];
	timeoutMs?: number;
	/** data written to ldenv's stdin (default: stdin is /dev/null) */
	stdin?: string;
};

function killGroup(pid: number, signal: NodeJS.Signals) {
	try {
		process.kill(-pid, signal);
	} catch {
		try {
			process.kill(pid, signal);
		} catch {
			// gone
		}
	}
}

const live = new Set<number>();
// Backstop: never leave a process behind, even when a worker dies mid-test.
process.once('exit', () => {
	for (const pid of live) killGroup(pid, 'SIGKILL');
});

export function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

export async function waitUntil(
	predicate: () => boolean,
	timeoutMs: number,
	what: string,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!predicate()) {
		if (Date.now() > deadline)
			throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}`);
		await new Promise((r) => setTimeout(r, 25));
	}
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A long-running ldenv (watch mode, signals). */
export class Running {
	stdout = '';
	stderr = '';
	code: number | null = null;
	signal: NodeJS.Signals | null = null;
	exited: Promise<void>;
	private done = false;

	constructor(readonly child: ChildProcess) {
		child.stdout!.setEncoding('utf8');
		child.stderr!.setEncoding('utf8');
		child.stdout!.on('data', (c: string) => (this.stdout += c));
		child.stderr!.on('data', (c: string) => (this.stderr += c));
		// 'exit', not 'close': an orphaned grandchild may keep the pipes open
		this.exited = new Promise((resolve) =>
			child.once('exit', (code, signal) => {
				this.code = code;
				this.signal = signal;
				this.done = true;
				live.delete(child.pid!);
				resolve();
			}),
		);
	}

	get pid(): number {
		return this.child.pid!;
	}

	get hasExited(): boolean {
		return this.done;
	}

	/** count of occurrences of `text` in stdout */
	count(text: string): number {
		return this.stdout.split(text).length - 1;
	}

	/** waits until stdout contains `text` at least `times` times */
	async waitFor(text: string, opts: {times?: number; timeoutMs?: number} = {}): Promise<void> {
		const times = opts.times ?? 1;
		await waitUntil(
			() => this.count(text) >= times,
			opts.timeoutMs ?? 8000,
			`${JSON.stringify(text)} x${times} in stdout:\n${this.stdout}\nstderr:\n${this.stderr}`,
		);
	}

	/** signal ldenv alone */
	kill(signal: NodeJS.Signals = 'SIGTERM') {
		try {
			process.kill(this.pid, signal);
		} catch {
			// gone
		}
	}

	/** signal ldenv's whole process group (what Ctrl+C does in a terminal) */
	killGroup(signal: NodeJS.Signals = 'SIGINT') {
		killGroup(this.pid, signal);
	}

	async wait(timeoutMs = 10_000): Promise<void> {
		await Promise.race([
			this.exited,
			sleep(timeoutMs).then(() => {
				if (!this.done) throw new Error(`ldenv did not exit within ${timeoutMs} ms`);
			}),
		]);
	}
}

/**
 * A temp folder for one test: files are written there, ldenv runs there with a
 * controlled environment. `<root>/.bin` is first on PATH and holds `ldenv` (the
 * command under test, for nested runs) and `probe` (harness/probe.cjs).
 * Everything is removed, and every process started is killed, when the test ends.
 */
export class Sandbox {
	readonly root: string;
	readonly bin: string;
	private pids: number[] = [];

	constructor() {
		this.root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'ldenv-acceptance-')));
		this.bin = path.join(this.root, '.bin');
		fs.mkdirSync(this.bin);
		const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
		const script = (name: string, argv: string[]) => {
			const file = path.join(this.bin, name);
			fs.writeFileSync(file, `#!/bin/sh\nexec ${argv.map(q).join(' ')} "$@"\n`);
			fs.chmodSync(file, 0o755);
		};
		script('ldenv', ldenvCommand());
		// the probe directly (no shell in between: a shell adds PWD, SHLVL)
		const probe = path.join(this.bin, 'probe');
		fs.writeFileSync(probe, `#!${process.execPath}\nrequire(${JSON.stringify(PROBE)});\n`);
		fs.chmodSync(probe, 0o755);
	}

	path(rel = '.'): string {
		return path.resolve(this.root, rel);
	}

	write(rel: string, content: string): string {
		const file = this.path(rel);
		fs.mkdirSync(path.dirname(file), {recursive: true});
		fs.writeFileSync(file, content);
		return file;
	}

	mkdir(rel: string): string {
		const dir = this.path(rel);
		fs.mkdirSync(dir, {recursive: true});
		return dir;
	}

	rm(rel: string) {
		fs.rmSync(this.path(rel), {recursive: true, force: true});
	}

	/** an executable sh script in the sandbox (returns its absolute path) */
	script(rel: string, body: string): string {
		const file = this.write(rel, `#!/bin/sh\n${body}\n`);
		fs.chmodSync(file, 0o755);
		return file;
	}

	/** remembers a pid to kill at the end (an orphan a test detected, for instance) */
	track(pid: number) {
		this.pids.push(pid);
	}

	env(opts: RunOptions): Record<string, string> {
		const env: Record<string, string> = {
			PATH: `${this.bin}${path.delimiter}${process.env.PATH ?? ''}`,
			HOME: this.root,
			...opts.env,
		};
		for (const key of opts.unset ?? []) delete env[key];
		return env;
	}

	private spawn(args: string[], opts: RunOptions): ChildProcess {
		const [command, ...base] = ldenvCommand();
		const child = spawn(command, [...base, ...args], {
			cwd: this.path(opts.cwd ?? '.'),
			env: this.env(opts),
			stdio: [opts.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
			// its own process group: stopped as a group
			detached: true,
		});
		live.add(child.pid!);
		this.pids.push(child.pid!);
		if (opts.stdin !== undefined) child.stdin!.end(opts.stdin);
		return child;
	}

	/** runs ldenv to completion */
	run(args: string[], opts: RunOptions = {}): Promise<Result> {
		const child = this.spawn(args, opts);
		let stdout = '';
		let stderr = '';
		child.stdout!.setEncoding('utf8');
		child.stderr!.setEncoding('utf8');
		child.stdout!.on('data', (c: string) => (stdout += c));
		child.stderr!.on('data', (c: string) => (stderr += c));
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			killGroup(child.pid!, 'SIGKILL');
		}, opts.timeoutMs ?? 10_000);
		return new Promise((resolve) => {
			child.once('close', (code, signal) => {
				clearTimeout(timer);
				live.delete(child.pid!);
				resolve({code, signal, stdout, stderr, timedOut, pid: child.pid!});
			});
		});
	}

	/** starts ldenv and returns at once */
	start(args: string[], opts: RunOptions = {}): Running {
		return new Running(this.spawn(args, opts));
	}

	cleanup() {
		for (const pid of this.pids) killGroup(pid, 'SIGKILL');
		fs.rmSync(this.root, {recursive: true, force: true});
	}
}

/** a sandbox removed (with its processes) when the current test finishes */
export function sandbox(): Sandbox {
	const s = new Sandbox();
	onTestFinished(() => s.cleanup());
	return s;
}

/** the probe report printed on stdout (the last JSON line) */
export function probeOf(result: {stdout: string}): ProbeReport {
	const lines = result.stdout
		.trim()
		.split('\n')
		.filter((l) => l.startsWith('{'));
	if (lines.length === 0) throw new Error(`no probe report in stdout:\n${result.stdout}`);
	return JSON.parse(lines[lines.length - 1]);
}

/** every probe report printed on stdout, in order */
export function probesOf(result: {stdout: string}): ProbeReport[] {
	return result.stdout
		.split('\n')
		.filter((l) => l.startsWith('{'))
		.map((l) => JSON.parse(l));
}

/** runs `ldenv [...args] probe` and returns the env the probe saw */
export async function envOf(
	s: Sandbox,
	ldenvArgs: string[],
	opts: RunOptions = {},
): Promise<Record<string, string>> {
	const result = await s.run([...ldenvArgs, 'probe'], opts);
	if (result.code !== 0) {
		throw new Error(`ldenv exited ${result.code}:\n${result.stderr}${result.stdout}`);
	}
	return probeOf(result).env;
}
