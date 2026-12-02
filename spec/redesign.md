# ldenv 0.8: what to change while porting

A second pass over the behaviour written down in [`cli-spec.md`](cli-spec.md), this time asking what a user would EXPECT, with breaking changes allowed. Each section says what ldenv does today, what is wrong with it, what I propose, and what it costs the projects that use ldenv.

## How ldenv is used today

I surveyed every `package.json`, zellij layout and script under `~/dev/github/wighawag` (jolly-roger and its descendants, plus about 15 other projects), excluding ldenv itself:

| Feature                                                                                 | Uses                                                                       | Repos                     |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------- |
| trailing `@@` (the mode comes as the next argument, appended by `pnpm <script> <mode>`) | 338                                                                        | 19                        |
| `-d <mode>`                                                                             | 107                                                                        | 20                        |
| `~~` sequences (always closed: `... ~~` or `... ~~ @@`)                                 | 96                                                                         | 21                        |
| `-m <mode>`                                                                             | 66                                                                         | 19                        |
| `-w` (watch: `faucet`, `vite dev`)                                                      | 46                                                                         | 17                        |
| `-n <var>` (mostly `-n HARDHAT_NETWORK`)                                                | 43                                                                         | 22                        |
| `@=NAME=value` (mostly `@=HARDHAT_FORK=@@MODE`)                                         | 43                                                                         | 18                        |
| `--git`                                                                                 | 13                                                                         | 13                        |
| `ENV_ROOT_FOLDER=..` (sub-packages that also read the root's `.env`)                    | 9                                                                          | 2 (catacombs, stratagems) |
| `@@NAME@:...` defaults and suffixes                                                     | 8                                                                          | 4                         |
| names built from the mode, `@@ETH_NODE_URI_:MODE,ETH_NODE_URI`                          | 5                                                                          | 3                         |
| `MODE_ENV`, `.root.env`, `-P`                                                           | 0                                                                          | 0                         |
| `ENV_EXTRA_FILES`                                                                       | 0 (new in 0.7.0, planned for localup's `dev/ports.env` and `.localup/env`) | 0                         |

The process environment beating every file, even with an empty value, is relied on (the e2e scripts of mandalas, voxlings and infinite-gambit export values to override `.env.localhost`).

## 1. Arguments: the mode slot, extra arguments and sequences

### Today

`"deploy": "ldenv hardhat --network @@MODE deploy @@"`, run as `pnpm deploy sepolia --tags X`, becomes `ldenv hardhat --network @@MODE deploy @@ sepolia --tags X`. The lone `@@` takes the NEXT argument as the mode (`sepolia`) and removes both; the rest (`--tags X`) stays where it is, so it reaches the command. In every one of the 338 uses, the lone `@@` is the last word of the script: it marks where the script ends and the caller's arguments begin.

Problems:

- 1a. The same sigil means two unrelated things: `@@NAME` substitutes a variable, a lone `@@` is a mode slot. Nothing in `... deploy @@` tells a reader that "the mode goes here".
- 1b. The slot takes the next argument whatever it is: `pnpm web:dev --port 3000` (script `ldenv -d localhost -w vite dev --host @@`) runs with mode `--port`, loads `.env.--port`, and gives vite a stray `3000`.
- 1c. With no argument after the slot and no `-d`, it is an error even when `MODE` is set in the environment (cli-spec Q6), although `MODE` would be used without the slot.
- 1d. In a sequence, the caller's extra arguments go to the FIRST command: `ldenv a ~~ b ~~ @@` run with `sepolia x` runs `a x` then `b`. And `ldenv a ~~ b` (no closing `~~`) runs `a b`, which nobody would guess (Q5).
- 1e. The slot is also honoured with `-P` and in the middle of a later command.

### Proposal

- Keep the trailing `@@` slot (it is what makes `pnpm deploy sepolia` work, and changing 338 scripts buys little), but give it one meaning: **the caller's arguments start here; if the first one is not an option (does not start with `-`), it is the mode, and the others are extra arguments.** One slot per run (a second lone `@@` is an error), and it ends the script's own arguments: a `~~` after it is an ordinary argument of the caller's.
- 1b fixed by the rule above: `pnpm web:dev --port 3000` keeps the default mode and passes `--port 3000`.
- 1c: the slot without a mode just means "no mode given here": the usual resolution applies (`-m`, then `MODE`, then `--git`, then `-d`), and the error only comes when nothing gives a mode AND the script said a mode is required. (See section 2: today a script cannot say that, so I propose no error at all; a missing mode then loads `.env` and `.env.local` only.)
- 1d: `~~` becomes a plain separator between commands (like `&&`): `ldenv a ~~ b` runs `a` then `b`, and a closing `~~` (the current style, all 96 uses) is still accepted. The caller's extra arguments go to the LAST command, the one they visually follow. Every current script keeps working unless it passes extra arguments to a sequence (none of the surveyed ones does).

Alternative I considered and do not recommend: replacing the slot by an option (`ldenv --mode-from-args ...`). ldenv cannot tell which arguments the script wrote and which `pnpm` appended, so the marker at the boundary is needed anyway.

## 2. Mode resolution

### Today

Mode = the slot, else `-m`, else `$MODE` (or the variable named by `-n`, or by `MODE_ENV` from the environment or from `.env`), else the `--git` branch, else `-d`, else none. The mode is exported to the command as `MODE` (or the `-n` name).

This is mostly right, and the propagation through `MODE` is what makes a zellij session work: `ldenv -d localhost zellij ...` exports `MODE=localhost`, and every pane's own ldenv inherits it.

Problems:

- 2a. `-m X ... @@` (66 uses) and `-d X ... @@` behave alike except that `-m` ignores `$MODE`. Today `-m` is overridden by the slot, so it is not a "forced" mode either: it is "the default, ignoring the environment". In practice the 13 `-m localhost ... deploy:dev @@MODE @@` scripts are called with the mode in the slot anyway.
- 2b. `MODE_ENV` (the name of the mode variable, read from the environment or from `.env`) is an indirection nobody uses; `-n` covers the need.
- 2c. `${MODE}` in a `.env` file does not see a mode given with `-m` or the slot (Q26): the mode is set after expansion.

### Proposal

- Keep the order. Document `-m` as "the mode unless the caller gives one" and `-d` as "the mode unless the caller or the environment gives one" (no behaviour change).
- Remove `MODE_ENV` (2b): `-n` stays.
- 2c fixed: the resolved mode is visible to the expansion (`${MODE}` in `.env` is the mode in use).

## 3. Variable substitution in arguments (`@@NAME`)

### Today

`@@NAME`, defaults `@@NAME@:default@:`, a suffix `@@NAME@:suffix` (one `@:` is a terminator, two make a default), fallbacks `@@A,B`, names built from other variables `@@ETH_NODE_URI_:MODE,ETH_NODE_URI`. A missing OR EMPTY variable is an error. An argument that ends up empty is dropped, and so is an empty argument the script passed on purpose (Q4).

Problems:

- 3a. `@:` means "end of the name" or "start of a default" depending on how many follow: `@@MODE@:.json` is MODE plus `.json`, `@@MODE@:x@:.json` is MODE (default x) plus `.json`.
- 3b. The name runs until the next `@@` or `@:`, so `@@MODE.json` looks up a variable called `MODE.json`: the `@:` terminator is needed for the most ordinary suffix.
- 3c. An empty variable is an error (`web/.env` declares `PUBLIC_WALLET_HOST=` on purpose, `@@PUBLIC_WALLET_HOST` fails).
- 3d. Dropping empty arguments silently changes argument positions (`-n @@X@:@:` leaves a dangling `-n`).

### Proposal

- A name is `[A-Za-z_][A-Za-z0-9_]*` and ends at the first other character: `@@MODE.json`, `@@MODE/file`, `http://@@HOST:@@PORT` work without terminators. `@@{NAME}` (braces) when a name character follows: `@@{MODE}_suffix`.
- Inside braces, the operators of the `.env` files (one syntax to learn): `@@{NAME:-default}` (default when unset or empty), `@@{NAME-default}` (when unset), `@@{A,B}` fallbacks (first non-empty), and a name built from another variable with a nested reference: `@@{ETH_NODE_URI_@@MODE,ETH_NODE_URI}`.
- A missing (UNSET) variable is still an error, with the hint to add a default; an EMPTY variable gives an empty value (like `${X}` in a shell).
- No argument is ever dropped: an empty result is an empty argument.
- The `@:` forms go away (8 uses in 4 repos, mechanical rewrite: `@@MODE@:.json` becomes `@@MODE.json`; `@@X,Y@:''@:` becomes `@@{X,Y:-}`).

## 4. Setting variables for the command (`@=NAME=value`)

### Today

`tsx @=HARDHAT_FORK=@@MODE @@`: an argument starting with `@=` is removed and sets the variable for the rest of the arguments, the later commands of a sequence and the child. Undocumented; the value cannot contain `=`.

### Proposal

The `env(1)` form, before the command: `ldenv HARDHAT_FORK=@@MODE tsx @@`. Any `NAME=value` arguments between ldenv's options and the command set variables (after substitution) for every command of the run; the value may contain `=`. `@=` goes away (43 uses in 18 repos, mechanical rewrite).

## 5. Files and precedence

### Today

`.env` < `ENV_EXTRA_FILES` files < `.env.local` < `.env.<mode>` < `.env.<mode>.local` < process environment (even empty). `ENV_ROOT_FOLDER` (environment, `.env`, `.env.local`, or the raw content of `.root.env`) also loads the same names from the parent folders up to it.

### Proposal

- Keep the order and the "process environment wins, even empty" rule (relied on).
- Keep `ENV_ROOT_FOLDER` (catacombs, stratagems), but compare whole path components (Q19).
- Remove `.root.env` (unused, and read untrimmed, Q18).
- Keep `ENV_EXTRA_FILES` as designed for localup.
- 5a, a nested ldenv: the outer ldenv exports what it loaded, so for an inner ldenv (`ldenv pnpm --filter ./web dev` where web's `dev` runs ldenv again) every key the outer one read from ITS files counts as process environment and beats the inner package's own files, even `.env.<mode>.local`. That is surprising: the inner package cannot override a value its parent's `.env` happened to set. Proposal: the outer ldenv tells its children which keys came from files (in one variable, `LDENV_FILE_KEYS`), and an inner ldenv ranks those keys just below its own files; genuine process environment (an `export` in a script) still wins everywhere. Cost: one extra variable in the children's environment. The surveyed projects have no root `.env`, so nothing changes for them today; it matters as soon as one adds one (or uses `ENV_EXTRA_FILES` at the root).

## 6. Expansion (`${X}` inside `.env` files)

### Today

dotenv-expand 12, ported exactly: progressive expansion in the order keys first appear (a reference only sees keys defined EARLIER, so `.env` cannot reference a key defined in `.env.<mode>`), plus a special rule putting the `ENV_EXTRA_FILES` keys first so references see them. It also brings JavaScript accidents: the `split(null)` quirk (`${AnullB}` means `${A-B}`), `$&`/`$$` patterns in substituted values, the first textual occurrence replaced instead of the matched one, a value that loops until out of memory (Q29), integer-like keys reordered first, and names like `constructor` that crash (Q28).

### Proposal

Order-independent expansion: a reference resolves to the FINAL value of the variable, the one the command will receive (all files merged by precedence, the process environment, the mode), whichever file it comes from. `URL=http://127.0.0.1:${PORT_RPC}` in `.env` then sees `PORT_RPC` from `.env.local` or `.env.<mode>` too. A cycle (`A=${B}`, `B=${A}`) is an error naming the keys. Process values are not expanded (as today). Operators: `$X`, `${X}`, `${X:-d}`, `${X-d}`, `${X:+a}`, `${X+a}`, `\$` for a literal dollar. None of the JavaScript accidents.

- This makes the `ENV_EXTRA_FILES` "keys first" special case unnecessary: the localup pattern (`PORT_RPC` in `dev/ports.env`, overridden by `.localup/env`, referenced from `.env`) just works.
- Cost: a value can change where a file references a key that a LATER file also sets (today it sees the earlier value, after the change the final one). Measured: I ran ldenv 0.7.0's `loadEnv` and a prototype of the order-independent expansion on all 76 folders with a `.env` under `~/dev/github/wighawag` (outside ldenv), in every mode each folder has files for: 958 values compared, 0 differ. (The prototype does flag the expected differences on a made-up folder, so the comparison is not vacuous.)
- The JavaScript library (`loadEnv`) has to follow, or the CLI and the library disagree. It drops dotenv-expand and gets a JS version of the same expansion (about 100 lines), checked against the Rust one by the differential tests.

## 7. Parsing `.env` files

Keep dotenv's line syntax (`KEY=value`, `export KEY=value`, single/double/backtick quotes, multiline quoted values, `#` comments, `\n` in double quotes). Drop the accidents: no integer-like-keys-first order (irrelevant once expansion is order-independent), `__proto__` and `constructor` are ordinary keys. Lines that do not parse stay silently ignored (an error would break files that work today; a `--verbose` warning instead).

## 8. Watch mode

Today: recursive watch of the folder (a `.env` anywhere below triggers, even in `node_modules`), a reload during a `~~` sequence lets the old sequence continue, an `@@` error after an edit ends ldenv, SIGHUP orphans the command, and the restart signals only the direct child.

Proposal: watch exactly the candidate files (`.env`, `.env.local`, `.env.<mode>`, `.env.<mode>.local` in the folder and each folder up to the root folder, existing or not) plus the extra files; a reload stops the whole running sequence; an error (missing variable, cycle) after an edit is printed and ldenv waits for the next edit; SIGINT, SIGTERM, SIGHUP, SIGQUIT stop the command and ldenv; SIGTERM then SIGKILL after 5 s, to the direct child as today. (Q10 to Q14.)

## 9. Output, errors, exit codes

- ldenv's own messages (`--verbose`, watch notices, errors) go to stderr, prefixed `ldenv:`; stdout is the command's alone (today they share stdout, Q20).
- Error texts trimmed and uniform (Q21); a command that cannot start prints `ldenv: <cmd>: not found` (or the OS reason) and exits 127 (not found) or 126 (not executable), like a shell (Q3); an unreadable file is a clean error (Q27).
- The command's status is ldenv's status: in the simple case ldenv IS the command (exec); with a parent (sequence, watch), a command killed by signal N makes ldenv die of N too, and signals sent to ldenv are forwarded to the running command (Q1, Q2).
- Options: add `-h`/`--help`, `-V`/`--version`, `--` (end of options) and long names (`--mode`, `--default-mode`, `--mode-var`, `--watch`, `--no-parse`, `--git`, `--verbose`); keep the short ones.

## 10. What jolly-roger and its descendants would have to change

- `@=NAME=value` to `NAME=value` before the command: 43 places, mechanical.
- `@@X@:...` forms: 8 places, mechanical.
- `MODE_ENV`, `.root.env`, `-P`: nothing (unused; I would keep `-P` as `--no-parse`, it costs nothing).
- Everything else (the trailing `@@`, `-d`, `-m`, `-n`, `--git`, `-w`, closed `~~` sequences, `ENV_ROOT_FOLDER=..`, `ENV_EXTRA_FILES`, the process environment winning) keeps working as written.
- Values: none today (section 6: 958 values in 76 folders, 0 differ).
- Tests and tools that read ldenv's messages on stdout (section 9).

I can write the migration as a small script (`ldenv-migrate` or a one-off `sed`) and apply it per repo when you choose to bump.
