// Spec section 5: @@ substitution, empty args, @= definitions.
import {describe, expect, it} from 'vitest';
import {probeOf, sandbox} from '../harness/ldenv.js';

function missing(p: string, names: string) {
	return (
		`\nerror: @@${p} was specified in the command but there is no env variable named ${names}.\n` +
		`To prevent this error you can provide a default value with '@@${names}@:<default value>@:'\n` +
		`An empty default can be specified with '@@${names}@:@:'\n              \n`
	);
}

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
	expect(r.code).toBe(1);
	expect(r.stdout).toBe('');
	return r.stderr;
}

describe('@@ substitution (spec 5.1)', () => {
	it('VAR-001 a variable', async () => {
		expect(await argv('GREET=Hello', ['@@GREET'])).toEqual(['Hello']);
	});

	it('VAR-002 with a prefix', async () => {
		expect(await argv('GREET=Hello', ['pre-@@GREET'])).toEqual(['pre-Hello']);
	});

	it('VAR-003 several args, several per arg', async () => {
		expect(await argv('A=1\nB=2', ['@@A', '@@B', 'x@@A@:-@@B@:!'])).toEqual(['1', '2', 'x1-2!']);
	});

	it('VAR-004 a missing variable is an error, with this message', async () => {
		expect(await failing('', ['@@MISSING'])).toBe(missing('MISSING', 'MISSING'));
	});

	it('SUB-001 [Q21] the message names the whole part and the name list', async () => {
		expect(await failing('', ['x@@A,B@:sfx'])).toBe(missing('A,B@:sfx', 'A,B'));
	});

	it('SUB-002 an empty variable counts as missing', async () => {
		expect(await failing('E=', ['@@E'])).toBe(missing('E', 'E'));
		expect(await argv('E=', ['@@E@:d@:'])).toEqual(['d']);
	});

	it('SUB-003 an empty process variable counts as missing', async () => {
		expect(await failing('', ['@@P'], {env: {P: ''}})).toBe(missing('P', 'P'));
	});

	it('VAR-010 a default', async () => {
		expect(await argv('', ['@@MISSING@:default@:'])).toEqual(['default']);
	});

	it('VAR-011 an empty default, with prefix and suffix', async () => {
		expect(await argv('', ['prefix@@MISSING@:@:suffix'])).toEqual(['prefixsuffix']);
	});

	it('VAR-012 the default is not used when the variable is set', async () => {
		expect(await argv('GREET=Hello', ['@@GREET@:fallback@:'])).toEqual(['Hello']);
	});

	it('VAR-013 a default and a suffix', async () => {
		expect(await argv('', ['@@MISSING@:val@:_suffix'])).toEqual(['val_suffix']);
	});

	it('SUB-004 one @: only: what follows is a suffix, not a default', async () => {
		expect(await argv('A=1', ['@@A@:x'])).toEqual(['1x']);
		expect(await failing('', ['@@A@:x'])).toBe(missing('A@:x', 'A'));
	});

	it('SUB-005 [Q8] parts after the second @: are dropped', async () => {
		expect(await argv('A=1', ['@@A@:x@:y@:z'])).toEqual(['1y']);
	});

	it('SUB-006 an empty name is an error', async () => {
		const msg = (p: string) =>
			`error: this is not valid : '@@${p}' please specify an ENV var name after '@@'\n`;
		expect(await failing('', ['a@@'])).toBe(msg(''));
		expect(await failing('', ['@@@:d@:'])).toBe(msg('@:d@:'));
	});

	it('VAR-020 a fallback list', async () => {
		expect(await argv('B=two', ['@@A,B'])).toEqual(['two']);
	});

	it('VAR-021 the first set variable wins', async () => {
		expect(await argv('A=one\nB=two', ['@@A,B'])).toEqual(['one']);
	});

	it('SUB-007 an empty variable is skipped in a fallback list', async () => {
		expect(await argv('A=\nB=two', ['@@A,B'])).toEqual(['two']);
	});

	it('VAR-022 all missing is an error', async () => {
		expect(await failing('', ['@@A,B,C'])).toBe(missing('A,B,C', 'A,B,C'));
	});

	it('VAR-023 a fallback list with a default', async () => {
		expect(await argv('', ['@@A,B@:default@:'])).toEqual(['default']);
	});

	it('VAR-030 a name built from another variable', async () => {
		expect(await argv('MY_ENV=prod\nVAL_prod=x', ['@@VAL_:MY_ENV:'])).toEqual(['x']);
	});

	it('VAR-031 the closing : is optional', async () => {
		expect(await argv('A=test\nB_test=result', ['@@B_:A'])).toEqual(['result']);
	});

	it('SUB-008 the name built from the mode (README: @@TARGET_:MODE)', async () => {
		expect(
			await argv('TARGET_bonjour=b\nTARGET_x=x', ['@@TARGET_:MODE'], {ldenv: ['-m', 'bonjour']}),
		).toEqual(['b']);
	});

	it('SUB-009 several dynamic parts; an unset one is empty', async () => {
		expect(await argv('P=a\nS=c\nK_a_c=1\nK__c=2', ['@@K_:P:_:S:', '@@K_:NOPE:_:S:'])).toEqual([
			'1',
			'2',
		]);
	});

	it('SUB-010 dynamic names in a fallback list', async () => {
		expect(await argv('M=x\nV_x=vx', ['@@W_:M:,V_:M:'])).toEqual(['vx']);
	});

	it('SUB-011 a process variable can be substituted', async () => {
		expect(await argv('', ['@@FROM_PROC'], {env: {FROM_PROC: 'p'}})).toEqual(['p']);
	});

	it('SUB-012 substitution sees ENV_EXTRA_FILES as resolved and the mode variable', async () => {
		const s = sandbox();
		s.write('.env', 'ENV_EXTRA_FILES=x.env');
		const r = await s.run(['-m', 'm', 'probe', '@@ENV_EXTRA_FILES', '@@MODE']);
		expect(probeOf(r).argv).toEqual([s.path('x.env'), 'm']);
	});

	it('SUB-013 the command name itself is not substituted', async () => {
		const s = sandbox();
		s.write('.env', 'CMD=probe');
		const r = await s.run(['@@CMD']);
		expect(r.code).toBe(1);
		expect(r.stdout).toBe('');
	});
});

