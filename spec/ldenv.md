# ldenv 0.10 specification

The normative description of the `ldenv` and `ldrun` commands and of the JavaScript library, version 0.10 (0.8 plus the argument forms of section 5: conditions and the markers `@@~` and `@@...`, see [`conditional-args.md`](conditional-args.md); in 0.10 lists are separated by `/` and the markers are no longer `@@?` and `@@*`, so that no form needs quoting in a shell, section 5.2 and [`shell-safe-syntax.md`](shell-safe-syntax.md)). The rationale for each choice, and the survey of existing usage, are in [`redesign.md`](redesign.md) (revision 6, accepted). The behaviour of 0.7 is in [`cli-spec.md`](cli-spec.md). The acceptance suite (`acceptance/`) checks this document section by section; the differential tests (`difftest/`) check that the Rust code and the JavaScript library agree.

## 1. Commands

```
ldenv [options] [NAME=value ...] [--] <command> [args...] [~~ <command> [args...]]...
ldrun [options] [NAME=value ...] [--] <command> [args...] [~~ <command> [args...]]...
```

`ldenv` loads environment files (section 3), then runs the command(s) with them. `ldrun` does everything `ldenv` does except loading files and watching; it is for a root that only orchestrates, and for session launchers. They are two binaries built from the same code.

### 1.1 Options

Read from the left until the first argument that is not an option. Everything after belongs to the command line.

| Option                        | Meaning                                                    |
| ----------------------------- | ---------------------------------------------------------- |
| `-m`, `--mode <mode>`         | the mode, unless the caller gives one (section 2)          |
| `-d`, `--default-mode <mode>` | the mode, unless the caller or the environment gives one   |
| `-n`, `--mode-var <name>`     | the variable that carries the mode (default `MODE`)        |
| `--git`                       | the current git branch as default mode                     |
| `-w`, `--watch`               | watch mode (section 6); `ldenv` only                       |
| `-P`, `--no-parse`            | no `@@` substitution in arguments and assignments          |
| `--verbose`                   | diagnostics on stderr                                      |
| `-h`, `--help`                | usage on stdout, exit 0                                    |
| `-V`, `--version`             | `ldenv <version>` (or `ldrun <version>`) on stdout, exit 0 |
| `--`                          | end of options and assignments                             |

- A value option takes the next argument whatever it is; a missing or empty value is an error. An option may be repeated; the last value wins.
- `-m=x`, `--mode=x` forms are accepted.
- Any other argument starting with `-` before the command is an error: `ldenv: unknown option: <arg> (see --help)`.
- No command: `ldenv: no command given (see --help)`.

### 1.2 Assignments

After the options, arguments of the form `NAME=value` (NAME matching `[A-Za-z_][A-Za-z0-9_]*`) are assignments, until the first argument that is not one, or `--`.

- They are evaluated after the mode is resolved and the files are loaded, left to right, each value with `@@` substitution (unless `-P`); a later assignment sees an earlier one.
- They set the variable for every command of the run, above the files AND the environment. They are not visible to `${X}` in files.
- They cannot set the mode variable, `LDENV_OVERRIDE_FOLDER`, `LDENV_BASE_FOLDER`, `LDENV_EXTRA_FILES` or a name starting with `LDENV_` (error).

### 1.3 Commands and sequences

The rest of the arguments is split on the exact argument `~~` into commands, run one after the other while each exits 0.

- Empty segments are ignored (a trailing `~~`, or `~~ ~~`).
- A segment whose first argument starts with `-` is an error: `ldenv: a command was expected after ~~, got <arg>`.
- A lone `@@` (the slot, 1.4) is removed before the split.
- Each command is looked up on `PATH` (POSIX `execvp` semantics; on Windows `PATHEXT` and `.cmd`/`.bat` shims, as cross-spawn does) and gets its arguments as separate argv entries, never through a shell.
- Arguments of a command are substituted (section 5) just before it runs.

### 1.4 The slot

A lone `@@` argument is the slot: the caller's arguments follow it (pnpm appends them to the script).

- The argument right after it is the mode candidate:
  - `--` or an empty argument: consumed, no mode;
  - `~~`, or an argument starting with `-`: not consumed, no mode;
  - anything else: consumed, it is the mode.
- The slot and the consumed argument are removed; everything else stays in place, `~~` included.
- At most one slot (`ldenv: more than one @@ slot`).
- A slot that is the first argument of a segment (`... ~~ @@`) is an error: `ldenv: put @@ at the end of the last command, not after ~~`.
- With `-P` the slot still works.
- A slot with no mode, when the mode resolution (section 2) gives none, is an error: `ldenv: no mode given (after @@) and no default mode`.

