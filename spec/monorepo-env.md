# Environment files in a monorepo (draft for the templates)

A draft section for the README or AGENTS.md of jolly-roger and its parent template, describing ldenv 0.8's folder declarations. It is written for the people who use the template, not for ldenv's maintainers.

---

## Where to put environment values

This project loads `.env` files with [ldenv](https://github.com/wighawag/ldenv). Each folder can have the usual files, from lowest to highest priority: `.env`, `.env.local`, `.env.<mode>`, `.env.<mode>.local` (`*.local` files are not committed). A variable already set in your shell beats every file.

### The root decides, packages hold defaults

The repository root is where the project is configured. Every package whose scripts run ldenv declares the root as its override folder, in its `.env` (create the file with just this line if the package has none):

```
# contracts/.env
LDENV_OVERRIDE_FOLDER=..
```

With that line, any variable the root's files set wins over the package's own files, in every mode, even when the root sets it to an empty value. The root's files decide; the package's files are only defaults, used when the root does not set the variable (or when the package is used outside this repository). Running a command from the root (`pnpm contracts:deploy sepolia`) or inside the package (`cd contracts && pnpm deploy sepolia`) gives the same values.

So:

- To configure the project (an RPC endpoint, an API key, a deployment target), edit the ROOT's files: `.env` for every mode, `.env.<mode>` for one mode (`.env.sepolia`), `.env.local` or `.env.<mode>.local` for values that must not be committed.
- Edit a package's `.env` files only to change its DEFAULTS. A value set there for a variable the root also sets (even to empty) has no effect.
- A value for one run only: set it in the shell (`RPC=http://... pnpm deploy sepolia`), or in the script with `ldenv RPC=http://... <command>`.
- If you edit the root's files while a long-running command started from the root is alive, restart it from the root: a package's watch mode (`ldenv -w`) does not see root edits in that case.

### Modes

The mode selects the `.env.<mode>` files. It is the first argument of the scripts that take one (`pnpm deploy sepolia`), else `MODE` from the environment, else the script's default (`-d localhost`, or a fixed `-m`).

When a command runs ldenv again (a root script calling a package script), the inner run uses the outer run's mode. If the outer run loaded files, asking the inner run for ANOTHER mode is an error, because it would mix the values of two modes. The message tells you what to do: run the command from a fresh terminal, or `unset LDENV_CONTEXT`. The development session (`pnpm start`) is started with `ldrun`, which loads no file, so you can still run `pnpm contracts:deploy sepolia` in one of its terminals.

### Alternative: packages configure themselves

If you prefer each package to be configured on its own, with the root only providing shared defaults:

- in each package, `LDENV_BASE_FOLDER=..` instead of `LDENV_OVERRIDE_FOLDER=..`: the root's files then fill in, ranked by kind: a mode file beats a generic one (the root's `.env.sepolia` beats the package's `.env`), and between files of the same kind the package wins;
- at the root, run scripts with `ldrun` instead of `ldenv` (same command line, but it loads no file), so that the root's values do not reach the packages as environment;
- every package script that needs the environment must then run ldenv itself.

ldenv stops with an error if a package declares the root as its base while an ldenv running at the root already loaded the root's files.
