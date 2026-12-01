/**
 * This module exposes a single function as default export
 *
 * @module dotenv-set
 */

import {parse as dotenvParse} from 'dotenv';
import {expand} from 'dotenv-expand';
import fs from 'node:fs';
import path from 'node:path';
import {lookupFile, lookupMultipleFiles} from './utils';

/**
 * Configuration Options
 */
export type Config = {
	/** The mode will specify which file to load.
	 * by default it will only load `.env` and `.env.local` with `.env.local` taking priority.
	 *
	 * If a specific mode is provided, it will load them in this order (latter one override the earlier ones):
	 * - `.env`
	 * - the files listed in `ENV_EXTRA_FILES`, if declared (in list order)
	 * - `.env.local`
	 * - `.env.<mode>`
	 * - `.env.<mode>.local`
	 *
	 * @remarks if `mode === 'local'` then it will just load `.env` and `env.local`
	 */
	mode?: string;
	/** This let you specify the default mode if no mode are specified explicitly.
	 * By default no mode is set (undefined), which loads only `.env` and `.env.local`. */
	defaultMode?: string;
	/** This let you specify a specific folder to load the .env file from.
	 * By default it use the current directory */
	folder?: string;
	/** This let you specify the env variable it uses to detect the mode, if not specified in the options.
	 * By default it take the mode from the env variable 'MODE'
	 * It can also be a list of string and it will take the first one that is defined
	 */
	useModeEnv?: string | string[];
	defaultEnvFile?: string;
};

type ResolvedConfig = Config;

/**
 * Result from loadEnvWithInfo containing env vars and metadata
 */
export type LoadEnvResult = {
	/** The parsed and expanded environment variables */
	env: Record<string, string>;
	/** Absolute paths of all .env files that were loaded (extra files included, when they exist) */
	loadedFiles: string[];
	/** Absolute paths declared by `ENV_EXTRA_FILES`, in list order, whether they exist or not */
	extraFiles: string[];
	/** The resolved mode that was used (undefined when no mode is configured) */
	mode: string | undefined;
};

const EXTRA_FILES_VAR = 'ENV_EXTRA_FILES';

function hasOwn(obj: object, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Resolve the `ENV_EXTRA_FILES` declaration, read like `ENV_ROOT_FOLDER`:
 * the process env first (paths relative to the current directory), else the
 * current directory's `.env` then `.env.local`, the later winning (paths relative
 * to the declaring file). Returns undefined when nothing declares it.
 */
function resolveExtraFiles(): string[] | undefined {
	let declaration: {value: string; baseDir: string} | undefined;
	if (hasOwn(process.env, EXTRA_FILES_VAR)) {
		declaration = {value: process.env[EXTRA_FILES_VAR] || '', baseDir: process.cwd()};
	} else {
		for (const file of ['.env', '.env.local']) {
			try {
				const parsed = dotenvParse(fs.readFileSync(file, {encoding: 'utf-8'}));
				if (hasOwn(parsed, EXTRA_FILES_VAR)) {
					declaration = {
						value: parsed[EXTRA_FILES_VAR],
						baseDir: path.dirname(path.resolve(file)),
					};
				}
			} catch {}
		}
	}
	if (!declaration) {
		return undefined;
	}
	const {value, baseDir} = declaration;
	return value
		.split(',')
		.map((p) => p.trim())
		.filter((p) => p.length > 0)
		.map((p) => path.resolve(baseDir, p));
}

function readEnvFile(filePath: string): [string, string][] {
	return Object.entries(dotenvParse(fs.readFileSync(filePath)));
}

/**
 * Internal implementation that returns full info
 */
