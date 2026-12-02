import {describe, it, expect, beforeEach, afterEach} from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {loadEnv, loadEnvWithInfo} from '../../src/index';
import {setupTestEnv, createTempDir, createEnvFile, cleanupTempDir} from '../setup';

setupTestEnv();

// The template's layout: <checkout>/dev/ports.env (committed defaults),
// <checkout>/.localup/env (generated, may be missing), <checkout>/<pkg>/.env.
describe('LDENV_EXTRA_FILES', () => {
	let root: string;
	let pkg: string;

	beforeEach(() => {
		delete process.env.LDENV_EXTRA_FILES;
		root = createTempDir();
		pkg = path.join(root, 'pkg');
		fs.mkdirSync(pkg, {recursive: true});
		process.chdir(pkg);
	});

	afterEach(() => {
		cleanupTempDir(root);
	});

	const TEMPLATE_DECL = 'LDENV_EXTRA_FILES=../dev/ports.env,../.localup/env';

	describe('precedence', () => {
		it('EXTRA-001: .env < extra < .env.local < .env.<mode> < .env.<mode>.local < process env', () => {
			createEnvFile(
				pkg,
				'.env',
				`LDENV_EXTRA_FILES=../extra.env\nA=env\nB=env\nC=env\nD=env\nE=env\nF=env`,
			);
			createEnvFile(root, 'extra.env', 'A=extra\nB=extra\nC=extra\nD=extra\nE=extra\nF=extra');
			createEnvFile(pkg, '.env.local', 'C=local\nD=local\nE=local\nF=local');
			createEnvFile(pkg, '.env.prod', 'D=mode\nE=mode\nF=mode');
			createEnvFile(pkg, '.env.prod.local', 'E=modelocal\nF=modelocal');
			process.env.F = 'process';

			const env = loadEnv({mode: 'prod'});

			expect(env.A).toBe('extra');
			expect(env.B).toBe('extra');
			expect(env.C).toBe('local');
			expect(env.D).toBe('mode');
			expect(env.E).toBe('modelocal');
			expect(env.F).toBe('process');
		});

		it('EXTRA-002: a key only in .env stays, a key only in the extra file is added', () => {
			createEnvFile(pkg, '.env', `LDENV_EXTRA_FILES=../extra.env\nONLY_ENV=1`);
			createEnvFile(root, 'extra.env', 'ONLY_EXTRA=2');

			const env = loadEnv();

			expect(env.ONLY_ENV).toBe('1');
			expect(env.ONLY_EXTRA).toBe('2');
			expect(process.env.ONLY_EXTRA).toBe('2');
		});
	});

	describe('references', () => {
		it('EXTRA-010: ${X:-d} in .env resolves to the extra file value', () => {
			createEnvFile(
				pkg,
				'.env',
				`LDENV_EXTRA_FILES=../extra.env\nURL=http://localhost:\${PORT_RPC:-8545}`,
			);
			createEnvFile(root, 'extra.env', 'PORT_RPC=29280');

			expect(loadEnv().URL).toBe('http://localhost:29280');
		});

		it('EXTRA-011: ${X:-d} in .env.<mode> resolves to the extra file value', () => {
			createEnvFile(pkg, '.env', `LDENV_EXTRA_FILES=../extra.env`);
			createEnvFile(pkg, '.env.localhost', `URL=http://localhost:\${PORT_RPC:-8545}`);
			createEnvFile(root, 'extra.env', 'PORT_RPC=29280');

			expect(loadEnv({mode: 'localhost'}).URL).toBe('http://localhost:29280');
		});

		it('EXTRA-012: ${X} with no default takes the second extra file over the first', () => {
			createEnvFile(pkg, '.env', `${TEMPLATE_DECL}\nURL=http://127.0.0.1:\${PORT_RPC}`);
			createEnvFile(root, 'dev/ports.env', 'PORT_RPC=8545\nPORT_WEB=5173');
			createEnvFile(root, '.localup/env', 'PORT_RPC=29280');

			const env = loadEnv();

			expect(env.URL).toBe('http://127.0.0.1:29280');
			expect(env.PORT_RPC).toBe('29280');
			expect(env.PORT_WEB).toBe('5173');
		});

		it('EXTRA-013: ${X} with no default takes the first extra file when the second is missing', () => {
			createEnvFile(pkg, '.env', `${TEMPLATE_DECL}\nURL=http://127.0.0.1:\${PORT_RPC}`);
			createEnvFile(root, 'dev/ports.env', 'PORT_RPC=8545');

			const env = loadEnv();

			expect(env.URL).toBe('http://127.0.0.1:8545');
		});

		it('EXTRA-014: still resolves when .env defines other keys before the reference', () => {
			createEnvFile(
				pkg,
				'.env',
				`FIRST=a\nSECOND=b\n${TEMPLATE_DECL}\nTHIRD=c\nURL=http://127.0.0.1:\${PORT_RPC}\nFAUCET=//:$PORT_FAUCET`,
			);
			createEnvFile(root, 'dev/ports.env', 'PORT_RPC=8545\nPORT_FAUCET=34010');
			createEnvFile(root, '.localup/env', 'PORT_RPC=29280\nPORT_FAUCET=29282');

			const env = loadEnv();

			expect(env.URL).toBe('http://127.0.0.1:29280');
			expect(env.FAUCET).toBe('//:29282');
			expect(env.FIRST).toBe('a');
		});

		it('EXTRA-015: an extra file beats .env, and a reference sees that final value', () => {
			// .env defines PORT_RPC after its use. Without the seeding, PORT_RPC would keep
			// .env's position (after URL) and URL would be expanded before it, to an empty port.
			createEnvFile(
				pkg,
				'.env',
				`${TEMPLATE_DECL}\nURL=http://127.0.0.1:\${PORT_RPC}\nPORT_RPC=1111`,
			);
			createEnvFile(root, 'dev/ports.env', 'PORT_RPC=8545');

			const env = loadEnv();

			// PORT_RPC's VALUE keeps its rank: the extra file beats .env
			expect(env.PORT_RPC).toBe('8545');
			expect(env.URL).toBe('http://127.0.0.1:8545');
		});

		it('EXTRA-016: references between extra files see the final values', () => {
			createEnvFile(pkg, '.env', `LDENV_EXTRA_FILES=../a.env,../b.env`);
			createEnvFile(root, 'a.env', 'A=1');
			createEnvFile(root, 'b.env', 'B=2\nA=3');

			const env = loadEnv();

			expect(env.A).toBe('3');
			expect(env.B).toBe('2');
		});
	});

	describe('files', () => {
		it('EXTRA-020: a missing extra file is silently ignored', () => {
			createEnvFile(pkg, '.env', `LDENV_EXTRA_FILES=../nope.env,../also/missing.env\nKEY=value`);

			const result = loadEnvWithInfo();

			expect(result.env.KEY).toBe('value');
			expect(result.loadedFiles).toStrictEqual([path.join(pkg, '.env')]);
		});

		it('EXTRA-021: with two extra files the later wins', () => {
			createEnvFile(pkg, '.env', `LDENV_EXTRA_FILES=../a.env,../b.env`);
			createEnvFile(root, 'a.env', 'KEY=a\nONLY_A=a');
			createEnvFile(root, 'b.env', 'KEY=b');

			const env = loadEnv();

			expect(env.KEY).toBe('b');
			expect(env.ONLY_A).toBe('a');
		});

		it('EXTRA-022: paths in .env are relative to the declaring file', () => {
			createEnvFile(pkg, '.env', `LDENV_EXTRA_FILES=../dev/ports.env`);
			createEnvFile(root, 'dev/ports.env', 'PORT_RPC=8545');

			expect(loadEnv().PORT_RPC).toBe('8545');
		});

		it('EXTRA-023: a declaration in .env.local wins over the one in .env', () => {
			createEnvFile(pkg, '.env', `LDENV_EXTRA_FILES=../a.env`);
			createEnvFile(pkg, '.env.local', `LDENV_EXTRA_FILES=../b.env`);
			createEnvFile(root, 'a.env', 'KEY=a');
			createEnvFile(root, 'b.env', 'KEY=b');

			const env = loadEnv();

			expect(env.KEY).toBe('b');
			expect(loadEnvWithInfo().extraFiles).toEqual([path.join(root, 'b.env')]);
		});

		it('EXTRA-024: paths from the process env are relative to the current directory', () => {
			createEnvFile(pkg, '.env', `LDENV_EXTRA_FILES=../a.env`);
			createEnvFile(root, 'a.env', 'KEY=a');
			createEnvFile(pkg, 'sub/b.env', 'KEY=b');
			process.env.LDENV_EXTRA_FILES = 'sub/b.env';

			const env = loadEnv();

			expect(env.KEY).toBe('b');
			expect(process.env.LDENV_EXTRA_FILES).toBe('sub/b.env'); // left as set
		});

		it('EXTRA-025: an empty process LDENV_EXTRA_FILES disables the files declared in .env', () => {
			createEnvFile(pkg, '.env', `LDENV_EXTRA_FILES=../a.env\nKEY=env`);
			createEnvFile(root, 'a.env', 'KEY=a');
			process.env.LDENV_EXTRA_FILES = '';

			const env = loadEnv();

			expect(env.KEY).toBe('env');
			expect(process.env.LDENV_EXTRA_FILES).toBe('');
		});

		it('EXTRA-026: extraFiles lists the absolute paths; LDENV_EXTRA_FILES is not exported', () => {
			createEnvFile(pkg, '.env', TEMPLATE_DECL);

			const info = loadEnvWithInfo();

			expect(info.extraFiles).toEqual([
				path.join(root, 'dev', 'ports.env'),
				path.join(root, '.localup', 'env'),
			]);
			expect(info.env.LDENV_EXTRA_FILES).toBeUndefined();
			expect(process.env.LDENV_EXTRA_FILES).toBeUndefined();
		});

		it('EXTRA-027: loadedFiles includes the extra files that exist, in load order', () => {
			createEnvFile(pkg, '.env', TEMPLATE_DECL);
			createEnvFile(pkg, '.env.local', '');
			createEnvFile(root, 'dev/ports.env', 'PORT_RPC=8545');

			const result = loadEnvWithInfo();

			expect(result.loadedFiles).toStrictEqual([
				path.join(pkg, '.env'),
				path.join(root, 'dev', 'ports.env'),
				path.join(pkg, '.env.local'),
			]);
			expect(result.extraFiles).toStrictEqual([
				path.join(root, 'dev', 'ports.env'),
				path.join(root, '.localup', 'env'),
			]);
		});

		it('EXTRA-029: a declared LDENV_EXTRA_FILES is not expanded', () => {
			createEnvFile(pkg, '.env', 'DIR=dev\nLDENV_EXTRA_FILES=../$DIR/ports.env');
			createEnvFile(root, 'dev/ports.env', 'PORT_RPC=8545');

			const env = loadEnv();

			expect(env.PORT_RPC).toBeUndefined();
			expect(loadEnvWithInfo().extraFiles).toEqual([path.join(root, '$DIR', 'ports.env')]);
		});

		it('EXTRA-028: without a declaration nothing outside the folder is read', () => {
			createEnvFile(pkg, '.env', 'KEY=value');
			createEnvFile(root, '.env', 'PARENT=1');

			const result = loadEnvWithInfo();

			expect(result.env.PARENT).toBeUndefined();
			expect(result.extraFiles).toStrictEqual([]);
			expect(result.env.LDENV_EXTRA_FILES).toBeUndefined();
			expect(process.env.LDENV_EXTRA_FILES).toBeUndefined();
		});
	});

	describe('a key present in the process env wins, even when empty', () => {
		it('EXTRA-030: an empty process value beats a .env value and an extra file value', () => {
			createEnvFile(pkg, '.env', `LDENV_EXTRA_FILES=../extra.env\nA=env\nB=env`);
			createEnvFile(root, 'extra.env', 'B=extra');
			process.env.A = '';
			process.env.B = '';

			const env = loadEnv();

			expect(env.A).toBe('');
			expect(env.B).toBe('');
			expect(process.env.A).toBe('');
			expect(process.env.B).toBe('');
		});

		it('EXTRA-031: an empty process value beats .env.<mode> too (no extra file)', () => {
			createEnvFile(pkg, '.env', 'PUBLIC_IMPERSONATE_ADDRESSES=');
			createEnvFile(pkg, '.env.localhost', 'PUBLIC_IMPERSONATE_ADDRESSES="0xabc"');
			process.env.PUBLIC_IMPERSONATE_ADDRESSES = '';

			const env = loadEnv({mode: 'localhost'});

			expect(env.PUBLIC_IMPERSONATE_ADDRESSES).toBe('');
			expect(process.env.PUBLIC_IMPERSONATE_ADDRESSES).toBe('');
		});

		it('EXTRA-032: a non-empty process value is kept as is, not expanded', () => {
			createEnvFile(pkg, '.env', 'KEY=file\nOTHER=x');
			process.env.KEY = '$OTHER';

			const env = loadEnv();

			expect(env.KEY).toBe('$OTHER');
		});

		it('EXTRA-033: a reference to a key present in the process env sees the process value', () => {
			createEnvFile(pkg, '.env', `LDENV_EXTRA_FILES=../extra.env\nURL=http://h:\${PORT_RPC}`);
			createEnvFile(root, 'extra.env', 'PORT_RPC=8545');
			process.env.PORT_RPC = '1234';

			expect(loadEnv().URL).toBe('http://h:1234');
		});
	});
});
