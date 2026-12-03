# ldenv

Load `.env` files by mode, then run a command with them.

```bash
ldenv vite build          # .env, .env.local, then the command
ldenv -m production vite build
pnpm deploy sepolia       # with "deploy": "ldenv hardhat --network @@MODE deploy @@"
```

ldenv is a small native binary (Linux, macOS, Windows). When it runs a single command, it **replaces itself** with that command: nothing of ldenv stays in memory, and signals go straight to the command. The npm package also contains `loadEnv`, a JavaScript library that follows the same rules for programs that load their environment themselves.

The full specification is [spec/ldenv.md](spec/ldenv.md).

## Install

```bash
pnpm add -D ldenv      # the ldenv and ldrun commands, and the loadEnv library
```

npm installs the binary for your platform (an optional dependency such as `@ldenv/linux-x64`); the `ldenv` command finds it and replaces itself with it. The Linux binaries are static (musl): they also run on Alpine and in minimal containers.

Without npm, as a standalone tool (`ldenv` and `ldrun` only, no library):

```bash
# Linux, macOS
curl --proto '=https' --tlsv1.2 -LsSf https://github.com/wighawag/ldenv/releases/latest/download/ldenv-installer.sh | sh
```

```powershell
# Windows
powershell -ExecutionPolicy Bypass -c "irm https://github.com/wighawag/ldenv/releases/latest/download/ldenv-installer.ps1 | iex"
```

The installers put the binaries in `$XDG_BIN_HOME`, or `$XDG_DATA_HOME/../bin`, or `~/.local/bin` (on Windows: `%USERPROFILE%\.local\bin`), and add that folder to your PATH if needed. For a specific version, replace `latest/download` with `download/v<version>`. The archives are also on the [GitHub releases](https://github.com/wighawag/ldenv/releases), and `cargo install ldenv` builds the binaries from source.

## Files and modes

In the current folder, from lowest to highest priority:

```
.env                # always
LDENV_EXTRA_FILES     # files listed in .env (see below)
.env.local          # always, not committed
.env.<mode>         # with a mode
.env.<mode>.local   # with a mode, not committed
```

A variable already set in the environment beats every file, even when it is empty: `PUBLIC_WALLET_HOST= ldenv vite build` builds with an empty `PUBLIC_WALLET_HOST`.

The mode is, in order: the argument after a final `@@` (see below), `-m <mode>`, the mode of an outer ldenv, the `MODE` environment variable, the git branch with `--git`, `-d <mode>`. It is passed to the command as `MODE` (`-n <name>` picks another variable, e.g. `-n HARDHAT_NETWORK`). With no mode, only `.env` and `.env.local` are read; mode `local` reads the same two.

## Values: `${X}`

Values can reference other variables: `$X`, `${X}`, `${X:-default}` (unset or empty), `${X-default}` (unset), `${X:+alt}`, `${X+alt}`; `\$` is a literal dollar.

```
HOST=127.0.0.1
URL=http://${HOST}:${PORT:-8545}
```

A reference sees the value the command will get, whichever file sets it (`.env` can reference a variable that `.env.local` or `.env.<mode>` sets). A variable referencing itself extends the value of the lower files: `PATH_EXTRA=${PATH_EXTRA}:./bin` in `.env.local` appends to the `.env` value. A cycle is an error.

## Arguments: `@@NAME`

Shells expand `$X` before ldenv runs, so ldenv substitutes `@@` references in the command's arguments after loading the files:

```bash
ldenv echo @@GREETING                     # the value of GREETING (an error if unset or empty)
ldenv curl http://@@HOST:@@PORT/health    # a name ends at the first non-name character
ldenv echo @@{NAME:-default}              # a default when unset or empty
ldenv echo @@{NAME-}                      # empty when unset, never an error
ldenv echo @@{A/B}                        # the first one set
ldenv echo @@{ETH_NODE_URI_@@MODE/ETH_NODE_URI}   # a name built from the mode
ldenv echo @@{FORK_URL:+forking}          # the text when set and non-empty, else empty (+: when set)
ldenv echo @@{MODE!=localhost:+live}      # the text unless MODE is localhost, else empty
ldenv echo @@{MODE==localhost/memory:+dev}   # the text when MODE is one of the list, else empty
```

An empty result is an empty argument. Two markers change that:

```bash
# @@~ drops the whole argument when the reference is empty (unset is not an error)
ldenv forge script Deploy.s.sol --broadcast @@~{MODE!=localhost:+--skip-simulation}
ldenv anvil --fork-url=@@~FORK_URL        # no --fork-url= at all without FORK_URL

# @@... splits the value on whitespace into several arguments (none when empty)
ldenv forge script Deploy.s.sol @@...FORGE_FLAGS    # FORGE_FLAGS="--slow --legacy" gives two
ldenv forge script Deploy.s.sol @@...{FORGE_FLAGS_@@MODE/FORGE_FLAGS}
```

`@@...` must be the whole argument; there is no quoting inside the value, so a word cannot contain spaces.

### No quotes needed

Every form above passes unquoted through the shells that run `package.json` scripts (pnpm and npm use `sh`: bash on macOS and NixOS, dash on Debian and Ubuntu) and through bash, zsh, fish and mksh in a terminal. That is why lists are separated by `/`, and why the markers are `~` and `...` rather than glob characters. One exception: a comma inside `@@{...}`, which can only be in a default or a text (`@@{X:-a,b}`), is split by bash's brace expansion, so quote that argument (`"@@{X:-a,b}"`, in JSON `\"@@{X:-a,b}\"`). In a `package.json` script ldenv checks this: it reads the script from `npm_lifecycle_script` and stops with an error on an unquoted comma inside `@@{...}`, whatever the machine's `sh` (it cannot see a command line the script passes to another shell, such as `sh -c '...'` or `concurrently "..."`). Two setups need quotes around every braced form: pnpm's `shell-emulator=true` (and Yarn's shell), which reject any `{`, and PowerShell, which rejects any word starting with `@`. zellij `.kdl` arguments involve no shell.

