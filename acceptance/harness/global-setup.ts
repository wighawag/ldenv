import {existsSync} from 'node:fs';
import {ldenvBinary} from './ldenv.js';

export default function setup() {
	const bin = ldenvBinary();
	if (!existsSync(bin)) {
		throw new Error(`LDENV_CMD: ${bin} does not exist (build it: cargo build --release)`);
	}
	console.log(`ldenv acceptance: ${bin}`);
}