describe('empty args (spec 5.2)', () => {
	it('SUB-020 an arg emptied by a substitution is dropped', async () => {
		expect(await argv('', ['a', '@@X@:@:', 'b'])).toEqual(['a', 'b']);
	});

	it('SUB-021 [Q4] a literal empty arg is dropped too', async () => {
		expect(await argv('', ['', 'a', ''])).toEqual(['a']);
	});

	it('SUB-022 with -P empty args are kept', async () => {
		expect(await argv('', ['', 'a'], {ldenv: ['-P']})).toEqual(['', 'a']);
	});
});

describe('@= definitions (spec 5.3)', () => {
	it('VAR-040 defines a variable for the following args', async () => {
		expect(await argv('', ['@=MY_VAR=value', '@@MY_VAR'])).toEqual(['value']);
	});

	it('VAR-041 the definition is removed from the args', async () => {
		expect(await argv('', ['@=A=1', 'hello'])).toEqual(['hello']);
	});

	it('VAR-042 a definition without exactly one = is an error', async () => {
		const msg =
			"\nerror: definitions need exactly 2 components, env variable name and value. '@=<var name>=<value>'\n          \n";
		expect(await failing('', ['@=INVALID'])).toBe(msg);
		expect(await failing('', ['@=A=b=c'])).toBe(msg);
	});

	it('DEF-001 the command gets the defined variable', async () => {
		const s = sandbox();
		const r = await s.run(['probe', '@=DEF=v']);
		expect(probeOf(r).env.DEF).toBe('v');
	});

	it('DEF-002 a definition overrides a file and a process value', async () => {
		const s = sandbox();
		s.write('.env', 'K=file\nP=file');
		const r = await s.run(['probe', '@=K=def', '@=P=def', '@@K', '@@P'], {env: {P: 'proc'}});
		expect(probeOf(r).argv).toEqual(['def', 'def']);
		expect(probeOf(r).env.K).toBe('def');
		expect(probeOf(r).env.P).toBe('def');
	});

	it('DEF-003 left to right: an earlier arg does not see a later definition', async () => {
		expect(await failing('', ['@@X', '@=X=1'])).toBe(missing('X', 'X'));
	});

	it('DEF-004 the definition is substituted first', async () => {
		expect(await argv('V=val', ['@=X=@@V', '@@X'])).toEqual(['val']);
	});

	it('DEF-005 an empty value defines an empty variable', async () => {
		const s = sandbox();
		const r = await s.run(['probe', '@=E=', 'a']);
		expect(probeOf(r).env.E).toBe('');
		expect(probeOf(r).argv).toEqual(['a']);
	});
});
