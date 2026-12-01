import {join} from 'node:path';
import {defineConfig} from 'vitest/config';

export default defineConfig({
	test: {
		include: ['cases/**/*.test.ts'],
		environment: 'node',
		// every case runs ldenv as a process; watch cases wait for restarts
		testTimeout: 20_000,
		hookTimeout: 20_000,
		globalSetup: [join(import.meta.dirname, './harness/global-setup.ts')],
	},
});