`-P` passes the arguments as they are.

## The mode from the caller: a final `@@`

In a `package.json` script, a final `@@` marks where pnpm appends the caller's arguments: the first one is the mode.

```json
"deploy": "ldenv hardhat --network @@MODE deploy @@"
```

`pnpm deploy sepolia --tags x` runs `hardhat --network sepolia deploy --tags x` with `.env.sepolia`. An argument starting with `-` is never taken as the mode (`pnpm dev --port 3000` keeps the default mode). With no mode at all, it is an error.

## Variables for the command

```bash
ldenv HARDHAT_FORK=@@MODE tsx scripts/x.ts @@
```

`NAME=value` before the command sets a variable for the command (after the files are loaded; it beats them and the environment).

## Several commands: `~~`

```bash
ldenv pnpm compile ~~ pnpm export @@MODE ~~ pnpm build @@
```

Commands run one after the other while they succeed; ldenv's status is the first failure's. Extra arguments go to the last command.

## Watch mode

```bash
ldenv -w vite dev
```

Restarts the command when one of its env files changes (or appears, or disappears), stopping its whole process tree first (SIGTERM, then SIGKILL after 5 s).

## Monorepos: `LDENV_BASE_FOLDER` and `ldrun`

The recommended layout: packages load their environment, the root only forwards. Each package that needs values runs its commands with `ldenv` and declares the root as its base folder:

```
# contracts/.env
LDENV_BASE_FOLDER=..
```

The root's files then fill in what the package does not set, ranked by kind of file first, then the package over the root: root `.env` < package `.env` < root `.env.local` < package `.env.local` < root `.env.<mode>` < package `.env.<mode>` < ... So the root's `.env` holds shared defaults, its `.env.<mode>` and `*.local` files beat the packages' `.env`, and a package's `.env.<mode>` beats the root's `.env`.

Root scripts forward with `ldrun` (below), which loads nothing: `"web:dev": "ldrun pnpm --filter ./web dev"`. The package's ldenv reads, and in watch mode watches, the root's files itself, and a command gives the same values run from the root or inside the package. An ldenv that already loaded the root's files in front of such a package is an error that says to use ldrun.

`LDENV_OVERRIDE_FOLDER=..` is the alternative: the root's values win over all the package's files (the root decides, the package's files are defaults); with it, an ldenv at the root may run the package.

[spec/monorepo-env.md](spec/monorepo-env.md) is a guide for projects.

When an ldenv runs a command that runs ldenv again, the outer one's values reach the inner one as environment, so they win. The first ldenv or ldrun of such a chain passes its mode down; an inner one that asks for another mode after an outer one loaded files is an error (unset `LDENV_CONTEXT` to start a new chain).

## `ldrun`

`ldrun` takes the same command line as `ldenv` (`@@`, `~~`, `-m`/`-d`/`--git`, `NAME=value`) but loads no file. It is for a root script that only forwards a mode to packages that load their own environment, and for session launchers (`ldrun -d localhost zellij ...`).

## Extra files: `LDENV_EXTRA_FILES`

```
# pkg/.env
LDENV_EXTRA_FILES=../dev/ports.env,../.localup/env
```

A comma-separated list of files, relative to the declaring file, ranked above `.env` and below `.env.local` (a later file beats an earlier one; a missing file is ignored). `LDENV_EXTRA_FILES` set in the shell declares them too (relative to the current directory), for a run that is not inside another ldenv.

## The library

```ts
import {loadEnv} from 'ldenv';
loadEnv({defaultMode: 'localhost'});
```

`loadEnv(options?)` loads the files of the current folder (or `folder`) with the same rules, writes the values into `process.env` (variables already set are kept) and returns them. Options: `mode`, `defaultMode`, `modeVar` (a name or a list), `folder`, `defaultEnvFile`. `loadEnvWithInfo` also returns the files read and the mode. Inside a command run by ldenv, it agrees with the ldenv that started it.

## Exit codes

The command's status (its exit code, or death by the same signal); 127 when the command is not found, 126 when it cannot be run; 2 for ldenv's own errors (printed on stderr, prefixed `ldenv:`).

## Development

```bash
cargo build --release -p ldenv   # the binaries
pnpm build                       # the library
pnpm test                        # library unit tests
pnpm test:acceptance             # the binary against the spec (acceptance/)
pnpm test:difftest               # the binary against the library on random input (difftest/)
pnpm test:npm                    # the npm packaging, end to end (Linux x64)
```

## Release

Maintainers: a tag `v<version>` (the same version in `crates/ldenv/Cargo.toml` and `package.json`) makes `.github/workflows/release.yml` (cargo-dist) build the binaries for every platform, create the GitHub release (archives, checksums, and the `ldenv-installer.sh` / `ldenv-installer.ps1` installers), and publish the npm packages (`.github/workflows/publish-npm.yml`, npm trusted publishing, no token). Before the first release, `scripts/npm-bootstrap.sh` creates the per-platform package names on npm (`@ldenv/linux-x64`, ..., in the `@ldenv` npm org, public) so that a trusted publisher can be registered for each. It waits between publishes (`LDENV_BOOTSTRAP_DELAY`, 300 s) and stops at the first refusal, so as not to trip npm's spam filter; it accepts package names to create only those, and skips the existing ones when rerun. Publishing the crate (`cargo publish -p ldenv`) is a separate manual step.