## 2. Mode

### 2.1 Resolution

1. The slot's mode, else `-m`.
2. Else, inside a chain (2.3), the chain's mode.
3. Else the mode variable (`MODE`, or the `-n` name) from the environment, if non-empty.
4. Else the `--git` branch: `VERCEL_GIT_COMMIT_REF` if non-empty, else `BRANCH` if non-empty, else `git rev-parse --abbrev-ref HEAD` (run directly, not through a shell) cut to its last `/` segment; when git fails, `--verbose` reports it and the step gives nothing.
5. Else `-d`.
6. Else no mode.

With a mode, the mode variable is set to it for the commands (above files and environment). Without, the mode variable is left as the environment has it. The mode is visible to `${MODE}` (or the `-n` name) in files (section 4).

### 2.2 Files of a mode

With mode M (not `local`): `.env`, `.env.local`, `.env.M`, `.env.M.local`. With no mode or mode `local`: `.env` and `.env.local` only.

### 2.3 Chains

Every run of the command line passes `LDENV_CONTEXT` to its commands: a JSON object `{"mode": <string or null>, "folders": [<absolute folders it read at least one file from, including the outer's>]}`. (The library reads it but does not write it: a process may load several folders or modes one after the other.) A run that finds `LDENV_CONTEXT` in its environment is inside a chain. The outer run is LOCKED when its `folders` list is non-empty and its mode is non-null.

