// Spec section 5.2: the forms survive the shells that run package.json scripts.
//
// pnpm and npm run scripts with `sh -c` (cmd on Windows). On macOS and NixOS
// `sh` is bash, which brace-expands an unquoted `{a,b}`; Debian's dash does not.
// Every case runs a script through each shell found on this machine, with
// `npm_lifecycle_script` set to the script as pnpm and npm do.
// LDENV_TEST_SHELLS (colon-separated paths) adds shells, e.g. a dash or zsh
// that is not on PATH.
import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {probeOf, sandbox} from '../harness/ldenv.js';

function which(name: string): string | undefined {
	for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
		const p = path.join(dir, name);
		try {
			fs.accessSync(p, fs.constants.X_OK);
			return p;
		} catch {}
	}
	return undefined;
}

type Shell = {label: string; exec: string[]};

function shells(): Shell[] {
	const out: Shell[] = [];
	const seen = new Set<string>();
	const add = (label: string, exec: string[]) => {
		const key = exec.join(' ');
		if (!seen.has(key)) {
			seen.add(key);
			out.push({label, exec});
		}
	};
	if (fs.existsSync('/bin/sh')) add(`sh (${fs.realpathSync('/bin/sh')})`, ['/bin/sh', '-c']);
	const bash = which('bash');
	if (bash) {
		add('bash', [bash, '-c']);
		add('bash --posix', [bash, '--posix', '-c']);
	}
	// zsh always reads /etc/zshenv, which resets PATH on NixOS: the script
	// runs through eval after PATH is restored
	const flags = (p: string) =>
		path.basename(p) === 'zsh' ? ['-f', '-c', 'PATH=$LDENV_TEST_PATH; eval "$1"', 'zsh'] : ['-c'];
	for (const name of ['dash', 'zsh', 'mksh']) {
		const p = which(name);
		if (p) add(name, [p, ...flags(p)]);
	}
	for (const p of (process.env.LDENV_TEST_SHELLS ?? '').split(':').filter(Boolean)) {
		add(path.basename(p), [p, ...flags(p)]);
	}
	return out;
}

const SHELLS = shells();

/** runs `script` through the shell as pnpm does: `sh -c script`, npm_lifecycle_script set */
async function viaShell(shell: Shell, script: string, files: Record<string, string> = {}) {
	const s = sandbox();
	for (const [f, c] of Object.entries(files)) s.write(f, c);
	const PATH = s.env({}).PATH;
	return s.run([script], {
		exec: shell.exec,
		env: {npm_lifecycle_script: script, LDENV_TEST_PATH: PATH},
	});
}

describe.each(SHELLS)('through $label (spec 5.2)', (shell) => {
	it('SHELL-001 every form arrives as written, unquoted', async () => {
		const script =
			'ldenv -m localhost probe @@{NOPE/B} @@{MODE==localhost/memory:+in} @@{MODE!=localhost:+out}' +
			' @@~NOPE @@~{MODE!=localhost:+--skip-simulation} @@...F @@{X:-d} @@{NOPE:-@@{B:-z}}' +
			' x@@MODE.db @@{ETH_NODE_URI_@@MODE/ETH_NODE_URI:-}';
		const r = await viaShell(shell, script, {
			'.env': 'B=b\nF="-a -b"\nETH_NODE_URI_localhost=http://l',
		});
		expect(r.stderr).toBe('');
		expect(probeOf(r).argv).toEqual([
			'b',
			'in',
			'',
			'-a',
			'-b',
			'd',
			'b',
			'xlocalhost.db',
			'http://l',
		]);
	});

	it('SHELL-002 an unquoted comma inside @@{...} in the script is an error, whatever the shell', async () => {
		for (const word of ['@@{NOPE:-a,b}', '@@{A,B}', '@@{MODE==a,b:+t}', 'x@@~{NOPE:+@@{Y:-1,2}}']) {
			const r = await viaShell(shell, `ldenv probe ${word} @@ sepolia`);
			expect(r.code, word).toBe(2);
			expect(r.stdout).toBe('');
			expect(r.stderr).toBe(
				`ldenv: the package.json script has a comma inside @@{...} in ${JSON.stringify(word)}: ` +
					'sh splits that argument where sh is bash (macOS, NixOS); ' +
					'quote it, or separate names and values with /\n',
			);
		}
		// ldrun too
		const r = await viaShell(shell, 'ldrun probe @@{NOPE:-a,b}');
		expect(r.code).toBe(2);
		expect(r.stderr).toMatch(/^ldrun: the package\.json script has a comma inside @@\{\.\.\.\}/);
	});

	it('SHELL-003 a quoted or escaped comma, and braces without @@, are fine', async () => {
		const script =
			`true x{a,b} && ldenv probe "@@{NOPE:-a,b}" '@@{NOPE:-c,d}' @@{NOPE:-e\\,f}` +
			` "x@@{NOPE:-g,h}"y`;
		const r = await viaShell(shell, script);
		expect(r.stderr).toBe('');
		expect(probeOf(r).argv).toEqual(['a,b', 'c,d', 'e,f', 'xg,hy']);
	});
});

describe('outside package.json scripts (spec 5.2)', () => {
	it('SHELL-004 without npm_lifecycle_script there is no script check', async () => {
		const s = sandbox();
		const r = await s.run(['probe', '@@{NOPE:-a,b}']);
		expect(r.stderr).toBe('');
		expect(probeOf(r).argv).toEqual(['a,b']);
	});

	it('SHELL-005 the 0.9 forms are errors that name the new ones', async () => {
		const cases: [string, string][] = [
			['@@{A,B}', 'names are separated by /, not , (sh splits a comma inside {...})'],
			['@@{X_@@MODE,X}', 'names are separated by /, not , (sh splits a comma inside {...})'],
			['@@{MODE==a,b:+t}', 'values are separated by /, not , (sh splits a comma inside {...})'],
			['@@?X', '@@? is now @@~ (drop the argument when empty)'],
			['--f=@@?{X:-d}', '@@? is now @@~ (drop the argument when empty)'],
			['@@*X', '@@* is now @@... (split the value into arguments)'],
		];
		for (const [arg, reason] of cases) {
			const s = sandbox();
			const r = await s.run(['-m', 'm', 'probe', arg]);
			expect(r.code, arg).toBe(2);
			expect(r.stderr).toBe(`ldenv: in ${JSON.stringify(arg)}: ${reason}\n`);
		}
	});
});
