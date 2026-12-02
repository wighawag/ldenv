# Environment files in a monorepo (draft for the templates)

A draft section for the README or AGENTS.md of jolly-roger and its parent template, describing ldenv 0.8's folder declarations. It is written for the people who use the template, not for ldenv's maintainers.

---

## Where to put environment values

This project loads `.env` files with [ldenv](https://github.com/wighawag/ldenv). Each folder can have the usual files, from lowest to highest priority: `.env`, `.env.local`, `.env.<mode>`, `.env.<mode>.local` (`*.local` files are not committed). A variable already set in your shell beats every file.

### The root decides, packages hold defaults

The repository root is where the project is configured. Every package that has an `.env` file declares the root as its override folder:

```
# contracts/.env
ENV_OVERRIDE_FOLDER=..
```

With that line, any variable the root's files set wins over the package's own files, in every mode. The root's files decide; the package's files are only defaults, used when the root does not set the variable (or when the package is used outside this repository). It does not matter whether you run a command from the root (`pnpm contracts:deploy sepolia`) or inside the package (`cd contracts && pnpm deploy sepolia`): the values are the same.

So:

- To configure the project (an RPC endpoint, an API key, a deployment target), edit the ROOT's files: `.env` for every mode, `.env.<mode>` for one mode (`.env.sepolia`), `.env.local` or `.env.<mode>.local` for values that must not be committed.
- Edit a package's `.env` files only to change its DEFAULTS. Values set there for a variable the root also sets have no effect.
- A value for one run only: set it in the shell (`RPC=http://... pnpm deploy sepolia`), or in the script with `ldenv RPC=http://... <command>`.

### Modes

The mode selects the `.env.<mode>` files. It is the first argument of the scripts that take one (`pnpm deploy sepolia`), else `MODE` from the environment, else the script's default (often `localhost`). The first ldenv of a command fixes the mode for everything it runs: a nested script cannot switch to another mode.

### Alternative: packages configure themselves

If you prefer each package to be configured on its own, with the root only providing shared defaults:

- in each package, `ENV_BASE_FOLDER=..` instead of `ENV_OVERRIDE_FOLDER=..`: the root's files then fill in what the package does not set (a mode file still beats a generic one: the root's `.env.sepolia` beats the package's `.env`, and the package wins between files of the same kind);
- at the root, run scripts with `ldrun` instead of `ldenv` (same command line, but it loads no file), so that the root's values do not reach the packages as environment;
- every package script that needs the environment must then run ldenv itself.

ldenv stops with an error if a package declares the root as its base while an ldenv at the root already loaded it.
