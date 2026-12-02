#!/usr/bin/env node
// The command ldenv runs in most cases: prints what it received as one JSON line
// on stdout (argv, the whole environment, pid and ppid), then exits 0.
// PROBE_OUT=<file> writes the JSON there instead (stdout stays free).
// PROBE_EXIT=<n> exits with code n.
const fs = require('node:fs');

// process.env hides some names (integer-like ones such as `1`): read the real
// environment block where the OS exposes it.
function environment() {
	try {
		const env = {};
		for (const entry of fs.readFileSync('/proc/self/environ', 'utf8').split('\0')) {
			if (!entry) continue;
			const i = entry.indexOf('=');
			// defineProperty: a plain assignment of __proto__ would not create a key
			Object.defineProperty(env, entry.slice(0, i), {
				value: entry.slice(i + 1),
				enumerable: true,
				writable: true,
				configurable: true,
			});
		}
		return env;
	} catch {
		return {...process.env};
	}
}

const report = JSON.stringify({
	argv: process.argv.slice(2),
	env: environment(),
	pid: process.pid,
	ppid: process.ppid,
	cwd: process.cwd(),
});
if (process.env.PROBE_OUT) {
	fs.writeFileSync(process.env.PROBE_OUT, report);
} else {
	process.stdout.write(report + '\n');
}
process.exit(Number(process.env.PROBE_EXIT || 0));
