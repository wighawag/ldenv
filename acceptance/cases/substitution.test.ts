// Spec section 5: @@ substitution in arguments.
import {describe, expect, it} from 'vitest';
import {probeOf, sandbox} from '../harness/ldenv.js';

const missing = (name: string) =>
	`ldenv: @@${name} is not set (or empty); give a default with @@{${name}:-default}\n`;

async function argv(
	env: string,
	args: string[],
	opts: {env?: Record<string, string>; ldenv?: string[]} = {},
) {
	const s = sandbox();
	s.write('.env', env);
	const r = await s.run([...(opts.ldenv ?? []), 'probe', ...args], {env: opts.env});
	if (r.code !== 0) throw new Error(`exit ${r.code}: ${r.stderr}`);
	return probeOf(r).argv;
}

async function failing(env: string, args: string[], opts: {env?: Record<string, string>} = {}) {
	const s = sandbox();
	s.write('.env', env);
	const r = await s.run(['probe', ...args], {env: opts.env});
	expect(r.code).toBe(2);
	expect(r.stdout).toBe('');
	return r.stderr;
}

describe('@@NAME (spec 5)', () => {
	it('VAR-001/002/003 a variable, with prefix and suffix, several per argument', async () => {
		expect(
			await argv('A=1\nB=2\nGREET=Hello', ['@@GREET', 'pre-@@GREET', '@@A@@B', 'x@@A-@@B!']),
		).toEqual(['Hello', 'pre-Hello', '12', 'x1-2!']);
	});

	it('SUB-030 a name ends at the first non-name character', async () => {
		expect(
			await argv('MODE=sepolia\nH=h\nP=1', [
				'@@MODE.json',
				'file:./data/@@MODE.db',
				'http://@@H:@@P/x',
				'@@MODE/f',
			]),
		).toEqual(['sepolia.json', 'file:./data/sepolia.db', 'http://h:1/x', 'sepolia/f']);
	});

	it('VAR-004 a missing variable is an error', async () => {
		expect(await failing('', ['@@MISSING'])).toBe(missing('MISSING'));
	});

	it('SUB-002 an empty variable is an error too (fail fast on unconfigured values)', async () => {
		expect(await failing('E=', ['--deploy-key=@@E'])).toBe(missing('E'));
		expect(await failing('', ['@@P'], {env: {P: ''}})).toBe(missing('P'));
	});

	it('SUB-006 an @@ followed by neither a name nor { is an error', async () => {
		const err = (arg: string) =>
			`ldenv: in ${JSON.stringify(arg)}: @@ must be followed by a name or {...} (use -P to pass @@ literally)\n`;
		expect(await failing('', ['a@@'])).toBe(err('a@@'));
		expect(await failing('', ['@@1'])).toBe(err('@@1'));
		expect(await failing('', ['@@-x'])).toBe(err('@@-x'));
	});

	it('SUB-011 environment variables are substituted', async () => {
		expect(await argv('', ['@@FROM_PROC'], {env: {FROM_PROC: 'p'}})).toEqual(['p']);
	});

	it('SUB-012 substitution sees the mode variable, not the folder declarations', async () => {
		const s = sandbox();
		s.write('.env', 'LDENV_EXTRA_FILES=x.env');
		const r = await s.run(['-m', 'm', 'probe', '@@MODE']);
		expect(probeOf(r).argv).toEqual(['m']);
		const r2 = await s.run(['probe', '@@LDENV_EXTRA_FILES']);
		expect(r2.code).toBe(2);
	});

	it('SUB-013 the command name is not substituted', async () => {
		const s = sandbox();
		s.write('.env', 'CMD=probe');
		const r = await s.run(['@@CMD']);
		expect(r.code).toBe(127);
		expect(r.stderr).toBe('ldenv: @@CMD: command not found\n');
	});

	it('SUB-020 no argument is ever dropped', async () => {
		expect(await argv('', ['', 'a', '@@{X:-}', 'b'])).toEqual(['', 'a', '', 'b']);
	});
});

describe('@@{...} templates (spec 5)', () => {
	it('TPL-001 braces end the name: @@{MODE}_x', async () => {
		expect(await argv('MODE=m', ['@@{MODE}_x'])).toEqual(['m_x']);
	});

	it('TPL-002 defaults: :- for unset or empty, - for unset', async () => {
		expect(
			await argv('E=', [
				'@@{NOPE:-d}',
				'@@{E:-d}',
				'@@{E-d}',
				'@@{NOPE-d}',
				'@@{NOPE-}',
				'x@@{NOPE:-}y',
			]),
		).toEqual(['d', 'd', '', 'd', '', 'xy']);
	});

	it('TPL-003 fallback lists: the first non-empty', async () => {
		expect(await argv('A=\nB=two', ['@@{A,B}', '@@{NOPE,B}', '@@{NOPE,NOPE2:-d}'])).toEqual([
			'two',
			'two',
			'd',
		]);
		expect(await failing('', ['@@{A,B,C}'])).toBe(
			'ldenv: none of A, B, C is set (or non-empty); give a default with @@{A,B,C:-default}\n',
		);
	});

	it('TPL-004 names built from other values (the README: @@{TARGET_@@MODE})', async () => {
		expect(
			await argv('TARGET_bonjour=b', ['@@{TARGET_@@MODE}'], {ldenv: ['-m', 'bonjour']}),
		).toEqual(['b']);
		expect(
			await argv(
				'ETH_NODE_URI_celo-sepolia=c\nETH_NODE_URI=dflt',
				['@@{ETH_NODE_URI_@@MODE,ETH_NODE_URI}'],
				{
					ldenv: ['-m', 'celo-sepolia'],
				},
			),
		).toEqual(['c']);
		expect(
			await argv('ETH_NODE_URI=dflt', ['@@{ETH_NODE_URI_@@MODE,ETH_NODE_URI}'], {
				ldenv: ['-m', 'x'],
			}),
		).toEqual(['dflt']);
	});

	it('TPL-005 defaults may contain , and references', async () => {
		expect(await argv('S=s', ['@@{NOPE:-a,b}', '@@{NOPE:-@@S/@@{NOPE2:-z}}'])).toEqual([
			'a,b',
			's/z',
		]);
	});

	it('TPL-006 malformed templates are errors', async () => {
		expect(await failing('', ['@@{X'])).toBe('ldenv: in "@@{X": @@{ without its closing }\n');
		expect(await failing('', ['@@{}'])).toBe('ldenv: in "@@{}": @@{...} needs a name\n');
		expect(await failing('', ['@@{X:y}'])).toBe(
			`ldenv: in "@@{X:y}": unexpected character in @@{...}: expected a name, ',', ':-', '-' or '}'\n`,
		);
	});
});
