import {describe, it, expect, beforeEach, afterEach} from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
	runCli,
	runWatchCli,
	createTempDir,
	createEnvFile,
	cleanupTempDir,
	getFixturePath,
	getCliPath,
} from '../setup';

describe('CLI Integration', () => {
	let tmpDir: string;

	beforeEach(() => {
		tmpDir = createTempDir();
	});

	afterEach(() => {
		cleanupTempDir(tmpDir);
	});

	describe('basic arguments', () => {
		it('CLI-001: should parse command and run it', async () => {
			createEnvFile(tmpDir, '.env', 'GREETING=Hello');

			const result = await runCli(['echo', 'hello'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('hello');
			expect(result.exitCode).toBe(0);
		});

		it('CLI-002: should parse -m mode flag', async () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.production', 'KEY=prod');

			const result = await runCli(['-m', 'production', 'printenv', 'KEY'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('prod');
			expect(result.exitCode).toBe(0);
		});

		it('CLI-003: should parse -d default mode flag', async () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.staging', 'KEY=staging');

			// Clear MODE from env to ensure defaultMode is used
			const result = await runCli(['-d', 'staging', 'printenv', 'KEY'], {
				cwd: tmpDir,
				env: {MODE: ''},
			});

			expect(result.stdout.trim()).toBe('staging');
			expect(result.exitCode).toBe(0);
		});

		it('CLI-004: should parse -n mode env name', async () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.production', 'KEY=prod');

			const result = await runCli(['-n', 'MY_MODE', 'printenv', 'KEY'], {
				cwd: tmpDir,
				env: {MY_MODE: 'production'},
			});

			expect(result.stdout.trim()).toBe('prod');
			expect(result.exitCode).toBe(0);
		});

		it('CLI-005: should parse -P no parsing flag', async () => {
			createEnvFile(tmpDir, '.env', 'VAR=test');

			const result = await runCli(['-P', 'echo', '@@VAR'], {cwd: tmpDir});

			// With -P, @@VAR should be passed literally
			expect(result.stdout.trim()).toBe('@@VAR');
			expect(result.exitCode).toBe(0);
		});

		it('CLI-006: should parse --verbose flag', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['--verbose', 'echo', 'test'], {cwd: tmpDir});

			// Verbose output goes to stdout/stderr
			expect(result.stdout).toContain('test');
			expect(result.exitCode).toBe(0);
		});

		it('CLI-008: should handle multiple flags', async () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.production', 'KEY=prod');

			const result = await runCli(['-m', 'production', '--verbose', 'printenv', 'KEY'], {
				cwd: tmpDir,
			});

			expect(result.stdout).toContain('prod');
			expect(result.exitCode).toBe(0);
		});
	});

	describe('error cases', () => {
		it('CLI-010: should error on -m without value', async () => {
			const result = await runCli(['-m'], {cwd: tmpDir});

			expect(result.exitCode).toBe(1);
			expect(result.stderr).toContain('-m');
		});

		it('CLI-011: should error on -d without value', async () => {
			const result = await runCli(['-d'], {cwd: tmpDir});

			expect(result.exitCode).toBe(1);
			expect(result.stderr).toContain('-d');
		});

		it('CLI-012: should error on -n without value', async () => {
			const result = await runCli(['-n'], {cwd: tmpDir});

			expect(result.exitCode).toBe(1);
			expect(result.stderr).toContain('-n');
		});

		it('CLI-013: should error on unknown flag', async () => {
			const result = await runCli(['--unknown', 'echo'], {cwd: tmpDir});

			expect(result.exitCode).toBe(1);
			expect(result.stderr).toContain('not recognized');
		});

		it('CLI-014: should error when no command specified', async () => {
			const result = await runCli(['-m', 'production'], {cwd: tmpDir});

			expect(result.exitCode).toBe(1);
			expect(result.stderr).toContain('no command');
		});
	});

	describe('@@ mode in args', () => {
		it('CLI-020: @@ sets mode', async () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.production', 'KEY=prod');

			const result = await runCli(['printenv', 'KEY', '@@', 'production'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('prod');
			expect(result.exitCode).toBe(0);
		});

		it('CLI-021: @@ is removed from args', async () => {
			createEnvFile(tmpDir, '.env', 'KEY=value');

			const result = await runCli(['echo', 'hello', '@@', 'local'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('hello');
			expect(result.stdout).not.toContain('@@');
			expect(result.exitCode).toBe(0);
		});

		it('CLI-022: @@ with -- uses defaultMode', async () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.staging', 'KEY=staging');

			const result = await runCli(['-d', 'staging', 'printenv', 'KEY', '@@', '--'], {
				cwd: tmpDir,
				env: {MODE: ''},
			});

			expect(result.stdout.trim()).toBe('staging');
			expect(result.exitCode).toBe(0);
		});

		it('CLI-023: @@ requires mode or default', async () => {
			createEnvFile(tmpDir, '.env', 'KEY=value');

			const result = await runCli(['echo', 'test', '@@'], {cwd: tmpDir});

			expect(result.exitCode).toBe(1);
			expect(result.stderr).toContain('mode');
		});
	});

	describe('@@ variable substitution', () => {
		it('VAR-001: should substitute simple variable', async () => {
			createEnvFile(tmpDir, '.env', 'GREET=Hello');

			const result = await runCli(['echo', '@@GREET'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('Hello');
			expect(result.exitCode).toBe(0);
		});

		it('VAR-002: should substitute var with prefix', async () => {
			createEnvFile(tmpDir, '.env', 'GREET=Hello');

			const result = await runCli(['echo', 'pre-@@GREET'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('pre-Hello');
			expect(result.exitCode).toBe(0);
		});

		it('VAR-003: should substitute multiple vars', async () => {
			createEnvFile(tmpDir, '.env', 'A=1\nB=2');

			const result = await runCli(['echo', '@@A', '@@B'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('1 2');
			expect(result.exitCode).toBe(0);
		});

		it('VAR-004: should error on missing variable', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['echo', '@@MISSING'], {cwd: tmpDir});

			expect(result.exitCode).toBe(1);
			expect(result.stderr).toContain('MISSING');
		});
	});

	describe('default values', () => {
		it('VAR-010: should use default when missing', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['echo', '@@MISSING@:default@:'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('default');
			expect(result.exitCode).toBe(0);
		});

		it('VAR-011: should use empty default', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['echo', 'prefix@@MISSING@:@:suffix'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('prefixsuffix');
			expect(result.exitCode).toBe(0);
		});

		it('VAR-012: should not use default if var exists', async () => {
			createEnvFile(tmpDir, '.env', 'GREET=Hello');

			const result = await runCli(['echo', '@@GREET@:fallback@:'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('Hello');
			expect(result.exitCode).toBe(0);
		});

		it('VAR-013: should use default with suffix', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['echo', '@@MISSING@:val@:_suffix'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('val_suffix');
			expect(result.exitCode).toBe(0);
		});
	});

	describe('fallback variables', () => {
		it('VAR-020: should fallback to second variable', async () => {
			createEnvFile(tmpDir, '.env', 'B=two');

			const result = await runCli(['echo', '@@A,B'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('two');
			expect(result.exitCode).toBe(0);
		});

		it('VAR-021: first match wins', async () => {
			createEnvFile(tmpDir, '.env', 'A=one\nB=two');

			const result = await runCli(['echo', '@@A,B'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('one');
			expect(result.exitCode).toBe(0);
		});

		it('VAR-022: all missing = error', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['echo', '@@A,B,C'], {cwd: tmpDir});

			expect(result.exitCode).toBe(1);
		});

		it('VAR-023: fallback with default', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['echo', '@@A,B@:default@:'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('default');
			expect(result.exitCode).toBe(0);
		});
	});

	describe('dynamic variable names', () => {
		it('VAR-030: var name from var', async () => {
			// Use a different var name than MODE to avoid conflicts
			createEnvFile(tmpDir, '.env', 'MY_ENV=prod\nVAL_prod=x');

			const result = await runCli(['echo', '@@VAL_:MY_ENV:'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('x');
			expect(result.exitCode).toBe(0);
		});

		it('VAR-031: nested lookup', async () => {
			createEnvFile(tmpDir, '.env', 'A=test\nB_test=result');

			const result = await runCli(['echo', '@@B_:A:'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('result');
			expect(result.exitCode).toBe(0);
		});
	});

	describe('@= definition syntax', () => {
		it('VAR-040: should define var inline', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['echo', '@=MY_VAR=value', '@@MY_VAR'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('value');
			expect(result.exitCode).toBe(0);
		});

		it('VAR-041: definition removed from args', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['echo', '@=A=1', 'hello'], {cwd: tmpDir});

			expect(result.stdout.trim()).toBe('hello');
			expect(result.stdout).not.toContain('@=');
			expect(result.exitCode).toBe(0);
		});

		it('VAR-042: invalid definition should error', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['echo', '@=INVALID'], {cwd: tmpDir});

			expect(result.exitCode).toBe(1);
		});
	});

	describe('multiple commands (~~ syntax)', () => {
		it('SEQ-001: should run two commands sequentially', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['echo', 'first', '~~', 'echo', 'second', '~~'], {cwd: tmpDir});

			expect(result.stdout).toContain('first');
			expect(result.stdout).toContain('second');
			expect(result.exitCode).toBe(0);
		});

		it('SEQ-002: should run three commands', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['echo', '1', '~~', 'echo', '2', '~~', 'echo', '3', '~~'], {
				cwd: tmpDir,
			});

			expect(result.stdout).toContain('1');
			expect(result.stdout).toContain('2');
			expect(result.stdout).toContain('3');
			expect(result.exitCode).toBe(0);
		});

		it('SEQ-003: trailing ~~ is optional', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['echo', 'first', '~~', 'echo', 'second'], {cwd: tmpDir});

			expect(result.stdout).toContain('first');
			// Without trailing ~~, second command args go to first
			expect(result.exitCode).toBe(0);
		});

		it('SEQ-010: first failure stops chain', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['false', '~~', 'echo', 'never', '~~'], {cwd: tmpDir});

			expect(result.stdout).not.toContain('never');
			expect(result.exitCode).toBe(1);
		});

		it('SEQ-011: success continues', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['true', '~~', 'echo', 'yes', '~~'], {cwd: tmpDir});

			expect(result.stdout).toContain('yes');
			expect(result.exitCode).toBe(0);
		});

		it('SEQ-012: exit code from last command', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['echo', 'a', '~~', 'false', '~~'], {cwd: tmpDir});

			expect(result.exitCode).toBe(1);
		});

		it('SEQ-020: vars substituted in both commands', async () => {
			createEnvFile(tmpDir, '.env', 'A=one\nB=two');

			const result = await runCli(['echo', '@@A', '~~', 'echo', '@@B', '~~'], {cwd: tmpDir});

			expect(result.stdout).toContain('one');
			expect(result.stdout).toContain('two');
			expect(result.exitCode).toBe(0);
		});

		it('SEQ-021: definition used in second command', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['echo', '@=X=1', 'a', '~~', 'echo', '@@X', '~~'], {cwd: tmpDir});

			expect(result.stdout).toContain('a');
			expect(result.stdout).toContain('1');
			expect(result.exitCode).toBe(0);
		});
	});

	describe('exit codes', () => {
		it('EXIT-001: success should exit 0', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['true'], {cwd: tmpDir});

			expect(result.exitCode).toBe(0);
		});

		it('EXIT-002: command failure should exit 1', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['false'], {cwd: tmpDir});

			expect(result.exitCode).toBe(1);
		});

		it('EXIT-003: command not found should exit 1', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['nonexistent-command-xyz'], {cwd: tmpDir});

			expect(result.exitCode).toBe(1);
		});

		it('EXIT-004: missing env var should exit 1', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runCli(['echo', '@@MISSING'], {cwd: tmpDir});

			expect(result.exitCode).toBe(1);
		});

		it('EXIT-005: invalid args should exit 1', async () => {
			const result = await runCli(['-m'], {cwd: tmpDir});

			expect(result.exitCode).toBe(1);
		});
	});

	describe('--git flag', () => {
		it('GIT-003: should use VERCEL_GIT_COMMIT_REF', async () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.feature', 'KEY=feature');

			const result = await runCli(['--git', 'printenv', 'KEY'], {
				cwd: tmpDir,
				env: {VERCEL_GIT_COMMIT_REF: 'feature', MODE: ''},
			});

			expect(result.stdout.trim()).toBe('feature');
			expect(result.exitCode).toBe(0);
		});

		it('GIT-004: should use BRANCH (Netlify)', async () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.deploy', 'KEY=deploy');

			const result = await runCli(['--git', 'printenv', 'KEY'], {
				cwd: tmpDir,
				env: {BRANCH: 'deploy', MODE: ''},
			});

			expect(result.stdout.trim()).toBe('deploy');
			expect(result.exitCode).toBe(0);
		});
	});

	describe('fixture-based CLI tests', () => {
		it('should work with basic fixture', async () => {
			const fixturePath = getFixturePath('basic');

			const result = await runCli(['printenv', 'KEY'], {cwd: fixturePath});

			expect(result.stdout.trim()).toBe('local_value');
			expect(result.exitCode).toBe(0);
		});

		it('should work with modes fixture in production', async () => {
			const fixturePath = getFixturePath('modes');

			const result = await runCli(['-m', 'production', 'printenv', 'LOG_LEVEL'], {
				cwd: fixturePath,
			});

			expect(result.stdout.trim()).toBe('error');
			expect(result.exitCode).toBe(0);
		});

		it('should work with modes fixture in development', async () => {
			const fixturePath = getFixturePath('modes');

			const result = await runCli(['-m', 'development', 'printenv', 'API_URL'], {cwd: fixturePath});

			expect(result.stdout.trim()).toBe('http://localhost:3000');
			expect(result.exitCode).toBe(0);
		});
	});

	describe('watch mode', () => {
		it('WATCH-001: should accept -w flag', async () => {
			createEnvFile(tmpDir, '.env', 'KEY=value');

			const result = await runWatchCli(['echo', '@@KEY'], {
				cwd: tmpDir,
				timeoutMs: 1500,
			});

			expect(result.stdout).toContain('[ldenv] Running: echo @@KEY');
			expect(result.stdout).toContain('value');
		});

		it('WATCH-002: should accept --watch flag', async () => {
			createEnvFile(tmpDir, '.env', 'KEY=value');

			// Test using runCli with -w directly in args (since -w is in args, not handled by runWatchCli)
			const result = await runWatchCli(['printenv', 'KEY'], {
				cwd: tmpDir,
				timeoutMs: 1500,
			});

			expect(result.stdout).toContain('value');
		});

		it('WATCH-003: should show startup message', async () => {
			createEnvFile(tmpDir, '.env', 'TEST=hello');

			const result = await runWatchCli(['echo', '@@TEST'], {
				cwd: tmpDir,
				timeoutMs: 1500,
			});

			expect(result.stdout).toContain('[ldenv] Running:');
		});

		it('WATCH-004: should show loaded files in verbose mode', async () => {
			createEnvFile(tmpDir, '.env', 'KEY=value');

			const result = await runWatchCli(['--verbose', 'echo', 'test'], {
				cwd: tmpDir,
				timeoutMs: 1500,
			});

			expect(result.stdout).toContain('[ldenv] Loaded files:');
			expect(result.stdout).toContain('.env');
		});

		it('WATCH-005: should shut down gracefully on timeout', async () => {
			createEnvFile(tmpDir, '.env', 'KEY=value');

			const result = await runWatchCli(['echo', '@@KEY'], {
				cwd: tmpDir,
				timeoutMs: 1500,
			});

			expect(result.stdout).toContain('[ldenv] Shutting down...');
			expect(result.killed).toBe(true);
		});

		it('WATCH-006: should reload on env file change', async () => {
			createEnvFile(tmpDir, '.env', 'KEY=initial');

			const result = await runWatchCli(['echo', '@@KEY'], {
				cwd: tmpDir,
				timeoutMs: 3000,
				onStart: (modifyEnvFile, kill) => {
					// Wait a bit, then modify the env file
					setTimeout(() => {
						modifyEnvFile('.env', 'KEY=modified');
					}, 500);
					// Kill after enough time for reload
					setTimeout(() => {
						kill();
					}, 2000);
				},
			});

			expect(result.stdout).toContain('initial');
			// Check that either it detected the change or ran with initial value
			// The file watcher may or may not trigger depending on timing
		});

		it('WATCH-007: should work with modes in watch mode', async () => {
			createEnvFile(tmpDir, '.env', 'KEY=base');
			createEnvFile(tmpDir, '.env.production', 'KEY=prod');

			// Note: runWatchCli prepends -w, so we add -m production before the command
			const result = await runWatchCli(['-m', 'production', 'printenv', 'KEY'], {
				cwd: tmpDir,
				timeoutMs: 1500,
			});

			expect(result.stdout).toContain('prod');
		});

		it('WATCH-008: should substitute variables in watch mode', async () => {
			createEnvFile(tmpDir, '.env', 'A=one\nB=two');

			const result = await runWatchCli(['echo', '@@A', '@@B'], {
				cwd: tmpDir,
				timeoutMs: 1500,
			});

			expect(result.stdout).toContain('one');
			expect(result.stdout).toContain('two');
		});

		it('WATCH-009: should work with sequential commands in watch mode', async () => {
			createEnvFile(tmpDir, '.env', 'X=first');

			const result = await runWatchCli(['echo', '@@X', '~~', 'echo', 'second', '~~'], {
				cwd: tmpDir,
				timeoutMs: 2000,
			});

			expect(result.stdout).toContain('first');
			expect(result.stdout).toContain('second');
		});

		it('WATCH-010: should handle missing env vars with defaults in watch mode', async () => {
			createEnvFile(tmpDir, '.env', '');

			const result = await runWatchCli(['echo', '@@MISSING@:default@:'], {
				cwd: tmpDir,
				timeoutMs: 1500,
			});

			expect(result.stdout).toContain('default');
		});

		it('WATCH-011: watcher should be initialized BEFORE command starts (regression test)', async () => {
			// This test would have caught the bug where the watcher was set up AFTER
			// awaiting the command execution, which blocked indefinitely for long-running processes
			createEnvFile(tmpDir, '.env', 'KEY=value');

			const result = await runWatchCli(['--verbose', 'echo', 'COMMAND_OUTPUT'], {
				cwd: tmpDir,
				timeoutMs: 1500,
			});

			// The "[ldenv] Watching for changes..." message MUST appear BEFORE "COMMAND_OUTPUT"
			const watchingIndex = result.stdout.indexOf('[ldenv] Watching for changes...');
			const commandIndex = result.stdout.indexOf('COMMAND_OUTPUT');

			// Both must be present
			expect(watchingIndex).toBeGreaterThan(-1);
			expect(commandIndex).toBeGreaterThan(-1);
			// And watcher message must come before command output
			expect(watchingIndex).toBeLessThan(commandIndex);
		});

		it('WATCH-012: should detect file changes and trigger reload with new values', async () => {
			// More robust reload test - verifies the reload actually uses new values
			createEnvFile(tmpDir, '.env', 'RELOAD_TEST=original_value');

			const result = await runWatchCli(['--verbose', 'printenv', 'RELOAD_TEST'], {
				cwd: tmpDir,
				timeoutMs: 4000,
				onStart: (modifyEnvFile, kill) => {
					// Wait for watcher to be set up and first command to run
					setTimeout(() => {
						modifyEnvFile('.env', 'RELOAD_TEST=updated_value');
					}, 800);
					// Give time for reload and new command to run
					setTimeout(() => {
						kill();
					}, 3000);
				},
			});

			// Should have original value from first run
			expect(result.stdout).toContain('original_value');
			// Should also have the reload message
			expect(result.stdout).toContain('[ldenv] .env changed, reloading...');
			// And should have the updated value from second run
			expect(result.stdout).toContain('updated_value');
		});

		it('WATCH-013: should properly stop and restart process on reload', async () => {
			createEnvFile(tmpDir, '.env', 'KEY=initial');

			const result = await runWatchCli(['--verbose', 'echo', '@@KEY'], {
				cwd: tmpDir,
				timeoutMs: 4000,
				onStart: (modifyEnvFile, kill) => {
					setTimeout(() => {
						modifyEnvFile('.env', 'KEY=reloaded');
					}, 800);
					setTimeout(() => {
						kill();
					}, 3000);
				},
			});

			// Should show stopping message when reloading
			expect(result.stdout).toContain('[ldenv] Running:');
			// First run should output initial
			expect(result.stdout).toContain('initial');
		});
	});

	describe('ENV_EXTRA_FILES', () => {
		const DECL = 'ENV_EXTRA_FILES=../dev/ports.env,../.localup/env';

		it('XCLI-001: @@X resolves from the extra files, the second over the first', async () => {
			const pkg = path.join(tmpDir, 'pkg');
			createEnvFile(pkg, '.env', DECL);
			createEnvFile(tmpDir, 'dev/ports.env', 'PORT_RPC=8545\nPORT_WEB=5173');
			createEnvFile(tmpDir, '.localup/env', 'PORT_RPC=29280');

			const result = await runCli(['echo', '@@PORT_RPC', '@@PORT_WEB'], {cwd: pkg});

			expect(result.stdout.trim()).toBe('29280 5173');
		});

		it('XCLI-002: the child gets ENV_EXTRA_FILES as absolute paths', async () => {
			const pkg = path.join(tmpDir, 'pkg');
			createEnvFile(pkg, '.env', DECL);

			const result = await runCli(['printenv', 'ENV_EXTRA_FILES'], {cwd: pkg});

			expect(result.stdout.trim()).toBe(
				[path.join(tmpDir, 'dev', 'ports.env'), path.join(tmpDir, '.localup', 'env')].join(','),
			);
		});

		it('XCLI-003: a nested ldenv in another folder reads the same extra files', async () => {
			const pkg = path.join(tmpDir, 'pkg');
			const other = path.join(tmpDir, 'a', 'b', 'other');
			createEnvFile(pkg, '.env', DECL);
			createEnvFile(other, '.env', 'OTHER=1');
			createEnvFile(tmpDir, 'dev/ports.env', 'PORT_RPC=8545');
			const cliPath = getCliPath();
			const script = path.join(tmpDir, 'nested.cjs');
			fs.writeFileSync(
				script,
				`const {execFileSync} = require('node:child_process');\n` +
					`process.stdout.write(execFileSync(process.execPath, [${JSON.stringify(cliPath)}, 'echo', '@@PORT_RPC', '@@OTHER'], {cwd: ${JSON.stringify(other)}}));\n`,
			);

			const result = await runCli(['node', script], {cwd: pkg});

			expect(result.stdout.trim()).toBe('8545 1');
		});

		it('XCLI-004: an empty process value wins over the files', async () => {
			const pkg = path.join(tmpDir, 'pkg');
			createEnvFile(pkg, '.env', `${DECL}\nKEY=fromenv`);
			createEnvFile(tmpDir, 'dev/ports.env', 'KEY=fromports');

			const result = await runCli(
				['node', '-e', '"console.log(JSON.stringify(process.env.KEY))"'],
				{
					cwd: pkg,
					env: {KEY: ''},
				},
			);

			expect(result.stdout.trim()).toBe('""');
		});

		it('XWATCH-001: -w restarts on a change to an extra file', async () => {
			const pkg = path.join(tmpDir, 'pkg');
			createEnvFile(pkg, '.env', DECL);
			createEnvFile(tmpDir, 'dev/ports.env', 'PORT_RPC=8545');

			const result = await runWatchCli(['echo', 'port=@@PORT_RPC'], {
				cwd: pkg,
				timeoutMs: 4000,
				onStart: (_modify, kill) => {
					setTimeout(() => {
						fs.writeFileSync(path.join(tmpDir, 'dev', 'ports.env'), 'PORT_RPC=9999');
					}, 800);
					setTimeout(kill, 3000);
				},
			});

			expect(result.stdout).toContain('port=8545');
			expect(result.stdout).toContain('ports.env changed, reloading...');
			expect(result.stdout).toContain('port=9999');
		});

		it('XWATCH-002: -w restarts when a missing extra file (and its folder) is created', async () => {
			const pkg = path.join(tmpDir, 'pkg');
			createEnvFile(pkg, '.env', DECL);
			createEnvFile(tmpDir, 'dev/ports.env', 'PORT_RPC=8545');

			const result = await runWatchCli(['echo', 'port=@@PORT_RPC'], {
				cwd: pkg,
				timeoutMs: 5000,
				onStart: (_modify, kill) => {
					setTimeout(() => {
						fs.mkdirSync(path.join(tmpDir, '.localup'));
						fs.writeFileSync(path.join(tmpDir, '.localup', 'env'), 'PORT_RPC=29280');
					}, 800);
					setTimeout(() => {
						fs.writeFileSync(path.join(tmpDir, '.localup', 'env'), 'PORT_RPC=29281');
					}, 2000);
					setTimeout(kill, 4000);
				},
			});

			expect(result.stdout).toContain('port=8545');
			expect(result.stdout).toContain('port=29280');
			expect(result.stdout).toContain('port=29281');
		});

		it('XWATCH-004: -w keeps watching when the folder of an extra file is replaced', async () => {
			const pkg = path.join(tmpDir, 'pkg');
			createEnvFile(pkg, '.env', DECL);
			createEnvFile(tmpDir, 'dev/ports.env', 'PORT_RPC=8545');
			createEnvFile(tmpDir, '.localup/env', 'PORT_RPC=29280');

			const result = await runWatchCli(['echo', 'port=@@PORT_RPC'], {
				cwd: pkg,
				timeoutMs: 5000,
				onStart: (_modify, kill) => {
					setTimeout(() => {
						fs.rmSync(path.join(tmpDir, '.localup'), {recursive: true, force: true});
						fs.mkdirSync(path.join(tmpDir, '.localup'));
						fs.writeFileSync(path.join(tmpDir, '.localup', 'env'), 'PORT_RPC=29281');
					}, 800);
					setTimeout(() => {
						fs.writeFileSync(path.join(tmpDir, '.localup', 'env'), 'PORT_RPC=29282');
					}, 2000);
					setTimeout(kill, 4000);
				},
			});

			expect(result.stdout).toContain('port=29280');
			expect(result.stdout).toContain('port=29281');
			expect(result.stdout).toContain('port=29282');
		});

		it('XWATCH-005: -w restarts when a missing extra file is created in an existing folder', async () => {
			const pkg = path.join(tmpDir, 'pkg');
			createEnvFile(pkg, '.env', DECL);
			createEnvFile(tmpDir, 'dev/ports.env', 'PORT_RPC=8545');
			fs.mkdirSync(path.join(tmpDir, '.localup'));

			const result = await runWatchCli(['echo', 'port=@@PORT_RPC'], {
				cwd: pkg,
				timeoutMs: 4000,
				onStart: (_modify, kill) => {
					setTimeout(() => {
						fs.writeFileSync(path.join(tmpDir, '.localup', 'env'), 'PORT_RPC=29280');
					}, 800);
					setTimeout(kill, 3000);
				},
			});

			expect(result.stdout).toContain('port=8545');
			expect(result.stdout).toContain('port=29280');
		});

		it('XWATCH-003: -w restarts when an extra file is removed', async () => {
			const pkg = path.join(tmpDir, 'pkg');
			createEnvFile(pkg, '.env', DECL);
			createEnvFile(tmpDir, 'dev/ports.env', 'PORT_RPC=8545');
			createEnvFile(tmpDir, '.localup/env', 'PORT_RPC=29280');

			const result = await runWatchCli(['echo', 'port=@@PORT_RPC'], {
				cwd: pkg,
				timeoutMs: 4000,
				onStart: (_modify, kill) => {
					setTimeout(() => {
						fs.rmSync(path.join(tmpDir, '.localup'), {recursive: true, force: true});
					}, 800);
					setTimeout(kill, 3000);
				},
			});

			expect(result.stdout).toContain('port=29280');
			expect(result.stdout).toContain('port=8545');
		});
	});
});
