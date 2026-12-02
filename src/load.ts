// Which files are read, in which order, and the values they give (spec sections 3
// and 4). The same algorithm as crates/ldenv/src/load.rs; the differential tests
// compare them.

import fs from 'node:fs';
import path from 'node:path';
import {parse, get, type Parsed} from './parse';
import {expand, type Entry} from './expand';

export const OVERRIDE_VAR = 'LDENV_OVERRIDE_FOLDER';
export const BASE_VAR = 'LDENV_BASE_FOLDER';
export const EXTRA_VAR = 'LDENV_EXTRA_FILES';
export const ROOT_VAR = 'ENV_ROOT_FOLDER';
/** the 0.7 name of LDENV_EXTRA_FILES */
export const OLD_EXTRA_VAR = 'ENV_EXTRA_FILES';
export const CONTEXT_VAR = 'LDENV_CONTEXT';

const CONTROL = new Set([OVERRIDE_VAR, BASE_VAR, EXTRA_VAR, ROOT_VAR, OLD_EXTRA_VAR, CONTEXT_VAR]);

/** An error of ldenv (the CLI prints it prefixed `ldenv: ` and exits 2). */
export class LdenvError extends Error {}

export type Context = {mode: string | null; folders: string[]};

/** Parses LDENV_CONTEXT; anything malformed is no context (as in the binary). */
export function parseContext(s: string | undefined): Context | undefined {
	if (s === undefined) return undefined;
	try {
		const c = JSON.parse(s);
		if (typeof c !== 'object' || c === null || Array.isArray(c)) return undefined;
		if (!(c.mode === null || c.mode === undefined || typeof c.mode === 'string')) return undefined;
		const folders = c.folders ?? [];
		if (!Array.isArray(folders) || !folders.every((x: unknown) => typeof x === 'string'))
			return undefined;
		return {mode: typeof c.mode === 'string' ? c.mode : null, folders};
	} catch {
		return undefined;
	}
}

export type LoadOptions = {
	folder: string;
	cwd: string;
	mode: string | undefined;
	modeVars: string[];
	env: Record<string, string>;
	context: Context | undefined;
	defaultEnvFile?: string;
};

export type Loaded = {
	values: [string, string][];
	/** the context to pass to the commands */
	context: Context;
	loadedFiles: string[];
	extraFiles: string[];
	foldersRead: string[];
	watch: string[];
	ignoredLines: [string, number][];
};

type Kind = 0 | 1 | 2 | 3 | 4 | 5; // default, env, extra, local, mode, modeLocal
const K = {Default: 0, Env: 1, Extra: 2, Local: 3, Mode: 4, ModeLocal: 5} as const;

type FolderFiles = {
	folder: string;
	files: {kind: Kind; path: string; parsed: Parsed}[];
	extras: string[];
	overrideFolder?: string;
	baseFolder?: string;
	candidates: string[];
};

function canonicalFolder(p: string): string | undefined {
	try {
		const c = fs.realpathSync(p);
		return fs.statSync(c).isDirectory() ? c : undefined;
	} catch {
		return undefined;
	}
}

function readFile(p: string): string | undefined {
	let stat: fs.Stats;
	try {
		stat = fs.statSync(p);
	} catch {
		return undefined;
	}
	if (!stat.isFile()) return undefined;
	try {
		return fs.readFileSync(p, 'utf8');
	} catch (e: any) {
		throw new LdenvError(`cannot read ${p}: ${e.message}`);
	}
}

function modeFiles(mode: string | undefined): [Kind, string][] {
	const v: [Kind, string][] = [
		[K.Env, '.env'],
		[K.Local, '.env.local'],
	];
	if (mode !== undefined && mode !== 'local') {
		v.push([K.Mode, `.env.${mode}`], [K.ModeLocal, `.env.${mode}.local`]);
	}
	return v;
}

function isFile(p: string): boolean {
	try {
		return fs.statSync(p).isFile();
	} catch {
		return false;
	}
}

