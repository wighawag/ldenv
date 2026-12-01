// Spec section 6: ~~ sequences.
import {describe, expect, it} from 'vitest';
import {probesOf, sandbox} from '../harness/ldenv.js';

describe('~~ sequences (spec 6)', () => {
	it('SEQ-001 two commands, in order', async () => {
		const s = sandbox();
		const r = await s.run(['probe', 'first', '~~', 'probe', 'second', '~~']);
		expect(r.code).toBe(0);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['first'], ['second']]);
	});

	it('SEQ-002 three commands', async () => {
		const s = sandbox();
		const r = await s.run(['probe', '1', '~~', 'probe', '2', '~~', 'probe', '3', '~~']);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['1'], ['2'], ['3']]);
	});

	it('SEQ-003 [Q5] without a closing ~~ the last items go to the FIRST command', async () => {
		const s = sandbox();
		const r = await s.run(['probe', 'first', '~~', 'probe', 'second']);
		expect(r.code).toBe(0);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['first', 'probe', 'second']]);
	});

	it('SEQ-004 [Q5] items after the last ~~ are appended to the first command', async () => {
		const s = sandbox();
		const r = await s.run(['probe', 'a', '~~', 'probe', 'b', '~~', 'c', 'd']);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['a', 'c', 'd'], ['b']]);
	});

	it('SEQ-005 an empty segment is skipped', async () => {
		const s = sandbox();
		const r = await s.run(['probe', 'a', '~~', '~~', 'probe', 'b', '~~']);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['a'], ['b']]);
	});

	it('SEQ-006 a ~~ glued to other text is an ordinary arg', async () => {
		const s = sandbox();
		const r = await s.run(['probe', 'a~~', '~~x']);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['a~~', '~~x']]);
	});

	it('SEQ-010 the first failure stops the chain, with its exit code', async () => {
		const s = sandbox();
		const r = await s.run(['probe', '1', '~~', 'sh', '-c', 'exit 7', '~~', 'probe', 'never', '~~']);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['1']]);
		expect(r.code).toBe(7);
	});

	it('SEQ-011 success continues', async () => {
		const s = sandbox();
		const r = await s.run(['true', '~~', 'probe', 'yes', '~~']);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['yes']]);
		expect(r.code).toBe(0);
	});

	it('SEQ-012 the exit code of the last command', async () => {
		const s = sandbox();
		const r = await s.run(['probe', 'a', '~~', 'sh', '-c', 'exit 3', '~~']);
		expect(r.code).toBe(3);
	});

	it('SEQ-013 a command not found in the middle stops the chain (exit 1)', async () => {
		const s = sandbox();
		const r = await s.run([
			'probe',
			'a',
			'~~',
			'nonexistent-command-xyz',
			'~~',
			'probe',
			'b',
			'~~',
		]);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['a']]);
		expect(r.code).toBe(1);
	});

	it('SEQ-020 variables substituted in each command', async () => {
		const s = sandbox();
		s.write('.env', 'A=one\nB=two');
		const r = await s.run(['probe', '@@A', '~~', 'probe', '@@B', '~~']);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['one'], ['two']]);
	});

	it('SEQ-021 a definition in a command is seen by the next ones', async () => {
		const s = sandbox();
		const r = await s.run(['probe', '@=X=1', 'a', '~~', 'probe', '@@X', '~~']);
		const probes = probesOf(r);
		expect(probes.map((p) => p.argv)).toEqual([['a'], ['1']]);
		expect(probes[0].env.X).toBe('1');
		expect(probes[1].env.X).toBe('1');
	});

	it('SEQ-022 a missing variable in a later command fails after the earlier ones ran', async () => {
		const s = sandbox();
		const r = await s.run(['probe', 'a', '~~', 'probe', '@@NOPE', '~~']);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['a']]);
		expect(r.code).toBe(1);
		expect(r.stderr).toContain('@@NOPE was specified');
	});

	it('SEQ-023 every command gets the same loaded environment', async () => {
		const s = sandbox();
		s.write('.env', 'K=v');
		const r = await s.run(['-m', 'm', 'probe', '~~', 'probe', '~~']);
		const probes = probesOf(r);
		expect(probes).toHaveLength(2);
		for (const p of probes) {
			expect(p.env.K).toBe('v');
			expect(p.env.MODE).toBe('m');
		}
	});

	it('SEQ-024 -P applies to every command', async () => {
		const s = sandbox();
		const r = await s.run(['-P', 'probe', '@@A', '~~', 'probe', '@@B', '', '~~']);
		expect(probesOf(r).map((p) => p.argv)).toEqual([['@@A'], ['@@B', '']]);
	});

	it('SEQ-030 --verbose labels the commands', async () => {
		const s = sandbox();
		s.write('.env', 'A=1');
		const r = await s.run(['--verbose', '-m', 'm', 'echo', '@@A', '~~', 'echo', 'b', '~~']);
		expect(r.stdout).toBe(
			'using defaultMode: undefined, mode: m and use mode env name: undefined\n' +
				'executing:1/2 (parsed): echo 1\n1\n' +
				'executing:2/2 (parsed): echo b\nb\n',
		);
	});
});
