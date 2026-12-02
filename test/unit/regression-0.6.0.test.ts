import {describe, it, expect} from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {loadEnvWithInfo} from '../../src/index';
import {loadEnvWithInfo as loadEnvWithInfo060} from 'ldenv-0.6.0';
import {getFixturePath} from '../setup';

// Regression guard: with no LDENV_EXTRA_FILES and no folder declaration, every value
// ldenv resolves, and every value it leaves in process.env, must be byte-identical to
// what ldenv 0.6.0 gives (0.7 changed the expansion library, 0.8 the expansion rules).
// (test/fixtures/root-folder uses ENV_ROOT_FOLDER, an error since 0.8.)
//
// test/fixtures/jolly-roger-main holds every .env* file of jolly-roger `main`
// at 2b9971bc89bb034d65e72034ddc0992289ed309a, copied verbatim.

type Loader = typeof loadEnvWithInfo060;

type Snapshot = {
	env: Record<string, string>;
	processEnv: Record<string, string | undefined>;
	loadedFiles: string[];
	mode: string | undefined;
};

const CLEARED = ['MODE', 'MODE_ENV', 'ENV_ROOT_FOLDER', 'LDENV_EXTRA_FILES', 'LDENV_CONTEXT'];

function snapshot(dir: string, mode: string | undefined, loader: Loader): Snapshot {
	const savedEnv = {...process.env};
	const savedCwd = process.cwd();
	for (const key of CLEARED) {
		delete process.env[key];
	}
	const before = new Set(Object.keys(process.env));
	try {
		process.chdir(dir);
		const result = loader(mode ? {mode} : undefined);
		const processEnv: Record<string, string | undefined> = {};
		for (const key of Object.keys(process.env)) {
			// LDENV_CONTEXT is new in 0.8 (the chain marker)
			if (key !== 'LDENV_CONTEXT' && (!before.has(key) || key in result.env)) {
				processEnv[key] = process.env[key];
			}
		}
		return {
			env: {...result.env},
			processEnv,
			loadedFiles: result.loadedFiles,
			mode: result.mode,
		};
	} finally {
		process.chdir(savedCwd);
		for (const key of Object.keys(process.env)) {
			if (!(key in savedEnv)) {
				delete process.env[key];
			}
		}
		Object.assign(process.env, savedEnv);
	}
}

function modesOf(dir: string): (string | undefined)[] {
	const modes = new Set<string | undefined>([undefined]);
	for (const file of fs.readdirSync(dir)) {
		const m = /^\.env\.(.+)$/.exec(file);
		if (m && m[1] !== 'local' && !m[1].endsWith('.local')) {
			modes.add(m[1]);
		}
	}
	return [...modes];
}

const dirs = [
	'jolly-roger-main/contracts',
	'jolly-roger-main/web',
	'basic',
	'expansion',
	'modes',
	'mode-env',
	'nested',
	'nested/child',
];

describe('regression: identical to ldenv 0.6.0 without LDENV_EXTRA_FILES', () => {
	for (const dir of dirs) {
		const abs = getFixturePath(dir);
		for (const mode of modesOf(abs)) {
			it(`${dir} (mode: ${mode ?? 'none'})`, () => {
				const expected = snapshot(abs, mode, loadEnvWithInfo060);
				const actual = snapshot(abs, mode, loadEnvWithInfo);
				expect(Object.keys(expected.env).length).toBeGreaterThan(0);
				expect(JSON.stringify(actual.env)).toBe(JSON.stringify(expected.env));
				expect(actual.processEnv).toStrictEqual(expected.processEnv);
				expect(actual.loadedFiles).toStrictEqual(expected.loadedFiles);
				expect(actual.mode).toBe(expected.mode);
			});
		}
	}

	it('covers every .env* file of the jolly-roger fixture', () => {
		const files = ['contracts', 'web'].flatMap((d) =>
			fs.readdirSync(getFixturePath(`jolly-roger-main/${d}`)).map((f) => path.join(d, f)),
		);
		expect(files.sort()).toStrictEqual(['contracts/.env', 'web/.env', 'web/.env.localhost']);
	});
});
