# Environment files in a monorepo (draft for the templates)

A draft section for the README or AGENTS.md of jolly-roger and its parent template, describing the layout ldenv 0.8 recommends. It is written for the people who use the template, not for ldenv's maintainers.

---

## Where to put environment values

This project loads `.env` files with [ldenv](https://github.com/wighawag/ldenv). In each folder, from lowest to highest priority: `.env`, `.env.local`, `.env.<mode>`, `.env.<mode>.local` (`*.local` files are not committed). A variable already set in your shell beats every file.

### Packages load their environment, the root forwards

Every package that needs environment values runs its commands with `ldenv`, and declares the repository root as its base folder in its `.env` (create the file with just this line if needed):

```
# contracts/.env
LDENV_BASE_FOLDER=..
```

The root's files then fill in what the package does not set, by kind of file first:

```
root .env  <  package .env  <  root .env.local  <  package .env.local  <  root .env.<mode>  <  package .env.<mode>  <  root .env.<mode>.local  <  package .env.<mode>.local  <  your shell
```

So:

- The root `.env` holds the defaults shared by all packages. A package's `.env` can refine them.
- To configure a deployment target, edit the root's `.env.<mode>` (`.env.sepolia`): it beats every package's `.env`.
- For your own values (secrets, a local RPC), use the root's `.env.local` or `.env.<mode>.local`: they beat the packages' committed files.
- A package's `.env.<mode>` beats the root's generic `.env`: the most specific file wins.
- A value for one run only: set it in the shell (`RPC=http://... pnpm deploy sepolia`), or in the script with `ldenv RPC=http://... <command>`.

Running a command inside the package (`cd contracts && pnpm deploy sepolia`) or from the root (`pnpm contracts:deploy sepolia`) gives the same values, and `ldenv -w` in a package (a dev server) restarts when you edit the root's files too.

### The root only forwards: `ldrun`

Root scripts that run package scripts use `ldrun`, not `ldenv`. `ldrun` takes the same command line (the mode after a final `@@`, `-d localhost`, `~~`, `NAME=value`) but loads no file, so each package loads the root's files itself:

```json
"contracts:deploy": "ldrun pnpm run --filter ./contracts deploy @@MODE @@",
"web:dev": "ldrun pnpm --filter ./web dev",
"start": "zellij-launcher a $npm_package_name || ldrun -d localhost zellij -n dev/zellij.kdl -s $npm_package_name"
```

If a root script runs ldenv (which loads the root's files) in front of a package that declares the root as its base, ldenv stops with an error saying to use ldrun there: the root's values would otherwise arrive as environment and beat the package's own files.

### Modes

The mode selects the `.env.<mode>` files. It is the first argument of the scripts that take one (`pnpm deploy sepolia`), else `MODE` from the environment, else the script's default (`-d localhost`, or a fixed `-m`). The first ldenv or ldrun of a command passes its mode down: a package script run from the root uses the root's mode.

When an ldenv that loaded files runs another ldenv, asking the inner one for ANOTHER mode is an error (it would mix the values of two modes); the message tells you what to do (run it from a fresh terminal, or `unset LDENV_CONTEXT`).

### Alternative: the root decides

A package can instead declare `LDENV_OVERRIDE_FOLDER=..`: the root's values then win over ALL the package's files, whatever the kind, and the package's files are only defaults. With that declaration a root script may also use ldenv in front of the package. This project uses `LDENV_BASE_FOLDER`.
