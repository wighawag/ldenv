# ldenv 0.7 CLI behaviour (the TypeScript implementation)

This is the 0.7 reference, kept for the record. The 0.8 behaviour is specified in [`ldenv.md`](ldenv.md).

This document describes what the `ldenv` command does today, written down from `src/`, the README, the CHANGELOG, the existing tests and direct experiments with the built CLI (`dist/cli.cjs`). It is the reference for the native (Rust) port: the acceptance suite (`acceptance/`) checks each numbered point against a process, and the differential tests (`difftest/`) check the parser and the expansion against the real `dotenv` and `dotenv-expand` packages.

Points marked **[Qn]** looked accidental or ambiguous; they are listed with a recommendation in [Open questions](#open-questions). Until the human answers, the suite asserts the CURRENT behaviour for them (each such test names its question).

The JavaScript library (`loadEnv`, `loadEnvWithInfo`) stays a JS package; only the CLI is ported. See [Library API](#library-api-stays-javascript).

## 1. Command line

```
ldenv [options] <command> [args...]
```

### 1.1 Options

Options are read from the left until the first argument that does not start with `-`: that argument is the command, everything after it belongs to the command (an option after the command is passed to the command as is).

| Option          | Effect                                                                                                                             |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `-m <mode>`     | mode (highest priority, see 2.2)                                                                                                   |
| `-d <mode>`     | default mode (lowest priority)                                                                                                     |
| `-n <name>`     | name of the env var that holds the mode (instead of `MODE_ENV` / `MODE`)                                                           |
| `-P`            | do not parse the command's arguments (no `@@` substitution, no `@=` definitions; the `@@ <mode>` token is still consumed, see 1.3) |
| `-w`, `--watch` | watch mode (section 5)                                                                                                             |
| `--git`         | use the git branch as default mode (2.3)                                                                                           |
| `--verbose`     | print diagnostics on stdout (section 7)                                                                                            |

- An option may be repeated; the last value wins.
- 1.1.a `-m`, `-d`, `-n` take the NEXT argument as value, whatever it is (`-m -w` sets mode `-w`). A missing or EMPTY value is an error: `-m arg specified but no mode`, `-d arg specified but no default mode`, `-n arg specified but no env var name` (stderr, exit 1).
- 1.1.b Any other argument starting with `-` before the command is an error: `arg not recognized: <arg>` (exit 1). This includes `--`, `-`, `--help`, `--version`, `-h`, `-v`. **[Q16] [Q17]**
- 1.1.c No command (no args, or only options): `no command specified` (exit 1).
- Errors in this section are detected left to right: the first one wins, before anything else happens (no file is read).

### 1.2 Command and arguments

The command is looked up on `PATH` (POSIX `execvp` semantics; on Windows, `cross-spawn` resolves `PATHEXT` and `.cmd` shims **[Q24]**). Arguments are passed as separate argv entries, never through a shell.

### 1.3 The `@@ <mode>` token

Before files are loaded, every argument that is exactly `@@` is removed from the command's arguments together with the argument that follows it (all occurrences, anywhere, including after a `~~`, and also with `-P`):

- if the following argument exists and is not `--`, it becomes the mode (it overrides `-m`; with several tokens the last one wins);
- `@@ --` or a trailing `@@` keep the mode as it is (from `-m`, else none yet) and fall back to the default mode;
- after each `@@`, if there is no mode (from `-m` or a token) AND no default mode (from `-d` or `--git`), it is an error: `error: expect to be provided a mode as last argument, or have an explicitly defined defaultMode` (exit 1). The mode env var (`MODE`) is NOT considered here: `MODE=prod ldenv cmd @@` fails. **[Q6]**
- An empty argument after `@@` (`@@ ''`) counts as "no mode given". (The error `error: mode has been specified as argument, but it is empty` exists in the code but cannot be reached.)

## 2. Mode

### 2.1 Mode env var name

The name of the env var that carries the mode (`<MODE_VAR>` below) is, in order:

1. `-n <name>`;
2. `MODE_ENV` from the process environment, if non-empty;
3. `MODE_ENV` from `.env`, then from `.env.local` (the later wins), each found by looking up from the current directory toward the root folder (3.2; the nearest file of that name wins);
4. `MODE`.

### 2.2 Mode resolution

1. the `@@ <mode>` token (1.3), else `-m`;
2. else the value of `<MODE_VAR>` in the PROCESS environment (not in the files), if non-empty;
3. else the default mode: the git branch when `--git` finds one (2.3), else `-d`;
4. else no mode.

`local` is a mode like any other for the mode var, but no `.env.local.local` / `.env.local` second time is loaded: mode `local` loads only `.env` and `.env.local`.

### 2.3 `--git`

The branch is: `VERCEL_GIT_COMMIT_REF` if non-empty, else `BRANCH` if non-empty, else the output of `git rev-parse --abbrev-ref HEAD` (trimmed; run through a shell in the current directory) reduced to its last `/`-separated segment (`feat/x` gives `x`; a detached HEAD gives `HEAD`). If git fails, `Error getting Git branch: <message>` is printed on stderr (git's own stderr also shows), and no branch is used. The branch REPLACES `-d` when found. **[Q22]**

### 2.4 The mode in the environment

When a mode is resolved, `<MODE_VAR>` is set to it in the command's environment (after expansion: a `${MODE}` in a file does not see a mode given with `-m`, see 4.3 **[Q26]**). When no mode is resolved, `<MODE_VAR>` is left as the files and the process set it (unset if nobody sets it). A `MODE=foo` line in `.env` does not select `.env.foo`, but the command sees `MODE=foo`.

## 3. Files

### 3.1 Which files, in which order

From lowest to highest priority:

1. `.env`
2. the files of `ENV_EXTRA_FILES` (3.4), in list order
3. `.env.local`
4. `.env.<mode>` (when a mode is set and is not `local`)
5. `.env.<mode>.local` (same)
6. the process environment (3.5)

A missing file is skipped. A name that exists but is not a regular file (a folder) is skipped. A file that exists but cannot be read is a crash (Node stack trace, exit 1) **[Q27]**.

### 3.2 Root folder and lookup upward

Each name of 3.1 (except the extra files) is looked up in the current directory and in its ancestors, as long as the ancestor's absolute path STARTS WITH (string prefix) the absolute root folder **[Q19]**. All found files are loaded, the farthest first, so a nearer file wins over a farther one of the same name. Ordering is by name first: every `.env` (far to near), then the extra files, then every `.env.local` (far to near), and so on: a parent's `.env.local` beats the current folder's `.env`.

The root folder is, in order:

1. `ENV_ROOT_FOLDER` from the process environment, if non-empty;
2. else `ENV_ROOT_FOLDER` from `./.env` then `./.env.local` (current directory only, raw parsed value, not expanded; the later wins);
3. else, overriding step 2, the content of `./.root.env` (the whole file content, NOT trimmed: a trailing newline is part of the path) **[Q18]**;
4. else the current directory (so by default only the current directory is read).

A relative root folder is relative to the current directory. `ENV_ROOT_FOLDER` itself is an ordinary variable for loading and expansion, and is passed to the command (relative paths then stay relative to wherever the next process runs).

### 3.3 Parsing a file

A file is parsed exactly like `dotenv.parse` of dotenv 16.0.3 (the differential tests are the definition):

- line breaks `\r\n` and `\r` become `\n`;
- a line is `[export ]KEY=VALUE` or `KEY: VALUE`, KEY matching `[\w.-]+` (ASCII word chars, `.`, `-`), surrounding whitespace ignored;
- VALUE is single, double or backtick quoted (quotes may span several lines), or unquoted up to a `#` or the end of the line, then trimmed; a `#` after the value starts a comment;
- surrounding quotes are removed; in a double-quoted value `\n` and `\r` (backslash + letter) become a newline and a carriage return;
- a key without value is the empty string; a later line overrides an earlier one with the same key (the key keeps the position of its first appearance);
- anything else is ignored silently (no parse errors).

JavaScript object semantics leak into the result and the port must reproduce them: keys that are canonical array indexes (`0`, `1`, `42`, not `01`) come first, in numeric order, whatever their position in the file; a `__proto__` key is dropped.

### 3.4 `ENV_EXTRA_FILES`

- Declared by the process environment (if PRESENT, even empty), else by `./.env` then `./.env.local` of the current directory only (raw parsed value, the later wins). Declared elsewhere (a parent folder's `.env`, a `.env.<mode>`), it is an ordinary variable.
- Comma-separated; each item trimmed; empty items ignored. Each path is relative to the declaring file's folder, or to the current directory when declared by the process environment. An empty process value declares an empty list (disables what the files declare).
- Each file is loaded if it is a regular file; otherwise silently ignored.
- When declared, the command receives `ENV_EXTRA_FILES` set to the resolved ABSOLUTE paths joined by `,` (missing ones included), whatever the files or the process said; the declared value is never expanded.

### 3.5 The process environment wins, even when empty

A key PRESENT in the process environment (even with an empty value) is never changed by the files: the command gets the process value, and references to that key see the process value (4.3). Process values are never expanded.

## 4. Merging and expansion

### 4.1 Merge

All entries are merged in the order of 3.1 (later wins), but the KEY ORDER (which drives the progressive expansion) is: first the keys of the extra files, in their order; then every other key at the position of its first appearance across `.env` (far to near), the extra files, `.env.local`, ... (each file's keys in `dotenv.parse` order, see 3.3).

Keys present in the process environment and a declared `ENV_EXTRA_FILES` are removed from the merged set before expansion (and the integer-like-keys-first object order applies again to the merged set).

### 4.2 Expansion (dotenv-expand 12.0.3, exactly)

Each value, in key order, is expanded against `{...already expanded keys, ...process environment}` (process wins):

- references: `${EXPR}` (EXPR = anything without `{` `}`) and `$NAME` (NAME = `[A-Za-z_][A-Za-z0-9_]*`), not preceded by a backslash;
- in `${EXPR}` the first operator among `:+`, `+`, `:-`, `-` (leftmost match, `:+` and `:-` preferred at the same position) splits name and argument: `${X:-d}` and `${X-d}` give X if X is non-empty else d; `${X:+a}` and `${X+a}` give a if X is non-empty else empty. Without an operator the JavaScript quirk `split(null)` applies: the expression is split on the literal text `null` (`${AnullB}` behaves like `${A-B}`);
- an undefined or empty variable gives the default (empty when none);
- replacement is iterative: after each replacement the whole value is searched again from the start (so a substituted value is expanded again), with a self-reference guard (a value already seen in this loop is replaced by the default instead) and a stop when the result equals the key's already-expanded value;
- the replacement uses JavaScript `String.replace(string, string)`: it replaces the FIRST occurrence of the matched text (not necessarily at the match position) and interprets `$$`, `$&`, `` $` ``, `$'` in the substituted value;
- finally every `\$` becomes `$`.

Some inputs make it loop forever **[Q29]**. The exact algorithm is in `node_modules/dotenv-expand/lib/main.js`; the Rust port reimplements it and the differential tests (`difftest/`) compare both on random inputs.

### 4.3 What the command receives

The command's environment is the process environment, plus every merged key with its expanded value (keys present in the process keep their process value), plus `ENV_EXTRA_FILES` (3.4), plus `<MODE_VAR>=<mode>` when a mode is resolved (set last, so it overrides a file value; not visible to expansion).

## 5. Arguments: `@@` substitution and `@=` definitions

Applied to each argument of a command, unless `-P`, after the files are loaded (so `@@` sees the final environment of 4.3, including `<MODE_VAR>`), and just before that command runs (for `~~` sequences, see 6).

### 5.1 `@@NAME` substitution

An argument is split on `@@`: the first part is a literal prefix; each following part `P` is resolved as follows and the results are concatenated:

- `P` is split on `@:` into `[names, a, b, ...]`. With exactly one `@:` (`[names, a]`), `a` is a SUFFIX and there is no default. With two or more (`[names, a, b, ...]`), `a` is the DEFAULT and `b` the suffix; further parts are dropped silently **[Q8]**.
- `names` is empty: error `error: this is not valid : '@@<P>' please specify an ENV var name after '@@'` (exit 1).
- `names` is a comma-separated fallback list. For each name, split it on `:`; parts at odd positions are replaced by the value of the env var they name (empty when unset), then joined: `TARGET_:MODE` is `TARGET_` + value of `MODE`; a closing `:` is optional (`@@B_:A:` = `@@B_:A`). The first name whose env value is NON-EMPTY wins.
- No non-empty value: the default if there is one (even empty); else the error below (exit 1). An empty variable counts as missing.

```

error: @@<P> was specified in the command but there is no env variable named <names>.
To prevent this error you can provide a default value with '@@<names>@:<default value>@:'
An empty default can be specified with '@@<names>@:@:'

```

(on stderr, with the leading empty line and the trailing line of 14 spaces, from a template literal) **[Q21]**

### 5.2 Empty arguments are dropped

After substitution, every argument that is the empty string is removed, including an argument that was empty to begin with (`ldenv printf '<%s>' '' a` prints `<a>`). With `-P` nothing is removed. **[Q4]**

### 5.3 `@=NAME=value` definitions (undocumented)

After substitution, an argument starting with `@=` is removed and defines an env var: the rest is split on `=`; anything other than exactly two parts is an error (`error: definitions need exactly 2 components, env variable name and value. '@=<var name>=<value>'`, with blank lines and indentation around, exit 1). The variable is set in ldenv's own environment immediately: later arguments of the same command (left to right), the later `~~` commands, and the commands' environments see it. **[Q9]**

## 6. `~~` sequences

- The arguments (after removing the `@@ <mode>` tokens) are split on the exact argument `~~`. The first segment (with the command) is the first command. Each segment CLOSED by a `~~` after it is a further command (its first item is the command; an empty segment `~~ ~~` is skipped). The items after the LAST `~~` are appended to the FIRST command's arguments: `ldenv echo a ~~ echo b` runs `echo a echo b`; `ldenv echo a ~~ echo b ~~ c` runs `echo a c` then `echo b`. **[Q5]**
- Commands run one after another, each with the environment of 4.3 plus the `@=` definitions made so far; arguments of a command are substituted (5) just before it runs, so a missing `@@` variable in the second command fails (exit 1) after the first command ran.
- The sequence stops at the first command that does not exit 0; ldenv's exit code is then that command's (see 8). All succeed: exit 0.

## 7. Output

ldenv itself writes nothing on success unless `--verbose` or `-w`. With `--verbose` (stdout) **[Q20]**:

- `using defaultMode: <d>, mode: <m> and use mode env name: <n>` (JavaScript `undefined` printed for missing values; `<n>` is the `-n` value only);
- before each command (not watch): `executing (parsed): <cmd> <args>` (or `executing: ...` with `-P`; with a sequence `executing:1/<N> (parsed): ...`, `executing:2/<N> (parsed): ...`), args joined by spaces after substitution;
- a command that cannot be started: its error message on stderr (`spawnSync <cmd> ENOENT`). Without `--verbose`, a missing command fails silently with exit 1 **[Q3]**.

Watch mode messages (stdout, always): see section 9.

## 8. Exit codes and signals (single run, no `-w`)

The TypeScript CLI runs each command with `spawnSync` and stays alive (a whole Node process, about 84 MB RSS and 35 MB PSS on Linux, under every long-running command).

- 8.a ldenv's errors (sections 1, 5): exit 1, before any command (or before the failing command of a sequence) runs.
- 8.b The command exits with code N: ldenv exits N.
- 8.c The command cannot be started (not found, not executable): exit 1.
- 8.d The command is killed by a signal: ldenv exits 1 **[Q1]**.
- 8.e A signal sent to ldenv ALONE (SIGTERM, SIGINT, SIGHUP): ldenv dies of it at once (the shell sees 143, 130, 129), the command is NOT signalled and keeps running, orphaned **[Q2]**.
- 8.f A signal sent to the whole process group (Ctrl+C in a terminal): the command receives it; ldenv dies of it too (exit status: killed by the signal), whatever the command does with the signal.
- stdin, stdout and stderr are inherited.

Planned for the port (the reason for it): when there is a single command, no `-w`, no `~~`, ldenv REPLACES itself with the command (`execve`), so the command has ldenv's PID and nothing stays behind; 8.d, 8.e and 8.f then follow from the command itself.

## 9. Watch mode (`-w`)

### 9.1 Run

- The base environment is captured before loading. Files are loaded (sections 2 to 4), the watchers are set up, then `[ldenv] Running: <cmd> <raw args>` (unparsed args, `~~` included) is printed and the command (or sequence) starts in the background.
- `--verbose` adds `[ldenv] Loaded files: <absolute paths, comma+space>` after each load and `[ldenv] Watching for changes...` once the watchers are ready, BEFORE the command starts.
- With `--verbose`, each command of a run prints `executing (parsed): <cmd> <args>` (`executing: ...` with `-P`), preceded in a sequence by `executing:1/<N>...` for the first and `executing:<k>/<N>...` for the others.
- A command that cannot be started counts as exit 1 (message on stderr with `--verbose` only); ldenv keeps watching.
- When the command (sequence) ends on its own, ldenv stays and keeps watching; nothing is printed and nothing restarts until a file changes.

### 9.2 What is watched **[Q12]**

- Recursively (`@parcel/watcher`), the current directory and every folder that holds a loaded standard file (3.2); in those trees, an event on ANY file whose base name is `.env`, `.env.local`, and with a mode not `local`, `.env.<mode>`, `.env.<mode>.local` triggers a reload (even in a subfolder such as `sub/.env` or `node_modules/x/.env`). Message: `[ldenv] <basename> changed, reloading...`.
- Each extra file (3.4) by its own path, existing or not, including when its folder (or several levels of it) does not exist yet, is removed, or is replaced by a new folder at the same path (non-recursive watches on the folder, its parent, or the nearest existing ancestor). Message: `[ldenv] <basename> changed, reloading...`.
- The mode, the root folder and the watched folders are fixed at start; the extra files list is re-read at each reload.
- Events are debounced: a reload happens 200 ms after the last event (trailing).

### 9.3 Reload

1. If a command is running: `[ldenv] Stopping current process...`, SIGTERM to that process (the direct child only, not its process group **[Q13]**), SIGKILL if it has not exited 5 s later; wait for it to exit.
2. The environment is reset to the captured base (keys added by the files are removed; `@=` definitions stay), the files are loaded again.
3. `[ldenv] Running: ...` and the command (sequence) starts again from its first command.

Known defects: stopping a sequence lets the stopped sequence continue with its next command, in parallel with the restarted one **[Q10]**; an `@@` error (missing variable) at any run, including after a reload, ends ldenv with exit 1 **[Q11]**.

### 9.4 Stop

SIGINT or SIGTERM to ldenv: prints `\n[ldenv] Shutting down...`, stops the running command as in 9.3.1, closes the watchers, exits 0. SIGHUP (and any other signal): ldenv dies of it and the command is orphaned **[Q14]**.

## 10. Library API (stays JavaScript)

Exports of the `ldenv` package (`dist/index.js` ESM, `dist/index.cjs` CJS, `dist/index.d.ts`), unchanged by the port:

- `loadEnv(config?: Config): Record<string, string>`: sections 2 to 4 on the current directory, with the side effects on `process.env` (expanded keys written into it, `ENV_EXTRA_FILES` and `<MODE_VAR>` set).
- `loadEnvWithInfo(config?: Config): LoadEnvResult`: the same, returning `{env, loadedFiles, extraFiles, mode}`.
- `type Config = {mode?, defaultMode?, folder?, useModeEnv?: string | string[], defaultEnvFile?}`: `folder` replaces the root folder resolution of 3.2; `useModeEnv` may be a list (the first non-empty var gives the mode, and the mode is written to all of them); `defaultEnvFile` adds a file loaded before `.env`. The CLI uses none of `folder`, a list `useModeEnv` or `defaultEnvFile`.
- `type LoadEnvResult`.

The CLI module is not part of the API. The npm package keeps the library and its `ldenv` bin; the bin becomes a small Node launcher that replaces itself (`process.execve`) with the platform binary, as purgatory does.

## Open questions

Each question has a recommendation; "accept all recommendations" is a valid answer.

- **Q1** (8.d) A command killed by a signal makes ldenv exit 1. With `execve` the shell sees the signal itself (for example 143). Recommendation: in the cases that keep a parent (`~~`, `-w`), mirror that: when the command dies of signal N, ldenv re-raises N on itself (the shell sees the same status as with exec).
- **Q2** (8.e) A signal sent to ldenv alone kills ldenv and orphans the command. Recommendation: in the parent cases, forward SIGINT, SIGTERM, SIGHUP, SIGQUIT to the running command, stop the sequence, exit with the command's status (Q1). In the simple case exec makes this automatic.
- **Q3** (7, 8.c) A command that is not found fails silently with exit 1 (the message only with `--verbose`). Recommendation: always print `ldenv: <cmd>: <reason>` on stderr; keep exit 1? Or exit 127 (not found) / 126 (not executable) like shells?
- **Q4** (5.2) Every empty argument is dropped when parsing, including a literal `''` the user passed. Recommendation: drop only arguments that became empty through an `@@` substitution (keeps `@@X@:@:` as "omit this argument"), keep literal empty arguments.
- **Q5** (6) Items after the last `~~` are appended to the first command: `ldenv a ~~ b` runs `a b`. Recommendation: treat a final unclosed segment as the last command (`ldenv a ~~ b` runs `a` then `b`); the trailing `~~` becomes optional.
- **Q6** (1.3) A trailing `@@` (or `@@ --`) ignores a mode given by the `MODE` env var and errors. And the `@@ <mode>` token is consumed even with `-P` and inside later `~~` commands. Recommendation: keep both as they are (documented); alternatively accept the env var mode.
- **Q7** (resolved, no question) An empty variable counts as missing in `@@X` (README: an empty default "is equivalent to not setting the variable"). Kept.
- **Q8** (5.1) `@@A@:x@:y@:z`: parts after the second `@:` are dropped silently. Recommendation: keep (parity).
- **Q9** (5.3) `@=NAME=value` is undocumented, sets the var for later args, later `~~` commands and the children, survives watch reloads, cannot hold `=` in the value. Recommendation: keep and document it in the README.
- **Q10** (9.3) Watch reload during a `~~` sequence: the old sequence goes on with its next command in parallel with the restart. Recommendation: fix (a reload aborts the whole running sequence).
- **Q11** (9.3) Watch: an `@@` error ends ldenv (exit 1), even after a reload caused by an edit. Recommendation: in watch mode print the error and keep watching.
- **Q12** (9.2) Watch: recursive watch of the current folder (and of each folder with a loaded file); a `.env` anywhere below, a sub-package's or one in `node_modules`, triggers a reload, and a recursive watch of a big tree costs inotify watches. Recommendation: watch the exact candidate paths only (the 2 or 4 names, in the current folder and in each ancestor up to the root folder, existing or not), with the same per-path watcher as the extra files.
- **Q13** (9.3) Watch: SIGTERM/SIGKILL go to the direct child only; grandchildren (`pnpm dev` then `vite`) can survive a reload. Options: (a) keep; (b) start each command in its own process group and signal the group (Ctrl+C then has to be forwarded by ldenv, and a command reading the terminal would be in a background group). Recommendation: (a) keep, since `ldenv -w pnpm dev` stops cleanly when pnpm forwards SIGTERM; revisit if needed.
- **Q14** (9.4) Watch: exit code is 0 on SIGINT/SIGTERM; SIGHUP (closing a terminal or a zellij pane) kills ldenv and orphans the command. Recommendation: treat SIGHUP and SIGQUIT like SIGTERM (stop the command, exit). Keep exit 0? Or 128+N?
- **Q15** (resolved, no question) Watch: a command that exits on its own is not restarted until a file changes. Kept.
- **Q16** (1.1.b) No `--help`/`--version` (`arg not recognized`). Recommendation: add `-h`/`--help` and `-V`/`--version` (they only count before the command, so nothing passed to a command changes).
- **Q17** (1.1.b) `--` is rejected. Recommendation: accept `--` as the end of ldenv's options (so a command whose name starts with `-` can run); harmless addition.
- **Q18** (3.2) `.root.env` is undocumented and used untrimmed (a trailing newline, as editors write, makes the path wrong). Recommendation: keep it but trim the content; or drop it?
- **Q19** (3.2) The root folder check is a string prefix: root `/a/b` admits `/a/bc`. Recommendation: compare path components (fix); the difference only shows with a sibling folder whose name extends the root's.
- **Q20** (7) `--verbose` and watch messages go to stdout, mixed with the command's output. Recommendation: keep stdout (parity, tests read it); or move ldenv's own messages to stderr?
- **Q21** (5.1, 5.3) Error messages carry a leading empty line and trailing indentation from template literals; some start with `error:` and some do not. Recommendation: keep the wording, trim the blank line and trailing spaces.
- **Q22** (2.3) `--git`: git runs through a shell; failure prints a message and git's stderr and goes on; detached HEAD gives mode `HEAD`. Recommendation: run git directly (no shell), otherwise keep.
- **Q23** (packaging) Reuse the crates.io name `ldenv` (you own it, 0.3.0 from 2023)? Recommendation: yes, with the same version as the npm package (0.8.0 for the first native release), and publishing to crates.io stays a manual human step (cargo-dist does not need it).
- **Q24** (1.2) Windows: no exec, so the binary spawns and waits; `cross-spawn` resolves `.cmd` shims (`ldenv pnpm ...`) and the port must too. Is Windows a target (purgatory ships `purgatory-windows-x64`)? Recommendation: yes, same platform list as purgatory.
- **Q25** (resolved, no question) `MODE=foo` in `.env` does not select `.env.foo` (only the process env does). Kept.
- **Q26** (2.4, 4.3) The mode var is set after expansion, so `${MODE}` in a file does not see `-m prod` (only a `MODE` from the process env). The library does the same and must stay consistent with the CLI. Recommendation: keep (parity); changing it means changing the library too.
- **Q28** (3.3, 4.2) Names of `Object.prototype` members leak in: a key or a reference named `constructor`, `toString`, `valueOf`, `hasOwnProperty`, `isPrototypeOf` crashes ldenv with a Node TypeError; `${toString:-d}` expands to `[object Undefined]`, `${__proto__}` to `[object Object]`; a `__proto__=x` line is dropped. Recommendation: the port treats all of them as ordinary names (no crash, `${toString}` is whatever `toString` is set to); the differential tests exclude these names.
- **Q29** (4.2) dotenv-expand never terminates (loops until Node runs out of memory) when a substituted value holds an escaped reference before a real one: with `A=\${A}$` in the process env, `K=${A}${A}` grows forever, because `String.replace` replaces the first TEXTUAL occurrence of `${A}`, the escaped one. The port must stop somewhere. Recommendation: after 1000 replacements (or 1 MB) in one value, fail with `ldenv: the expansion of K does not terminate` (exit 1). The differential tests skip such cases (and `--verify-skipped` checks that JavaScript indeed does not finish them).
- **Q27** (3.1) An unreadable `.env` (permissions) crashes with a Node stack trace. Recommendation: print `ldenv: cannot read <path>: <reason>` and exit 1.
