import {existsSync} from 'node:fs';
import {ldenvCommand, IMPL} from './ldenv.js';

export default function setup() {
	const [command, ...args] = ldenvCommand();
	for (const token of [command, ...args]) {
		if (token.startsWith('/') && !existsSync(token)) {
			throw new Error(
				`LDENV_CMD: ${token} does not exist (build first: pnpm build for the TypeScript CLI)`,
			);
		}
	}
	console.log(`ldenv acceptance: ${[command, ...args].join(' ')} (impl: ${IMPL})`);
}
