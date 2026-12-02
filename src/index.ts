/**
 * Load `.env` files by mode (spec: spec/ldenv.md, section 8). The same rules as the
 * `ldenv` command, which is a native binary; this is the library for code that loads
 * its environment itself (a `hardhat.config.ts`, a server's entry point).
 *
 * @module ldenv
 */

import path from 'node:path';
import {CycleError} from './expand';
import {load, parseContext, LdenvError, CONTEXT_VAR, EXTRA_VAR, type Context} from './load';

export {LdenvError};

/** Internal: the line parser, for the differential tests. */
export {parse as _parse} from './parse';

/** Configuration options */
export type Config = {
	/** The mode: selects `.env.<mode>` and `.env.<mode>.local`. */
	mode?: string;
	/** The mode when neither `mode`, an outer ldenv, nor the mode variable gives one. */
	defaultMode?: string;
	/**
	 * The variable(s) that carry the mode (default `MODE`). With a list, the first
	 * non-empty one gives the mode, and the mode is written to all of them.
	 */
	modeVar?: string | string[];
	/** Alias of `modeVar` (ldenv 0.7). */
	useModeEnv?: string | string[];
	/** The folder whose files are loaded (default: the current directory). */
	folder?: string;
	/** A file loaded below `.env`. */
	defaultEnvFile?: string;
};

/** Result from loadEnvWithInfo */
export type LoadEnvResult = {
	/** The values the files give (environment values where the environment has the key) */
	env: Record<string, string>;
	/** Absolute paths of the files read, in precedence order */
	loadedFiles: string[];
	/** Absolute paths declared by `ENV_EXTRA_FILES`, whether they exist or not */
	extraFiles: string[];
	/** Folders at least one file was read from */
	folders: string[];
	/** The resolved mode (undefined when none) */
	mode: string | undefined;
};

/** Internal: the computation without side effects, for the differential tests. */
export function computeEnv(config: Config & {env: Record<string, string>; cwd: string}) {
	const modeVarsOpt = config.modeVar ?? config.useModeEnv ?? 'MODE';
	const modeVars = typeof modeVarsOpt === 'string' ? [modeVarsOpt] : modeVarsOpt;
	const env = config.env;
	const context: Context | undefined = parseContext(env[CONTEXT_VAR]);
	let mode: string | undefined;
	if (config.mode !== undefined && config.mode !== '') {
		if (
			context &&
			context.folders.length > 0 &&
			context.mode !== null &&
			context.mode !== config.mode
		) {
			throw new LdenvError(
				`mode ${config.mode} conflicts with the mode ${context.mode} of the outer ldenv (which read files from ${context.folders[0]}); run it outside, or unset LDENV_CONTEXT`,
			);
		}
		mode = config.mode;
	} else if (context && context.mode !== null) {
		mode = context.mode;
	} else {
		for (const v of modeVars) {
			if (env[v]) {
				mode = env[v];
				break;
			}
		}
		if (mode === undefined && config.defaultMode) mode = config.defaultMode;
	}
	const folder = path.resolve(config.cwd, config.folder ?? '.');
	try {
		const loaded = load(
			{
				folder,
				cwd: config.cwd,
				mode,
				modeVars,
				env,
				context,
				defaultEnvFile: config.defaultEnvFile
					? path.resolve(config.cwd, config.defaultEnvFile)
					: undefined,
			},
			mode,
		);
		const newContext: Context = {
			mode: mode ?? null,
			folders: [...(context?.folders ?? [])],
			extra: context?.extra ?? [],
		};
		for (const f of loaded.foldersRead)
			if (!newContext.folders.includes(f)) newContext.folders.push(f);
		if (loaded.extraExport) newContext.extra = loaded.extraExport;
		return {loaded, mode, modeVars, context: newContext};
	} catch (e) {
		if (e instanceof CycleError) throw new LdenvError(e.message);
		throw e;
	}
}

/**
 * Loads the files and returns detailed info. Writes the values into `process.env`
 * (keys already present are left as they are), the mode variable(s) and
 * `LDENV_CONTEXT`.
 */
export function loadEnvWithInfo(config?: Config): LoadEnvResult {
	const env: Record<string, string> = {};
	for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
	const {loaded, mode, modeVars, context} = computeEnv({...config, env, cwd: process.cwd()});
	const values: Record<string, string> = {};
	for (const [k, v] of loaded.values) {
		values[k] = v;
		if (!Object.prototype.hasOwnProperty.call(process.env, k)) process.env[k] = v;
	}
	if (loaded.extraExport) {
		const joined = loaded.extraExport.join(',');
		values[EXTRA_VAR] = joined;
		process.env[EXTRA_VAR] = joined;
	}
	if (mode !== undefined) {
		for (const v of modeVars) {
			process.env[v] = mode;
			values[v] = mode;
		}
	}
	process.env[CONTEXT_VAR] = JSON.stringify(context);
	return {
		env: values,
		loadedFiles: loaded.loadedFiles,
		extraFiles: loaded.extraFiles,
		folders: loaded.foldersRead,
		mode,
	};
}

/**
 * Loads `.env`, `ENV_EXTRA_FILES`, `.env.local`, `.env.<mode>`, `.env.<mode>.local`
 * (and the declared override / base folders), writes the values into `process.env`
 * (the environment wins) and returns them.
 *
 * @example
 * ```ts
 * import {loadEnv} from 'ldenv';
 * loadEnv({defaultMode: 'localhost'});
 * ```
 */
export function loadEnv(config?: Config): Record<string, string> {
	return loadEnvWithInfo(config).env;
}
