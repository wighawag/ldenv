# Changelog

## Unreleased

- Watch mode: when the terminal hangs up, ldenv ends (dying of SIGHUP) even when the command handled the hangup and exited with a code, as vite does. ldenv makes the command's group the terminal's foreground group, so the hangup's SIGHUP reaches the command and not ldenv; 0.8.1 covered only a command that dies of the signal. Before, `ldenv -w vite dev` in a zellij pane running `pnpm` left ldenv and the pnpm and shell parents waiting for it after `zellij kill-session`.

## 0.10.0

### Breaking: no form needs quoting in a shell

pnpm and npm run `package.json` scripts with `sh`. On macOS and NixOS that `sh` is bash, which brace-expands an unquoted `{a,b}`, so `@@{A,B}` reached ldenv as the two arguments `@@A @@B`. Debian's `sh` (dash) leaves it whole, so the same script worked on one machine and failed on another. `?` and `*` are glob characters, which zsh and fish refuse unquoted. The forms now use characters no common shell touches (`spec/shell-safe-syntax.md`):

- Lists are separated by `/`: `@@{A/B}`, `@@{ETH_NODE_URI_@@MODE/ETH_NODE_URI:-}`, `@@{MODE==localhost/memory:+--slow}`. A `,` in a list is an error that names `/`.
- `@@?` (drop) is now `@@~`: `@@~{MODE!=localhost:+--skip-simulation}`, `--fork-url=@@~FORK_URL`. `@@*` (split) is now `@@...`: `@@...FORGE_FLAGS`. The old markers are errors that name the new ones.
- In a `package.json` script, ldenv and ldrun read the script text (`npm_lifecycle_script`) and stop with an error on an unquoted comma inside `@@{...}` (now only possible in a default or text, such as `@@{X:-a,b}`, which needs quotes), whatever the machine's `sh`.
- 0.9's README said `package.json` scripts need no quotes; that was wrong for any `@@{...,...}`.
- Migration: `node scripts/migrate-0.10.mjs <project>` rewrites the 0.8 and 0.9 forms (`--dry-run` to preview) and removes the quotes that only protected a list comma. `scripts/migrate-0.8.mjs` (from 0.7) now writes `/` lists.

## 0.9.0

### New: conditional and list arguments

- `@@{X:+text}` and `@@{X+text}`: the text when X is set and non-empty (or set), else empty, as `${X:+text}` in files.
- `@@{MODE==a,b:+text}` and `@@{MODE!=a,b:+text}`: the text when the value is (or is not) one of the list, else empty. An unset variable compares as empty.
- `@@?`: the argument is dropped when the reference is empty, and an unset variable is not an error: `@@?{MODE!=localhost:+--skip-simulation}` passes `--skip-simulation` except on localhost, `--fork-url=@@?FORK_URL` passes nothing without FORK_URL.
- `@@*`: the value is split on whitespace into several arguments (none when empty): `@@*FORGE_FLAGS`. It must be the whole argument; no quoting inside the value.
- Existing forms are unchanged: without a marker, an empty result is still an empty argument. Design and alternatives: `spec/conditional-args.md`.

## 0.8.1

- Watch mode: when the command dies of SIGHUP (its terminal hung up), ldenv ends with it, as it does for SIGINT and SIGQUIT. In 0.8.0 ldenv kept waiting for a file change, so a dev server run with `ldenv -w` under a parent without job control (a zellij pane running `pnpm`) left ldenv, and the parents waiting for it, running after the session was killed.

## 0.8.0

ldenv is now a native binary (Rust), with a redesigned command line. The npm package keeps the `loadEnv` library (rewritten to the same rules) and installs the binary for your platform. The specification is `spec/ldenv.md`; the reasons for each change are in `spec/redesign.md`. A migration script rewrites existing scripts (`scripts/migrate-0.8.mjs`).

### No process left behind

- With one command and no `-w`, ldenv replaces itself with the command (exec): no ldenv process stays while the command runs (in 0.7 a Node process of about 84 MB RSS stayed under every command). Signals go straight to the command, and its status is ldenv's.
- With `~~` or `-w`, ldenv stays as a parent of about 4 MB RSS, forwards signals and exits with the command's status (dying of the same signal).

### Breaking changes

- `@=NAME=value` is replaced by `NAME=value` before the command: `ldenv HARDHAT_FORK=@@MODE tsx @@`.
- `@@` references: a name ends at the first non-name character (`@@MODE.json`), braces for the rest: `@@{X:-default}`, `@@{X-}`, `@@{A,B}`, `@@{X_@@MODE}`. The `@:` forms and the `:NAME:` composition are gone. No argument is dropped any more (an empty value is an empty argument).
- The final `@@` slot never takes an argument starting with `-` as the mode, and `MODE` from the environment counts when no mode follows it.
- `~~` is a separator (`ldenv a ~~ b` runs a then b); a closing `~~` is still accepted, but a script ending in `~~ @@` must become `... @@`. Extra arguments go to the last command.
- `${X}` in files resolves to the final value of X, whichever file sets it (0.7: only variables defined earlier); a self reference extends the lower files' value; a cycle is an error; the JavaScript quirks of dotenv-expand are gone. `${MODE}` sees the resolved mode.
- `ENV_ROOT_FOLDER` is replaced by `LDENV_OVERRIDE_FOLDER` (that folder decides) and `LDENV_BASE_FOLDER` (that folder fills in). `.root.env` and `MODE_ENV` are gone.
- `ENV_EXTRA_FILES` is renamed `LDENV_EXTRA_FILES` (the old name in a file is an error), and it is no longer passed to the command (in 0.7 it was, as absolute paths); set in the shell, it declares extra files for a run that is not inside another ldenv.
- Nested runs: the first ldenv of a chain fixes the mode (`LDENV_CONTEXT`); an inner run asking for another mode is an error.
- ldenv's messages (`--verbose`, watch notices, errors) are on stderr, prefixed `ldenv:`. Its own errors exit 2; a command not found exits 127.
- Watch mode watches the exact env files (not a folder tree), stops the whole process tree on restart, and keeps watching after an error.

### New

- `ldrun`: the same command line without loading files.
- The recommended monorepo layout: packages load their environment (`ldenv`, `LDENV_BASE_FOLDER=..`), the root forwards with `ldrun`; the migration script sets it up.
- `--help`, `--version`, `--`, long option names (`--mode`, `--default-mode`, `--mode-var`, `--no-parse`, `--watch`).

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
