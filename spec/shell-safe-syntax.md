# No quoting needed: `/` lists, `@@~` and `@@...` (design, 0.10)

Status: accepted (the human chose every point of the recommendation on 2026-12-03, inbox item h_pXM-IxFv: "All: / for lists, , is an error, guard, keep { }, @@~ and @@... replace @@? and @@\*"). The normative text is `spec/ldenv.md` sections 5, 5.1 and 5.2.

## The bug

Found by relay/local-dev while migrating the template tree to ldenv 0.8.1. stratagems `indexer/package.json` `index` ran `ldenv tsx scripts/index.ts --mode @@MODE -n @@{ETH_NODE_URI_@@MODE,ETH_NODE_URI:-} @@` and failed with `ldenv: @@ETH_NODE_URI_ is not set`. pnpm runs a script with `sh -c`; on NixOS and macOS `sh` is bash, and bash (in posix mode too) brace-expands an unquoted `{a,b}`, so ldenv received `@@ETH_NODE_URI_@@MODE` and `@@ETH_NODE_URI:-` as two arguments. Debian's `sh` (dash) does not brace-expand, so the same script worked there.

## How it came about

- ldenv 0.7 wrote fallbacks as `@@A,B`, with no braces, which no shell touches.
- The 0.8 redesign (`spec/redesign.md` section 3) moved lists into braces, `@@{A,B}`, to mirror `${...}`. None of its three reviews checked brace expansion.
- 0.9 (`spec/conditional-args.md`) added `==a,b` value lists and the glob-character markers `@@?` and `@@*`. When the human remarked (2026-12-03) "this is the first instance of this as ldenv always chose to use character that do not need it but "?" and "\*" requires it", the agent's answer did name bash brace expansion of `@@{A,B}`. It then concluded "In practice these appear almost entirely in package.json scripts, where none of this matters", and the README said "`package.json` scripts need no quotes". That was wrong because the `sh` of a package.json script is bash on macOS and NixOS. The principle the human stated, that ldenv only uses characters that need no quoting, is the rule this change restores.

## Measured (2026-12-03, this machine: NixOS, pnpm 10 and 11, npm 11)

- pnpm 10, pnpm 11 and npm 11 run scripts with `sh` (bash 5.3 here); `shell-emulator=true` uses pnpm's JavaScript shell instead. `npm_lifecycle_script` holds the script text in all three.
- `x@@{A,B}y` becomes `x@@Ay x@@By` in bash, `bash --posix`, `sh` (bash), zsh, mksh and fish. It stays whole in dash and busybox ash. `@@{A..B}` is a bash/zsh sequence, but no ldenv form produces `..` at the top of a brace.
- With no comma inside, `@@{A}`, `@@{A:-d}`, `@@{A-}`, `@@{X:+t}`, `@@{X!=a:+t}`, `@@{A:-@@{B:-x}}`, `@@{X==a/b:+t}`, `@@~X`, `@@~{X==a:+t}`, `@@...X`, `@@...{A/B}` pass unchanged through all of them. zsh with `extendedglob` also leaves `@@~X` alone, even when a file `@@aX` exists.
- `@@?X` and `@@*X`: sh and bash leave them unless a file matches (with a file `@@aX`, both became `@@aX`); zsh and fish stop with "no matches found".
- `|` and `;` are shell operators (every shell). `@@!X` triggers history expansion in interactive bash.
- pnpm `shell-emulator=true` fails on any word with `{` (silently, `ELIFECYCLE Command failed`) and on unmatched `?` and `*`. PowerShell rejects any word starting with `@`, bare `@@MODE` included. zellij `.kdl` arguments go through no shell. Windows `cmd` was not measured; it does no brace expansion or globbing for external commands.

## Decision

1. Lists use `/`: `@@{ETH_NODE_URI_@@MODE/ETH_NODE_URI:-}`, `@@{MODE==localhost/memory:+--slow}`. A `,` in a list is an error that names `/`. `/` is the one character tried that no shell or `cmd` treats specially and that has no meaning inside the braces yet:
   - `|` and `;` are shell operators;
   - `:` and `+` clash with `:-`, `:+` and `+text`;
   - `^` is cmd's escape and `%` its variables;
   - `~` also starts a word's home expansion and is an extended-glob operator in zsh;
   - `.` is ambiguous inside values.
2. The markers are `@@~` (drop) and `@@...` (split, as JS spread); `@@?` and `@@*` are errors that name them. `@@-X` and `@@+X` were rejected: `-` and `+` already mean "unset" and "set" inside braces.
3. Braces stay: without a comma no shell that runs scripts touches them. `[ ]` would be a glob everywhere, `( )` a subshell.
4. A comma in a default or text is data and stays legal (it needs quotes). ldenv and ldrun read `npm_lifecycle_script` and stop on an unquoted comma inside an unquoted `@@{...}`, so a package.json script fails the same way on every machine (`spec/ldenv.md` 5.2).
5. Migration: `scripts/migrate-0.10.mjs` rewrites 0.8/0.9 forms (lists to `/`, `@@?` to `@@~`, `@@*` to `@@...`, and drops quotes that only protected a list comma); `scripts/migrate-0.8.mjs` now emits `/` lists.

Rejected:

- Keeping `,` and requiring quotes: it breaks the no-quoting rule, needs `\"...\"` in JSON, and fails silently on bash machines.
- Fallbacks by nesting (`@@{A:-@@{B:-}}`): no new character, but longer; values would still need a separator; and "any of A, B is set" (`@@{A/B:+t}`) could not be written.
- ldenv detecting a split argument from its argv: impossible, since `@@A @@B` is legal on its own.

## Existing uses (origin/main of every repo in ~/dev/github/wighawag, 2026-12-03)

- stratagems `indexer/package.json` `index`: `-n \"@@{ETH_NODE_URI_@@MODE,ETH_NODE_URI:-}\"` becomes `-n @@{ETH_NODE_URI_@@MODE/ETH_NODE_URI:-}`.
- Not affected: bleeps `booking-service` `dev` (`@@{MODE:-}`) and stratagems root `local_node` (`@@{BLOCK_TIME:-5}`).
- No `==` lists, `@@?` or `@@*` anywhere, and none in any `.kdl`.
- Still on the 0.7 forms, which `migrate-0.8.mjs` now rewrites to `/` lists:
  - catacombs: indexer `serve` and `index`, root `indexer:index`;
  - etherfold: packages/cli `test:manual`.
