# ldenv 0.8: what to change while porting

A second pass over the behaviour written down in [`cli-spec.md`](cli-spec.md), this time asking what a user would EXPECT, with breaking changes allowed. Each section says what ldenv does today, what is wrong with it, what I propose, and what it costs the projects that use ldenv.

Revision 6, accepted by the human on 2026-12-02 (root scripts keep ldenv; session launchers move to ldrun); the normative result is [`ldenv.md`](ldenv.md). Revision 2 followed an independent review that treated any breakage of an existing script as a blocker; the human's rule is that breaking is fine when it makes ldenv better and existing usage can be migrated. Revision 3 restored the more intuitive choice for sequences (section 1); revision 5 settles folders and nested runs (section 5) with explicit declarations; see [Changes after review](#changes-after-review) at the end.

## How ldenv is used today

Every `package.json`, zellij layout, script and `.env` under `~/dev/github/wighawag` (jolly-roger and its descendants, plus about 15 other projects), excluding ldenv itself:

| Feature                                                                                                      | Uses                                                                       | Repos                             |
| ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- | --------------------------------- |
| trailing `@@` (the mode comes as the next argument, appended by `pnpm <script> <mode>`)                      | 338                                                                        | 19                                |
| `-d <mode>`                                                                                                  | 107                                                                        | 20                                |
| `~~` sequences (always closed: `... ~~` or `... ~~ @@`)                                                      | 96                                                                         | 21                                |
| `-m <mode>`                                                                                                  | 66                                                                         | 19                                |
| `-w` (watch: `faucet`, `vite dev`)                                                                           | 46                                                                         | 17                                |
| `-n <var>` (mostly `-n HARDHAT_NETWORK`)                                                                     | 43                                                                         | 22                                |
| `@=NAME=value` (all `HARDHAT_FORK=@@MODE` or `HARDHAT_NETWORK=@@MODE`, in the first command)                 | 43                                                                         | 18                                |
| `--git`                                                                                                      | 13                                                                         | 13                                |
| `ENV_ROOT_FOLDER=..` (sub-packages that also read the root's `.env`)                                         | 9                                                                          | 2 (catacombs, stratagems)         |
| `@@NAME@:...` defaults and suffixes                                                                          | 4                                                                          | 3 (catacombs, stratagems, bleeps) |
| names built from the mode, `@@ETH_NODE_URI_:MODE,ETH_NODE_URI`                                               | 5                                                                          | 3                                 |
| `MODE_ENV`, `.root.env`, `-P`                                                                                | 0                                                                          | 0                                 |
| `ENV_EXTRA_FILES`                                                                                            | 0 (new in 0.7.0, planned for localup's `dev/ports.env` and `.localup/env`) | 0                                 |
| the library (`import {loadEnv} from 'ldenv'`, often inside a command ldenv runs, e.g. a `hardhat.config.ts`) | 23 files                                                                   | many; `defaultEnvFile` in 5       |

Behaviours existing scripts rely on (each must keep working, or be migrated by script):

- The process environment beats every file, even with an empty value (the e2e scripts of mandalas, voxlings and infinite-gambit export values to override `.env.localhost`).
- A nested ldenv sees what an outer ldenv loaded as process environment, so the OUTER values win: `mirror-etherplay-conquest-eth` runs `subgraph:deploy sepolia` at the root, whose `.env.sepolia` sets `SUBGRAPH_NAME` and `IPFS_URL` for the inner `subgraph` ldenv over `subgraph/.env` (section 5 keeps this result by a different rule). Root `.env` files exist in bleeps, catacombs, stratagems and mirror-etherplay-conquest-eth.
- `~~` sequences passed THROUGH the slot: catacombs' `"_contracts:deploy": "pnpm run --filter ./contracts deploy $MODE ~~ pnpm run export -n $MODE ... ~~"` appends `localhost ~~ pnpm run export ... ~~` to `ldenv hardhat --network @@MODE deploy @@`, so the inner ldenv runs hardhat, then the export (stratagems does the same).
- A closed one-command sequence receiving pnpm's extra arguments: `"init-db:local": "ldenv wrangler ... ~~"` (faucet and two server templates).
- An empty variable making `@@X` fail: bleeps keeps `SUBGRAPH_DEPLOY_KEY=` empty in `.env` ("set in .env.local"), so `--deploy-key=@@SUBGRAPH_DEPLOY_KEY` fails fast when it is not set.
- A trailing `@@` with no mode and no default fails: `ldenv -n HARDHAT_NETWORK tsx @@` (about 15 repos) refuses to run without a network.

None of these repos picks up 0.8 by itself: they depend on `ldenv@^0.6.0` (catacombs `^0.3.11`, mirror `^0.3.16`), and a caret on 0.x does not cross minor versions.

## 1. Arguments: the mode slot, extra arguments and sequences

### Today

`"deploy": "ldenv hardhat --network @@MODE deploy @@"`, run as `pnpm deploy sepolia --tags X`, becomes `ldenv hardhat --network @@MODE deploy @@ sepolia --tags X`. The lone `@@` takes the NEXT argument as the mode and removes both; the rest stays where it is. In every use the lone `@@` ends the script: it marks where the caller's arguments begin. Commands of a sequence are each closed by `~~`; whatever follows the last `~~` (pnpm's extra arguments) is appended to the FIRST command.

Problems:

- 1a. A lone `@@` (the mode slot) and `@@NAME` (a substitution) share a sigil; nothing in `... deploy @@` says "the mode goes here". Documentation can fix this; the sigil itself is in 338 scripts.
- 1b. The slot takes the next argument whatever it is: `pnpm web:dev --port 3000` (script `ldenv -d localhost -w vite dev --host @@`) runs with mode `--port`, loads `.env.--port`, and gives vite a stray `3000`.
- 1c. With no mode after the slot and no `-d`, it is an error even when `MODE` is set in the environment (cli-spec Q6), though `MODE` would be used without the slot.
- 1d. `ldenv a ~~ b` runs `a b`: an unclosed last segment is "extra arguments", not a command (Q5).
- 1e. Extra arguments after a sequence go to the FIRST command.

### Proposal

- **`~~` is a separator**, like `&&`: `ldenv a ~~ b` runs `a`, then `b` if `a` succeeded. Empty segments are ignored, so a trailing `~~` (the closing style of all 96 current uses) or `~~ ~~` changes nothing. A segment whose first word starts with `-` is an error (`ldenv: a command was expected after ~~, got --foo`).
- **Extra arguments continue the last command.** pnpm appends them at the end, where they read as more arguments of the last command, and that is where they go (fixes 1d and 1e).
- **The slot.** A lone `@@` is the last word of a script; pnpm appends the caller's arguments after it, so in ldenv's argv they simply follow it, and nothing moves. The argument right after the slot is the mode, except: `--` or an empty argument is consumed and gives no mode; `~~` or an argument starting with `-` gives no mode and stays where it is (fixes 1b). Everything after stays in place, `~~` included, so catacombs' `contracts:deploy`, which receives `@@ localhost ~~ pnpm run export ... ~~`, keeps working. One slot per run. A slot that forms a segment on its own (`... ~~ @@`) is an error (`ldenv: put @@ at the end of the last command, not after ~~`): it is the unmigrated closing style, and under the new grammar the caller's extra arguments would form a command there.
- **No mode after the slot** falls back to the usual resolution (`-m`, `MODE`, `--git`, `-d`); if that gives nothing either, it is an error (the guard of `ldenv -n HARDHAT_NETWORK tsx @@`), now with the mode variable (`MODE`, or the `-n` name) counting (fixes 1c).
- `-P` (`--no-parse`) disables `@@NAME` substitution only; the slot still works.
- Migration: `~~ @@` at the end of a script becomes `@@`, and every trailing `~~` is dropped (exact, since empty segments are ignored). Plain sh scripts that feed ldenv (catacombs' and stratagems' `_contracts:*`, ending in `~~`) work either way and are left alone. The two errors above catch whatever the migration misses, whatever the caller passes.

### 1b. `ldrun`: the same command line without files

A second command name of the same package and binary, `ldrun`, does everything of this section and of sections 2 to 4 (the slot, `-m`/`-d`/`--git`/`-n`, `@@` substitution from the environment, `NAME=value`, `~~` sequences, the mode exported as a default for the runs below, `-w` excluded) but loads no file. It is for a root that only orchestrates packages which load their own environment (the `ENV_BASE_FOLDER` layout of section 5), and for zellij session launchers (their shells stay free to use another mode, section 5). The existing projects keep ldenv at their root for everything else.

## 2. Mode resolution

Mode = the slot, else `-m`, else `$MODE` (or the variable named by `-n`), else the `--git` branch, else `-d`, else none. The mode is exported to the command as `MODE` (or the `-n` name). This propagation is what makes a zellij session work: `ldenv -d localhost zellij ...` exports `MODE=localhost`, and every pane's ldenv inherits it.

Proposal:

- Keep the order. Document `-m` as "the mode unless the caller gives one" and `-d` as "the mode unless the caller or the environment gives one". Inside a chain, the chain's mode comes first and an explicit different `-m` is an error when the outer ldenv loaded files (section 5, "The mode of a chain").
- Remove `MODE_ENV` (no use): the CLI keeps `-n`; the library keeps its `useModeEnv` option (name or list of names), only the `MODE_ENV` lookup inside it goes away.
- `${MODE}` in a `.env` file sees the resolved mode (Q26; a library change too, see section 6), and the resolved mode beats a `MODE=` line in a file (as today).
- Mode `local` still loads only `.env` and `.env.local`.

## 3. Variable substitution in arguments (`@@NAME`)

### Today

`@@NAME`, defaults `@@NAME@:default@:`, a suffix `@@NAME@:suffix` (one `@:` ends the name, two start a default), fallbacks `@@A,B`, names built from other variables `@@ETH_NODE_URI_:MODE,ETH_NODE_URI`. A missing OR EMPTY variable is an error. An argument that ends up empty is dropped, and so is an empty argument the script passed on purpose (Q4).

Problems: `@:` means "end of the name" or "start of a default" depending on how many follow; the name runs until the next `@@` or `@:`, so `@@MODE.db` looks up a variable called `MODE.db` (`stratagems/indexer`'s `--db file:./data/@@MODE.db` is broken today because of it); dropped arguments shift positions (`-n @@X@:@:` leaves a dangling `-n`).

### Proposal

- A bare name is `[A-Za-z_][A-Za-z0-9_]*` and ends at the first other character: `@@MODE.db`, `@@MODE/file`, `http://@@HOST:@@PORT` work as they read.
- Braces for everything else, with the operators of the `.env` files:
  - `@@{NAME}`, e.g. `@@{MODE}_suffix`;
  - `@@{NAME:-default}` (unset or empty: default), `@@{NAME-default}` (unset: default; `@@{NAME-}` therefore means "NAME, or empty if unset, never an error");
  - fallbacks `@@{A,B}` (the first non-empty), with a default after them: `@@{A,B:-x}`;
  - names built from other values: `@@{ETH_NODE_URI_@@MODE,ETH_NODE_URI}`. A built name may contain any character the value has (modes like `celo-sepolia-testnet`).
  - Grammar: a template is parsed on its SOURCE text, before any `@@` inside it is substituted (so `@@{ETH_NODE_URI_@@MODE}` with mode `celo-sepolia-testnet` looks up `ETH_NODE_URI_celo-sepolia-testnet`, the `-` of the value is not an operator). The name list ends at the first operator (`:-`, `-` after the first name character, ...) or `}`; the default runs to the matching `}` (nested `@@{...}` counted), may contain `,`; a literal `}` in a default is not supported (use a variable). A `@@` not followed by a name character or `{` is an error, except the lone slot.
- **Unset or empty is still an error** for `@@NAME` and `@@{A,B}` (the fail-fast that bleeps and mirror rely on); a default, or `@@{NAME-}`, opts out.
- **No argument is dropped**: an empty result is an empty argument. Changes catacombs' and stratagems' `indexer:index`, which today drop `-n`'s empty value and now pass `-n ''` (they should use a default instead; the migration does it).
- A literal `@@` in an argument (for a nested ldenv in an `sh -c` string): `-P`, as today.
- The `@:` forms and the `:NAME:` composition go away (9 places, rewritten by the migration script).

Revised in 0.10: the list separator is `/` (`@@{A/B}`), because bash, which is `sh` on macOS and NixOS, brace-expands the unquoted `@@{A,B}` of a package.json script into two arguments. This section did not check brace expansion. See `spec/shell-safe-syntax.md`.

## 4. Setting variables for the command (`@=NAME=value`)

Today `tsx @=HARDHAT_FORK=@@MODE @@` sets a variable from inside the arguments, for the following arguments, later commands and the children; the value cannot contain `=`.

Proposal, the `env(1)` form before the command: `ldenv HARDHAT_FORK=@@MODE tsx @@`.

- `NAME=value` arguments may come after ldenv's options and before the command; `--` ends options and assignments (for a command whose name contains `=`).
- Evaluated after the mode is resolved and the files are loaded (the value may use `@@MODE` from the slot), left to right (a later assignment may use an earlier one), with `@@` substitution unless `-P`.
- They set the variable for every command of the run, beating the files AND the process environment (as with `env(1)`), and are visible to `@@NAME` in the arguments, not to `${X}` in the `.env` files. For a nested ldenv they are ordinary environment.
- They cannot set the mode variable, `ENV_OVERRIDE_FOLDER`, `ENV_BASE_FOLDER`, `ENV_EXTRA_FILES` or the `LDENV_*` variables (error: those are read before, or are ldenv's own).
- `@=` goes away: all 43 uses are in the first command and only feed the child, so moving them to the front is exact (migration script).

## 5. Files, folders and precedence

### Today

`.env` < the `ENV_EXTRA_FILES` files < `.env.local` < `.env.<mode>` < `.env.<mode>.local` < the process environment (wins even when empty). With `ENV_ROOT_FOLDER`, each name is also looked up in the parent folders up to it, a nearer file beating a farther one of the same name (kind first, then nearest). A nested ldenv (an ldenv run by a command of another ldenv) sees everything the outer one loaded as process environment, so the outer files beat ALL of its own.

Problem: the same files give opposite results depending on how the command is reached. In catacombs, `contracts/.env` declares `ENV_ROOT_FOLDER=..`. Run in `contracts/`, `contracts/.env` wins (nearer): `ETH_NODE_URI_localhost=http://127.0.0.1:8545`. Run from the root (`ldenv pnpm --filter ./contracts ...`, whose script runs ldenv again), the root `.env` wins (process environment): `http://localhost:8545`.

Revisions 1 to 4 tried to make a nested run reproduce the single-run result by tracking, in the environment, which values the outer ldenv took from files. Every variant had an undetectable corner (an environment variable does not say who set it; a script between two levels re-setting a value to the same thing is invisible). Revision 5 instead makes the direction an explicit declaration of the package, and picks rules under which a nested run and a direct run agree without any tracking.

### Proposal

A package declares how it relates to another folder (usually the repo root), in its `.env` or `.env.local`:

- **`ENV_OVERRIDE_FOLDER=..`: "that folder decides".** FOLDER first: the override folder's result beats the package's own files, whatever the mode. Order: the package's files (in their usual order) < the override folder's result < the environment.
  - The override folder's result is what ldenv gives when run THERE, with the same mode: its own files, its own `ENV_EXTRA_FILES` and declarations, expanded on their own (a `${X}` in a root file sees the root's values, never the package's). That is what a run through the root produces too: a nested run and a direct run agree, with nothing to track (the exact conditions are below).
  - Rule for users: a key the override folder defines is configured THERE, per mode in its `.env.<mode>`; the package's files only provide defaults for it. A root key set to EMPTY still wins (an empty placeholder in the root `.env` hides a package's value).
  - catacombs/stratagems: the root's `ETH_NODE_URI_localhost` wins in both kinds of run. mirror: `cd subgraph && pnpm deploy sepolia` now gets the root's `SUBGRAPH_NAME=conquest-sepolia`, `IPFS_URL` and `GRAPH_NODE_GRAPHQL` (today a direct run gets `subgraph/.env`'s), the values `pnpm subgraph:deploy sepolia` at the root already gets.
- **`ENV_BASE_FOLDER=..`: "kind first, then the package".** The base's files are interleaved with the package's by kind: base `.env` < package `.env` < [the package's extra files] < base `.env.local` < package `.env.local` < base `.env.<mode>` < package `.env.<mode>` < base `.env.<mode>.local` < package `.env.<mode>.local` < the environment. A mode file beats a generic one wherever it lives (the base's `.env.sepolia` beats the package's `.env`), and between files of the same kind the package wins. Expansion runs over the merged set (section 6). This is today's `ENV_ROOT_FOLDER` single-run rule.
  - Meant for a layout where the root only orchestrates and each package loads its own environment: the root runs `ldrun` (section 1b), which loads nothing.
  - A base folder may itself declare a base (farther again, same interleaving); a base folder that declares an override is an error (no sensible order).
  - The one conflict is reported: an inner ldenv in folder P whose base folder B was loaded by an outer ldenv running in ANOTHER folder (the outer's values arrive as environment and would beat P's files, the opposite of the declaration). It stops: `ldenv: ../ is this folder's ENV_BASE_FOLDER, but an outer ldenv already loaded it: run the outer command with ldrun`. Nesting within P itself (a sequence whose commands run ldenv again in P, a `loadEnv()` in P's `hardhat.config.ts`) is not a conflict: the environment already holds P's merged result.
- **Declarations.** Only in the package's own `.env` and `.env.local` (`.env.local` wins), a relative path relative to the declaring file. A declared folder that does not exist is an error. A cycle is an error naming the folders; a folder reached twice is loaded once, at its highest rank; one folder declared as both override and base is an error. Declarations are ldenv's own: they are NOT passed to the command (unlike other keys), so they never leak to another package through the environment. (No environment form: a run-time override of the folder is not a use case found anywhere, and it would leak into nested runs.)
- **`ENV_EXTRA_FILES` in nested runs.** The value an outer ldenv exports (absolute paths) belongs to the outer's result: an inner ldenv that sees it in `LDENV_CONTEXT`'s list of exports does not take it as a declaration, and its own `.env` declaration still applies. A user-set `ENV_EXTRA_FILES` (in the shell) remains a declaration for the first run, as today.
- **Nested runs, otherwise:** as today, the outer's values are environment and win. With `ENV_OVERRIDE_FOLDER` that is the declared behaviour; with `ENV_BASE_FOLDER` see the conflict above; with no declaration the outer simply provides environment.
- **Watch mode:** an inner `ldenv -w` does not watch a folder an outer ldenv loaded (its values come from the outer's environment, a reload could not change them); `--verbose` says so. The outer (if it watches) restarts the chain.
- **`ENV_ROOT_FOLDER` is removed** (an error naming the two new variables); `.root.env` is removed. `ENV_EXTRA_FILES` stays as designed for localup, at its place inside its folder's order.
- **Library:** the `folder` option (which today is `ENV_ROOT_FOLDER`) becomes `baseFolder`, and `overrideFolder` is added; `defaultEnvFile` stays the lowest of the package's own files.

### The mode of a chain

- The first ldenv of a chain passes, in `LDENV_CONTEXT` (JSON), its mode (or none), the folders it read files from, and the `ENV_EXTRA_FILES` it exported. No values, no key names. The library's `loadEnv` writes it into `process.env` too, so runs it spawns see it.
- An inner ldenv (or `loadEnv`) with no explicit mode uses the context's mode, before `$MODE` and `-d`. This makes `ldenv -n HARDHAT_NETWORK` and a `loadEnv()` in `hardhat.config.ts` agree on the mode; it also means the guard of `ldenv -n HARDHAT_NETWORK tsx @@` (no mode at all is an error) is satisfied inside a chain by the chain's mode.
- **The lock.** When the outer ldenv READ FILES and resolved a mode, an inner `-m`, slot or `loadEnv({mode})` naming a different mode is an error: `ldenv: mode staging conflicts with the mode sepolia of the outer ldenv (which loaded ../.env.sepolia); run it outside that ldenv, or unset LDENV_CONTEXT`. Mixing the outer's sepolia values with staging files would be silently wrong. The same mode passed explicitly (`@@MODE` into a slot, everywhere in the surveyed repos) is fine.
- **No lock without files.** When the outer read no file (`ldrun`, or ldenv in a root that has no `.env*`, as in jolly-roger and the templates), its mode is only a default for the inner runs: an explicit different mode is allowed. So a zellij session started by `ldrun -d localhost zellij` (or by ldenv in a root without files) leaves its shells free to run `pnpm contracts:deploy sepolia`.
- **An outer without a mode.** If the outer read files with NO mode and an inner run resolves mode M while an override folder the outer loaded has `.env.M` or `.env.M.local`, it is an error (`ldenv: the outer ldenv ran without a mode, so ../.env.localhost was not loaded: give the mode to the outer command`); without such files the inner mode is fine (nothing differs). Today no root has a `.env.localhost`, so the mode-less root scripts (mirror `contracts:compile`, `subgraph:deploy:local:watch`, catacombs `local_node`) keep working.

With these, the direct run and the run through the root of a package declaring `ENV_OVERRIDE_FOLDER` give the same values, except for an edit to the root's files while a non-watching outer run is alive (its values are the old ones; restart it).

### Documentation for the projects

The templates (jolly-roger, and its parent template) get a short section on the mechanism: the root's `.env*` files are THE configuration; a package's own `.env*` files are only defaults (used when the package runs alone, or for keys the root does not set), so editing them is for changing defaults, not for configuring a deployment; per-mode values go in the root's `.env.<mode>`; and, for projects that prefer packages configuring themselves, the alternative layout with `ldrun` at the root and `ENV_BASE_FOLDER`. A draft is in [`monorepo-env.md`](monorepo-env.md), for the template owners to adopt.

## 6. Expansion (`${X}` inside `.env` files)

### Today

dotenv-expand 12, ported exactly: progressive expansion in the order keys first appear (a reference only sees keys defined EARLIER, so `.env` cannot reference a key set only in `.env.<mode>`), a special rule putting the `ENV_EXTRA_FILES` keys first, and JavaScript accidents: `${AnullB}` means `${A-B}`, `$&`/`$$` patterns in substituted values, the first textual occurrence replaced instead of the matched one, a value that loops until out of memory (Q29), integer-like keys reordered first, `constructor` and friends crashing (Q28).

### Proposal

Order-independent expansion: `${X}` is the value the command will receive for X (all files merged by precedence, the process environment, the mode), whichever file sets it. Scope: one folder's result (with its base folders, merged by kind); an override folder's result is expanded on its own first, as when run there, so a `${X}` in a root file never sees a package's value (that is what a run through the root does too).

- Operators: `$X`, `${X}`, `${X:-d}`, `${X-d}`, `${X:+a}`, `${X+a}`; `\$` for a literal dollar. Process values are never expanded (as today).
- **Self-reference** refers to the lower-precedence value: `PATH_EXTRA=${PATH_EXTRA}:x` in `.env.local` appends to the value from `.env` (or from below: unset if nothing sets it lower). Any other cycle (`A=${B}`, `B=${A}`) is an error naming the keys.
- The `ENV_EXTRA_FILES` "keys first" rule is no longer needed: localup's `URL=http://127.0.0.1:${PORT_RPC}` in `.env` sees `PORT_RPC` from `.localup/env` because it is the final value.
- Measured: ldenv 0.7.0's `loadEnv` against a prototype of this expansion, on all 76 folders with a `.env` under `~/dev/github/wighawag`, in every mode each folder has files for: 958 values, 0 differ (the prototype does flag the expected differences on a made-up folder). This covers single runs; nested runs keep today's rule (the outer wins), and the folder declarations of section 5 are listed in section 10.
- The JavaScript library follows (or CLI and library disagree): it drops dotenv-expand for a JS version of the same expansion, checked against the Rust one by the differential tests, and keeps writing the loaded values into `process.env` (library users rely on it).

## 7. Parsing `.env` files

Keep dotenv's line syntax (`KEY=value`, `export KEY=value`, `KEY: value`, single/double/backtick quotes, multiline quoted values, `#` comments, `\n` and `\r` in double quotes). Drop the accidents: no integer-like-keys-first order (irrelevant once expansion is order-independent); `__proto__` and `constructor` are ordinary keys. Lines that do not parse are still ignored (an error would break files that work today); `--verbose` reports them.

## 8. Watch mode

- Watch exactly the candidate files (`.env`, `.env.local`, `.env.<mode>`, `.env.<mode>.local` in the folder and in each declared override or base folder, recursively, existing or not) plus the extra files, by path, instead of a recursive watch of the folder (today a `.env` anywhere below, even in `node_modules`, restarts the command). The watch set is recomputed at each reload (the declarations and `ENV_EXTRA_FILES` can change). Events are debounced (200 ms, as today).
- A reload stops the whole running sequence (today the old sequence goes on with its next command).
- An error after an edit (missing variable, cycle) is printed, and ldenv waits for the next edit (today it exits).
- Ctrl+C: ldenv makes the command's group the terminal's foreground group only when its own group is the foreground one (not when ldenv runs in the background). When the command dies of SIGINT or SIGQUIT and no reload is pending, ldenv takes the terminal back and dies of the same signal, so Ctrl+C still ends watch mode. On Linux the command also gets `PR_SET_PDEATHSIG`, so a SIGKILL of ldenv does not orphan it.
- Stopping the command reaches its whole process tree (today only the direct child: `pnpm` stops, the `vite` under it can survive, as jolly-roger's e2e script notes). On Unix the command runs in its own process group, which ldenv makes the terminal's foreground group when it has one (so the command still reads the terminal and gets Ctrl+C directly); ldenv signals the group: SIGTERM, then SIGKILL after 5 s. On Windows, a job object.
- SIGINT, SIGTERM, SIGHUP, SIGQUIT sent to ldenv stop the command and ldenv (today SIGHUP orphans it).

## 9. Output, errors, exit codes

- ldenv's own messages (`--verbose`, watch notices, errors) go to stderr, prefixed `ldenv:`; stdout is the command's alone (no surveyed script reads ldenv's stdout).
- Error texts trimmed and uniform; a command that cannot start prints `ldenv: <cmd>: not found` (or the OS reason) and exits 127 (not found) or 126 (not executable), like a shell; an unreadable file is a clean error.
- The command's status is ldenv's status: in the simple case ldenv IS the command (exec); with a parent (sequence, watch), a command killed by signal N makes ldenv die of N too (today: exit 1, or exit 0 in watch mode), and signals sent to ldenv are forwarded to the running command.
- Options: add `-h`/`--help`, `-V`/`--version`, `--` and long names (`--mode`, `--default-mode`, `--mode-var`, `--watch`, `--no-parse`, `--git`, `--verbose`); keep the short ones.
- Windows: no exec, so ldenv spawns and waits; commands are resolved like cross-spawn does today (`PATHEXT`, `.cmd` shims such as `pnpm`, `hardhat`, `vite`, with cmd.exe quoting); Ctrl+C and Ctrl+Break are the only signals.

## 10. What the projects would have to change

Mechanical rewrites, by a migration script, applied per repo when it bumps to 0.8 (they pin `^0.6.0`, or `^0.3.x` for catacombs and mirror, so nothing changes before). The script edits `package.json` scripts, zellij `.kdl` args, `.sh` files and `.env` files, lists every change, and is safe to run twice:

- `@=NAME=value` to `NAME=value` before the command (43 places).
- `@@X@:...` forms and `:NAME:` compositions to the braced form (9 places), and `-n @@...@:''@:` (catacombs, stratagems `indexer:index`) to a real default.
- `~~ @@` at the end of a script to `@@`; trailing `~~` dropped (section 1).
- `ENV_ROOT_FOLDER=..` to `ENV_OVERRIDE_FOLDER=..`, rewriting the comment above it ("the child folder's vars takes precedence" becomes false): catacombs (5 packages), stratagems (4).
- `ENV_OVERRIDE_FOLDER=..` in every package that RUNS LDENV and needs root values, creating the `.env` when it has none: mirror `contracts` (no `.env` today) and `subgraph`; bleeps `subgraph` (no `.env`: it needs the root's `SUBGRAPH_NAME`, `IPFS_URL`, `SUBGRAPH_DEPLOY_KEY`). Packages that run no ldenv get nothing from a declaration (mirror `web`, bleeps `booking-service` scripts reached without ldenv): they keep getting the root values only through a root ldenv, as today; the script lists them.
- zellij session launchers (`ldenv -d localhost zellij ...`, in `start`, `zellij`, `attach`, `remote*`) to `ldrun`, in the repos whose root has `.env*` files, so their shells are not locked to the session's mode (section 5).
- The script then compares, in the user's checkout (including the gitignored `.local` files the survey could not see), every value each package gets directly and through the root, before and after, and lists each difference.

Behaviour that changes without a script edit:

- catacombs and stratagems: a direct run in `contracts/` gets the root's `ETH_NODE_URI_localhost` (`http://localhost:8545`, the value runs through the root already get), and the root's `.env.local` now beats a package's `.env.<mode>`.
- mirror: a direct run in `subgraph/` gets the root's `SUBGRAPH_NAME`, `IPFS_URL`, `GRAPH_NODE_GRAPHQL` (the values of runs through the root); the root's EMPTY placeholders (`ETH_NODE_URI=`, `ETH_NODE_URI_mainnet=`, `MNEMONIC_MAINNET=`) now hide the same keys in a package's `.env.local` (the comparison above lists any).
- `pnpm <script> --flag` no longer turns `--flag` into the mode; extra arguments after a multi-command sequence go to the last command (no current caller passes any).
- Inside a chain whose outer ldenv read files, another explicit mode is an error (e.g. `pnpm contracts:deploy sepolia` typed in a shell of a session started by ldenv in mirror's root; the migration moves those launchers to `ldrun`); `-m localhost` scripts like catacombs `execute` or mirror's `docgen` (`-m default`) error when run inside such a chain with another mode; and `ldenv -n HARDHAT_NETWORK tsx @@` without a mode no longer errors inside a chain (it takes the chain's mode).
- ldenv's messages move to stderr; watch mode as in section 8; exit codes and signals as in section 9.

Unchanged: the trailing `@@`, `-d`, `-n`, `--git`, `-w`, ldenv at the root, the outer ldenv winning in nested runs, a shell-set `ENV_EXTRA_FILES`, the environment winning, an empty variable failing in `@@X`, and every single-run value without a folder declaration (section 6: 958 values, 0 differ).

## Changes after review

Revision 6, after the third review ([`redesign-review-3.md`](redesign-review-3.md), verdict "OK with notes"):

- Section 5: the override folder's result is "as if run there", expanded on its own; base folders are interleaved by kind (not "as if run there"); base chains allowed, a base declaring an override is an error; missing folder, diamond and "both" cases defined. Declarations only in files and never passed to the command (no leak, no self-cycle). An exported `ENV_EXTRA_FILES` belongs to the outer's result and no longer replaces the inner package's own. The base conflict fires only for an outer in ANOTHER folder (same-package nesting is fine). Inner watch skips folders the outer loaded. Library options `baseFolder`, `overrideFolder`.
- The mode of a chain: locked only when the outer read files; an outer without files (`ldrun`, a root without `.env*`) gives a default mode only; a mode-less outer that skipped a root `.env.<mode>` the inner needs is an error; the error message says how to get out; the library writes and honours the context.
- Section 10: the right package selector (packages that run ldenv, `.env` created where missing), zellij launchers to `ldrun`, a value comparison in the user's checkout, and the unlisted value changes and errors listed.

Revision 5 (from the discussion with the human after revision 4; to be reviewed):

- D5 replaced: no inference of where a value came from. `ENV_ROOT_FOLDER` becomes two explicit declarations, `ENV_OVERRIDE_FOLDER` (folder first: that folder decides; equal to what nesting does, so no tracking) and `ENV_BASE_FOLDER` (kind first: that folder fills in; used with `ldrun` at the root, the one conflict reported as an error). Chains followed. The mode is fixed by the first run of a chain (`LDENV_CONTEXT` holds only the mode and folders).
- `ldrun`: the command line without files (section 1b). The existing projects keep ldenv at the root with `ENV_OVERRIDE_FOLDER`.
- Documentation for the templates drafted (`monorepo-env.md`).

Revision 4, after the second review ([`redesign-review-2.md`](redesign-review-2.md), briefed with the human's rule; verdict "OK with notes", D1 and D5 the right direction):

- D1: the slot described as what ldenv sees (the caller's arguments follow it, nothing moves); `~~` after the slot gives no mode; `... ~~ @@` is an error; the migration drops every trailing `~~`.
- D5: one `LDENV_CONTEXT` variable (folders, mode, fingerprints, JSON); used only when the outer folders are the inner's folder or its ancestors AND the modes match, otherwise "outer wins" as today (fixes the library under `-n`, and sessions `cd`'d elsewhere); control keys excluded; each level re-emits its context; limits documented; the simpler "layer values by kind" alternative recorded.
- D3: templates parsed before inner substitution. D4: assignments beat the environment and are never fingerprinted; `LDENV_*` reserved. D8: Ctrl+C and background runs specified, `PR_SET_PDEATHSIG`. Section 10 completed; version pins corrected.

Revision 3 (the human: breaking is fine if it improves ldenv and usage can be migrated):

- D1: `~~` is a separator again; extra arguments continue the last command; the slot inserts the caller's arguments in place, `~~` included. Migration: `~~ @@` to `@@` at the end of scripts.
- D5: nested runs give the single-run result (the outer folders count as parent folders; what you set yourself still wins). Replaces both "outer always wins" (revision 2) and "inner files override" (revision 1, which broke mirror).

Revision 2, after the first review (full text in [`redesign-review.md`](redesign-review.md)), which blocked two decisions and refined the rest:

- D1: `~~` as a plain separator would break catacombs' and stratagems' `contracts:deploy` (sequences passed through the slot) and the `init-db` scripts (pnpm arguments after a closing `~~`). Sequences keep today's grammar; `--` and an empty argument after the slot are consumed; extra arguments go to the last command.
- D5 (`LDENV_FILE_KEYS`, inner files overriding outer values) dropped: mirror-etherplay-conquest-eth relies on the outer values winning, and catacombs/stratagems values would change. Root `.env` files do exist (revision 1 said none).
- D3: "an empty variable is an empty value" dropped: bleeps and mirror rely on an empty `SUBGRAPH_DEPLOY_KEY` failing. Empty or unset stays an error; `@@{X-}` opts out. Built names may contain `-` (modes like `celo-sepolia-testnet`). Grammar made explicit.
- D2: the trailing-`@@`-without-mode error stays (now counting `MODE`), as the guard of `-n HARDHAT_NETWORK tsx @@`. `useModeEnv` stays in the library.
- D4: evaluation order and limits specified.
- D6: self-reference defined (appends to the lower-precedence value) instead of reported as a cycle; the library keeps writing `process.env`.
- D8: the restart now reaches the whole process tree (process group / job object); the watch set is recomputed at reloads.
- D9: Windows specified. Counts corrected (`@:` forms: 4 uses in 3 repos; library users added to the survey).
