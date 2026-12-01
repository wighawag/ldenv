// src/watcher.ts
import watcher, {AsyncSubscription} from '@parcel/watcher';
import path from 'node:path';
import fs from 'node:fs';
import {debounce} from 'lodash-es';

export interface WatcherOptions {
	debounceMs?: number;
	/** Absolute paths of ENV_EXTRA_FILES files, watched by path even when missing */
	extraFiles?: string[];
}

/**
 * Watches .env files and triggers callback on changes
 */
export class EnvFileWatcher {
	private subscriptions: AsyncSubscription[] = [];
	private debouncedCallback: (() => void) | null = null;
	private extraFileWatchers: Map<string, ExtraFileWatch> = new Map();

	/**
	 * Start watching the specified files
	 * @param filePaths - Absolute paths to .env files to watch
	 * @param mode - The resolved mode (e.g., 'development', 'production')
	 * @param onChange - Callback to invoke when any file changes
	 * @param options - Watcher options
	 */
	async watch(
		filePaths: string[],
		mode: string | undefined,
		onChange: () => void,
		options: WatcherOptions = {},
	): Promise<void> {
		const debounceMs = options.debounceMs ?? 200;
		this.debouncedCallback = debounce(onChange, debounceMs);

		// Get unique directories containing the files
		// (extra files are watched by path below, not through their whole folder)
		const extraFiles = new Set((options.extraFiles ?? []).map((p) => path.resolve(p)));
		const directories = new Set<string>();
		for (const filePath of filePaths) {
			if (extraFiles.has(path.resolve(filePath))) continue;
			directories.add(path.dirname(filePath));
		}

		// Also watch for .env files that might be created later
		// (e.g., .env.local might not exist initially)
		const cwd = process.cwd();
		directories.add(cwd);

		// Build watch list: base files + mode-specific files
		const watchedBasenames = new Set(['.env', '.env.local']);
		if (mode && mode !== 'local') {
			watchedBasenames.add(`.env.${mode}`);
			watchedBasenames.add(`.env.${mode}.local`);
		}

		for (const dir of directories) {
			await this.subscribeToDirectory(dir, watchedBasenames);
		}

		this.watchExtraFiles(options.extraFiles ?? []);
	}

	/**
	 * Watch each extra file (ENV_EXTRA_FILES) by its own path, including one that does
	 * not exist yet (nor its folder): its creation, change or removal triggers the callback.
	 * Replaces the previous set, so it can be called again after a reload.
	 */
	watchExtraFiles(filePaths: string[]): void {
		const wanted = new Set(filePaths.map((p) => path.resolve(p)));
		for (const [filePath, w] of this.extraFileWatchers) {
			if (!wanted.has(filePath)) {
				w.close();
				this.extraFileWatchers.delete(filePath);
			}
		}
		for (const filePath of wanted) {
			if (!this.extraFileWatchers.has(filePath)) {
				this.extraFileWatchers.set(
					filePath,
					new ExtraFileWatch(filePath, () => {
						console.log(`[ldenv] ${path.basename(filePath)} changed, reloading...`);
						this.debouncedCallback?.();
					}),
				);
			}
		}
	}

	private async subscribeToDirectory(
		directory: string,
		watchedBasenames: Set<string>,
	): Promise<void> {
		if (!fs.existsSync(directory)) {
			return;
		}

		const subscription = await watcher.subscribe(directory, (err, events) => {
			if (err) {
				console.error('Watcher error:', err);
				return;
			}

			for (const event of events) {
				const basename = path.basename(event.path);
				// Check if this is an .env file we care about (base or mode-specific)
				if (watchedBasenames.has(basename)) {
					console.log(`[ldenv] ${basename} changed, reloading...`);
					this.debouncedCallback?.();
					break; // Only trigger once per batch of events
				}
			}
		});

		this.subscriptions.push(subscription);
	}

	/**
	 * Stop all file watchers
	 */
	async unsubscribe(): Promise<void> {
		for (const subscription of this.subscriptions) {
			await subscription.unsubscribe();
		}
		this.subscriptions = [];
		for (const w of this.extraFileWatchers.values()) {
			w.close();
		}
		this.extraFileWatchers.clear();
	}
}

/**
 * Watches one file by path with a non-recursive fs.watch on its folder, or, while that
 * folder does not exist, on its nearest existing ancestor (re-armed as folders appear
 * or disappear). Non-recursive, so a busy folder beside the file costs nothing.
 */
class ExtraFileWatch {
	private watcher: fs.FSWatcher | undefined;
	private watchedDir: string | undefined;
	private closed = false;

	constructor(
		private readonly filePath: string,
		private readonly onChange: () => void,
	) {
		this.arm();
	}

	private arm(): void {
		if (this.closed) return;
		this.watcher?.close();
		this.watcher = undefined;

		const fileDir = path.dirname(this.filePath);
		let dir = fileDir;
		let child = path.basename(this.filePath);
		while (!isDirectory(dir)) {
			const parent = path.dirname(dir);
			if (parent === dir) return; // no existing ancestor: nothing to watch
			child = path.basename(dir);
			dir = parent;
		}
		this.watchedDir = dir;

		try {
			this.watcher = fs.watch(dir, {persistent: true}, (_event, filename) => {
				if (!isDirectory(dir)) {
					// the watched folder itself went away: watch from a remaining ancestor
					this.arm();
					if (dir === fileDir) this.onChange();
					return;
				}
				const name = filename == null ? undefined : filename.toString();
				if (name !== undefined && name !== child) return;
				if (dir === fileDir) {
					this.onChange();
				} else if (isDirectory(path.join(dir, child))) {
					// a missing folder on the way appeared
					this.arm();
					if (fs.existsSync(this.filePath)) {
						this.onChange();
					}
				}
			});
			this.watcher.on('error', () => {
				// typically the watched folder was removed
				setTimeout(() => this.arm(), 50);
				this.onChange();
			});
		} catch {
			return;
		}

		// the folder may have appeared between the check and the watch
		if (this.watchedDir !== fileDir && isDirectory(path.join(dir, child))) {
			this.arm();
			if (fs.existsSync(this.filePath)) this.onChange();
		}
	}

	close(): void {
		this.closed = true;
		this.watcher?.close();
		this.watcher = undefined;
	}
}

function isDirectory(p: string): boolean {
	try {
		return fs.statSync(p).isDirectory();
	} catch {
		return false;
	}
}
