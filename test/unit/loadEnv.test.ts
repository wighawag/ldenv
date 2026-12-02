import {describe, it, expect, beforeEach, afterEach} from 'vitest';
import {loadEnv, loadEnvWithInfo} from '../../src/index';
import {setupTestEnv, createTempDir, createEnvFile, cleanupTempDir, getFixturePath} from '../setup';
import path from 'node:path';

setupTestEnv();

describe('loadEnv', () => {
	let tmpDir: string;

	beforeEach(() => {
		tmpDir = createTempDir();
		process.chdir(tmpDir);
	});

	afterEach(() => {
		cleanupTempDir(tmpDir);
	});

	describe('basic loading', () => {
		it('LE-001: should load basic .env file', () => {
			createEnvFile(tmpDir, '.env', 'KEY=value');

			const result = loadEnv();

			expect(result.KEY).toBe('value');
			expect(process.env.KEY).toBe('value');
		});

		it('LE-002: should prioritize .env.local over .env', () => {
			createEnvFile(tmpDir, '.env', 'KEY=from-env');
			createEnvFile(tmpDir, '.env.local', 'KEY=from-local');

			const result = loadEnv();

			expect(result.KEY).toBe('from-local');
		});

		it('LE-003: should return object with all loaded vars', () => {
			createEnvFile(tmpDir, '.env', 'A=1\nB=2\nC=3');

			const result = loadEnv();

			expect(result).toMatchObject({A: '1', B: '2', C: '3'});
		});

		it('LE-004: should work with empty config (defaults)', () => {
			createEnvFile(tmpDir, '.env', 'DEFAULT_KEY=default_value');

			const result = loadEnv({folder: '.'});

			expect(result.DEFAULT_KEY).toBe('default_value');
			// No mode configured → MODE is left unset
			expect(result.MODE).toBeUndefined();
		});
	});

	describe('mode-based loading', () => {
		it('LE-010: should load mode-specific file', () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.production', 'KEY=prod');

			const result = loadEnv({mode: 'production'});

			expect(result.KEY).toBe('prod');
		});

		it('LE-011: should follow correct priority order', () => {
			createEnvFile(tmpDir, '.env', 'A=1\nB=1\nC=1\nD=1');
			createEnvFile(tmpDir, '.env.local', 'B=2\nC=2\nD=2');
			createEnvFile(tmpDir, '.env.production', 'C=3\nD=3');
			createEnvFile(tmpDir, '.env.production.local', 'D=4');

			const result = loadEnv({mode: 'production'});

			expect(result.A).toBe('1'); // from .env
			expect(result.B).toBe('2'); // from .env.local
			expect(result.C).toBe('3'); // from .env.production
			expect(result.D).toBe('4'); // from .env.production.local
		});

		it('LE-012: mode "local" only loads base files', () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.local', 'KEY=local');
			createEnvFile(tmpDir, '.env.production', 'KEY=prod');

			const result = loadEnv({mode: 'local'});

			expect(result.KEY).toBe('local');
		});

		it('LE-013: no mode configured leaves MODE unset', () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.production', 'KEY=prod');

			const result = loadEnv({folder: '.'});

			expect(result.KEY).toBe('base');
			expect(result.MODE).toBeUndefined();
		});

		it('LE-014: should use custom default mode', () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.staging', 'KEY=staging');

			const result = loadEnv({defaultMode: 'staging', folder: '.'});

			expect(result.KEY).toBe('staging');
		});

		it('LE-015: should read mode from environment', () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.production', 'KEY=prod');
			process.env.MODE = 'production';

			const result = loadEnv();

			expect(result.KEY).toBe('prod');
		});

		it('LE-016: should use useModeEnv custom variable', () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.staging', 'KEY=staging');
			process.env.MY_MODE = 'staging';

			const result = loadEnv({useModeEnv: 'MY_MODE'});

			expect(result.KEY).toBe('staging');
		});

		it('LE-017: should use useModeEnv array fallback', () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.development', 'KEY=dev');
			process.env.SECOND_MODE = 'development';

			const result = loadEnv({useModeEnv: ['FIRST_MODE', 'SECOND_MODE']});

			expect(result.KEY).toBe('dev');
		});
	});

	describe('variable expansion', () => {
		it('LE-020: should expand $VAR syntax', () => {
			createEnvFile(tmpDir, '.env', 'A=hello\nB=$A world');

			const result = loadEnv();

			expect(result.B).toBe('hello world');
		});

		it('LE-021: should expand ${VAR} syntax', () => {
			createEnvFile(tmpDir, '.env', 'A=hello\nB=${A}_suffix');

			const result = loadEnv();

			expect(result.B).toBe('hello_suffix');
		});

		it('LE-022: should handle escaped dollar sign', () => {
			createEnvFile(tmpDir, '.env', 'KEY=test\\$foo');

			const result = loadEnv();

			expect(result.KEY).toBe('test$foo');
		});

		it('LE-023: undefined var expands to empty', () => {
			createEnvFile(tmpDir, '.env', 'B=$UNDEFINED');

			const result = loadEnv();

			expect(result.B).toBe('');
		});

		it('LE-024: should support chain expansion', () => {
			createEnvFile(tmpDir, '.env', 'A=val\nB=$A\nC=$B');

			const result = loadEnv();

			expect(result.C).toBe('val');
		});
	});

	describe('folder declarations', () => {
		it('LE-030: should load the given folder', () => {
			const envDir = path.join(tmpDir, 'env-dir');
			createEnvFile(envDir, '.env', 'KEY=from_folder');
			const result = loadEnv({folder: envDir});
			expect(result.KEY).toBe('from_folder');
		});

		it('LE-031: LDENV_OVERRIDE_FOLDER: that folder decides', () => {
			const child = path.join(tmpDir, 'child');
			createEnvFile(tmpDir, '.env', 'SHARED=root');
			createEnvFile(child, '.env', 'LDENV_OVERRIDE_FOLDER=..\nSHARED=child\nOWN=child');
			process.chdir(child);
			const result = loadEnv();
			expect(result.SHARED).toBe('root');
			expect(result.OWN).toBe('child');
		});

		it('LE-032: LDENV_BASE_FOLDER: the package wins for the same kind', () => {
			const child = path.join(tmpDir, 'child');
			createEnvFile(tmpDir, '.env', 'SHARED=root\nONLY_ROOT=r');
			createEnvFile(child, '.env', 'LDENV_BASE_FOLDER=..\nSHARED=child');
			process.chdir(child);
			const result = loadEnv();
			expect(result.SHARED).toBe('child');
			expect(result.ONLY_ROOT).toBe('r');
		});

		it('LE-033: ENV_ROOT_FOLDER is an error', () => {
			createEnvFile(tmpDir, '.env', 'ENV_ROOT_FOLDER=..');
			expect(() => loadEnv()).toThrow(/ENV_ROOT_FOLDER is replaced by LDENV_OVERRIDE_FOLDER/);
		});
	});

	describe('mode variable', () => {
		it('LE-040: modeVar names the mode variable', () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.production', 'KEY=prod');
			process.env.DEPLOY_CTX = 'production';
			expect(loadEnv({modeVar: 'DEPLOY_CTX'}).KEY).toBe('prod');
		});

		it('LE-041: MODE_ENV has no meaning any more', () => {
			createEnvFile(tmpDir, '.env', 'MODE_ENV=MY_DEPLOY_MODE');
			createEnvFile(tmpDir, '.env.staging', 'KEY=staging');
			process.env.MY_DEPLOY_MODE = 'staging';
			expect(loadEnv().KEY).toBeUndefined();
		});

		it('LE-042: should fallback to MODE', () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.production', 'KEY=prod');
			process.env.MODE = 'production';
			expect(loadEnv().KEY).toBe('prod');
		});

		it('LE-043: inside a chain that read files, another mode throws', () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			process.env.LDENV_CONTEXT = JSON.stringify({mode: 'sepolia', folders: ['/x'], extra: []});
			expect(() => loadEnv({mode: 'localhost'})).toThrow(
				/mode localhost conflicts with the mode sepolia/,
			);
			expect(loadEnvWithInfo().mode).toBe('sepolia');
		});
	});

	describe('fixture-based tests', () => {
		it('should load from basic fixture', () => {
			process.chdir(getFixturePath('basic'));

			const result = loadEnv();

			expect(result.KEY).toBe('local_value'); // .env.local takes priority
			expect(result.SECRET).toBe('secret123');
			expect(result.GREETING).toBe('Hello');
		});

		it('should load mode from modes fixture', () => {
			process.chdir(getFixturePath('modes'));

			const result = loadEnv({mode: 'production'});

			expect(result.APP_NAME).toBe('MyApp');
			expect(result.LOG_LEVEL).toBe('error');
			expect(result.API_URL).toBe('https://api.prod.example.com');
		});

		it('should handle expansion from expansion fixture', () => {
			// Use unique variable names to avoid conflicts
			createEnvFile(
				tmpDir,
				'.env',
				'MY_BASE=https://example.com\nMY_API=$MY_BASE/api\nMY_FULL=${MY_BASE}/v1/endpoint\nMY_ESCAPED=test\\$literal',
			);

			const result = loadEnv({folder: tmpDir});

			expect(result.MY_BASE).toBe('https://example.com');
			expect(result.MY_API).toBe('https://example.com/api');
			expect(result.MY_FULL).toBe('https://example.com/v1/endpoint');
			expect(result.MY_ESCAPED).toBe('test$literal');
		});
	});
});