export function load(opts: LoadOptions, mode: string | undefined): Loaded {
	const out: Loaded = {
		values: [],
		context: {mode: null, folders: []},
		loadedFiles: [],
		extraFiles: [],
		foldersRead: [],
		watch: [],
		ignoredLines: [],
	};
	const inOuter = (f: string) => opts.context?.folders.includes(f) ?? false;

	// an empty value is no declaration (.env.local can cancel the one of .env)
	const declared = (v: string, file: string, dir: string, value: string): string | undefined => {
		const trimmed = value.trim();
		if (trimmed === '') return undefined;
		const p = path.resolve(dir, trimmed);
		const c = canonicalFolder(p);
		if (c === undefined) throw new LdenvError(`${v} declared in ${file} is not a folder: ${p}`);
		return c;
	};

	// An outer run without a mode read this folder: it did not load the folder's
	// .env.<mode> files this run needs, and its values would hide them.
	const checkModelessOuter = (folder: string) => {
		const ctx = opts.context;
		if (!ctx || mode === undefined || ctx.mode !== null || mode === 'local' || !inOuter(folder))
			return;
		for (const name of [`.env.${mode}`, `.env.${mode}.local`]) {
			const p = path.join(folder, name);
			if (isFile(p)) {
				throw new LdenvError(
					`the outer ldenv ran without a mode, so ${p} was not loaded; give the mode to the outer command`,
				);
			}
		}
	};

	const readFolder = (folder: string, starting: boolean, withDefault: boolean): FolderFiles => {
		const ff: FolderFiles = {folder, files: [], extras: [], candidates: []};
		const names: [Kind, string][] = [];
		if (withDefault && opts.defaultEnvFile) names.push([K.Default, opts.defaultEnvFile]);
		for (const [k, n] of modeFiles(mode)) names.push([k, path.join(folder, n)]);
		for (const [kind, p] of names) {
			if (kind !== K.Default) ff.candidates.push(p);
			const content = readFile(p);
			if (content !== undefined) {
				const parsed = parse(content);
				for (const l of parsed.ignoredLines) out.ignoredLines.push([p, l]);
				ff.files.push({kind, path: p, parsed});
			}
		}
		let extraDecl: [string, string] | undefined;
		for (const {kind, path: p, parsed} of ff.files) {
			if (kind !== K.Env && kind !== K.Local) continue;
			const dir = path.dirname(p);
			if (get(parsed, ROOT_VAR) !== undefined) {
				throw new LdenvError(
					`${p}: ENV_ROOT_FOLDER is replaced by LDENV_OVERRIDE_FOLDER (that folder decides) or LDENV_BASE_FOLDER (that folder fills in)`,
				);
			}
			if (get(parsed, OLD_EXTRA_VAR) !== undefined) {
				throw new LdenvError(`${p}: ENV_EXTRA_FILES is renamed LDENV_EXTRA_FILES`);
			}
			const o = get(parsed, OVERRIDE_VAR);
			if (o !== undefined) ff.overrideFolder = declared(OVERRIDE_VAR, p, dir, o);
			const b = get(parsed, BASE_VAR);
			if (b !== undefined) ff.baseFolder = declared(BASE_VAR, p, dir, b);
			const x = get(parsed, EXTRA_VAR);
			if (x !== undefined) extraDecl = [x, dir];
		}
		// in the environment it is a declaration for a run outside a chain only
		if (
			starting &&
			opts.context === undefined &&
			Object.prototype.hasOwnProperty.call(opts.env, EXTRA_VAR)
		) {
			extraDecl = [opts.env[EXTRA_VAR], opts.cwd];
		}
		if (extraDecl) {
			const [value, dir] = extraDecl;
			ff.extras = value
				.split(',')
				.map((s) => s.trim())
				.filter((s) => s.length > 0)
				.map((s) => path.resolve(dir, s));
			for (const p of ff.extras) {
				const content = readFile(p);
				if (content !== undefined) {
					const parsed = parse(content);
					for (const l of parsed.ignoredLines) out.ignoredLines.push([p, l]);
					ff.files.push({kind: K.Extra, path: p, parsed});
				}
			}
		}
		// stable sort by kind: extras keep list order
		ff.files = ff.files
			.map((f, i) => [f, i] as const)
			.sort((a, b) => a[0].kind - b[0].kind || a[1] - b[1])
			.map(([f]) => f);
		const anyStandard = ff.files.some((f) => f.kind !== K.Default && f.kind !== K.Extra);
		if (anyStandard && !out.foldersRead.includes(folder)) out.foldersRead.push(folder);
		if (!inOuter(folder)) out.watch.push(...ff.candidates, ...ff.extras);
		checkModelessOuter(folder);
		return ff;
	};

	const result = (folder: string, stack: string[], starting: boolean): [string, string][] => {
		if (stack.includes(folder)) {
			throw new LdenvError(`cycle in folder declarations: ${[...stack, folder].join(' -> ')}`);
		}
		stack.push(folder);
		const own = readFolder(folder, starting, starting);
		if (own.overrideFolder !== undefined && own.overrideFolder === own.baseFolder) {
			throw new LdenvError(
				`${own.overrideFolder} is declared both as LDENV_OVERRIDE_FOLDER and LDENV_BASE_FOLDER`,
			);
		}
		const chain: FolderFiles[] = [];
		let base = own.baseFolder;
		let owner = folder;
		while (base !== undefined) {
			const b: string = base;
			if (inOuter(b) && !inOuter(owner)) {
				throw new LdenvError(
					`${b} is this folder's LDENV_BASE_FOLDER, but an outer ldenv already loaded it; run the outer command with ldrun`,
				);
			}
			if (stack.includes(b) || chain.some((c) => c.folder === b)) {
				throw new LdenvError(
					`cycle in folder declarations: ${[...stack, ...chain.map((c) => c.folder), b].join(' -> ')}`,
				);
			}
			const bf = readFolder(b, false, false);
			if (bf.overrideFolder !== undefined) {
				throw new LdenvError(`${b} is a base folder but declares an LDENV_OVERRIDE_FOLDER`);
			}
			base = bf.baseFolder;
			owner = b;
			chain.push(bf);
		}

		const over =
			own.overrideFolder !== undefined ? result(own.overrideFolder, stack, false) : undefined;

		// merged entries: kind first, farthest base first
		const layers = [...chain].reverse();
		layers.push(own);
		const tagged: {kind: Kind; li: number; fi: number; path: string; parsed: Parsed}[] = [];
		layers.forEach((ff, li) =>
			ff.files.forEach((f, fi) =>
				tagged.push({kind: f.kind, li, fi, path: f.path, parsed: f.parsed}),
			),
		);
		tagged.sort((a, b) => a.kind - b.kind || a.li - b.li || a.fi - b.fi);
		const entries: Entry[] = [];
		for (const t of tagged) {
			out.loadedFiles.push(t.path);
			for (const [k, v] of t.parsed.assignments) {
				if (CONTROL.has(k)) continue;
				entries.push({key: k, raw: v});
			}
		}
		for (const ff of layers) out.extraFiles.push(...ff.extras);

		const overMap = new Map(over ?? []);
		const above = (k: string): string | undefined => {
			if (mode !== undefined && opts.modeVars.includes(k)) return mode;
			if (Object.prototype.hasOwnProperty.call(opts.env, k)) return opts.env[k];
			return overMap.get(k);
		};
		const values = expand(entries, above);
		if (over) {
			const have = new Set(values.map(([k]) => k));
			for (const [k, v] of over) if (!have.has(k)) values.push([k, v]);
		}
		stack.pop();
		return values;
	};

	const folder = canonicalFolder(opts.folder) ?? path.resolve(opts.folder);
	out.values = result(folder, [], true);
	const context: Context = {mode: mode ?? null, folders: [...(opts.context?.folders ?? [])]};
	for (const f of out.foldersRead) if (!context.folders.includes(f)) context.folders.push(f);
	out.context = context;
	return out;
}
