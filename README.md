This module is both a module to be imported and a command line utility that load environment variables from dot env files

# Use as a command-line

ldenv is a simple yet very powerful command line tool

Its basic purpose is to load .env file and execute a command with the environment set for it

## Basic usage:

```bash
ldenv <command> [...args]
```

This will provide to `command` the environment variable set in the `.env`, `.env.local`, etc... (see [#import-as-module](#import-as-module) for details.

## ldenv can resolve variable in the command line itself:

ldenv also support resolving variable in the command and args provided.

the following will display the content of the environment variable "GREETINGS" if it is defined in one of the `.env` files

```bash
ldenv echo @@GREETINGS
```

contract this with using the shell (where GREETINGS will not be resolved unless the dotenv file was injected in the environment to begin with):

```bash
echo $GREETINGS
```

## default values

By default, if a env variable requested is missing, ldenv will abort with an error

```bash
ldenv echo @@GREETINGS
```

You can instead provide a default value, including the empty string (which is equivalent to not setting the variable):

```bash
ldenv echo @@GREETINGS@:<default value>@:
```

You can also use the commas seperated list of env variable to fallback on

```bash
ldenv echo @@NON_EXISTENT,GREETINGS
```

note that you can still provide prefix and suffix (note the need for `@:` to let ldenv know where the env name stop)

```bash
ldenv echo _@@NON_EXISTENT,GREETINGS@:_
```

## env variable name based on another env variable

ldenv allow you to resolve env variable whose name depends on another env variable too.

Here we construct the env var name `TARGET_<mode>` where mode is the mode used by ldenv (see [#import-as-module](#import-as-module) ) and is specified by `-m bonjour`. this result in the env var `TARGET_bonjour`

```bash
ldenv -m bonjour echo @@GREETINGS @@TARGET_:MODE
```

## sequential execution

ldenv also support executing multiple commands by wrapping further command using `~~`

```bash
ldenv echo @@NON_EXISTENT,GREETINGS ~~ echo next ~~
```

```bash
ldenv echo @@NON_EXISTENT,GREETINGS ~~ echo next ~~ echo again ~~
```

## Watch Mode

ldenv supports a watch mode that monitors `.env` files for changes and automatically re-runs your command when changes are detected.

### Basic watch usage:

```bash
ldenv -w <command> [...args]
```

### Examples:

Watch mode with a development server:

```bash
ldenv -w node server.js
```

Watch mode with a specific mode:

```bash
ldenv -m development -w npm run dev
```

Watch mode with sequential commands:

```bash
ldenv -w npm run build ~~ npm run serve ~~
```

### Behavior:

- When any `.env` file changes, the running process receives SIGTERM for graceful shutdown
- Environment variables are reloaded fresh from the `.env` files
- External environment variables (set before ldenv runs) are preserved
- The command is then re-executed with the new environment

### Notes:

- Watch mode monitors all loaded `.env` files (`.env`, `.env.local`, `.env.<mode>`, etc.)
- It also watches each file listed in `ENV_EXTRA_FILES` (see [Extra files](#extra-files-env_extra_files)) by its own path, including one that does not exist yet (nor its folder): the command restarts when such a file is created, changed or removed
- Changes are debounced to prevent rapid restarts
- Press Ctrl+C to stop watch mode

# Import As Module

This module expose a single function that uses [dotenv](https://github.com/motdotla/dotenv) and [dotenv-expand](https://github.com/motdotla/dotenv-expand) to load additional environment variables from the following files in your environment directory:

```
.env                # loaded in all cases
.env.local          # loaded in all cases, ignored by git
.env.[mode]         # only loaded in specified mode
.env.[mode].local   # only loaded in specified mode, ignored by git
```

> ### Mode
>
> The mode is resolved (in order) from: the `mode` option / `-m` flag / `@@` arg, then the
> env var named by `MODE_ENV` (defaults to `MODE`), then the `defaultMode` option / `-d` flag
> (or the current git branch when `--git` is used).
>
> When **no mode is configured**, only `.env` and `.env.local` are loaded and the mode env
> var (e.g. `MODE`) is **left unset** — it is no longer defaulted to `'local'`. This avoids
> polluting the environment (note that `'local'` is reserved by some tools, e.g. Vite) while
> keeping the same file-loading behavior.
>
> When a mode is set, `.env.<mode>` and `.env.<mode>.local` are loaded in addition, and the
> resolved mode is exposed via the mode env var so commands can reference it (e.g. `@@MODE`).

> Env Loading Priorities
>
> An env file for a specific mode (e.g. `.env.production`) will take higher priority than a generic one (e.g. `.env`).
>
> In addition, environment variables that already exist when the function is executed have the highest priority and will not be overwritten by `.env` files. This holds even when the existing value is EMPTY: `KEY= ldenv <command>` gives the command an empty `KEY`, whatever the files say.
>
> The full order, lowest to highest: `.env`, the files of `ENV_EXTRA_FILES` (in list order), `.env.local`, `.env.<mode>`, `.env.<mode>.local`, the process environment.
>
> `.env` files are loaded at soon as the function is invoked.

## Extra files (`ENV_EXTRA_FILES`)

`ENV_EXTRA_FILES` declares more files to load, outside the command's folder: a comma-separated list of paths, for example a committed file of port defaults and a generated file that overrides them:

```
# pkg/.env
ENV_EXTRA_FILES=../dev/ports.env,../.localup/env
URL=http://127.0.0.1:${PORT_RPC}
```

- It is read like `ENV_ROOT_FOLDER`: from the process environment first, else from the command folder's `.env`, then `.env.local` (the later wins). It is not itself expanded.
- Each path is relative to the file that declares it, or to the current directory when it comes from the process environment. An empty value in the process environment disables the files a `.env` declares.
- A missing file is silently ignored.
- The files rank above `.env` and below `.env.local`; among them, a later file overrides an earlier one. The process environment stays highest.
- ldenv passes `ENV_EXTRA_FILES` on to the command with the ABSOLUTE paths it resolved, so a nested ldenv running in another folder reads the same files.
- In watch mode each listed file is watched by its own path, even when it does not exist yet.
- `loadEnvWithInfo()` returns the resolved paths as `extraFiles` (existing or not), and the ones it loaded in `loadedFiles`.

Without `ENV_EXTRA_FILES`, ldenv reads nothing outside the command's folder (unless `ENV_ROOT_FOLDER` says otherwise).

## Variable expansion

Because the module also uses [dotenv-expand](https://github.com/motdotla/dotenv-expand) (version 12) it expand variables out of the box (`$X`, `${X}`, `${X:-default}`, `${X-default}`, `${X:+alternate}`, `${X+alternate}`). To learn more about the syntax, check out their docs.

Expansion is progressive: a reference sees the process environment, the keys of the `ENV_EXTRA_FILES` files, and the keys defined EARLIER, in the order of their first appearance across the files (`.env` first, then `.env.local`, and so on). ldenv puts the keys of the extra files first, so `${PORT_RPC}` in `.env` resolves to the extra files' value even when `.env` defines `PORT_RPC` itself, later. A key defined only in a later position (for example only in `.env.<mode>`, referenced from `.env`) is not seen: it expands to the default, or to an empty string. The flip side: a key that an extra file defines is expanded first, whichever file gives its final value, so a reference in its value (for example `PORT_RPC=${BASE}` in `.env.local`) only sees the process environment and the earlier extra-file keys.

`ENV_EXTRA_FILES` is only honoured where `ENV_ROOT_FOLDER` is: in the process environment and in the command folder's `.env` and `.env.local`. Declared anywhere else (a `.env.<mode>`, a parent folder's `.env`), it is an ordinary variable.

A process environment value is used as is: it is never expanded. A variable name containing `-` cannot be referenced (`${A-B}` means `A`, defaulting to `B`).

Note that if you want to use $ inside your environment value, you have to escape it with `\.`

```
KEY=123
NEW_KEY1=test$foo   # test
NEW_KEY2=test\$foo  # test$foo
NEW_KEY3=test$KEY   # test123
```

> SECURITY NOTES
>
> `.env.*.local` files are local-only and can contain sensitive variables. You should add `*.local` to your `.gitignore` to avoid them being checked into git.