- Inside a chain, a run with no slot mode and no `-m` uses the chain's mode (step 2).
- Inside a LOCKED chain, a slot mode or `-m` (or the library's `mode` option) different from the chain's mode is an error: `ldenv: mode <m> conflicts with the mode <c> of the outer ldenv (which read files from <folder>); run it outside, or unset LDENV_CONTEXT`.
- Inside a chain whose outer read files with NO mode: if this run resolves a mode M and reads a folder the outer read that has `.env.M` or `.env.M.local`, it is an error: `ldenv: the outer ldenv ran without a mode, so <folder>/.env.M was not loaded; give the mode to the outer command` (the outer's values, in the environment, would hide that file).
- An unparseable `LDENV_CONTEXT` is ignored (as if absent), with a `--verbose` note.

## 3. Files

### 3.1 Parsing

Each file is parsed with dotenv's line syntax (dotenv 16): `KEY=value`, `export KEY=value`, `KEY: value`; KEY is `[A-Za-z0-9_.-]+`; values single, double or backtick quoted (quotes may span lines) or unquoted up to `#` or end of line, then trimmed; `\n` and `\r` escapes in double quotes; `#` comments; `\r\n` and `\r` line ends; a later line overrides an earlier one with the same key; lines that do not match are ignored (`--verbose` reports them with their line number). Keys are kept in file order; no key is special (`__proto__`, `constructor`, `1` are ordinary keys).

A file that exists but cannot be read is an error: `ldenv: cannot read <path>: <reason>`. A name that is not a regular file is skipped.

### 3.2 A folder's own files

For folder F, in increasing precedence: [`defaultEnvFile`, library only], `.env`, the files of F's `LDENV_EXTRA_FILES` (in list order), `.env.local`, then with a mode `.env.<mode>`, `.env.<mode>.local`. Missing files are skipped.

`LDENV_EXTRA_FILES` of F: declared by F's `.env`, then `.env.local` (`.env.local` wins), comma-separated, each item trimmed, empty items dropped, each path relative to the declaring file's folder. For the starting folder of a run outside a chain only, a value in the environment is a declaration that replaces the files' (relative to the current directory; an empty value declares an empty list). Inside a chain it is an ordinary variable (the outer's values already reach this run as environment).

### 3.3 Folder declarations

In F's `.env` or `.env.local` (`.env.local` wins), relative to the declaring file:

- `LDENV_OVERRIDE_FOLDER=<folder>`: the result of that folder (3.4) beats F's files.
- `LDENV_BASE_FOLDER=<folder>`: that folder's files are merged with F's by kind (3.4).

Rules: an empty value is no declaration (so `.env.local` can cancel the one of `.env`); a declared folder that does not exist is an error; a cycle is an error naming the folders; one folder declared as both is an error; a base folder that itself declares an override is an error. `ENV_ROOT_FOLDER` in a file is an error (`ldenv: ENV_ROOT_FOLDER is replaced by LDENV_OVERRIDE_FOLDER (that folder decides) or LDENV_BASE_FOLDER (that folder fills in)`), and so is `ENV_EXTRA_FILES`, the 0.7 name of `LDENV_EXTRA_FILES` (`ldenv: <file>: ENV_EXTRA_FILES is renamed LDENV_EXTRA_FILES`). Declarations are never passed to the command, nor visible to `${X}`, nor to `@@`.

### 3.4 The result of a folder

The result of folder F (with mode M) is a set of values, computed as layers from lowest to highest:

1. **F's merged files.** F's own files (3.2) and those of its base chain (B = F's base, B' = B's base, ...), ordered by KIND first, then the farther folder below the nearer: `.env` of B', of B, of F; then the extra files of B', B, F; then `.env.local` of B', B, F; then `.env.<mode>`; then `.env.<mode>.local`.
2. **F's override result.** If F declares an override folder O: the result of O (computed by this same definition, with the same mode), as a whole.
3. **The environment.** Every variable present in the environment (even empty) wins, and is used as is.
4. **The mode variable**, set to the mode when there is one.

A folder reached twice (through two declarations) contributes at both positions; the higher one wins for every key it defines.

The command's environment is: the environment, plus every key of the result of the current folder (except the declarations `LDENV_OVERRIDE_FOLDER`, `LDENV_BASE_FOLDER`, `LDENV_EXTRA_FILES`), plus `LDENV_CONTEXT` (2.3), plus the assignments (1.2).

`ldrun` computes nothing of this: the command's environment is the environment, plus the mode variable, `LDENV_CONTEXT` (with `folders` from the outer context only) and the assignments.

### 3.5 Nested runs

An ldenv run by a command of another ldenv sees the outer's values as environment, so they win (3.4 step 3). Consequently:

- A package declaring `LDENV_OVERRIDE_FOLDER=<root>` gets the same values whether it runs directly or through an ldenv at the root (same mode).
- A package declaring `LDENV_BASE_FOLDER=<B>` run by an outer ldenv in ANOTHER folder that read files from B (B is in the outer's `folders`) is an error: `ldenv: <B> is this folder's LDENV_BASE_FOLDER, but an outer ldenv already loaded it; run the outer command with ldrun`. An outer run in the same folder is not a conflict.

## 4. Expansion

Values from files are expanded; values from the environment, the mode variable and assignments are not.

- References: `$NAME` (`[A-Za-z_][A-Za-z0-9_]*`) and `${EXPR}`; `\$` is a literal `$`; a `$` not followed by a name or `{` is literal.
- `${NAME}`, `${NAME:-default}` (unset or empty: default), `${NAME-default}` (unset: default), `${NAME:+alt}` (set and non-empty: alt, else empty), `${NAME+alt}` (set: alt, else empty). The default or alt text is expanded itself. A `${...}` that does not match these forms is kept literally.
- A reference resolves to the FINAL value the command would receive for NAME (any layer of 3.4, whichever file it comes from), with these scopes:
  - inside an override result (3.4 step 2), references see only that result and the environment (it is expanded as if run there);
  - a reference to the key being defined (self-reference) resolves to that key's value in the layers BELOW the defining file (unset if none): `PATH_EXTRA=${PATH_EXTRA}:x` in `.env.local` extends the `.env` value;
  - any other cycle is an error: `ldenv: cycle in the expansion of A -> B -> A`.
- An unset reference without default is empty.

## 5. Arguments: `@@` substitution

In every argument of every command (not the command name itself) and in assignment values, unless `-P`:

- `@@NAME`: NAME is `[A-Za-z_][A-Za-z0-9_]*`, ending at the first other character (`@@MODE.json`, `http://@@HOST:@@PORT`).
- `@@{...}`: a template, parsed on its source text before any inner substitution:
  - a name list: one or more names separated by `/`, each made of literal name characters and nested `@@NAME` or `@@{...}` references (a built name may contain any character its parts produce: `@@{ETH_NODE_URI_@@MODE}`);
  - then optionally one of:
    - `:-default` or `-default`;
    - `:+text` or `+text`;
    - `==values:+text` or `!=values:+text`, where values are one or more values separated by `/`, each made of any characters except `/`, `,`, `:`, `}`, and nested references (possibly empty);
  - the default or text running to the matching `}` (nested `@@{` counted) and itself substituted only when used;
  - then `}`.
- The tested value: the first name in the list whose variable is set and non-empty (with `-` or `+`: set, even empty).
- The result:
  - no operator, `:-`, `-`: the tested value. None: the default if there is an operator; else an error: `ldenv: @@NAME is not set (or empty); give a default with @@{NAME:-default}` (for a list, the list is named: `ldenv: none of A, B is set (or non-empty); give a default with @@{A/B:-default}`);
  - `:+`, `+`: the text when there is a tested value, else empty;
  - `==`: the text when the tested value (empty when there is none) is exactly (case-sensitive) one of the values, else empty; `!=`: the text when it is none of them, else empty. A comparison without `:+text` is an error: `ldenv: in "<arg>": a comparison needs :+text (@@{X==a:+text})`.
- An `@@` not followed by `{` or a name character is an error (except the slot).
- A `,` in a name list or in the values of a comparison is an error: `ldenv: in "<arg>": names are separated by /, not , (sh splits a comma inside {...})`, and `values are separated by /, ...` for values. A `,` in a default or a text is an ordinary character (see 5.2).
- The environment seen is the command's environment (3.4) with the assignments made so far.
- An empty result is an empty argument, unless a marker says otherwise.

### 5.1 Markers: `@@~` and `@@...`

In a command argument, `@@` may be followed by a marker, `~` or `...`, then the name or the `@@{...}` template:

- `@@~`, drop: the argument containing it is not passed when the reference produces an empty string. A `@@~` reference with no value and no default produces the empty string instead of the "is not set" error. With several `@@~` references in one argument, any empty one drops it. Other references of the argument keep their rules. `--fork-url=@@~FORK_URL`, `@@~{MODE!=localhost:+--skip-simulation}`.
- `@@...`, split: the argument must be exactly one `@@...` reference, else an error: `ldenv: in "<arg>": @@... must be the whole argument`. The value is split on runs of ASCII whitespace (space, tab, line feed, form feed, carriage return) into arguments, leading and trailing whitespace ignored, with no quoting and no escaping. An empty or all-whitespace value, or a missing one, gives no argument. `@@...FORGE_FLAGS`, `@@...{FLAGS_@@MODE/FLAGS}`.
- The slot (1.4) and `~~` (1.3) are found before any substitution: a `~~` or `@@` produced by `@@...` is an ordinary argument.
- A marker inside another reference is an error: `ldenv: in "<arg>": @@~ and @@... cannot be nested in another reference`. In an assignment value, a marker is an error: `ldenv: in "<arg>": @@~ and @@... are for command arguments, not assignments`.
- The 0.9 markers are errors that name the new ones: `ldenv: in "<arg>": @@? is now @@~ (drop the argument when empty)`, `ldenv: in "<arg>": @@* is now @@... (split the value into arguments)` (anywhere, nested too).

### 5.2 Shells

No form of sections 5 and 5.1 needs quoting in the shells that run `package.json` scripts or that people type in: pnpm and npm run a script with `sh -c` (bash on macOS and NixOS, dash on Debian and Ubuntu; `cmd` on Windows), and bash, zsh, fish and mksh leave `@@NAME`, `@@{...}` without a comma, `/`, `~`, `...`, `:-`, `:+`, `==` and `!=` untouched. This is why lists use `/` (bash, zsh, fish and mksh brace-expand an unquoted `{a,b}`, so `@@{A,B}` reached ldenv as `@@A @@B`) and the markers are not the glob characters `?` and `*` (zsh and fish refuse an unmatched glob; sh and bash replace it when a file matches).

A comma can still appear inside `@@{...}`, in a default or a text (`@@{X:-a,b}`); such an argument must be quoted. ldenv checks package.json scripts: when the environment has `npm_lifecycle_script` (set by pnpm and npm to the script's text), ldenv and ldrun scan it after reading their options and before loading any file or running a command, as sh would read it (single and double quotes, backslash escapes, `#` comments, words split at unquoted space, tab, newline and `;&|()<>`), and when a word has an unquoted `,` inside an unquoted `@@{` (with or without a marker, `@@?{` and `@@*{` included) up to its matching `}`, they stop with exit status 2:

```
ldenv: the package.json script has a comma inside @@{...} in "<word>": sh splits that argument where sh is bash (macOS, NixOS); quote it, or separate names and values with /
```

The check is the same whatever `sh` is, so a script fails on Debian as it would on macOS. It does not see commands typed in a terminal, `.sh` files, or a command line that the script quotes for another shell (`sh -c '...'`, `concurrently "..."`): the inner shell brace-expands it, but the scan sees quoted text. Not covered, and documented in the README: pnpm's `shell-emulator=true` and Yarn's shell reject any `{` (quote braced forms there), and PowerShell rejects any word starting with `@`.

## 6. Watch mode (`ldenv -w`)

- The command (or sequence) runs; when a watched file changes, the running command is stopped, the files are loaded again from the base environment, and the command (sequence) starts again from its first command.
- Watched: the candidate files (2.2) of the current folder and of every declared folder, recursively, existing or not, and the extra files, each by its own path (a missing file or folder is watched until it appears), EXCEPT folders listed in `LDENV_CONTEXT.folders` (their values come from the outer run, as environment: a reload could not change them); for each such folder ldenv prints once `ldenv: <folder> was loaded by an outer ldenv: a change to its files needs a restart of the outer command (run it with ldrun to have them watched here)`. The watch set is recomputed at every reload. Events are debounced 200 ms.
- Stopping: the command runs in its own process group; SIGTERM to the group, then SIGKILL to what is left of the group once it is empty or after 5 s. On Linux the command also gets `PR_SET_PDEATHSIG` (SIGKILL). On Windows, `taskkill /T /F` on the command's tree.
- Terminal: when ldenv's process group is the terminal's foreground group, the command's group is made the foreground group (before the command starts) while it runs: it reads the terminal and gets Ctrl+C directly. When the command dies of SIGINT or SIGQUIT and no reload is pending, or of SIGHUP (a hangup of the terminal reaches only its foreground group and the session leader, so ldenv may get none itself; a reload could only run on a dead terminal), ldenv takes the terminal back and dies of the same signal. When the terminal itself hangs up (or stops being ldenv's controlling terminal) and SIGHUP was not ignored when ldenv started, ldenv acts as if it got SIGHUP, whether the command is still running or has exited by itself (a dev server that handles the hangup and exits with a code): it stops the command (as below) and dies of SIGHUP. Ctrl+Z (job control) is not supported in watch mode.
- An error while loading watches the files that loading reached, so fixing the faulty file reloads.
- An error while reloading (a missing `@@` variable, a cycle, an unreadable file) is printed; ldenv waits for the next change.
- SIGINT, SIGTERM, SIGHUP, SIGQUIT to ldenv: stop the command (as above) and exit with the signal.
- Messages on stderr: `ldenv: <path> changed, restarting`, and with `--verbose` the loaded files.
- A command that exits by itself is not restarted until a file changes.

## 7. Process, output, exit codes

### 7.1 Exit codes

- ldenv's own errors (usage, files, expansion, substitution, mode): exit 2, message on stderr prefixed `ldenv: `, before any command runs (or before the failing command of a sequence).
- A command not found: `ldenv: <cmd>: command not found`, exit 127. Found but not executable: `ldenv: <cmd>: <reason>`, exit 126.
- Otherwise ldenv's status is the command's: its exit code, or death by the same signal.

### 7.2 The simple case: exec

One command, no `-w`: on Unix, ldenv replaces itself with the command (`execve`): same PID, signals go straight to the command, nothing stays behind. On Windows, ldenv spawns the command, waits, and exits with its code.

### 7.3 Sequences

ldenv stays as a parent, runs the commands one by one (in ldenv's process group), forwards SIGINT, SIGTERM, SIGHUP, SIGQUIT to the running command (not SIGINT / SIGQUIT from the terminal, which the command already got: it decides), stops the sequence when a command fails or dies or ldenv was asked to stop, and exits with that status (re-raising the signal on itself). Signals ignored when ldenv started (nohup) stay ignored.

### 7.4 Output

ldenv writes nothing on success. `--verbose` writes on stderr: the mode and how it was resolved, each file loaded, each command before it runs. stdout is the commands' alone.

## 8. The JavaScript library

`import {loadEnv, loadEnvWithInfo} from 'ldenv'`:

- `loadEnv(options?)` computes the result of a folder (sections 2 to 4) and writes its values into `process.env` (keys already present are not changed; the mode variable is set), and returns the values. It reads `LDENV_CONTEXT` (the chain rules apply) but does not write it.
- `loadEnvWithInfo(options?)` returns `{env, loadedFiles, extraFiles, folders, mode}`.
- Options: `mode`, `defaultMode`, `modeVar` (string or list of names: the first non-empty gives the mode, the mode is written to all; replaces `useModeEnv`, which stays as an alias), `folder` (the folder to load, default the current directory), `defaultEnvFile`.
- The chain rules (2.3) apply: inside a locked chain a different `mode` option throws.
- Expansion and parsing are identical to the CLI's (checked by the differential tests).