function _loadEnvInternal(config?: Config): LoadEnvResult {
	const resolvedConfig: ResolvedConfig = {...config};
	let {mode, folder, useModeEnv} = resolvedConfig;
	const loadedFiles: string[] = [];
	const extraFilesDeclared = resolveExtraFiles();
	const extraFiles = extraFilesDeclared || [];

	if (!folder) {
		folder = process.env['ENV_ROOT_FOLDER'];
		if (!folder) {
			try {
				const parsed = dotenvParse(fs.readFileSync('.env', {encoding: 'utf-8'}));
				Object.entries(parsed).forEach(function ([key, value]) {
					if (key === 'ENV_ROOT_FOLDER') {
						folder = value;
					}
				});
			} catch {}
			try {
				const parsed2 = dotenvParse(fs.readFileSync('.env.local', {encoding: 'utf-8'}));
				Object.entries(parsed2).forEach(function ([key, value]) {
					if (key === 'ENV_ROOT_FOLDER') {
						folder = value;
					}
				});
			} catch {}
			try {
				folder = fs.readFileSync('.root.env', {encoding: 'utf-8'});
			} catch {}
		}
	}

	const env_root = folder || '.';

	if (!useModeEnv) {
		let mode_env_name = process.env['MODE_ENV'];
		if (!mode_env_name) {
			try {
				const content = lookupFile('.', ['.env'], {rootDir: env_root});
				if (content) {
					const parsed = dotenvParse(content);
					Object.entries(parsed).forEach(function ([key, value]) {
						if (key === 'MODE_ENV') {
							mode_env_name = value;
						}
					});
				}
			} catch {}
			try {
				const content = lookupFile('.', ['.env.local'], {rootDir: env_root});
				if (content) {
					const parsed = dotenvParse(content);
					Object.entries(parsed).forEach(function ([key, value]) {
						if (key === 'MODE_ENV') {
							mode_env_name = value;
						}
					});
				}
			} catch {}
		}
		useModeEnv = mode_env_name || 'MODE';
	}

	if (!mode) {
		if (typeof useModeEnv === 'string') {
			mode = process.env[useModeEnv];
		} else {
			for (const variable of useModeEnv) {
				mode = process.env[variable];
				if (mode) {
					break;
				}
			}
		}
	}

	if (!mode) {
		mode = config?.defaultMode;
	}

	const env: Record<string, string> = {};
	const envFiles = [`.env`, `.env.local`];
	if (config?.defaultEnvFile) {
		envFiles.unshift(config.defaultEnvFile);
	}
	if (mode && mode !== 'local') {
		envFiles.push(`.env.${mode}`, `.env.${mode}.local`);
	}

	function loadStandardFile(file: string): [string, string][] {
		const paths = lookupMultipleFiles('', [file], {
			pathOnly: true,
			rootDir: env_root,
		});
		if (paths.length === 0) return [];
		const result: [string, string][] = [];
		// we reverse the list as we want the first fetch (child) to take precedence
		for (const filePath of paths.reverse()) {
			// Track loaded files (convert to absolute path)
			const absolutePath = path.resolve(filePath);
			if (!loadedFiles.includes(absolutePath)) {
				loadedFiles.push(absolutePath);
			}
			result.push(...readEnvFile(filePath));
		}
		return result;
	}

	// extra files: a missing one is silently ignored
	function loadExtraFiles(): [string, string][] {
		const result: [string, string][] = [];
		for (const filePath of extraFiles) {
			let entries: [string, string][];
			try {
				if (!fs.statSync(filePath).isFile()) continue;
				entries = readEnvFile(filePath);
			} catch {
				continue;
			}
			if (!loadedFiles.includes(filePath)) {
				loadedFiles.push(filePath);
			}
			result.push(...entries);
		}
		return result;
	}

	// Value rank (later wins): [defaultEnvFile], .env, extra files, .env.local, .env.<mode>, .env.<mode>.local
	const baseFileCount = config?.defaultEnvFile ? 2 : 1;
	const rankedEntries: [string, string][] = [];
	let extraEntries: [string, string][] = [];
	envFiles.forEach((file, i) => {
		rankedEntries.push(...loadStandardFile(file));
		if (i === baseFileCount - 1) {
			extraEntries = loadExtraFiles();
			rankedEntries.push(...extraEntries);
		}
	});

	// Key order (what dotenv-expand's progressive expansion follows): the extra files'
	// keys come FIRST, in list order, so a reference in any other file sees them; every
	// other key keeps the position of its first occurrence.
	const merged = new Map<string, string>();
	for (const [key] of extraEntries) {
		if (!merged.has(key)) merged.set(key, '');
	}
	for (const [key, value] of rankedEntries) {
		merged.set(key, value);
	}

	// A key present in the process env wins, even when empty (dotenv-expand 12 only
	// lets a non-empty process value win, and would then overwrite it): keep such keys
	// out of the expansion and put the process values back after it.
	// A declared ENV_EXTRA_FILES is not expanded: it is replaced by its resolved paths below.
	const parsed: Record<string, string> = Object.fromEntries(
		[...merged].filter(
			([key]) => !hasOwn(process.env, key) && !(extraFilesDeclared && key === EXTRA_FILES_VAR),
		),
	);

	expand({parsed});

	for (const key of merged.keys()) {
		env[key] = hasOwn(parsed, key) ? parsed[key] : (process.env[key] ?? '');
	}

	// The child (and a nested ldenv in another folder) gets the resolved absolute paths.
	if (extraFilesDeclared) {
		const absolute = extraFilesDeclared.join(',');
		env[EXTRA_FILES_VAR] = absolute;
		process.env[EXTRA_FILES_VAR] = absolute;
	}

	if (mode !== undefined) {
		if (typeof useModeEnv === 'string') {
			process.env[useModeEnv] = mode;
			env[useModeEnv] = mode;
		} else {
			for (const v of useModeEnv) {
				process.env[v] = mode;
				env[v] = mode;
			}
		}
	}

	return {env, loadedFiles, extraFiles, mode};
}

/**
 * Uses [dotenv](https://github.com/motdotla/dotenv) and [dotenv-expand](https://github.com/motdotla/dotenv-expand) to load additional environment variables from the following files in your environment directory:
 *
 * ```
 * .env                # loaded in all cases
 * .env.local          # loaded in all cases, ignored by git
 * .env.[mode]         # only loaded in specified mode
 * .env.[mode].local   # only loaded in specified mode, ignored by git
 * ```
 *
 * @example
 * ```ts
 * import {loadEnv} from 'ldenv';
 * loadEnv();
 * ```
 * @example
 * ```ts
 * import {loadEnv} from 'ldenv';
 * loadEnv({mode: 'production'});
 * ```
 *
 * @param config - The configuration optiom
 * @returns The parsed env variable
 */
export function loadEnv(config?: Config): Record<string, string> {
	return _loadEnvInternal(config).env;
}

/**
 * Load environment variables and return detailed info including loaded file paths.
 * This is useful for watch mode where you need to know which files to monitor.
 *
 * @example
 * ```ts
 * import {loadEnvWithInfo} from 'ldenv';
 * const {env, loadedFiles, mode} = loadEnvWithInfo();
 * console.log('Loaded files:', loadedFiles);
 * ```
 *
 * @param config - The configuration options
 * @returns Object containing env vars, loaded file paths, and resolved mode
 */
export function loadEnvWithInfo(config?: Config): LoadEnvResult {
	return _loadEnvInternal(config);
}
