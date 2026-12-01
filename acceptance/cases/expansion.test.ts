// Spec section 4: merge order and dotenv-expand 12 expansion, seen through the CLI.
// The differential tests (difftest/) cover the same algorithm on random inputs.
import {describe, expect, it} from 'vitest';
import {envOf, sandbox} from '../harness/ldenv.js';

async function expanded(
	files: Record<string, string>,
	keys: string[],
	opts: {args?: string[]; env?: Record<string, string>} = {},
) {
	const s = sandbox();
	for (const [name, content] of Object.entries(files)) s.write(name, content);
	const env = await envOf(s, opts.args ?? [], {env: opts.env});
	return Object.fromEntries(keys.map((k) => [k, k in env ? env[k] : null]));
}

describe('expansion (spec 4.2)', () => {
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

	it('LE-022 \\$ escapes a dollar', async () => {
		expect(
			await expanded({'.env': 'KEY=123\nA=test$foo\nB=test\\$foo\nC=test$KEY'}, ['A', 'B', 'C']),
		).toEqual({
			A: 'test',
			B: 'test$foo',
			C: 'test123',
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
						'L=${NOPE:-$SET}',
					].join('\n'),
				},
				['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'],
			),
		).toEqual({
			A: 'v',
			B: 'd',
			C: 'd',
			D: 'v',
			E: 'd',
			F: 'd',
			G: 'alt',
			H: '',
			I: 'alt',
			J: '',
			K: 'a:-b',
			L: 'v',
		});
	});

	it('EXP-002 progressive: a key defined later is not seen', async () => {
		expect(
			await expanded({'.env': 'A=${B:-none}\nB=b', '.env.m': 'C=c'}, ['A'], {args: ['-m', 'm']}),
		).toEqual({A: 'none'});
		expect(
			await expanded({'.env': 'A=${C:-none}', '.env.m': 'C=c'}, ['A', 'C'], {args: ['-m', 'm']}),
		).toEqual({A: 'none', C: 'c'});
	});

	it('EXP-003 a key keeps the position of its first appearance, with its final value', async () => {
		expect(await expanded({'.env': 'A=env\nREF=${A}', '.env.local': 'A=local'}, ['REF'])).toEqual({
			REF: 'local',
		});
	});

	it('EXTRA-033 a reference sees the process value, even empty', async () => {
		expect(
			await expanded({'.env': 'P=file\nE=file\nA=${P}\nB=${E:-dflt}'}, ['A', 'B', 'P', 'E'], {
				env: {P: 'proc', E: ''},
			}),
		).toEqual({A: 'proc', B: 'dflt', P: 'proc', E: ''});
	});

	it('EXP-004 process variables not in the files can be referenced', async () => {
		expect(await expanded({'.env': 'A=${HOME_X}/x'}, ['A'], {env: {HOME_X: '/h'}})).toEqual({
			A: '/h/x',
		});
	});

	it('EXP-005 a self reference expands to empty', async () => {
		expect(await expanded({'.env': 'A=x${A}y'}, ['A'])).toEqual({A: 'xy'});
	});

	it('EXP-006 a substituted value is expanded again', async () => {
		expect(await expanded({'.env': "A='$B'\nB=b\nC=${A}"}, ['A', 'C'])).toEqual({A: '', C: ''});
		expect(await expanded({'.env': "B=b\nA='$B'\nC=${A}"}, ['A', 'C'])).toEqual({A: 'b', C: 'b'});
	});

	it('EXP-007 JS replace patterns: $$ in a substituted value becomes $', async () => {
		// then the result is scanned again: `$y` is a reference (empty), `$-` is not
		expect(await expanded({'.env': "A='x\\$\\$-y'\nC=${A}"}, ['A', 'C'])).toEqual({
			A: 'x$$-y',
			C: 'x$-y',
		});
		expect(await expanded({'.env': "A='x\\$\\$y'\nC=${A}"}, ['A', 'C'])).toEqual({
			A: 'x$$y',
			C: 'x',
		});
	});

	it('EXP-008 the split(null) quirk: ${AnullB} is ${A-B}', async () => {
		expect(
			await expanded({'.env': 'X=${NOPEnullfallback}\nY=${SETnullz}\nSET=s'}, ['X', 'Y']),
		).toEqual({
			X: 'fallback',
			Y: 'z',
		});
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

	it('EXP-011 ${} with braces inside is not a reference', async () => {
		expect(await expanded({'.env': 'A=x${}y\nB=${{C}}'}, ['A', 'B'])).toEqual({
			A: 'x${}y',
			B: '${{C}}',
		});
	});
});
