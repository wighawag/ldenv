# Changelog

## 0.7.0

### New: `ENV_EXTRA_FILES`

- `ENV_EXTRA_FILES` declares more env files to load: a comma-separated list of paths, read like `ENV_ROOT_FOLDER` (the process environment first, else the command folder's `.env`, then `.env.local`, the later winning). Each path is relative to the declaring file, or to the current directory when it comes from the process environment. A missing file is silently ignored.
- The files rank above `.env` and below `.env.local` (a later file overrides an earlier one); the process environment stays highest.
- Their keys come FIRST in the expansion order, so a `${X}` in `.env` (or any other file) sees their values (see "Variable expansion" in the README).
- ldenv passes `ENV_EXTRA_FILES` on to its command as the ABSOLUTE paths it resolved, so a nested ldenv in another folder reads the same files.
- `ldenv -w` watches each listed file by its own path, including one that does not exist yet (nor its folder), and restarts the command when such a file is created, changed or removed.
- `loadEnvWithInfo()` returns `extraFiles` (the resolved paths, existing or not); `loadedFiles` includes the extra files that were loaded.
- Without `ENV_EXTRA_FILES`, nothing changes in which files are read: only the command's folder, unless `ENV_ROOT_FOLDER`.

### Breaking: dotenv-expand 10 to 12

ldenv now uses dotenv-expand `^12` (was `^10`). For the `.env` files of a typical project nothing changes (a regression test checks that ldenv 0.7.0 resolves the same values as 0.6.0 for every `.env*` file of jolly-roger), but these points of dotenv-expand 11 and 12 can change a value:

- **An inline default no longer beats a value defined in a file.** In 10, `${X:-d}` resolved to `d` whenever `X` was not in the process environment, even when another file defined `X`. In 12 it resolves to the file's value when `X` is defined earlier in the expansion order (always the case for the keys of `ENV_EXTRA_FILES`).
- **Expansion is progressive.** A reference only sees the process environment and the keys that come EARLIER (in the order of their first appearance across the loaded files). In 10 a reference to a key defined later (for example in `.env.<mode>`, referenced from `.env`) resolved to that key's value; in 12 it resolves to the default, or to an empty string.
- **Values from the process environment are no longer expanded**: a process value containing `$` is used as is.
- **`${X-default}` (dash without colon), `${X:+alt}` and `${X+alt}` are supported** (added in 11 and 12), so a variable NAME containing `-` can no longer be referenced.

### Kept: a key present in the process environment wins, even when empty

dotenv-expand 12 only lets a NON-empty process value win, and then writes the file's value into the process environment. ldenv keeps the 0.6.0 rule instead: a key PRESENT in the process environment wins over every file even when its value is empty (`PUBLIC_WALLET_HOST= ldenv vite build` builds with an empty `PUBLIC_WALLET_HOST`), and its process value is left untouched. A reference to such a key sees the empty value.

### Other

- Test fixtures: `test/fixtures/basic/.env.local` is now committed (it was ignored by `*.local`, so two fixture tests failed on a fresh clone).
