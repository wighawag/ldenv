// Spec section 4: expansion of ${X} in files, order-independent.
import {describe, expect, it} from 'vitest';
import {envOf, sandbox} from '../harness/ldenv.js';

async function expanded(
	files: Record<string, string>,
	keys: string[],
	opts: {args?: string[]; env?: Record<string, string>; cwd?: string} = {},
) {
	const s = sandbox();
	for (const [name, content] of Object.entries(files)) s.write(name, content);
	const env = await envOf(s, opts.args ?? [], {env: opts.env, cwd: opts.cwd});
	return Object.fromEntries(keys.map((k) => [k, k in env ? env[k] : null]));
}

describe('expansion (spec 4)', () => {
	it('LE-020/021/024 $VAR, ${VAR} and chains', async () => {
		expect(
			await expanded({'.env': 'BASE=https://x.com\nAPI=$BASE/api\nFULL=${API}/v1\nNEXT=${FULL}!'}, [
				'API',
				'FULL',
				'NEXT',
			]),
		).toEqual({
			API: 'https://x.com/api',
			FULL: 'https://x.com/api/v1',
			NEXT: 'https://x.com/api/v1!',
		});
	});

	it('LE-022 \\$ is a literal dollar; a $ not followed by a name is literal', async () => {
		expect(
			await expanded({'.env': 'KEY=123\nA=test$foo\nB=test\\$foo\nC=test$KEY\nD=a$ b$-c$'}, [
				'A',
				'B',
				'C',
				'D',
			]),
		).toEqual({
			A: 'test',
			B: 'test$foo',
			C: 'test123',
			D: 'a$ b$-c$',
		});
	});

	it('LE-023 an undefined reference expands to empty', async () => {
		expect(await expanded({'.env': 'A=x${NOPE}y$NOPE2'}, ['A'])).toEqual({A: 'xy'});
	});

	it('EXP-001 operators :- - :+ +', async () => {
		expect(
			await expanded(
				{
					'.env': [
						'SET=v',
						'EMPTY=',
						'A=${SET:-d}',
						'B=${EMPTY:-d}',
						'C=${NOPE:-d}',
						'D=${SET-d}',
						'E=${EMPTY-d}',
						'F=${NOPE-d}',
						'G=${SET:+alt}',
						'H=${EMPTY:+alt}',
						'I=${SET+alt}',
						'J=${NOPE+alt}',
						'K=${NOPE:-a:-b}',
						'L=${NOPE:-$SET-${SET}}',
					].join('\n'),
				},
				['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'],
			),
		).toEqual({
			A: 'v',
			B: 'd',
			C: 'd',
			D: 'v',
			E: '',
			F: 'd',
			G: 'alt',
			H: '',
			I: 'alt',
			J: '',
			K: 'a:-b',
			L: 'v-v',
		});
	});

	it('EXP-002 order-independent: a key defined later, or in a later file, is seen', async () => {
		expect(await expanded({'.env': 'A=${B:-none}\nB=b'}, ['A'])).toEqual({A: 'b'});
		expect(
			await expanded({'.env': 'A=${C:-none}', '.env.m': 'C=c'}, ['A', 'C'], {args: ['-m', 'm']}),
		).toEqual({A: 'c', C: 'c'});
	});

	it('EXP-003 a reference sees the FINAL value of the key', async () => {
		expect(await expanded({'.env': 'A=env\nREF=${A}', '.env.local': 'A=local'}, ['REF'])).toEqual({
			REF: 'local',
		});
	});

	it('EXTRA-033 a reference sees the environment value, even empty', async () => {
		expect(
			await expanded({'.env': 'P=file\nE=file\nA=${P}\nB=${E:-dflt}'}, ['A', 'B', 'P', 'E'], {
				env: {P: 'proc', E: ''},
			}),
		).toEqual({A: 'proc', B: 'dflt', P: 'proc', E: ''});
	});

	it('EXP-004 environment variables not in the files can be referenced', async () => {
		expect(await expanded({'.env': 'A=${HOME_X}/x'}, ['A'], {env: {HOME_X: '/h'}})).toEqual({
			A: '/h/x',
		});
	});

	it('EXP-005 a self reference extends the lower value', async () => {
		expect(await expanded({'.env': 'P=/a', '.env.local': 'P=${P}:/b'}, ['P'])).toEqual({
			P: '/a:/b',
		});
		expect(await expanded({'.env': 'P=x${P}y'}, ['P'])).toEqual({P: 'xy'});
		expect(
			await expanded({'.env': 'P=/a', '.env.m': 'P=$P:/m'}, ['P'], {args: ['-m', 'm']}),
		).toEqual({P: '/a:/m'});
	});

	it('EXP-006 a cycle is an error', async () => {
		const s = sandbox();
		s.write('.env', 'A=${B}\nB=${A}');
		const r = await s.run(['probe']);
		expect(r.code).toBe(2);
		expect(r.stderr).toBe('ldenv: cycle in the expansion of A -> B -> A\n');
	});

	it('EXP-007 substituted values are not expanded again', async () => {
		expect(
			await expanded({'.env': "A='\\$\\$x'\nB=${A}\nC='\\$D'\nE=${C}"}, ['A', 'B', 'E']),
		).toEqual({A: '$$x', B: '$$x', E: '$D'});
	});

	it('EXP-008 no JavaScript accidents: null, $&, constructor', async () => {
		expect(
			await expanded(
				{
					'.env':
						'X=${NOPEnullfallback}\nV=a$&b\nW=${V}\nconstructor=c\nY=${constructor}${toString:-d}',
				},
				['X', 'W', 'Y'],
			),
		).toEqual({X: '', W: 'a$&b', Y: 'cd'});
	});

	it('EXP-009 a name with - cannot be referenced: ${A-B} means A, default B', async () => {
		expect(await expanded({'.env': 'A-B=v\nX=${A-B}'}, ['X', 'A-B'])).toEqual({X: 'B', 'A-B': 'v'});
	});

	it('EXP-010 expansion inside quotes: double, single and backtick all expand', async () => {
		expect(
			await expanded({'.env': 'V=v\nD="a $V"\nS=\'a $V\'\nB=`a $V`'}, ['D', 'S', 'B']),
		).toEqual({
			D: 'a v',
			S: 'a v',
			B: 'a v',
		});
	});

	it('EXP-011 a ${...} that is not a reference is kept', async () => {
		expect(await expanded({'.env': 'A=x${}y\nB=${1}\nC=${X:y}'}, ['A', 'B', 'C'])).toEqual({
			A: 'x${}y',
			B: '${1}',
			C: '${X:y}',
		});
	});

	it('EXP-012 the mode variable is visible', async () => {
		expect(await expanded({'.env': 'U=${MODE}.example'}, ['U'], {args: ['-m', 'sepolia']})).toEqual(
			{U: 'sepolia.example'},
		);
	});
});
