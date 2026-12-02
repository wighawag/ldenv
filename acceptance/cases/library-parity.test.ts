// The CLI and the JavaScript library (which stays JS) must agree: for each fixture
// folder of the repo (jolly-roger's real .env files included) and each of its modes,
// the environment the CLI gives its command equals process.env after the library's
// loadEnv({mode}) in a Node process with the same cwd and environment.
// The library is the built dist/index.cjs (pnpm build), run in a child process.
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {REPO_ROOT, probeOf, sandbox} from '../harness/ldenv.js';

const FIXTURES = path.join(REPO_ROOT, 'test', 'fixtures');
const LIBRARY = path.join(REPO_ROOT, 'dist', 'index.cjs');

const dirs = [
	'jolly-roger-main/contracts',
	'jolly-roger-main/web',
	'basic',
	'expansion',
	'modes',
	'mode-env',
	'nested',
	'nested/child',
	'root-folder',
];

function modesOf(dir: string): (string | undefined)[] {
	const modes = new Set<string | undefined>([undefined]);
	for (const file of fs.readdirSync(dir)) {
		const m = /^\.env\.(.+)$/.exec(file);
		if (m && m[1] !== 'local' && !m[1].endsWith('.local')) modes.add(m[1]);
	}
	return [...modes];
}

describe('CLI == library on the repo fixtures', () => {
	for (const dir of dirs) {
		const abs = path.join(FIXTURES, dir);
		for (const mode of modesOf(abs)) {
			it(`LIB-001 ${dir} (mode: ${mode ?? 'none'})`, async () => {
				const s = sandbox();
				const env = s.env({});
				const r = await s.run([...(mode ? ['-m', mode] : []), 'probe'], {cwd: abs});
				const script =
					`const {loadEnv} = require(${JSON.stringify(LIBRARY)});\n` +
					`try { loadEnv(${mode ? JSON.stringify({mode}) : ''}); }\n` +
					`catch (e) { process.stdout.write(JSON.stringify({error: e.message})); process.exit(0); }\n` +
					`process.stdout.write(JSON.stringify(process.env));\n`;
				const lib = JSON.parse(
					execFileSync(process.execPath, ['-e', script], {cwd: abs, env}).toString(),
				);
				if (r.code !== 0) {
					expect(r.stderr).toBe(`ldenv: ${lib.error}\n`);
				} else {
					expect(lib.error).toBeUndefined();
					// the library does not write LDENV_CONTEXT (it is not an outer run)
					const cli = {...probeOf(r).env};
					delete cli.LDENV_CONTEXT;
					expect(cli).toEqual(lib);
				}
			});
		}
	}
});
