'use strict';
// The `ldenv` and `ldrun` commands of the npm package: find the native binary that
// npm installed for this platform (an optional dependency such as `@ldenv/linux-x64`)
// and run it.
//
// On Linux and macOS the binary REPLACES this Node process (`process.execve`,
// Node >= 22.15 / 23.11): nothing of Node stays in memory and signals go straight
// to the command. Elsewhere (Windows, older Node) it runs as a child process, with
// signals forwarded and its exit status passed on.

const path = require('node:path');

module.exports = function launch(name) {
	const fail = (message) => {
		console.error(`${name}: ${message}`);
		process.exit(2);
	};

	function binaryPath() {
		const override = process.env[`${name.toUpperCase()}_BINARY`];
		if (override) return override;
		let packages;
		try {
			// `<platform> <arch>` -> package name, written by scripts/npm-packages.mjs
			packages = require('./packages.json');
		} catch {
			fail(
				'this ldenv package has no native binaries (a development checkout: build them with cargo).',
			);
		}
		const key = `${process.platform} ${process.arch}`;
		const pkg = packages[key];
		if (!pkg) {
			fail(
				`no prebuilt binary for ${key}. Download one from https://github.com/wighawag/ldenv/releases or build it with cargo.`,
			);
		}
		let dir;
		try {
			dir = path.dirname(require.resolve(`${pkg}/package.json`));
		} catch {
			fail(
				`the package ${pkg} (the binary for ${key}) is not installed. Reinstall ldenv without --omit=optional / --no-optional.`,
			);
		}
		return path.join(dir, 'bin', process.platform === 'win32' ? `${name}.exe` : name);
	}

	const binary = binaryPath();
	const args = process.argv.slice(2);

	if (process.platform !== 'win32' && typeof process.execve === 'function') {
		process.execve(binary, [binary, ...args], process.env);
	}

	const {spawn} = require('node:child_process');
	const child = spawn(binary, args, {stdio: 'inherit'});
	if (process.platform === 'win32') {
		// the console delivers Ctrl+C / Ctrl+Break to the command (and to ldenv) itself:
		// this process only waits (killing ldenv here would orphan the command)
		for (const signal of ['SIGINT', 'SIGBREAK']) process.on(signal, () => {});
	} else {
		for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) {
			process.on(signal, () => child.kill(signal));
		}
	}
	child.on('error', (error) => fail(error.message));
	child.on('exit', (code, signal) => {
		if (signal) {
			for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) process.removeAllListeners(s);
			process.kill(process.pid, signal);
		} else {
			process.exit(code ?? 1);
		}
	});
};
