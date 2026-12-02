// Spec section 1.3: ~~ sequences.
import {describe, expect, it} from 'vitest';
import {probesOf, sandbox} from '../harness/ldenv.js';

describe('~~ sequences (spec 1.3)', () => {
	it('SEQ-001 ~~ separates commands; a closing ~~ is optional', async () => {
		const s = sandbox();
		for (const args of [
			['probe', 'first', '~~', 'probe', 'second'],
			['probe', 'first', '~~', 'probe', 'second', '~~'],
			['probe', 'first', '~~', '~~', 'probe', 'second', '~~', '~~'],
		]) {
			const r = await s.run(args);
			expect(r.code).toBe(0);
			expect(probesOf(r).map((p) => p.argv)).toEqual([['first'], ['second']]);
		}
	});

	it('SEQ-004 extra arguments continue the last command', async () => {
		const s = sandbox();
		const r = await s.run(['probe', 'a', '~~', 'probe', 'b', '@@', 'm', 'c', 'd']);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['a'], ['b', 'c', 'd']]);
	});

	it('SEQ-005 a command starting with - after ~~ is an error', async () => {
		const s = sandbox();
		const r = await s.run(['probe', 'a', '~~', '--foo']);
		expect(r.code).toBe(2);
		expect(r.stderr).toBe('ldenv: a command was expected after ~~, got --foo\n');
		expect(r.stdout).toBe('');
	});

	it('SEQ-006 a ~~ glued to other text is an ordinary argument', async () => {
		const s = sandbox();
		const r = await s.run(['probe', 'a~~', '~~x']);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['a~~', '~~x']]);
	});

	it('SEQ-010 the first failure stops the chain, with its exit code', async () => {
		const s = sandbox();
		const r = await s.run(['probe', '1', '~~', 'sh', '-c', 'exit 7', '~~', 'probe', 'never']);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['1']]);
		expect(r.code).toBe(7);
	});

	it('SEQ-013 a command not found in the middle stops the chain (127)', async () => {
		const s = sandbox();
		const r = await s.run(['probe', 'a', '~~', 'nonexistent-command-xyz', '~~', 'probe', 'b']);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['a']]);
		expect(r.code).toBe(127);
		expect(r.stderr).toBe('ldenv: nonexistent-command-xyz: command not found\n');
	});

	it('SEQ-020 variables substituted in each command', async () => {
		const s = sandbox();
		s.write('.env', 'A=one\nB=two');
		const r = await s.run(['probe', '@@A', '~~', 'probe', '@@B']);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['one'], ['two']]);
	});

	it('SEQ-022 a missing variable in a later command fails after the earlier ones ran', async () => {
		const s = sandbox();
		const r = await s.run(['probe', 'a', '~~', 'probe', '@@NOPE']);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['a']]);
		expect(r.code).toBe(2);
		expect(r.stderr).toContain('@@NOPE is not set');
	});

	it('SEQ-023 every command gets the same environment', async () => {
		const s = sandbox();
		s.write('.env', 'K=v');
		const r = await s.run(['-m', 'm', 'probe', '~~', 'probe']);
		const probes = probesOf(r);
		expect(probes).toHaveLength(2);
		for (const p of probes) {
			expect(p.env.K).toBe('v');
			expect(p.env.MODE).toBe('m');
		}
	});

	it('SEQ-024 -P applies to every command', async () => {
		const s = sandbox();
		const r = await s.run(['-P', 'probe', '@@A', '~~', 'probe', '@@B', '']);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['@@A'], ['@@B', '']]);
	});

	it('SEQ-030 --verbose on stderr; stdout stays the commands', async () => {
		const s = sandbox();
		s.write('.env', 'A=1');
		const r = await s.run(['--verbose', '-m', 'm', 'echo', '@@A', '~~', 'echo', 'b']);
		expect(r.stdout).toBe('1\nb\n');
		expect(r.stderr).toContain('ldenv: mode m (from -m)\n');
		expect(r.stderr).toContain(`ldenv: loaded ${s.path('.env')}\n`);
		expect(r.stderr).toContain('ldenv: running (1/2) echo 1\n');
		expect(r.stderr).toContain('ldenv: running (2/2) echo b\n');
	});
});
